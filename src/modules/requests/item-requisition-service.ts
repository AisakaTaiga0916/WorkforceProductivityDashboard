import type { Prisma } from "@prisma/client/primary";
import type { Session } from "next-auth";
import { NextResponse } from "next/server";
import { isElevatedUserRole } from "@/modules/platform/auth";
import { permissionDenied } from "@/modules/platform/rbac/permissions";
import { prisma } from "@/modules/platform/db/prisma";
import {
  resolveAgentCompanyIds,
} from "@/modules/platform/scope/staff-company-scope";
import { forbiddenUnlessCanSetRequestApprovalAssignees } from "@/modules/requests/request-approver-edit-access";
import { loadTicketRequestType } from "@/modules/requests/ticket-request-type";
import { logActivity } from "@/modules/requests/ticket-actions";
import { sendResolutionEmail } from "@/lib/email";
import { proceduralBoardAssigneeWrite } from "@/modules/requests/procedural-board-assignee";
import {
  applyRequisitionPricingDerivedFields,
  formatItemRequisitionDescription,
  parseItemRequisitionDescription,
  parseRequisitionItemsPayload,
  validateItemRequisitionPricing,
} from "@/modules/requests/item-requisition";
import {
  applyItemRequisitionApprovalAssignees,
  canCompleteItemRequisitionApprovalStep,
  canEditItemRequisitionPricing,
  completeItemRequisitionApprovalStep,
  currentItemRequisitionStepBoardAssigneeId,
  itemRequisitionAssigneeIdForStep,
  isItemRequisitionAwaitingCanvass,
  nextItemRequisitionApprovalStep,
  ITEM_REQUISITION_APPROVAL_FIELD_LABELS,
  ITEM_REQUISITION_APPROVAL_STEP_LABELS,
  normalizeItemRequisitionApprovedBySeats,
  itemRequisitionProceduralStatusLabel,
  setItemRequisitionApprovalSeat,
  undoItemRequisitionCanvass,
  type ItemRequisitionApprovedBySeat,
  type ItemRequisitionApprovalAssignees,
} from "@/modules/requests/item-requisition-approval";
import {
  initItemRequisitionApprovalMetaIfNeeded,
  saveItemRequisitionApprovalMeta,
} from "@/modules/requests/item-requisition-approval-db";

/** Ticket row as loaded by the tickets PATCH route preamble. */
export type ItemRequisitionServiceTicket = Prisma.TicketGetPayload<{
  include: {
    assignedAgent: { select: { id: true; name: true; email: true; teamId: true } };
  };
}>;

type TicketWithAssignee = Prisma.TicketGetPayload<{
  include: { team: true; assignedAgent: true };
}>;

export type ItemRequisitionOutcome = {
  ticket: TicketWithAssignee | null;
  meta?: ItemRequisitionApprovalAssignees;
};

export async function handleSetItemRequisitionApprovalAssignees(args: {
  ticketId: string;
  ticket: ItemRequisitionServiceTicket;
  session: Session;
  body: Record<string, unknown>;
  canStaffMutateTicket: boolean;
  isAssignedOperator: boolean;
  roleIsAdmin: boolean;
  roleIsCompanyAdmin: boolean;
}): Promise<NextResponse | ItemRequisitionOutcome> {
  const {
    ticketId: id,
    ticket,
    session,
    body,
    canStaffMutateTicket,
    isAssignedOperator,
    roleIsAdmin,
    roleIsCompanyAdmin,
  } = args;
  const denied = await forbiddenUnlessCanSetRequestApprovalAssignees({
    session,
    canStaffMutateTicket,
    isAssignedOperator,
    roleIsAdmin,
    roleIsCompanyAdmin,
  });
  if (denied) return denied;
  if (
    !isElevatedUserRole(session.user.role) &&
    session.user.role !== "Admin" &&
    session.user.role !== "Personnel"
  ) {
    return NextResponse.json(
      {
        error:
          "Only Admin, SuperAdmin, or Personnel can set item requisition approval roles from Ticket controls.",
      },
      { status: 403 },
    );
  }
  const requestType = await loadTicketRequestType(id);
  if (requestType !== "ITEM_REQUISITION_SLIP") {
    return NextResponse.json(
      { error: "Item requisition approval roles apply only to Item Requisition Slip." },
      { status: 400 },
    );
  }
  const meta = await initItemRequisitionApprovalMetaIfNeeded(id);
  const pickId = (v: unknown): string | null => {
    if (v === null || v === "") return null;
    return typeof v === "string" && v.trim() ? v.trim() : null;
  };
  const nextAssignees: Partial<ItemRequisitionApprovalAssignees> = {};
  if ("canvassedByAgentId" in body) {
    nextAssignees.canvassedByAgentId = pickId(body.canvassedByAgentId);
  }
  if (Array.isArray(body.approvedBy)) {
    nextAssignees.approvedBy = normalizeItemRequisitionApprovedBySeats(
      body.approvedBy as Array<Partial<ItemRequisitionApprovedBySeat>>,
    );
  } else if (
    "approvedBy1AgentId" in body ||
    "approvedBy2AgentId" in body ||
    "approvedBy3AgentId" in body
  ) {
    const seats: ItemRequisitionApprovedBySeat[] = [1, 2, 3].map((level) => {
      const existing = meta.approvedBy.find((seat) => seat.level === level);
      const key = `approvedBy${level}AgentId`;
      return {
        level: level as 1 | 2 | 3,
        agentId: key in body ? pickId(body[key]) : existing?.agentId ?? null,
        label: `Approved By #${level}`,
      };
    });
    nextAssignees.approvedBy = normalizeItemRequisitionApprovedBySeats(seats);
  } else if ("approvedByAgentId" in body) {
    nextAssignees.approvedByAgentId = pickId(body.approvedByAgentId);
  }

  // Completed seats keep their recorded signer; only pending/future seats may change.
  if (nextAssignees.approvedBy) {
    for (const seat of nextAssignees.approvedBy) {
      const stepKey = `APPROVED_BY_${seat.level}` as const;
      const completedAt = meta.completed?.[stepKey];
      if (!completedAt) continue;
      const previous =
        meta.approvedBy.find((row) => row.level === seat.level)?.agentId ?? null;
      if (seat.agentId !== previous) {
        return NextResponse.json(
          {
            error: `${seat.label ?? `Approved By #${seat.level}`} is already completed and cannot be changed. Use an explicit reset if a correction is required.`,
          },
          { status: 403 },
        );
      }
    }
  }

  const agentIds = [
    nextAssignees.canvassedByAgentId,
    ...(nextAssignees.approvedBy ?? []).map((seat) => seat.agentId),
    nextAssignees.approvedByAgentId,
  ].filter((value): value is string => Boolean(value));
  if (agentIds.length > 0) {
    const found = await prisma.agent.findMany({
      where: { id: { in: agentIds } },
      select: { id: true, name: true },
    });
    if (found.length !== new Set(agentIds).size) {
      return NextResponse.json(
        { error: "One or more selected assignees were not found." },
        { status: 400 },
      );
    }
  }

  const updatedMeta = applyItemRequisitionApprovalAssignees(meta, nextAssignees);
  await saveItemRequisitionApprovalMeta(id, updatedMeta);
  const boardAssigneeId = currentItemRequisitionStepBoardAssigneeId(updatedMeta);
  const assigneeWrite = proceduralBoardAssigneeWrite(boardAssigneeId, ticket.assignedAgentId);
  if (Object.keys(assigneeWrite).length > 0) {
    await prisma.ticket.update({
      where: { id },
      data: {
        ...assigneeWrite,
        ...(boardAssigneeId &&
        (ticket.status === "OPEN" || ticket.status === "PENDING_INFO")
          ? { status: "IN_PROGRESS" as const }
          : {}),
        ...(boardAssigneeId ? { resolvedAt: null } : {}),
      },
    });
    await logActivity(
      id,
      "SYSTEM",
      boardAssigneeId ? "Assigned to current IRS handler or approval seat" : "Board assignee cleared",
      boardAssigneeId
        ? "Request placed on the current procedural assignee’s Request Board."
        : "Current approval seat has no assignee — cleared the Request Board icon.",
    );
  }
  const nameById = new Map(
    (
      await prisma.agent.findMany({
        where: {
          id: {
            in: [
              meta.canvassedByAgentId,
              updatedMeta.canvassedByAgentId,
              ...meta.approvedBy.map((seat) => seat.agentId),
              ...updatedMeta.approvedBy.map((seat) => seat.agentId),
            ].filter((v): v is string => Boolean(v)),
          },
        },
        select: { id: true, name: true },
      })
    ).map((a) => [a.id, a.name]),
  );
  const changedSeats: string[] = [];
  for (const seat of updatedMeta.approvedBy) {
    const before =
      meta.approvedBy.find((row) => row.level === seat.level)?.agentId ?? null;
    if (before !== seat.agentId) {
      changedSeats.push(
        `${seat.label ?? `Approved By #${seat.level}`}: ${before ? nameById.get(before) ?? before : "Unassigned"} → ${seat.agentId ? nameById.get(seat.agentId) ?? seat.agentId : "Unassigned"}`,
      );
    }
  }
  if (meta.canvassedByAgentId !== updatedMeta.canvassedByAgentId) {
    changedSeats.push(
      `${ITEM_REQUISITION_APPROVAL_FIELD_LABELS.canvassedByAgentId}: ${meta.canvassedByAgentId ? nameById.get(meta.canvassedByAgentId) ?? meta.canvassedByAgentId : "Unassigned"} → ${updatedMeta.canvassedByAgentId ? nameById.get(updatedMeta.canvassedByAgentId) ?? updatedMeta.canvassedByAgentId : "Unassigned"}`,
    );
  }
  const detail = [
    `By ${session.user.name ?? session.user.email ?? "staff"}`,
    ...(changedSeats.length > 0
      ? changedSeats
      : [
          `${ITEM_REQUISITION_APPROVAL_FIELD_LABELS.canvassedByAgentId}: ${updatedMeta.canvassedByAgentId ? nameById.get(updatedMeta.canvassedByAgentId) ?? updatedMeta.canvassedByAgentId : "Unassigned"}`,
          ...updatedMeta.approvedBy.map(
            (seat) =>
              `${seat.label ?? `Approved By #${seat.level}`}: ${seat.agentId ? nameById.get(seat.agentId) ?? seat.agentId : "Unassigned"}`,
          ),
        ]),
  ].join(" · ");
  await logActivity(id, "AGENT", "Item requisition approval assignees updated", detail);
  const refreshed = await prisma.ticket.findUnique({
    where: { id },
    include: { team: true, assignedAgent: true },
  });
  return { ticket: refreshed, meta: updatedMeta };
}

export async function handleRequestItemRequisitionApproval(args: {
  ticketId: string;
  ticket: ItemRequisitionServiceTicket;
  body: Record<string, unknown>;
  operatorAgentId: string | null;
  isAssignedOperator: boolean;
  canStaffMutateTicket: boolean;
  roleIsAdmin: boolean;
  roleIsCompanyAdmin: boolean;
}): Promise<NextResponse | ItemRequisitionOutcome> {
  const {
    ticketId: id,
    ticket,
    body,
    operatorAgentId,
    isAssignedOperator,
    canStaffMutateTicket,
    roleIsAdmin,
    roleIsCompanyAdmin,
  } = args;
  if (!canStaffMutateTicket) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!isAssignedOperator && !roleIsAdmin && !roleIsCompanyAdmin) {
    return NextResponse.json(
      { error: "Only the assigned personnel can request the next item requisition approval." },
      { status: 403 },
    );
  }
  if (!operatorAgentId) {
    return NextResponse.json({ error: "Your staff profile could not be resolved." }, { status: 400 });
  }
  const requestType = await loadTicketRequestType(id);
  if (requestType !== "ITEM_REQUISITION_SLIP") {
    return NextResponse.json(
      { error: "Item requisition approval applies only to Item Requisition Slip." },
      { status: 400 },
    );
  }
  const meta = await initItemRequisitionApprovalMetaIfNeeded(id);
  if (meta.proceduralStep === "DONE") {
    return NextResponse.json(
      { error: "All item requisition approval steps are already complete." },
      { status: 400 },
    );
  }
  const step = meta.proceduralStep;
  if (isItemRequisitionAwaitingCanvass(meta)) {
    return NextResponse.json({ error: "Assign and complete canvass work before requesting the next approval." }, { status: 409 });
  }
  if (itemRequisitionAssigneeIdForStep(meta, step)) {
    return NextResponse.json({ error: "The current approval seat is already assigned." }, { status: 409 });
  }
  const approverId =
    typeof body.approverAgentId === "string" && body.approverAgentId.trim()
      ? body.approverAgentId.trim()
      : null;
  if (!approverId) {
    return NextResponse.json(
      { error: "Select a company user to Approve this request." },
      { status: 400 },
    );
  }
  const companyAnchorId = ticket.assignedAgentId ?? operatorAgentId;
  const [requesterCompanyIds, approverCompanyIds] = await Promise.all([
    resolveAgentCompanyIds(companyAnchorId),
    resolveAgentCompanyIds(approverId),
  ]);
  if (!requesterCompanyIds.some((cid) => approverCompanyIds.includes(cid))) {
    return NextResponse.json(
      { error: "You can only request approval from users in the same company as this request." },
      { status: 403 },
    );
  }
  const approver = await prisma.agent.findUnique({
    where: { id: approverId },
    select: { id: true, name: true },
  });
  if (!approver) {
    return NextResponse.json({ error: "Selected user was not found." }, { status: 400 });
  }
  const updatedMeta = setItemRequisitionApprovalSeat(meta, step, approver.id);
  await saveItemRequisitionApprovalMeta(id, updatedMeta);
  const updated = await prisma.ticket.update({
    where: { id },
    data: {
      status: "IN_PROGRESS",
      resolvedAt: null,
      assignedAgent: { connect: { id: approver.id } },
    },
    include: { team: true, assignedAgent: true },
  });
  await logActivity(
    id,
    "AGENT",
    "Approved By assigned",
    `${approver.name} assigned to ${ITEM_REQUISITION_APPROVAL_STEP_LABELS[step]}.`,
  );
  const pending = itemRequisitionProceduralStatusLabel(updatedMeta.proceduralStep, updatedMeta);
  if (pending) {
    await logActivity(id, "SYSTEM", "Item requisition approval pending", pending);
  }
  return { ticket: updated, meta: updatedMeta };
}

export async function handleUpdateItemRequisitionPricing(args: {
  ticketId: string;
  ticket: ItemRequisitionServiceTicket;
  session: Session;
  body: Record<string, unknown>;
  operatorAgentId: string | null;
  isAdminOrAgent: boolean;
}): Promise<NextResponse | ItemRequisitionOutcome> {
  const { ticketId: id, ticket, body, operatorAgentId, isAdminOrAgent } = args;
  if (!isAdminOrAgent) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const requestType = await loadTicketRequestType(id);
  if (requestType !== "ITEM_REQUISITION_SLIP") {
    return NextResponse.json(
      { error: "Pricing updates apply only to Item Requisition Slip." },
      { status: 400 },
    );
  }
  const approvalMeta = await initItemRequisitionApprovalMetaIfNeeded(id);
  if (!approvalMeta.completed.APPROVED_BY_1) {
    return NextResponse.json(
      { error: "The requestor's team lead must approve this requisition before canvass work starts." },
      { status: 403 },
    );
  }
  if (!canEditItemRequisitionPricing({
    meta: approvalMeta,
    actorAgentId: operatorAgentId,
    assignedAgentId: ticket.assignedAgentId,
    ticketStatus: ticket.status,
  })) {
    return NextResponse.json(
      { error: "Only personnel assigned to canvass work can edit item pricing. Approval alone does not grant editing access." },
      { status: 403 },
    );
  }
  const existing = parseItemRequisitionDescription(ticket.description);
  if (!existing) {
    return NextResponse.json(
      { error: "Could not parse requisition details for this request." },
      { status: 400 },
    );
  }
  const pricingRows = parseRequisitionItemsPayload(body.items);
  if (pricingRows.length !== existing.items.length) {
    return NextResponse.json(
      { error: "Pricing rows must match the existing requisition line items." },
      { status: 400 },
    );
  }
  const merged = existing.items.map((item, index) => {
    const row = pricingRows[index]!;
    return applyRequisitionPricingDerivedFields({
      ...item,
      priceQuotation: (row.priceQuotation ?? "").trim(),
      unitPrice: (row.unitPrice ?? "").trim(),
      total: (row.total ?? "").trim(),
      nameOfSupplier: (row.nameOfSupplier ?? "").trim(),
      terms: (row.terms ?? "").trim(),
    });
  });
  const pricingOk = validateItemRequisitionPricing(merged);
  if (!pricingOk.ok) {
    return NextResponse.json({ error: pricingOk.error }, { status: 400 });
  }
  const description = formatItemRequisitionDescription({
    items: merged,
    purposeOfRequest: existing.purposeOfRequest,
  });

  const meta = approvalMeta;

  const canvassMeta = applyItemRequisitionApprovalAssignees(meta, {
    canvassedByAgentId: meta.canvassedByAgentId ?? operatorAgentId,
  });
  canvassMeta.canvassedAt = new Date().toISOString();
  if (meta.completed.APPROVED_BY_1 && meta.proceduralStep === "APPROVED_BY_1") {
    canvassMeta.proceduralStep = nextItemRequisitionApprovalStep("APPROVED_BY_1", canvassMeta.approvedBy);
  }
  const allDone = canvassMeta.proceduralStep === "DONE";
  const nextApproverId = currentItemRequisitionStepBoardAssigneeId(canvassMeta);
  const routed = await prisma.ticket.update({
    where: { id },
    data: {
      description,
      itemRequisitionApprovalMeta: JSON.parse(JSON.stringify(canvassMeta)) as Prisma.InputJsonValue,
      ...proceduralBoardAssigneeWrite(nextApproverId, ticket.assignedAgentId),
      status: allDone ? "FOR_CONFIRMATION" : "IN_PROGRESS",
      resolvedAt: allDone ? new Date() : null,
    },
    include: { team: true, assignedAgent: true },
  });
  await logActivity(id, "AGENT", "Canvass work recorded", "Pricing, supplier, terms, unit price, and total saved.");
  if (allDone) {
    await (await import("@/modules/requests/request-board-columns")).stampForConfirmationBoardLane(id);
    await sendResolutionEmail({
      ticketId: routed.id,
      ticketNumber: routed.ticketNumber,
      title: routed.title,
      recipientEmail: routed.requestorEmail?.trim() || routed.contactEmail,
      recipientName: routed.contactName,
      resolutionNotes: routed.resolutionNotes,
    });
    await logActivity(id, "SYSTEM", "Status → FOR_CONFIRMATION", "All approvals and canvass work complete.");
  }
  if (nextApproverId) {
    await logActivity(id, "SYSTEM", "Item requisition approval resumed", itemRequisitionProceduralStatusLabel(canvassMeta.proceduralStep, canvassMeta) ?? undefined);
  }
  return { ticket: routed, meta: canvassMeta };
}

export async function handleUndoItemRequisitionCanvass(args: {
  ticketId: string;
  session: Session;
}): Promise<NextResponse | ItemRequisitionOutcome> {
  const { ticketId: id, session } = args;
  if (!isElevatedUserRole(session.user.role)) {
    return NextResponse.json(
      { error: "Only SuperAdmin can undo Canvassed By." },
      { status: 403 },
    );
  }
  const requestType = await loadTicketRequestType(id);
  if (requestType !== "ITEM_REQUISITION_SLIP") {
    return NextResponse.json(
      { error: "Undo Canvassed By applies only to Item Requisition Slip." },
      { status: 400 },
    );
  }
  const meta = await initItemRequisitionApprovalMetaIfNeeded(id);
  const undone = undoItemRequisitionCanvass(meta);
  if (!undone.ok) {
    return NextResponse.json({ error: undone.error }, { status: 400 });
  }
  await saveItemRequisitionApprovalMeta(id, undone.meta);
  const refreshed = await prisma.ticket.update({
    where: { id },
    data: { status: "IN_PROGRESS", resolvedAt: null },
    include: { team: true, assignedAgent: true },
  });
  await logActivity(
    id,
    "AGENT",
    "Canvassed By undone",
    "SuperAdmin cleared Canvassed By. Request returned to CANVASSED BY IS MISSING.",
  );
  const pending = itemRequisitionProceduralStatusLabel(undone.meta.proceduralStep, undone.meta);
  if (pending) {
    await logActivity(id, "SYSTEM", "Item requisition approval pending", pending);
  }
  return { ticket: refreshed, meta: undone.meta };
}

export async function handleCompleteItemRequisitionApprovalStep(args: {
  ticketId: string;
  ticket: ItemRequisitionServiceTicket;
  session: Session;
  body: Record<string, unknown>;
  operatorAgentId: string | null;
  isAdminOrAgent: boolean;
}): Promise<NextResponse | ItemRequisitionOutcome> {
  const { ticketId: id, ticket, session, operatorAgentId, isAdminOrAgent } = args;
  if (!isAdminOrAgent) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const requestType = await loadTicketRequestType(id);
  if (requestType !== "ITEM_REQUISITION_SLIP") {
    return NextResponse.json(
      { error: "Item requisition approval steps apply only to Item Requisition Slip." },
      { status: 400 },
    );
  }
  const meta = await initItemRequisitionApprovalMetaIfNeeded(id);
  const approveBlock = await permissionDenied(session, "requests.approve");
  if (approveBlock) return approveBlock;
  const gate = canCompleteItemRequisitionApprovalStep({
    meta,
    actorAgentId: operatorAgentId,
    ticketAssignedAgentId: ticket.assignedAgentId,
  });
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: 403 });
  }
  const previousStep = meta.proceduralStep;
  if (previousStep === "DONE") {
    return NextResponse.json(
      { error: "All item requisition approval steps are already complete." },
      { status: 400 },
    );
  }
  const advanced = completeItemRequisitionApprovalStep(meta);
  await saveItemRequisitionApprovalMeta(id, advanced);
  const completedLabel = ITEM_REQUISITION_APPROVAL_STEP_LABELS[previousStep];
  await logActivity(
    id,
    "AGENT",
    `Item requisition approval · ${completedLabel}`,
    `${completedLabel} marked complete.`,
  );

  const allDone = advanced.proceduralStep === "DONE";
  const nextAssigneeId = allDone ? null : currentItemRequisitionStepBoardAssigneeId(advanced);
  const updated = await prisma.ticket.update({
    where: { id },
    data: allDone
      ? { status: "FOR_CONFIRMATION", resolvedAt: new Date() }
      : {
          status: "IN_PROGRESS",
          resolvedAt: null,
          ...proceduralBoardAssigneeWrite(nextAssigneeId, ticket.assignedAgentId),
        },
    include: { team: true, assignedAgent: true },
  });

  if (allDone) {
    await logActivity(
      id,
      "SYSTEM",
      "Item requisition approval complete",
      "All Item Requisition Slip approval roles are complete. Sent for customer confirmation.",
    );
    await logActivity(
      id,
      "AGENT",
      "Status → FOR_CONFIRMATION",
      "All item requisition approvals complete.",
    );
    await (
      await import("@/modules/requests/request-board-columns")
    ).stampForConfirmationBoardLane(id);
    const smtpRecipient =
      updated.requestorEmail?.trim() || updated.contactEmail;
    await sendResolutionEmail({
      ticketId: updated.id,
      ticketNumber: updated.ticketNumber,
      title: updated.title,
      recipientEmail: smtpRecipient,
      recipientName: updated.contactName,
      resolutionNotes: updated.resolutionNotes,
    });
    await logActivity(
      id,
      "SYSTEM",
      "Resolution email sent",
      `Mandatory rating request sent to ${smtpRecipient}.`,
    );
  } else {
    const pending = itemRequisitionProceduralStatusLabel(advanced.proceduralStep, advanced);
    if (pending) {
      await logActivity(id, "SYSTEM", "Item requisition approval pending", pending);
    }
    await logActivity(
      id,
      "SYSTEM",
      isItemRequisitionAwaitingCanvass(advanced) ? "Awaiting canvass work" : "Next approval available",
      isItemRequisitionAwaitingCanvass(advanced)
        ? "The receiving team must assign a canvasser and save item pricing before the next approval."
        : "The request is ready for its next saved approver.",
    );
    if (ticket.status !== "IN_PROGRESS") {
      await logActivity(id, "AGENT", "Status → IN_PROGRESS", pending ?? undefined);
    }
  }

  return { ticket: updated, meta: advanced };
}
