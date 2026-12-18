/**
 * Requests waiting on the viewer's approval seat.
 * Those belong on Dashboard → Needs your action, not Assigned to me.
 */

import type { Prisma, TicketStatus } from "@prisma/client/primary";
import { prisma } from "@/modules/platform/db/prisma";
import { OPEN_PIPELINE_STATUSES } from "@/modules/requests/active-request-statuses";
import {
  expandAgentIdsForSameEmail,
  loadJobOrderTicketIdsVisibleToAgent,
} from "@/modules/requests/job-order-workers-server";
import { hasJobOrderJobOutputUploaded } from "@/modules/requests/job-order-attachments";
import {
  currentJobOrderStepBoardAssigneeId,
  isJobOrderAssistanceMember,
  isJobOrderCurrentStepLastApprover,
  isJobOrderExecutionWorkspaceOpen,
  isJobOrderJobDone,
  isJobOrderWorkerAgent,
  jobOrderProceduralStatusLabel,
  parseJobOrderApprovalMeta,
} from "@/modules/requests/job-order-approval";
import {
  currentFundTransferStepBoardAssigneeId,
  fundTransferProceduralStatusLabel,
  parseFundTransferApprovalMeta,
} from "@/modules/requests/fund-transfer-approval";
import {
  isItemRequisitionAwaitingCanvass,
  itemRequisitionAssigneeIdForStep,
  itemRequisitionProceduralStatusLabel,
  parseItemRequisitionApprovalMeta,
} from "@/modules/requests/item-requisition-approval";
import {
  currentPaymentStepBoardAssigneeId,
  parsePaymentApprovalMeta,
  paymentProceduralStatusLabel,
} from "@/modules/requests/request-for-payment-approval";
import { requestTypeAcronym } from "@/modules/requests/request-types";
import { parseIntakeScreenshotMeta } from "@/modules/requests/ticket-intake-screenshots-meta";

const APPROVAL_REQUEST_STATUSES: TicketStatus[] = [...OPEN_PIPELINE_STATUSES, "ESCALATED"];

const APPROVAL_REQUEST_TYPES = [
  "REQUEST_FOR_PAYMENT",
  "ITEM_REQUISITION_SLIP",
  "FUND_TRANSFER_REQUEST",
  "JOB_ORDER",
] as const;

export type RequestApprovalAttention = {
  status: string;
  badge: string;
};

/** True when this request's current procedural seat is one of `agentIds`. */
export function requestApprovalAttentionForAgents(input: {
  requestType: string | null | undefined;
  paymentApprovalMeta?: unknown;
  itemRequisitionApprovalMeta?: unknown;
  fundTransferApprovalMeta?: unknown;
  jobOrderApprovalMeta?: unknown;
  intakeScreenshotMeta?: unknown;
  agentIds: ReadonlySet<string>;
}): RequestApprovalAttention | null {
  const type = input.requestType ?? "";
  const holdsSeat = (agentId: string | null | undefined) => {
    const id = agentId?.trim() || "";
    return Boolean(id && input.agentIds.has(id));
  };

  if (type === "REQUEST_FOR_PAYMENT") {
    const meta = parsePaymentApprovalMeta(input.paymentApprovalMeta);
    if (!meta || !holdsSeat(currentPaymentStepBoardAssigneeId(meta))) return null;
    return {
      status: paymentProceduralStatusLabel(meta.proceduralStep) ?? "Awaiting approval",
      badge: requestTypeAcronym(type),
    };
  }

  if (type === "ITEM_REQUISITION_SLIP") {
    const meta = parseItemRequisitionApprovalMeta(input.itemRequisitionApprovalMeta);
    const step = meta?.proceduralStep;
    // Canvassing is operational work, not an approval seat.
    if (!meta || !step || step === "DONE" || isItemRequisitionAwaitingCanvass(meta)) {
      return null;
    }
    if (!holdsSeat(itemRequisitionAssigneeIdForStep(meta, step))) return null;
    return {
      status: itemRequisitionProceduralStatusLabel(step, meta) ?? "Awaiting approval",
      badge: requestTypeAcronym(type),
    };
  }

  if (type === "FUND_TRANSFER_REQUEST") {
    const meta = parseFundTransferApprovalMeta(input.fundTransferApprovalMeta);
    if (!meta || !holdsSeat(currentFundTransferStepBoardAssigneeId(meta))) return null;
    return {
      status: fundTransferProceduralStatusLabel(meta.proceduralStep) ?? "Awaiting approval",
      badge: requestTypeAcronym(type),
    };
  }

  if (type === "JOB_ORDER") {
    const meta = parseJobOrderApprovalMeta(input.jobOrderApprovalMeta);
    if (!meta || !holdsSeat(currentJobOrderStepBoardAssigneeId(meta))) return null;
    // Last seat stays with the execution team until Job Output is uploaded.
    if (
      isJobOrderExecutionWorkspaceOpen(meta) &&
      isJobOrderCurrentStepLastApprover(meta) &&
      !hasJobOrderJobOutputUploaded(parseIntakeScreenshotMeta(input.intakeScreenshotMeta))
    ) {
      return null;
    }
    return {
      status:
        jobOrderProceduralStatusLabel(
          meta.proceduralStep,
          meta,
          hasJobOrderJobOutputUploaded(parseIntakeScreenshotMeta(input.intakeScreenshotMeta)),
        ) ?? "Awaiting approval",
      badge: requestTypeAcronym(type),
    };
  }

  return null;
}

export type AssignedWorkRole = "assignee" | "canvasser" | "execution";

function holdsAgent(
  agentId: string | null | undefined,
  agentIds: ReadonlySet<string>,
): boolean {
  const id = agentId?.trim() || "";
  return Boolean(id && agentIds.has(id));
}

/**
 * Work sitting with this person: board assignee (when they are not the current
 * approver), the IRS canvasser, or the Job Order execution team.
 */
export function assignedWorkRoleForAgents(input: {
  requestType: string | null | undefined;
  assignedAgentId?: string | null;
  paymentApprovalMeta?: unknown;
  itemRequisitionApprovalMeta?: unknown;
  fundTransferApprovalMeta?: unknown;
  jobOrderApprovalMeta?: unknown;
  intakeScreenshotMeta?: unknown;
  agentIds: ReadonlySet<string>;
}): AssignedWorkRole | null {
  const type = input.requestType ?? "";
  if (type === "ITEM_REQUISITION_SLIP") {
    const meta = parseItemRequisitionApprovalMeta(input.itemRequisitionApprovalMeta);
    if (
      meta &&
      isItemRequisitionAwaitingCanvass(meta) &&
      holdsAgent(meta.canvassedByAgentId, input.agentIds)
    ) {
      return "canvasser";
    }
  }

  if (type === "JOB_ORDER") {
    const meta = parseJobOrderApprovalMeta(input.jobOrderApprovalMeta);
    const outputUploaded = hasJobOrderJobOutputUploaded(
      parseIntakeScreenshotMeta(input.intakeScreenshotMeta),
    );
    if (
      meta &&
      isJobOrderExecutionWorkspaceOpen(meta) &&
      !isJobOrderJobDone(meta) &&
      !outputUploaded
    ) {
      const onTeam = [...input.agentIds].some(
        (id) =>
          isJobOrderWorkerAgent(id, meta) ||
          isJobOrderAssistanceMember(id, meta) ||
          (meta.pendingExecutionAssigneeAgentId?.trim() || "") === id,
      );
      // While Job Output is still outstanding, the board assignee is the
      // execution lead — even if they will also be the last approver later.
      const executionAssignee =
        Boolean(meta.executionAssignedAt) &&
        holdsAgent(input.assignedAgentId, input.agentIds);
      if (onTeam || executionAssignee) return "execution";
    }
  }

  if (!holdsAgent(input.assignedAgentId, input.agentIds)) return null;
  if (
    requestApprovalAttentionForAgents({
      requestType: input.requestType,
      paymentApprovalMeta: input.paymentApprovalMeta,
      itemRequisitionApprovalMeta: input.itemRequisitionApprovalMeta,
      fundTransferApprovalMeta: input.fundTransferApprovalMeta,
      jobOrderApprovalMeta: input.jobOrderApprovalMeta,
      intakeScreenshotMeta: input.intakeScreenshotMeta,
      agentIds: input.agentIds,
    })
  ) {
    return null;
  }
  return "assignee";
}

export type PendingRequestApprovalRow = {
  id: string;
  ticketNumber: string;
  title: string;
  status: string;
  badge: string;
  updatedAt: Date;
};

/** Active requests whose current approval seat is this agent. */
export async function listPendingRequestApprovalsForAgent(
  agentId: string | null | undefined,
): Promise<PendingRequestApprovalRow[]> {
  const seed = agentId?.trim();
  if (!seed) return [];
  const agentIds = new Set(await expandAgentIdsForSameEmail(seed));
  if (agentIds.size === 0) return [];

  const rows = await prisma.ticket.findMany({
    where: {
      status: { in: APPROVAL_REQUEST_STATUSES },
      requestType: { in: [...APPROVAL_REQUEST_TYPES] },
      assignedAgentId: { in: [...agentIds] },
    },
    select: {
      id: true,
      ticketNumber: true,
      title: true,
      requestType: true,
      updatedAt: true,
      paymentApprovalMeta: true,
      itemRequisitionApprovalMeta: true,
      fundTransferApprovalMeta: true,
      jobOrderApprovalMeta: true,
      intakeScreenshotMeta: true,
    },
    orderBy: { updatedAt: "desc" },
  });

  const out: PendingRequestApprovalRow[] = [];
  for (const row of rows) {
    const attention = requestApprovalAttentionForAgents({
      requestType: row.requestType,
      paymentApprovalMeta: row.paymentApprovalMeta,
      itemRequisitionApprovalMeta: row.itemRequisitionApprovalMeta,
      fundTransferApprovalMeta: row.fundTransferApprovalMeta,
      jobOrderApprovalMeta: row.jobOrderApprovalMeta,
      intakeScreenshotMeta: row.intakeScreenshotMeta,
      agentIds,
    });
    if (!attention) continue;
    out.push({
      id: row.id,
      ticketNumber: row.ticketNumber,
      title: row.title?.trim() || row.ticketNumber,
      status: attention.status,
      badge: attention.badge,
      updatedAt: row.updatedAt,
    });
  }
  return out;
}

const ASSIGNED_WORK_SELECT = {
  id: true,
  ticketNumber: true,
  title: true,
  status: true,
  priority: true,
  requestType: true,
  description: true,
  updatedAt: true,
  createdAt: true,
  resolvedAt: true,
  contactName: true,
  boardLaneEnteredAt: true,
  resolutionDueAt: true,
  firstResponseAt: true,
  firstResponseDueAt: true,
  assignedAgentId: true,
  paymentApprovalMeta: true,
  itemRequisitionApprovalMeta: true,
  fundTransferApprovalMeta: true,
  jobOrderApprovalMeta: true,
  intakeScreenshotMeta: true,
} satisfies Prisma.TicketSelect;

/** Active requests this agent is doing: assignee, canvasser, or execution team. */
export async function listAssignedWorkTicketsForAgent(
  agentId: string | null | undefined,
  scope: Prisma.TicketWhereInput,
) {
  const seed = agentId?.trim();
  if (!seed) return [];
  const agentIds = new Set(await expandAgentIdsForSameEmail(seed));
  if (agentIds.size === 0) return [];
  const ids = [...agentIds];
  const executionTicketIds = await loadJobOrderTicketIdsVisibleToAgent(seed);

  const rows = await prisma.ticket.findMany({
    where: {
      AND: [
        scope,
        { status: { in: APPROVAL_REQUEST_STATUSES } },
        {
          OR: [
            { assignedAgentId: { in: ids } },
            ...(executionTicketIds.length > 0 ? [{ id: { in: executionTicketIds } }] : []),
            ...ids.map((id) => ({
              requestType: "ITEM_REQUISITION_SLIP" as const,
              itemRequisitionApprovalMeta: {
                path: ["canvassedByAgentId"],
                equals: id,
              },
            })),
          ],
        },
      ],
    },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: ASSIGNED_WORK_SELECT,
  });

  return rows.filter((row) =>
    assignedWorkRoleForAgents({
      requestType: row.requestType,
      assignedAgentId: row.assignedAgentId,
      paymentApprovalMeta: row.paymentApprovalMeta,
      itemRequisitionApprovalMeta: row.itemRequisitionApprovalMeta,
      fundTransferApprovalMeta: row.fundTransferApprovalMeta,
      jobOrderApprovalMeta: row.jobOrderApprovalMeta,
      intakeScreenshotMeta: row.intakeScreenshotMeta,
      agentIds,
    }),
  );
}
