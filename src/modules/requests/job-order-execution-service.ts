import type { Prisma } from "@prisma/client/primary";
import type { Session } from "next-auth";
import { NextResponse } from "next/server";
import { prisma } from "@/modules/platform/db/prisma";
import { loadTicketRequestType } from "@/modules/requests/ticket-request-type";
import { logActivity, touchFirstResponse } from "@/modules/requests/ticket-actions";
import { sendResolutionEmail } from "@/lib/email";
import { isSessionAssigneeOfTicket } from "@/modules/requests/ticket-staff-access";
import { resolveAgentIdsForOrgChartSection } from "@/modules/hierarchy/org-chart-section-roster";
import { isJobOrderExecutionOutsideSendToDepartment } from "@/modules/requests/job-order-assistance-scope";
import { proceduralBoardAssigneeWrite } from "@/modules/requests/procedural-board-assignee";
import {
  applyJobOrderAssistanceTeam,
  applyJobOrderWorkerAgentIds,
  canMarkJobOrderDone,
  currentJobOrderStepBoardAssigneeId,
  isJobOrderApprovalSeatHolder,
  isJobOrderAssistanceMember,
  isJobOrderExecutionWorkspaceOpen,
  isJobOrderProcedureGreenLit,
  isJobOrderReadyForConfirmation,
  jobOrderProceduralStatusLabel,
  markJobOrderExecutionAssigned,
  markJobOrderJobDone,
  parseJobOrderWorkerAgentIds,
  setJobOrderPendingExecutionAssignee,
  type JobOrderApprovalAssignees,
  type JobOrderAssistanceScopeMode,
} from "@/modules/requests/job-order-approval";
import {
  initJobOrderApprovalMetaIfNeeded,
  saveJobOrderApprovalMeta,
} from "@/modules/requests/job-order-approval-db";
/** Ticket row as loaded by the tickets PATCH route preamble. */
export type JobOrderExecutionTicket = Prisma.TicketGetPayload<{
  include: {
    assignedAgent: { select: { id: true; name: true; email: true; teamId: true } };
  };
}>;

type TicketWithAssignee = Prisma.TicketGetPayload<{
  include: { team: true; assignedAgent: true };
}>;

export type JobOrderExecutionOutcome = {
  ticket: TicketWithAssignee | null;
  meta?: JobOrderApprovalAssignees;
  extra?: Record<string, unknown>;
};

export async function handleSetJobOrderExecutionAssignee(args: {
  ticketId: string;
  ticket: JobOrderExecutionTicket;
  body: Record<string, unknown>;
  operatorAgentId: string | null;
  canStaffMutateTicket: boolean;
  roleIsAdmin: boolean;
  roleIsCompanyAdmin: boolean;
}): Promise<NextResponse | JobOrderExecutionOutcome> {
  const {
    ticketId: id,
    ticket,
    body,
    operatorAgentId,
    canStaffMutateTicket,
    roleIsAdmin,
    roleIsCompanyAdmin,
  } = args;
  if (!canStaffMutateTicket) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const requestType = await loadTicketRequestType(id);
  if (requestType !== "JOB_ORDER") {
    return NextResponse.json(
      { error: "Only Job Order requests can set an execution assignee." },
      { status: 400 },
    );
  }
  const joMeta = await initJobOrderApprovalMetaIfNeeded(id);
  if (!isJobOrderExecutionWorkspaceOpen(joMeta)) {
    return NextResponse.json(
      {
        error:
          "Execution assignee unlocks after both Approved By seats are complete (when those seats apply).",
      },
      { status: 400 },
    );
  }
  const isSendToTeamLead = Boolean(
    operatorAgentId && operatorAgentId === joMeta.approvedByAgentId,
  );
  const isExecutionTeamCoordinator = Boolean(
    joMeta.executionAssignedAt && operatorAgentId === ticket.assignedAgentId &&
    body.executionAssigneeAgentId === ticket.assignedAgentId,
  );
  if (!(roleIsAdmin || roleIsCompanyAdmin || isSendToTeamLead || isExecutionTeamCoordinator)) {
    return NextResponse.json(
      { error: "Only Admin or the approved Send Request To team lead can assign execution personnel." },
      { status: 403 },
    );
  }
  const executionAssigneeAgentId =
    typeof body.executionAssigneeAgentId === "string"
      ? body.executionAssigneeAgentId.trim()
      : "";
  if (!executionAssigneeAgentId) {
    return NextResponse.json({ error: "Select personnel to assign." }, { status: 400 });
  }
  const agent = await prisma.agent.findUnique({
    where: { id: executionAssigneeAgentId },
    select: { id: true, name: true },
  });
  if (!agent) {
    return NextResponse.json({ error: "Selected personnel was not found." }, { status: 400 });
  }

  if (["FOR_CONFIRMATION", "RESOLVED", "CLOSED", "CANCELLED"].includes(ticket.status) || joMeta.jobDoneAt) {
    return NextResponse.json({ error: "Execution personnel cannot change after completion." }, { status: 409 });
  }
  const workerIds = body.workerAgentIds === undefined
    ? parseJobOrderWorkerAgentIds(joMeta)
    : Array.isArray(body.workerAgentIds) && body.workerAgentIds.every(value => typeof value === "string" && value.trim())
      ? [...new Set(body.workerAgentIds.map(value => (value as string).trim()))]
      : null;
  if (!workerIds) return NextResponse.json({ error: "Invalid execution personnel." }, { status: 400 });
  const foundWorkers = await prisma.agent.findMany({ where: { id: { in: workerIds } }, select: { id: true } });
  if (foundWorkers.length !== workerIds.length) {
    return NextResponse.json({ error: "One or more personnel were not found." }, { status: 400 });
  }
  const markedMeta = markJobOrderExecutionAssigned(applyJobOrderWorkerAgentIds(
    setJobOrderPendingExecutionAssignee(joMeta, agent.id), workerIds, agent.id,
  ));
  const updated = await prisma.ticket.update({
    where: { id },
    data: {
      assignedAgent: { connect: { id: agent.id } },
      jobOrderApprovalMeta: markedMeta as unknown as Prisma.InputJsonValue,
      ...(ticket.status === "OPEN" ||
      ticket.status === "PENDING_INFO" ||
      ticket.status === "FOR_CONFIRMATION"
        ? { status: "IN_PROGRESS" as const }
        : {}),
      resolvedAt: null,
    },
    include: { team: true, assignedAgent: true },
  });
  await logActivity(
    id,
    "AGENT",
    "Job order execution assignee set",
    `${agent.name} assigned as execution assignee.`,
  );
  return { ticket: updated, meta: markedMeta };
}

export async function handleSetJobOrderWorkers(args: {
  ticketId: string;
  ticket: JobOrderExecutionTicket;
  session: Session;
  body: Record<string, unknown>;
  operatorAgentId: string | null;
  canStaffMutateTicket: boolean;
  roleIsAdmin: boolean;
  roleIsCompanyAdmin: boolean;
}): Promise<NextResponse | JobOrderExecutionOutcome> {
  const {
    ticketId: id,
    ticket,
    session,
    body,
    operatorAgentId,
    canStaffMutateTicket,
    roleIsAdmin,
    roleIsCompanyAdmin,
  } = args;
  if (!canStaffMutateTicket) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const requestType = await loadTicketRequestType(id);
  if (requestType !== "JOB_ORDER") {
    return NextResponse.json(
      { error: "Only Job Order requests can set co-workers." },
      { status: 400 },
    );
  }
  const joMeta = await initJobOrderApprovalMetaIfNeeded(id);
  if (!isJobOrderExecutionWorkspaceOpen(joMeta)) {
    return NextResponse.json(
      {
        error:
          "Co-workers unlock after both Approved By seats are complete (when those seats apply).",
      },
      { status: 400 },
    );
  }
  const executionAssigneeId =
    (isJobOrderProcedureGreenLit(joMeta) ? ticket.assignedAgentId?.trim() : null) ||
    joMeta.pendingExecutionAssigneeAgentId?.trim() ||
    null;
  if (!executionAssigneeId) {
    return NextResponse.json(
      { error: "Assign an execution assignee before adding co-workers." },
      { status: 400 },
    );
  }
  const actingAsExecutionAssignee = await isSessionAssigneeOfTicket({
    operatorId: operatorAgentId ?? undefined,
    sessionEmail: session.user.email,
    ticket,
  });
  const actingAsPendingExecutionAssignee =
    Boolean(operatorAgentId) && operatorAgentId === executionAssigneeId;
  const canManageWorkers =
    roleIsAdmin ||
    roleIsCompanyAdmin ||
    actingAsExecutionAssignee ||
    actingAsPendingExecutionAssignee;
  if (!canManageWorkers) {
    return NextResponse.json(
      {
        error: "Only the Job Order assignee or Admin can update the execution team.",
      },
      { status: 403 },
    );
  }
  const rawIds: unknown[] = Array.isArray(body.workerAgentIds) ? body.workerAgentIds : [];
  const workerAgentIds = rawIds
    .filter((v): v is string => typeof v === "string" && Boolean(v.trim()))
    .map((v) => v.trim());
  if (workerAgentIds.length > 0) {
    const found = await prisma.agent.findMany({
      where: { id: { in: workerAgentIds } },
      select: { id: true },
    });
    if (found.length !== new Set(workerAgentIds).size) {
      return NextResponse.json(
        { error: "One or more selected co-workers were not found." },
        { status: 400 },
      );
    }
  }
  const updatedMeta = applyJobOrderWorkerAgentIds(joMeta, workerAgentIds, executionAssigneeId);
  await saveJobOrderApprovalMeta(id, updatedMeta);
  const nameById = new Map(
    (
      await prisma.agent.findMany({
        where: { id: { in: parseJobOrderWorkerAgentIds(updatedMeta) } },
        select: { id: true, name: true },
      })
    ).map((a) => [a.id, a.name]),
  );
  const detail =
    parseJobOrderWorkerAgentIds(updatedMeta).length > 0
      ? parseJobOrderWorkerAgentIds(updatedMeta)
          .map((workerId) => nameById.get(workerId) ?? workerId)
          .join(", ")
      : "None";
  await logActivity(id, "AGENT", "Job order co-workers updated", detail);
  const refreshed = await prisma.ticket.findUnique({
    where: { id },
    include: { team: true, assignedAgent: true },
  });
  return { ticket: refreshed, meta: updatedMeta };
}

export async function handleSetJobOrderAssistanceTeam(args: {
  ticketId: string;
  ticket: JobOrderExecutionTicket;
  session: Session;
  body: Record<string, unknown>;
  operatorAgentId: string | null;
  canStaffMutateTicket: boolean;
  roleIsAdmin: boolean;
  roleIsCompanyAdmin: boolean;
}): Promise<NextResponse | JobOrderExecutionOutcome> {
  const {
    ticketId: id,
    ticket,
    session,
    body,
    operatorAgentId,
    canStaffMutateTicket,
    roleIsAdmin,
    roleIsCompanyAdmin,
  } = args;
  if (!canStaffMutateTicket) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const requestType = await loadTicketRequestType(id);
  if (requestType !== "JOB_ORDER") {
    return NextResponse.json(
      { error: "Only Job Order requests can set an assistance team." },
      { status: 400 },
    );
  }
  const joMeta = await initJobOrderApprovalMetaIfNeeded(id);
  if (!isJobOrderExecutionWorkspaceOpen(joMeta)) {
    return NextResponse.json(
      {
        error:
          "Assistance team unlocks after both Approved By seats are complete (when those seats apply).",
      },
      { status: 400 },
    );
  }
  const actingAsCurrentApprover = await isSessionAssigneeOfTicket({
    operatorId: operatorAgentId ?? undefined,
    sessionEmail: session.user.email,
    ticket,
  });
  // Seats on this Job Order decide — not the org chart.
  const isJobOrderSeatHolder = isJobOrderApprovalSeatHolder(joMeta, operatorAgentId);
  const canManageAssistance =
    roleIsAdmin || roleIsCompanyAdmin || actingAsCurrentApprover || isJobOrderSeatHolder;
  if (!canManageAssistance) {
    return NextResponse.json(
      {
        error:
          "You are not assigned to this Job Order. Its assignee, its Approved By approvers, or an Admin can update the assistance team.",
      },
      { status: 403 },
    );
  }
  const sectionRows = await prisma.$queryRaw<Array<{ org_chart_section_id: string | null }>>`
    SELECT org_chart_section_id FROM tickets WHERE id = ${id} LIMIT 1
  `;
  const sendToSectionId = sectionRows[0]?.org_chart_section_id?.trim() || null;

  if (body.clearAssistanceTeam === true) {
    const cleared = applyJobOrderAssistanceTeam(joMeta, null);
    await saveJobOrderApprovalMeta(id, cleared);
    await logActivity(id, "AGENT", "Job order assistance team cleared", "Removed");
    const refreshed = await prisma.ticket.findUnique({
      where: { id },
      include: { team: true, assignedAgent: true },
    });
    return { ticket: refreshed, meta: cleared };
  }

  const scopeMode: JobOrderAssistanceScopeMode =
    body.scopeMode === "company" ? "company" : "department";
  const orgChartSectionId =
    typeof body.orgChartSectionId === "string" ? body.orgChartSectionId.trim() : "";
  const companyTeamId =
    typeof body.companyTeamId === "string" ? body.companyTeamId.trim() : "";
  const assigneeAgentId =
    typeof body.assigneeAgentId === "string" ? body.assigneeAgentId.trim() : "";
  const rawWorkerIds: unknown[] = Array.isArray(body.workerAgentIds)
    ? body.workerAgentIds
    : [];
  const workerAgentIds = rawWorkerIds
    .filter((v): v is string => typeof v === "string" && Boolean(v.trim()))
    .map((v) => v.trim());

  if (scopeMode === "department" && !orgChartSectionId) {
    return NextResponse.json(
      { error: "Select a department for the assistance team scope." },
      { status: 400 },
    );
  }
  if (scopeMode === "company" && !companyTeamId) {
    return NextResponse.json(
      { error: "Select a company for the assistance team scope." },
      { status: 400 },
    );
  }

  const executionAssigneeId =
    (isJobOrderProcedureGreenLit(joMeta) ? ticket.assignedAgentId?.trim() : null) ||
    joMeta.pendingExecutionAssigneeAgentId?.trim() ||
    null;
  if (sendToSectionId && executionAssigneeId) {
    const sectionAgentIds = await resolveAgentIdsForOrgChartSection(sendToSectionId);
    if (
      !isJobOrderExecutionOutsideSendToDepartment({
        executionAssigneeAgentId: executionAssigneeId,
        sendToOrgChartSectionId: sendToSectionId,
        sendToSectionAgentIds: sectionAgentIds,
      })
    ) {
      return NextResponse.json(
        {
          error:
            "Assistance team is only used when the execution assignee is outside Send request to (department).",
        },
        { status: 400 },
      );
    }
  } else if (!executionAssigneeId) {
    return NextResponse.json(
      { error: "Assign an execution assignee before setting an assistance team." },
      { status: 400 },
    );
  }

  let allowedAgentIds: Set<string> | null = null;
  if (scopeMode === "department") {
    allowedAgentIds = new Set(await resolveAgentIdsForOrgChartSection(orgChartSectionId));
  }

  const candidateIds = [...(assigneeAgentId ? [assigneeAgentId] : []), ...workerAgentIds];
  if (candidateIds.length > 0) {
    const found = await prisma.agent.findMany({
      where: { id: { in: candidateIds } },
      select: { id: true },
    });
    if (found.length !== new Set(candidateIds).size) {
      return NextResponse.json(
        { error: "One or more selected assistance personnel were not found." },
        { status: 400 },
      );
    }
    if (scopeMode === "department" && allowedAgentIds) {
      const outside = found.filter((a) => !allowedAgentIds!.has(a.id));
      if (outside.length > 0) {
        return NextResponse.json(
          { error: "Assistance team members must belong to the selected department." },
          { status: 400 },
        );
      }
    }
  }

  const updatedMeta = applyJobOrderAssistanceTeam(joMeta, {
    scopeMode,
    orgChartSectionId: scopeMode === "department" ? orgChartSectionId : null,
    companyTeamId: scopeMode === "company" ? companyTeamId : null,
    assigneeAgentId: assigneeAgentId || null,
    workerAgentIds,
  });
  await saveJobOrderApprovalMeta(id, updatedMeta);
  const assist = updatedMeta.assistanceTeam;
  const ids = [
    ...(assist?.assigneeAgentId ? [assist.assigneeAgentId] : []),
    ...(assist?.workerAgentIds ?? []),
  ];
  const nameById = new Map(
    (
      await prisma.agent.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      })
    ).map((a) => [a.id, a.name]),
  );
  const detail = [
    `Scope: ${scopeMode}`,
    assist?.assigneeAgentId
      ? `Assignee: ${nameById.get(assist.assigneeAgentId) ?? assist.assigneeAgentId}`
      : "Assignee: none",
    assist && assist.workerAgentIds.length > 0
      ? `Co-workers: ${assist.workerAgentIds.map((wid) => nameById.get(wid) ?? wid).join(", ")}`
      : "Co-workers: none",
  ].join(" · ");
  await logActivity(id, "AGENT", "Job order assistance team updated", detail);
  const refreshed = await prisma.ticket.findUnique({
    where: { id },
    include: { team: true, assignedAgent: true },
  });
  return { ticket: refreshed, meta: updatedMeta };
}

export async function handleCompleteJobOrderExecution(args: {
  ticketId: string;
  ticket: JobOrderExecutionTicket;
  session: Session;
  operatorAgentId: string | null;
  canStaffMutateTicket: boolean;
  roleIsAdmin: boolean;
  roleIsCompanyAdmin: boolean;
}): Promise<NextResponse | JobOrderExecutionOutcome> {
  const {
    ticketId: id,
    ticket,
    session,
    operatorAgentId,
    canStaffMutateTicket,
    roleIsAdmin,
    roleIsCompanyAdmin,
  } = args;
  if (!canStaffMutateTicket) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const requestType = await loadTicketRequestType(id);
  if (requestType !== "JOB_ORDER") {
    return NextResponse.json(
      { error: "Only Job Order requests can be marked done." },
      { status: 400 },
    );
  }
  const joMeta = await initJobOrderApprovalMetaIfNeeded(id);
  const actingAsExecutionAssignee = await isSessionAssigneeOfTicket({
    operatorId: operatorAgentId ?? undefined,
    sessionEmail: session.user.email,
    ticket,
  });
  const sessionEmail = session.user.email?.trim() ?? "";
  const sessionAgentIds = sessionEmail
    ? (
        await prisma.agent.findMany({
          where: { email: { equals: sessionEmail, mode: "insensitive" } },
          select: { id: true },
        })
      ).map((a) => a.id)
    : operatorAgentId
      ? [operatorAgentId]
      : [];
  const actingAsAssistanceMember = sessionAgentIds.some((agentId) =>
    isJobOrderAssistanceMember(agentId, joMeta),
  );
  const gate = canMarkJobOrderDone({
    meta: joMeta,
    ticketStatus: ticket.status,
    ticketAssignedAgentId: ticket.assignedAgentId,
    pendingExecutionAssigneeAgentId: joMeta.pendingExecutionAssigneeAgentId,
    actorAgentId:
      actingAsAssistanceMember && sessionAgentIds[0]
        ? sessionAgentIds.find((id) => isJobOrderAssistanceMember(id, joMeta)) ??
          operatorAgentId ??
          null
        : operatorAgentId ?? null,
    actorIsExecutionAssignee:
      actingAsExecutionAssignee ||
      Boolean(
        operatorAgentId &&
          operatorAgentId === (joMeta.pendingExecutionAssigneeAgentId?.trim() || null),
      ),
    isAdmin: roleIsAdmin || roleIsCompanyAdmin,
  });
  if (!gate.ok) {
    const status = gate.error.startsWith("Only the execution") ? 403 : 400;
    return NextResponse.json({ error: gate.error }, { status });
  }
  const stampedMeta = markJobOrderJobDone(joMeta);
  await saveJobOrderApprovalMeta(id, stampedMeta);
  await touchFirstResponse(ticket, "AGENT");
  await logActivity(
    id,
    "AGENT",
    "Job order execution complete",
    "Work marked Job Done.",
  );

  if (isJobOrderReadyForConfirmation(stampedMeta)) {
    const updated = await prisma.ticket.update({
      where: { id },
      data: {
        status: "FOR_CONFIRMATION",
        resolvedAt: new Date(),
      },
      include: { team: true, assignedAgent: true },
    });
    await logActivity(id, "AGENT", "Status → FOR_CONFIRMATION", "Job Done with approvals complete.");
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
    return { ticket: updated, meta: stampedMeta };
  }

  const lastApproverId =
    stampedMeta.proceduralStep !== "DONE"
      ? currentJobOrderStepBoardAssigneeId(stampedMeta)
      : null;
  const assigneeWrite = proceduralBoardAssigneeWrite(lastApproverId, ticket.assignedAgentId);
  const updated = await prisma.ticket.update({
    where: { id },
    data: {
      status: "IN_PROGRESS",
      resolvedAt: null,
      ...assigneeWrite,
    },
    include: { team: true, assignedAgent: true },
  });
  const pending = jobOrderProceduralStatusLabel(stampedMeta.proceduralStep);
  await logActivity(
    id,
    "SYSTEM",
    "Awaiting Confirmation Seat",
    pending
      ? `Job Done recorded. ${pending}`
      : "Job Done recorded. Waiting on the Send Request To team lead's Confirmation Seat before requestor confirmation.",
  );
  return { ticket: updated, meta: stampedMeta };
}
