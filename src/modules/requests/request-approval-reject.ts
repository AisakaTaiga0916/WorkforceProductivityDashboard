/**
 * Reject a request while it is in a procedural approval seat.
 * Same actor eligibility as completing the current step; remarks required.
 * Closes the ticket and records the reason on the activity trail.
 */

import type { Prisma } from "@prisma/client/primary";
import type { Session } from "next-auth";
import { NextResponse } from "next/server";
import { permissionDenied } from "@/modules/platform/rbac/permissions";
import { prisma } from "@/modules/platform/db/prisma";
import { ensureTicketRemarksColumn } from "@/lib/ensure-ticket-remarks-column";
import { logActivity } from "@/modules/requests/ticket-actions";
import { loadTicketRequestType } from "@/modules/requests/ticket-request-type";
import { initPaymentApprovalMetaIfNeeded } from "@/modules/requests/payment-approval-db";
import {
  canCompletePaymentApprovalStep,
  PAYMENT_APPROVAL_STEP_LABELS,
} from "@/modules/requests/request-for-payment-approval";
import { initItemRequisitionApprovalMetaIfNeeded } from "@/modules/requests/item-requisition-approval-db";
import {
  canCompleteItemRequisitionApprovalStep,
  ITEM_REQUISITION_APPROVAL_STEP_LABELS,
} from "@/modules/requests/item-requisition-approval";
import { initFundTransferApprovalMetaIfNeeded } from "@/modules/requests/fund-transfer-approval-db";
import {
  canCompleteFundTransferApprovalStep,
  FUND_TRANSFER_APPROVAL_STEP_LABELS,
} from "@/modules/requests/fund-transfer-approval";
import { initJobOrderApprovalMetaIfNeeded } from "@/modules/requests/job-order-approval-db";
import {
  canCompleteJobOrderApprovalStep,
  JOB_ORDER_APPROVAL_STEP_LABELS,
} from "@/modules/requests/job-order-approval";
import { isSessionAssigneeOfTicket } from "@/modules/requests/ticket-staff-access";

export type RequestApprovalRejectTicket = Prisma.TicketGetPayload<{
  include: {
    assignedAgent: { select: { id: true; name: true; email: true; teamId: true } };
  };
}>;

export async function handleRejectRequestApproval(args: {
  ticketId: string;
  ticket: RequestApprovalRejectTicket;
  session: Session;
  body: Record<string, unknown>;
  operatorAgentId: string | null;
  isAdminOrAgent: boolean;
}): Promise<
  | NextResponse
  | { ticket: Prisma.TicketGetPayload<{ include: { team: true; assignedAgent: true } }> }
> {
  const { ticketId: id, ticket, session, body, operatorAgentId, isAdminOrAgent } = args;

  if (!isAdminOrAgent) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (ticket.status === "CLOSED" || ticket.status === "RESOLVED") {
    return NextResponse.json(
      { error: "This request is already closed and cannot be rejected." },
      { status: 400 },
    );
  }

  const remarks =
    typeof body.remarks === "string"
      ? body.remarks.trim()
      : typeof body.note === "string"
        ? body.note.trim()
        : typeof body.rejectionReason === "string"
          ? body.rejectionReason.trim()
          : "";
  if (!remarks) {
    return NextResponse.json(
      { error: "Remarks are required to reject this approval." },
      { status: 400 },
    );
  }
  if (remarks.length > 2000) {
    return NextResponse.json(
      { error: "Remarks must be 2000 characters or fewer." },
      { status: 400 },
    );
  }

  const approveBlock = await permissionDenied(session, "requests.approve");
  if (approveBlock) return approveBlock;

  const requestType = await loadTicketRequestType(id);
  const actingAsAssignee = await isSessionAssigneeOfTicket({
    operatorId: operatorAgentId,
    sessionEmail: session.user.email,
    ticket,
  });
  const actorAgentId = actingAsAssignee ? ticket.assignedAgentId : operatorAgentId;

  let stepLabel = "Approval";
  if (requestType === "REQUEST_FOR_PAYMENT") {
    const meta = await initPaymentApprovalMetaIfNeeded(id);
    if (meta.proceduralStep === "DONE") {
      return NextResponse.json(
        { error: "All payment approval steps are already complete." },
        { status: 400 },
      );
    }
    const gate = canCompletePaymentApprovalStep({
      meta,
      actorAgentId,
      ticketAssignedAgentId: ticket.assignedAgentId,
    });
    if (!gate.ok) {
      return NextResponse.json({ error: gate.error }, { status: 403 });
    }
    stepLabel = PAYMENT_APPROVAL_STEP_LABELS[meta.proceduralStep];
  } else if (requestType === "ITEM_REQUISITION_SLIP") {
    const meta = await initItemRequisitionApprovalMetaIfNeeded(id);
    if (meta.proceduralStep === "DONE") {
      return NextResponse.json(
        { error: "All item requisition approval steps are already complete." },
        { status: 400 },
      );
    }
    const gate = canCompleteItemRequisitionApprovalStep({
      meta,
      actorAgentId,
      ticketAssignedAgentId: ticket.assignedAgentId,
    });
    if (!gate.ok) {
      return NextResponse.json({ error: gate.error }, { status: 403 });
    }
    stepLabel = ITEM_REQUISITION_APPROVAL_STEP_LABELS[meta.proceduralStep];
  } else if (requestType === "FUND_TRANSFER_REQUEST") {
    const meta = await initFundTransferApprovalMetaIfNeeded(id);
    if (meta.proceduralStep === "DONE") {
      return NextResponse.json(
        { error: "All fund transfer approval steps are already complete." },
        { status: 400 },
      );
    }
    const gate = canCompleteFundTransferApprovalStep({
      meta,
      actorAgentId,
      ticketAssignedAgentId: ticket.assignedAgentId,
    });
    if (!gate.ok) {
      return NextResponse.json({ error: gate.error }, { status: 403 });
    }
    stepLabel = FUND_TRANSFER_APPROVAL_STEP_LABELS[meta.proceduralStep];
  } else if (requestType === "JOB_ORDER") {
    const meta = await initJobOrderApprovalMetaIfNeeded(id);
    if (meta.proceduralStep === "DONE") {
      return NextResponse.json(
        { error: "All job order approval steps are already complete." },
        { status: 400 },
      );
    }
    // Reject does not require Job Done / Job Output — only the current seat owner.
    const gate = canCompleteJobOrderApprovalStep({
      meta,
      actorAgentId,
      ticketAssignedAgentId: ticket.assignedAgentId,
      hasJobOutput: true,
      hasJobDone: true,
    });
    if (!gate.ok) {
      return NextResponse.json({ error: gate.error }, { status: 403 });
    }
    stepLabel = JOB_ORDER_APPROVAL_STEP_LABELS[meta.proceduralStep];
  } else {
    return NextResponse.json(
      { error: "Reject applies only to Request for Payment, IRS, Fund Transfer, and Job Order approvals." },
      { status: 400 },
    );
  }

  await ensureTicketRemarksColumn();
  const updated = await prisma.ticket.update({
    where: { id },
    data: {
      status: "CLOSED",
      closedAt: new Date(),
      remarks,
    },
    include: { team: true, assignedAgent: true },
  });

  await logActivity(
    id,
    "AGENT",
    `Request rejected · ${stepLabel}`,
    remarks,
  );
  await logActivity(
    id,
    "SYSTEM",
    "Status → CLOSED",
    `Closed after ${stepLabel} rejection.`,
  );

  return { ticket: updated };
}
