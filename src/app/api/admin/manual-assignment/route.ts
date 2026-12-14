import { isElevatedUserRole } from "@/modules/platform/auth";
import { permissionDenied } from "@/modules/platform/rbac/permissions";
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client/primary";
import { requireSession } from "@/lib/access";
import { prisma } from "@/modules/platform/db/prisma";
import { isStaffPortalRole } from "@/lib/staff-role";
import { loadTeamLeadApprovalMeta } from "@/modules/requests/team-lead-approval-db";
import { isTeamLeadApprovalPending } from "@/modules/requests/team-lead-approval";
import {
  applyPaymentApprovalAssignees,
  assigneeFieldForStep,
  canAssignPaymentApprover,
  PAYMENT_APPROVAL_STEP_LABELS,
  paymentProceduralStatusLabel,
} from "@/modules/requests/request-for-payment-approval";
import { initPaymentApprovalMetaIfNeeded } from "@/modules/requests/payment-approval-db";
import {
  applyItemRequisitionApprovalAssignees,
  itemRequisitionProceduralStatusLabel,
  isItemRequisitionAwaitingCanvass,
  type ItemRequisitionApprovalMeta,
} from "@/modules/requests/item-requisition-approval";
import {
  initItemRequisitionApprovalMetaIfNeeded,
} from "@/modules/requests/item-requisition-approval-db";
import {
  applyFundTransferApprovalAssignees,
  fundTransferAssigneeFieldForStep,
  FUND_TRANSFER_APPROVAL_STEP_LABELS,
  fundTransferProceduralStatusLabel,
} from "@/modules/requests/fund-transfer-approval";
import { initFundTransferApprovalMetaIfNeeded } from "@/modules/requests/fund-transfer-approval-db";
import {
  applyJobOrderApprovalAssignees,
  jobOrderAssigneeFieldForStep,
  JOB_ORDER_APPROVAL_STEP_LABELS,
  jobOrderProceduralStatusLabel,
  markJobOrderExecutionAssigned,
} from "@/modules/requests/job-order-approval";
import { initJobOrderApprovalMetaIfNeeded } from "@/modules/requests/job-order-approval-db";
import {
  resolveViewerRequestSectionScope,
  roleUsesCompanyDepartmentTaskAssignScope,
} from "@/modules/platform/scope/org-chart-section-scope";
import {
  resolveAgentCompanyIds,
  resolveStaffCompanyTeamId,
} from "@/modules/platform/scope/staff-company-scope";
import { resolveViewerCompanyId } from "@/modules/platform/scope/company-access";

type AssignBody = {
  ticketId?: string;
  agentId?: string;
  portalAccountId?: string;
};

/** Agent roster company for a new agent row: the person's default company, else the viewer's. */
async function getDefaultTeamId(email: string, viewerCompanyId: string | null) {
  return (await resolveStaffCompanyTeamId(email)) ?? viewerCompanyId;
}

export async function POST(req: Request) {
  const session = await requireSession();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const isSuperAdmin = isElevatedUserRole(session.user.role);
  const isJwtAdmin = session.user.role === "Admin";

  if (!(isSuperAdmin || isJwtAdmin)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const denied = await permissionDenied(session, "requests.assign");
  if (denied) return denied;

  try {
    const body = (await req.json()) as AssignBody;
    const ticketId = body.ticketId?.trim();
    const agentId = body.agentId?.trim();
    const portalAccountId = body.portalAccountId?.trim();
    if (!ticketId || (!portalAccountId && !agentId)) {
      return NextResponse.json({ error: "ticketId and (agentId or portalAccountId) are required." }, { status: 400 });
    }

    const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });

    if (!ticket) return NextResponse.json({ error: "Ticket not found." }, { status: 404 });

    const requestTypeRows = await prisma.$queryRaw<Array<{ request_type: string | null }>>`
      SELECT request_type FROM tickets WHERE id = ${ticketId} LIMIT 1
    `;
    const requestType = (requestTypeRows[0]?.request_type ?? "").trim();
    let requisitionCanvassMeta: ItemRequisitionApprovalMeta | null = null;
    if (requestType === "ITEM_REQUISITION_SLIP") {
      requisitionCanvassMeta = await initItemRequisitionApprovalMetaIfNeeded(ticketId);
      if (!isItemRequisitionAwaitingCanvass(requisitionCanvassMeta) || !["OPEN", "IN_PROGRESS", "PENDING_INFO", "ESCALATED"].includes(ticket.status)) {
        return NextResponse.json(
          { error: "Assign a canvasser only after the first approval and before canvass work is complete." },
          { status: 409 },
        );
      }
    }
    if (
      requestType === "ISSUE_CONCERN_TICKET" &&
      isTeamLeadApprovalPending(await loadTeamLeadApprovalMeta(ticketId))
    ) {
      return NextResponse.json(
        { error: "This General Ticket cannot be reassigned before the requestor's team lead approves it." },
        { status: 409 },
      );
    }

    const companyDeptLock =
      roleUsesCompanyDepartmentTaskAssignScope(session.user.role) && !isSuperAdmin;
    const viewerCompanyId = await resolveViewerCompanyId(session);
    const adminCompanyId = companyDeptLock ? viewerCompanyId : null;
    let sectionScope: Awaited<ReturnType<typeof resolveViewerRequestSectionScope>> | null =
      null;
    if (companyDeptLock) {
      if (!adminCompanyId) {
        return NextResponse.json(
          { error: "You can only assign tickets in your designated company." },
          { status: 403 },
        );
      }
      sectionScope = await resolveViewerRequestSectionScope(session.user.email);
      const ticketSectionId = (ticket.orgChartSectionId ?? "").trim();
      const inDepartment =
        Boolean(ticketSectionId) && sectionScope.sectionIds.includes(ticketSectionId);
      // Align with Assign Requests list: department membership is the primary gate.
      // Ticket.teamId can differ from the Admin's designated company when the same
      // org-chart department receives work for another company (e.g. NEO on ALI while
      // the Admin's designated company is AGC).
      // Company-only send-to (no department) is allowed when teamId matches designated company.
      const companyOnlyInScope =
        !ticketSectionId && ticket.teamId === adminCompanyId;
      if (sectionScope.sectionIds.length > 0) {
        if (!inDepartment && !companyOnlyInScope) {
          return NextResponse.json(
            {
              error:
                "You can only assign tickets in your designated org-chart department.",
            },
            { status: 403 },
          );
        }
      } else {
        return NextResponse.json(
          { error: "Your account has no receiving-team scope for this request." },
          { status: 403 },
        );
      }
    }
    let agent = null as null | { id: string; name: string; email: string; teamId: string };
    if (agentId) {
      const direct = await prisma.agent.findUnique({
        where: { id: agentId },
        select: {
          id: true,
          name: true,
          email: true,
          teamId: true,
          team: { select: { name: true } },
        },
      });
      if (!direct) return NextResponse.json({ error: "Personnel not found." }, { status: 404 });
      const targetPortal = await prisma.portalAccount.findFirst({
        where: { email: { equals: direct.email, mode: "insensitive" } },
        select: { role: true },
      });
      if (!isStaffPortalRole(targetPortal?.role)) {
        return NextResponse.json({ error: "You can assign only to staff agents." }, { status: 403 });
      }
      agent = direct;
    } else {
      const account = await prisma.portalAccount.findUnique({
        where: { id: portalAccountId! },
        select: { id: true, name: true, email: true, role: true },
      });
      if (!account) return NextResponse.json({ error: "Personnel account not found." }, { status: 404 });
      if (!isStaffPortalRole(account.role)) {
        return NextResponse.json({ error: "Account must use a staff role." }, { status: 400 });
      }

      const defaultTeamId = await getDefaultTeamId(account.email, viewerCompanyId);
      if (!defaultTeamId) {
        return NextResponse.json(
          { error: "Give this person company access in User Management before assigning." },
          { status: 400 },
        );
      }

      const existing = await prisma.agent.findUnique({ where: { email: account.email } });
      agent =
        existing ??
        (await prisma.agent.create({
          data: {
            name: account.name,
            email: account.email,
            teamId: defaultTeamId,
          },
        }));
    }

    if (companyDeptLock) {
      const agentCompanyIds = await resolveAgentCompanyIds(agent.id);
      const inDepartmentRoster = Boolean(
        sectionScope?.agentIds.includes(agent.id),
      );
      // Allow company members or the org-chart team roster (list page merges both).
      if (
        !adminCompanyId ||
        (!agentCompanyIds.includes(adminCompanyId) && !inDepartmentRoster)
      ) {
        return NextResponse.json(
          { error: "You can only assign to personnel in your current company." },
          { status: 403 },
        );
      }
    }

    const nextRequisitionMeta = requisitionCanvassMeta
      ? applyItemRequisitionApprovalAssignees(requisitionCanvassMeta, {
          canvassedByAgentId: agent.id,
        })
      : null;

    // Validate procedural uniqueness / prepare meta BEFORE any ticket write so a
    // rejected assignment leaves the ticket unchanged.
    type PendingMetaWrite =
      | { kind: "payment"; json: string; activitySummary: string; activityDetail: string }
      | { kind: "fund"; json: string; activitySummary: string; activityDetail: string }
      | { kind: "job"; json: string; activitySummary: string; activityDetail: string; forceInProgress: boolean }
      | { kind: "requisition"; activitySummary: string; activityDetail: string };

    const pendingMetaWrites: PendingMetaWrite[] = [];
    const assigneeLabel = agent.name;

    if (requestType === "REQUEST_FOR_PAYMENT") {
      const meta = await initPaymentApprovalMetaIfNeeded(ticketId);
      if (meta.proceduralStep !== "DONE") {
        const uniqueness = canAssignPaymentApprover({
          meta,
          agentId: agent.id,
          forStep: meta.proceduralStep,
        });
        if (!uniqueness.ok) {
          return NextResponse.json({ error: uniqueness.error }, { status: 400 });
        }
        const field = assigneeFieldForStep(meta.proceduralStep);
        const nextMeta = applyPaymentApprovalAssignees(meta, { [field]: agent.id });
        const pending = paymentProceduralStatusLabel(nextMeta.proceduralStep);
        pendingMetaWrites.push({
          kind: "payment",
          json: JSON.stringify(nextMeta),
          activitySummary: `Assigned for ${PAYMENT_APPROVAL_STEP_LABELS[meta.proceduralStep]}`,
          activityDetail: pending
            ? `${assigneeLabel} · ${pending}`
            : assigneeLabel,
        });
      }
    } else if (requestType === "ITEM_REQUISITION_SLIP" && nextRequisitionMeta) {
      const pending = itemRequisitionProceduralStatusLabel(
        nextRequisitionMeta.proceduralStep,
        nextRequisitionMeta,
      );
      pendingMetaWrites.push({
        kind: "requisition",
        activitySummary: "Assigned as Canvassed By",
        activityDetail: pending
          ? `${assigneeLabel} · ${pending}`
          : assigneeLabel,
      });
    } else if (requestType === "FUND_TRANSFER_REQUEST") {
      const meta = await initFundTransferApprovalMetaIfNeeded(ticketId);
      if (meta.proceduralStep !== "DONE") {
        const field = fundTransferAssigneeFieldForStep(meta.proceduralStep);
        const nextMeta = applyFundTransferApprovalAssignees(meta, {
          [field]: agent.id,
        });
        const pending = fundTransferProceduralStatusLabel(nextMeta.proceduralStep);
        pendingMetaWrites.push({
          kind: "fund",
          json: JSON.stringify(nextMeta),
          activitySummary: `Assigned for ${FUND_TRANSFER_APPROVAL_STEP_LABELS[meta.proceduralStep]}`,
          activityDetail: pending
            ? `${assigneeLabel} · ${pending}`
            : assigneeLabel,
        });
      }
    } else if (requestType === "JOB_ORDER") {
      const meta = await initJobOrderApprovalMetaIfNeeded(ticketId);
      if (meta.proceduralStep !== "DONE") {
        const field = jobOrderAssigneeFieldForStep(meta.proceduralStep);
        const nextMeta = applyJobOrderApprovalAssignees(meta, {
          [field]: agent.id,
        });
        const pending = jobOrderProceduralStatusLabel(nextMeta.proceduralStep);
        pendingMetaWrites.push({
          kind: "job",
          json: JSON.stringify(nextMeta),
          activitySummary: `Assigned for ${JOB_ORDER_APPROVAL_STEP_LABELS[meta.proceduralStep]}`,
          activityDetail: pending
            ? `${assigneeLabel} · ${pending}`
            : assigneeLabel,
          forceInProgress: false,
        });
      } else {
        const nextMeta = markJobOrderExecutionAssigned({
          ...meta,
          pendingExecutionAssigneeAgentId: null,
        });
        pendingMetaWrites.push({
          kind: "job",
          json: JSON.stringify(nextMeta),
          activitySummary: "Job order execution assignee set",
          activityDetail: `${assigneeLabel} assigned for execution.`,
          forceInProgress:
            ticket.status === "FOR_CONFIRMATION" ||
            ticket.status === "OPEN" ||
            ticket.status === "PENDING_INFO",
        });
      }
    }

    const forceInProgressFromJob = pendingMetaWrites.some(
      (w) => w.kind === "job" && w.forceInProgress,
    );
    const nextStatus =
      ticket.status === "ESCALATED" || forceInProgressFromJob
        ? ("IN_PROGRESS" as const)
        : undefined;

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.ticket.update({
        where: { id: ticketId },
        data: {
          assignedAgentId: agent.id,
          ...(nextRequisitionMeta
            ? {
                itemRequisitionApprovalMeta: JSON.parse(
                  JSON.stringify(nextRequisitionMeta),
                ) as Prisma.InputJsonValue,
              }
            : {}),
          ...(nextStatus
            ? { status: nextStatus, ...(forceInProgressFromJob ? { resolvedAt: null } : {}) }
            : {}),
          ...(!ticket.firstResponseAt ? { firstResponseAt: new Date() } : {}),
        },
        include: {
          assignedAgent: true,
          team: true,
        },
      });

      if (!ticket.firstResponseAt) {
        await tx.ticketActivity.create({
          data: {
            ticketId,
            actor: "AGENT",
            summary: "First response recorded",
            detail: "SLA first-response clock stops from this point.",
          },
        });
      }

      await tx.ticketActivity.create({
        data: {
          ticketId,
          actor: "AGENT",
          summary: "Manual assignment",
          detail: `Assigned to ${row.assignedAgent?.name ?? agent.name}`,
        },
      });

      if (ticket.status === "ESCALATED") {
        await tx.ticketActivity.create({
          data: {
            ticketId,
            actor: "SYSTEM",
            summary: "Transfer approved",
            detail: `Reassigned from Transfer pending pool to ${row.assignedAgent?.name ?? agent.name}.`,
          },
        });
      }

      for (const write of pendingMetaWrites) {
        if (write.kind === "payment") {
          await tx.$executeRaw`
            UPDATE tickets
            SET payment_approval_meta = ${write.json}::jsonb
            WHERE id = ${ticketId}
          `;
        } else if (write.kind === "fund") {
          await tx.$executeRaw`
            UPDATE tickets
            SET fund_transfer_approval_meta = ${write.json}::jsonb
            WHERE id = ${ticketId}
          `;
        } else if (write.kind === "job") {
          await tx.$executeRaw`
            UPDATE tickets
            SET job_order_approval_meta = ${write.json}::jsonb
            WHERE id = ${ticketId}
          `;
        }
        await tx.ticketActivity.create({
          data: {
            ticketId,
            actor: "SYSTEM",
            summary: write.activitySummary,
            detail: write.activityDetail,
          },
        });
      }

      return row;
    });

    return NextResponse.json({
      ok: true,
      ticketId,
      assignedAgentId: updated.assignedAgentId,
      assignedAgentName: updated.assignedAgent?.name ?? agent.name,
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Could not assign ticket." }, { status: 500 });
  }
}
