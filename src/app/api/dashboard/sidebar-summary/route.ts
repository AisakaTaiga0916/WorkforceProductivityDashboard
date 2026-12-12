import { requireRole } from "@/lib/access";
import { countViewerPendingApprovals } from "@/lib/dashboard-home";
import { isAgentOnDutyFromMergedDb, loadOnDutySnapshot } from "@/lib/load-on-duty-snapshot";
import { findSessionAgentId } from "@/lib/session-agent";
import { withTtlCache } from "@/lib/ttl-cache";
import {
  formatDepartmentDesignationWithExecutiveTitle,
  resolveExecutiveTitle,
} from "@/modules/hierarchy/org-chart-executive-titles";
import { resolveMergedSourceUserIdForSessionEmail } from "@/modules/platform/approvals/approval-position-resolver";
import { isElevatedUserRole } from "@/modules/platform/auth";
import { prisma } from "@/modules/platform/db/prisma";
import { getCompanyAccess } from "@/modules/platform/scope/company-access";
import { resolveListScopeWhere } from "@/modules/platform/scope/list-scope";
import { resolveListScopeSettings } from "@/modules/platform/scope/list-scope-settings";
import {
  resolveViewerDepartmentScopeLabel,
  roleShowsDesignatedDepartmentLabel
} from "@/modules/platform/scope/org-chart-section-scope";
import { resolveViewerOnDutyCompanyFilter } from "@/modules/platform/scope/staff-company-scope";
import { isWorkforceViewVisible } from "@/modules/platform/settings/workforce-view-visibility";
import { getWorkforceViewVisibility } from "@/modules/platform/settings/workforce-view-visibility-db";
import { countTaskBoardLanes } from "@/modules/tasks/task-board-lane-counts";
import type { TicketStatus } from "@prisma/client/primary";
import type { Session } from "next-auth";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type SidebarSummary = {
  open: number;
  inProgress: number;
  /** FOR_CONFIRMATION + RESOLVED (awaiting requestor sign-off). */
  forConfirmation: number;
  tasksCurrent: number;
  tasksDone: number;
  tasksDelayed: number;
  onDutyCount: number;
  onDutyPreview: Array<{ id: string; name: string; companyName: string }>;
  /** Personnel only: whether this user is clocked in today. */
  selfOnDuty: boolean | null;
  /** Mirrors SuperAdmin Workforce → Activity visibility (On Duty widget). */
  showActivity: boolean;
  /** Staff-designated / effective company label for the sidebar. */
  companyDesignation: string | null;
  /** Org-chart department scope label for the sidebar. */
  departmentDesignation: string | null;
  /** Dashboard badge: items waiting on the viewer's approval. */
  pendingApprovals: number;
};

async function resolveDesignations(input: {
  role: string;
  email: string | null | undefined;
  currentCompanyName: string | null;
}): Promise<{ companyDesignation: string | null; departmentDesignation: string | null }> {
  if (isElevatedUserRole(input.role)) {
    return {
      companyDesignation: input.currentCompanyName ?? "All companies",
      departmentDesignation: "All teams",
    };
  }

  const email = (input.email ?? "").trim();
  const [departmentScopeLabel, mergedId] = await Promise.all([
    roleShowsDesignatedDepartmentLabel(input.role)
      ? resolveViewerDepartmentScopeLabel(email)
      : Promise.resolve(null),
    resolveMergedSourceUserIdForSessionEmail(email),
  ]);

  const companyDesignation = input.currentCompanyName;

  let personName: string | null = null;
  if (mergedId) {
    const node = await prisma.orgChartNode.findFirst({
      where: { mergedSourceUserId: mergedId },
      select: { personName: true },
    });
    personName = node?.personName ?? null;
  }
  if (!personName && email) {
    const portal = await prisma.portalAccount.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { name: true },
    });
    personName = portal?.name ?? null;
  }

  const executiveTitle = resolveExecutiveTitle({
    mergedSourceUserId: mergedId,
    personName,
  });
  const departmentDesignation = formatDepartmentDesignationWithExecutiveTitle(
    executiveTitle,
    departmentScopeLabel,
  );

  return { companyDesignation, departmentDesignation };
}

async function buildSidebarSummary(input: {
  role: string;
  email: string | null | undefined;
  name: string | null | undefined;
  showActivity: boolean;
  currentCompanyId: string | null;
  currentCompanyName: string | null;
  onDutyCompanyFilter: string | null;
}): Promise<Omit<SidebarSummary, "showActivity" | "pendingApprovals">> {
  const isPersonnel = input.role === "Personnel";
  const usesSectionBoardScope =
    input.role === "Admin" || input.role === "HighAdmin" || input.role === "Personnel";
  const sessionAgent = usesSectionBoardScope
    ? await findSessionAgentId({ email: input.email, name: input.name })
    : null;

  const designationsPromise = resolveDesignations({
    role: input.role,
    email: input.email,
    currentCompanyName: input.currentCompanyName,
  });

  const ticketScope = await resolveListScopeWhere({ session: { user: { role: input.role, email: input.email, name: input.name }, expires: "" } as Session, module: "requests" });

  const countStatus = (status: TicketStatus) =>
    prisma.ticket.count({ where: { status, ...ticketScope } });

  const countForConfirmation = () =>
    prisma.ticket.count({
      where: { status: { in: ["FOR_CONFIRMATION", "RESOLVED"] }, ...ticketScope },
    });

  if (isPersonnel) {
    const [open, inProgress, forConfirmation, selfOnDuty, taskLanes, designations] =
      await Promise.all([
        countStatus("OPEN"),
        countStatus("IN_PROGRESS"),
        countForConfirmation(),
        input.showActivity && sessionAgent?.id
          ? isAgentOnDutyFromMergedDb(sessionAgent.id)
          : Promise.resolve(false),
        countTaskBoardLanes({
          role: input.role,
          email: input.email,
          name: input.name,
          companyTeamId: input.currentCompanyId,
        }),
        designationsPromise,
      ]);
    return {
      open,
      inProgress,
      forConfirmation,
      tasksCurrent: taskLanes.current,
      tasksDone: taskLanes.done,
      tasksDelayed: taskLanes.delayed,
      onDutyCount: selfOnDuty ? 1 : 0,
      onDutyPreview: [],
      selfOnDuty: input.showActivity ? selfOnDuty : null,
      ...designations,
    };
  }

  const onDutyCompanyFilter = input.onDutyCompanyFilter ?? input.currentCompanyName;

  const [open, inProgress, forConfirmation, onDuty, taskLanes, designations] = await Promise.all([
    countStatus("OPEN"),
    countStatus("IN_PROGRESS"),
    countForConfirmation(),
    input.showActivity
      ? loadOnDutySnapshot({
          page: 1,
          pageSize: 4,
          onDutyOnly: true,
          ...(onDutyCompanyFilter ? { companyFilter: onDutyCompanyFilter } : {}),
        })
      : Promise.resolve({
          onDutyCount: 0,
          agents: [] as Array<{ id: string; name: string; companyName: string }>,
        }),
    countTaskBoardLanes({
      role: input.role,
      email: input.email,
      name: input.name,
      companyTeamId: input.currentCompanyId,
    }),
    designationsPromise,
  ]);

  return {
    open,
    inProgress,
    forConfirmation,
    tasksCurrent: taskLanes.current,
    tasksDone: taskLanes.done,
    tasksDelayed: taskLanes.delayed,
    onDutyCount: onDuty.onDutyCount,
    onDutyPreview: onDuty.agents.slice(0, 4).map((a) => ({
      id: a.id,
      name: a.name,
      companyName: a.companyName,
    })),
    selfOnDuty: null,
    ...designations,
  };
}

export async function GET() {
  const { session, unauthorized } = await requireRole(["SuperAdmin", "HighAdmin", "Admin", "Personnel"]);
  if (unauthorized || !session?.user) return unauthorized!;

  const role = session.user.role ?? "Personnel";
  const email = session.user.email ?? "";
  const visibility = await getWorkforceViewVisibility();
  const showActivity = isWorkforceViewVisible(visibility, "activity");
  const [access, onDutyCompanyFilter] = await Promise.all([
    getCompanyAccess(session),
    resolveViewerOnDutyCompanyFilter(session),
  ]);
  const currentCompanyId = access.currentCompanyId;
  const currentCompanyName =
    access.companies.find((c) => c.id === currentCompanyId)?.name ?? null;
  const scopes = await resolveListScopeSettings(session);
  const cacheKey = `sidebar-summary:${scopes.role?.id}:${scopes.allowedListScopes.join(",")}:${scopes.readableModules.join(",")}:${scopes.effectiveListScope}:${role}:${email.toLowerCase()}:company=${currentCompanyId ?? "all"}:activity=${showActivity ? "1" : "0"}`;

  const result = await withTtlCache(cacheKey, 30_000, async () => {
    const [summary, pendingApprovals] = await Promise.all([
      buildSidebarSummary({
        role,
        email: session.user.email,
        name: session.user.name,
        showActivity,
        currentCompanyId,
        currentCompanyName,
        onDutyCompanyFilter,
      }),
      countViewerPendingApprovals(session).catch(() => 0),
    ]);
    return { ...summary, pendingApprovals };
  });

  return NextResponse.json(
    { ...result, showActivity },
    {
      headers: { "cache-control": "private, no-store" },
    },
  );
}
