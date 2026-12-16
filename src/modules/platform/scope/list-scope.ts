import { orgChartSectionCompanyTeamId } from "@/modules/hierarchy/org-chart-section-display";
import {
  listOrgChartSectionOptions,
  resolveAgentIdsForOrgChartSection,
  resolveOrgChartSectionIdsForMergedUser,
} from "@/modules/hierarchy/org-chart-section-roster";
import { resolveMergedSourceUserIdForSessionEmail } from "@/modules/platform/approvals/approval-position-resolver";
import { isElevatedUserRole } from "@/modules/platform/auth";
import { prisma } from "@/modules/platform/db/prisma";
import { loadTicketIdsPendingTransferToAgent } from "@/modules/requests/rfp-request-board";
import { hasSubKpiAssignedTo } from "@/modules/tasks/kpi-subkpis";
import type { Prisma } from "@prisma/client/primary";
import type { Session } from "next-auth";
import { cache } from "react";
import { getCompanyAccess } from "./company-access";
import { composeListWhere } from "./list-scope-core";
import { resolveListScopeSettings } from "./list-scope-settings";

/** Inspect only identity-bearing JSON keys; arbitrary text never grants involvement. */
export function jsonHasAgent(
  value: unknown,
  ids: ReadonlySet<string>,
): boolean {
  if (Array.isArray(value))
    return value.some((item) => jsonHasAgent(item, ids));
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(
    ([key, item]) =>
      (/agent_?ids?$/i.test(key) &&
        (typeof item === "string"
          ? ids.has(item)
          : Array.isArray(item) &&
            item.some((id) => typeof id === "string" && ids.has(id)))) ||
      (typeof item === "object" && jsonHasAgent(item, ids)),
  );
}

export const resolveListScopeContext = cache(
  async (session: Session, preference?: unknown) => {
    const [settings, access, sections, mergedId, ownAgents] = await Promise.all(
      [
        resolveListScopeSettings(session, preference),
        getCompanyAccess(session),
        listOrgChartSectionOptions(),
        resolveMergedSourceUserIdForSessionEmail(session.user.email),
        session.user.email
          ? prisma.agent.findMany({
              where: {
                email: {
                  equals: session.user.email.trim(),
                  mode: "insensitive",
                },
              },
              select: { id: true },
            })
          : Promise.resolve([]),
      ],
    );
    const companyIds = access.currentCompanyId
      ? [access.currentCompanyId]
      : access.global
        ? access.companies.map((company) => company.id)
        : [];
    const companySectionIds = sections
      .filter((section) =>
        companyIds.includes(
          orgChartSectionCompanyTeamId(sections, section.id) ?? "",
        ),
      )
      .map((section) => section.id);
    const memberships = await resolveOrgChartSectionIdsForMergedUser(mergedId);
    const teamSectionIds = memberships.filter((id) =>
      companySectionIds.includes(id),
    );
    const teamAgentIds = [
      ...new Set(
        (
          await Promise.all(
            teamSectionIds.map(resolveAgentIdsForOrgChartSection),
          )
        ).flat(),
      ),
    ];
    const teamEmails = (
      teamAgentIds.length
        ? await prisma.agent.findMany({
            where: { id: { in: teamAgentIds } },
            select: { email: true },
          })
        : []
    )
      .map((agent) => agent.email?.trim().toLowerCase())
      .filter((email): email is string => Boolean(email));
    const ownAgentIds = ownAgents.map((agent) => agent.id);
    return {
      ...settings,
      companyIds,
      companySectionIds,
      teamSectionIds,
      teamAgentIds,
      teamEmails,
      ownAgentIds,
      email: session.user.email?.trim().toLowerCase() ?? "",
      companyAccess: access,
    };
  },
);

export type ListScopeModule =
  "requests" | "tasks" | "task_items" | "projects" | "work_plans";
export function resolveListScopeWhere(args: {
  session: Session;
  module: "requests";
  preference?: unknown;
}): Promise<Prisma.TicketWhereInput>;
export function resolveListScopeWhere(args: {
  session: Session;
  module: "tasks";
  preference?: unknown;
}): Promise<Prisma.KpiMaintenanceWhereInput>;
export function resolveListScopeWhere(args: {
  session: Session;
  module: "projects";
  preference?: unknown;
}): Promise<Prisma.ProjectWhereInput>;
export function resolveListScopeWhere(args: {
  session: Session;
  module: "work_plans";
  preference?: unknown;
}): Promise<Prisma.TravelOrderWhereInput>;
export function resolveListScopeWhere(args: {
  session: Session;
  module: "task_items";
  preference?: unknown;
}): Promise<Prisma.TaskItemWhereInput>;
export async function resolveListScopeWhere({
  session,
  module,
  preference,
}: {
  session: Session;
  module: ListScopeModule;
  preference?: unknown;
}): Promise<
  | Prisma.TicketWhereInput
  | Prisma.KpiMaintenanceWhereInput
  | Prisma.ProjectWhereInput
  | Prisma.TravelOrderWhereInput
  | Prisma.TaskItemWhereInput
> {
  const ctx = await resolveListScopeContext(session, preference);
  const ids = new Set(ctx.ownAgentIds);
  if (
    !ctx.role ||
    !ctx.readableModules.includes(module === "task_items" ? "tasks" : module)
  )
    return { id: "__none__" };
  const email = ctx.email || "__none__";
  if (module === "task_items") {
    const company: Prisma.TaskItemWhereInput = {
      assignedAgent: { teamId: { in: ctx.companyIds } },
    };
    const involved: Prisma.TaskItemWhereInput = {
      OR: [
        { assignedAgentId: { in: ctx.ownAgentIds } },
        { createdBy: { equals: email, mode: "insensitive" } },
      ],
    };
    const team: Prisma.TaskItemWhereInput = {
      OR: [
        { assignedAgentId: { in: ctx.teamAgentIds } },
        { createdBy: { in: ctx.teamEmails, mode: "insensitive" } },
      ],
    };
    return composeListWhere(company, involved, team, ctx.effectiveListScope);
  }
  if (module === "requests") {
    const company: Prisma.TicketWhereInput = {
      OR: [
        { teamId: { in: ctx.companyIds } },
        { orgChartSectionId: { in: ctx.companySectionIds } },
        { requestorOrgChartSectionId: { in: ctx.companySectionIds } },
      ],
    };
    if (ctx.effectiveListScope === "company") return company;
    const rows = await prisma.ticket.findMany({
      where: company,
      select: {
        id: true,
        paymentApprovalMeta: true,
        itemRequisitionApprovalMeta: true,
        fundTransferApprovalMeta: true,
        jobOrderApprovalMeta: true,
        teamLeadApprovalMeta: true,
      },
    });
    const metaIds = rows
      .filter((row) =>
        [
          row.paymentApprovalMeta,
          row.itemRequisitionApprovalMeta,
          row.fundTransferApprovalMeta,
          row.jobOrderApprovalMeta,
          row.teamLeadApprovalMeta,
        ].some((meta) => jsonHasAgent(meta, ids)),
      )
      .map((row) => row.id);
    const transfers = (
      await Promise.all(
        ctx.ownAgentIds.map(loadTicketIdsPendingTransferToAgent),
      )
    ).flat();
    // Involved still includes the department inbox: requests sent *to* the
    // viewer's org-chart team(s) (e.g. AGC → FAMES), not only personal seats.
    // Without this, staff defaulted to "involved" never see unassigned inbound work.
    const involved: Prisma.TicketWhereInput = {
      OR: [
        { assignedAgentId: { in: ctx.ownAgentIds } },
        { requestorEmail: { equals: email, mode: "insensitive" } },
        { contactEmail: { equals: email, mode: "insensitive" } },
        { id: { in: [...new Set([...metaIds, ...transfers])] } },
        ...(ctx.teamSectionIds.length > 0
          ? [{ orgChartSectionId: { in: ctx.teamSectionIds } }]
          : []),
      ],
    };
    const teamParticipantIds = new Set(ctx.teamAgentIds);
    const teamMetaIds = rows
      .filter((row) =>
        [
          row.paymentApprovalMeta,
          row.itemRequisitionApprovalMeta,
          row.fundTransferApprovalMeta,
          row.jobOrderApprovalMeta,
          row.teamLeadApprovalMeta,
        ].some((meta) => jsonHasAgent(meta, teamParticipantIds)),
      )
      .map((row) => row.id);
    const team: Prisma.TicketWhereInput = {
      OR: [
        { assignedAgentId: { in: ctx.teamAgentIds } },
        { id: { in: teamMetaIds } },
        { orgChartSectionId: { in: ctx.teamSectionIds } },
        { requestorOrgChartSectionId: { in: ctx.teamSectionIds } },
      ],
    };
    return composeListWhere(company, involved, team, ctx.effectiveListScope);
  }
  if (module === "tasks") {
    const company: Prisma.KpiMaintenanceWhereInput = {
      OR: [
        { scopedCompanyTeamId: { in: ctx.companyIds } },
        {
          scopedCompanyTeamId: null,
          assignedAgent: { teamId: { in: ctx.companyIds } },
        },
      ],
    };
    if (ctx.effectiveListScope === "company") return company;
    const rows = await prisma.kpiMaintenance.findMany({
      where: company,
      select: {
        id: true,
        assignedAgentId: true,
        subKpis: true,
        verifierAgentId: true,
        createdBy: true,
        travelOrders: {
          select: {
            createdByAgentId: true,
            approvedByAgentId: true,
            approvedByAgentIds: true,
            approvalLevels: true,
            confirmationByAgentId: true,
            travelerAgentIds: true,
            workPlanMeta: true,
            driverAgentId: true,
          },
        },
      },
    });
    const { listPendingVerificationKpiIdsForOrgChartHead } =
      await import("@/modules/tasks/task-completion-verification-access");
    const pendingVerificationIds = new Set(
      (
        await Promise.all(
          ctx.ownAgentIds.map((id) =>
            listPendingVerificationKpiIdsForOrgChartHead({
              email: session.user.email,
              operatorAgentId: id,
              role: session.user.role,
            }),
          ),
        )
      ).flat(),
    );
    const involvedIds = rows
      .filter(
        (row) =>
          pendingVerificationIds.has(row.id) ||
          ids.has(row.assignedAgentId ?? "") ||
          ids.has(row.verifierAgentId ?? "") ||
          row.createdBy.trim().toLowerCase() === email ||
          ctx.ownAgentIds.some((id) => hasSubKpiAssignedTo(row.subKpis, id)) ||
          row.travelOrders.some((plan) => jsonHasAgent(plan, ids)),
      )
      .map((row) => row.id);
    const teamIds = rows
      .filter(
        (row) =>
          ctx.teamEmails.includes(row.createdBy.trim().toLowerCase()) ||
          row.travelOrders.some((plan) =>
            jsonHasAgent(plan, new Set(ctx.teamAgentIds)),
          ) ||
          ctx.teamAgentIds.includes(row.assignedAgentId ?? "") ||
          ctx.teamAgentIds.some((id) => hasSubKpiAssignedTo(row.subKpis, id)),
      )
      .map((row) => row.id);
    return composeListWhere(
      company,
      { id: { in: involvedIds } },
      { id: { in: teamIds } },
      ctx.effectiveListScope,
    );
  }
  if (module === "work_plans") {
    const company: Prisma.TravelOrderWhereInput = {
      OR: [
        { companyTeamId: { in: ctx.companyIds } },
        {
          companyTeamId: null,
          kpiMaintenance: { scopedCompanyTeamId: { in: ctx.companyIds } },
        },
      ],
    };
    // SuperAdmin / HighAdmin are not personal stakeholders. Prefer company (or
    // platform-wide when the switcher has no company) over empty "involved".
    if (isElevatedUserRole(session.user.role)) {
      return ctx.companyIds.length ? company : {};
    }
    if (ctx.effectiveListScope === "company") return company;
    const rows = await prisma.travelOrder.findMany({
      where: company,
      select: {
        id: true,
        createdBy: true,
        createdByAgentId: true,
        approvedByAgentId: true,
        approvedByAgentIds: true,
        approvalLevels: true,
        confirmationByAgentId: true,
        travelerAgentIds: true,
        workPlanMeta: true,
        driverAgentId: true,
      },
    });
    const ownIds = rows
      .filter(
        (row) =>
          row.createdBy.trim().toLowerCase() === email ||
          jsonHasAgent(row, ids),
      )
      .map((row) => row.id);
    const teamIds = rows
      .filter((row) => jsonHasAgent(row, new Set(ctx.teamAgentIds)))
      .map((row) => row.id);
    return composeListWhere(
      company,
      { id: { in: ownIds } },
      { id: { in: teamIds } },
      ctx.effectiveListScope,
    );
  }
  const projectInvolvement = (
    agentIds: string[],
  ): Prisma.ProjectWhereInput => ({
    OR: [
      { leadAgentId: { in: agentIds } },
      { phases: { some: { assignedAgentId: { in: agentIds } } } },
      {
        phases: {
          some: {
            items: {
              some: {
                OR: [
                  { assignedAgentId: { in: agentIds } },
                  { assignees: { some: { agentId: { in: agentIds } } } },
                ],
              },
            },
          },
        },
      },
    ],
  });
  const company: Prisma.ProjectWhereInput = {
    OR: [
      { scopedCompanyTeamId: { in: ctx.companyIds } },
      {
        scopedCompanyTeamId: null,
        leadAgent: { teamId: { in: ctx.companyIds } },
      },
    ],
  };
  const involved: Prisma.ProjectWhereInput = {
    OR: [
      projectInvolvement(ctx.ownAgentIds),
      { createdBy: { equals: email, mode: "insensitive" } },
    ],
  };
  return composeListWhere(
    company,
    involved,
    {
      OR: [
        projectInvolvement(ctx.teamAgentIds),
        { createdBy: { in: ctx.teamEmails, mode: "insensitive" } },
      ],
    },
    ctx.effectiveListScope,
  );
}
