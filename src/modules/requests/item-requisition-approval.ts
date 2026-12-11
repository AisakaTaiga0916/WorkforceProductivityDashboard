/** Sequential Approved By workflow for Item Requisition Slip. Canvassing is operational work. */

import { formatNeedsToBeProceduralLabel } from "@/modules/requests/procedural-status-label";

export const ITEM_REQUISITION_APPROVAL_STEPS = [
  "APPROVED_BY_1",
  "APPROVED_BY_2",
  "APPROVED_BY_3",
] as const;

export type ItemRequisitionApprovalStep = (typeof ITEM_REQUISITION_APPROVAL_STEPS)[number];
export type ItemRequisitionProceduralStep = ItemRequisitionApprovalStep | "DONE";
export type ItemRequisitionApprovedBySeat = {
  level: 1 | 2 | 3;
  agentId: string | null;
  label?: string;
};

/** Legacy single-seat field remains as a derived read alias for old consumers. */
export type ItemRequisitionApprovalAssignees = {
  approvedBy: ItemRequisitionApprovedBySeat[];
  approvedByAgentId: string | null;
  canvassedByAgentId: string | null;
};

export type ItemRequisitionApprovalMeta = ItemRequisitionApprovalAssignees & {
  proceduralStep: ItemRequisitionProceduralStep;
  /** Approval level completion timestamps only. */
  completed: Partial<Record<ItemRequisitionApprovalStep, string>>;
  /** Operational canvass completion is independent of approval progress. */
  canvassedAt: string | null;
  /** Compatibility alias used by ticket access and notification readers. */
  approverAgentIds?: string[];
};

export const ITEM_REQUISITION_APPROVAL_STEP_LABELS: Record<ItemRequisitionApprovalStep, string> = {
  APPROVED_BY_1: "APPROVED BY",
  APPROVED_BY_2: "APPROVED BY",
  APPROVED_BY_3: "APPROVED BY",
};

export const ITEM_REQUISITION_APPROVAL_FIELD_LABELS = {
  canvassedByAgentId: "Canvassed By",
  approvedBy: "Approved By seats",
} as const;

/** Board assignment for approval does not grant permission to edit canvass items. */
export function canEditItemRequisitionPricing(opts: {
  meta: ItemRequisitionApprovalMeta | null | undefined;
  actorAgentId: string | null | undefined;
  assignedAgentId: string | null | undefined;
  ticketStatus: string;
}): boolean {
  const { meta, actorAgentId, assignedAgentId, ticketStatus } = opts;
  if (!meta || !actorAgentId || actorAgentId !== assignedAgentId) return false;
  if (!meta.completed.APPROVED_BY_1 || meta.proceduralStep === "DONE") return false;
  if (["FOR_CONFIRMATION", "RESOLVED", "CLOSED", "CANCELLED"].includes(ticketStatus)) return false;
  const isApprover = meta.approvedBy.some((seat) => seat.agentId === actorAgentId);
  return !isApprover || meta.canvassedByAgentId === actorAgentId;
}

/** Retained for consumers that distinguish configured paths from legacy single-seat records. */
export function itemRequisitionApprovalStepsFor(
  _meta?: Pick<ItemRequisitionApprovalMeta, "approvedBy"> | null,
): ItemRequisitionApprovalStep[] {
  return [...ITEM_REQUISITION_APPROVAL_STEPS];
}

export function itemRequisitionApprovalAgentIds(meta: ItemRequisitionApprovalMeta): string[] {
  return [...new Set([
    meta.canvassedByAgentId,
    ...meta.approvedBy.map((seat) => seat.agentId),
  ].filter((id): id is string => Boolean(id)))];
}

function stepLevel(step: ItemRequisitionApprovalStep): 1 | 2 | 3 {
  return Number(step.slice(-1)) as 1 | 2 | 3;
}

function stepForLevel(level: number): ItemRequisitionApprovalStep | null {
  return ITEM_REQUISITION_APPROVAL_STEPS.find((step) => stepLevel(step) === level) ?? null;
}

/** Stable order; duplicate agent ids keep their earliest seat and remaining seats close ranks. */
export function normalizeItemRequisitionApprovedBySeats(
  raw: readonly Partial<ItemRequisitionApprovedBySeat>[],
): ItemRequisitionApprovedBySeat[] {
  const sorted = [...raw]
    .filter((seat) => Number.isInteger(seat.level) && Number(seat.level) >= 1 && Number(seat.level) <= 3)
    .sort((a, b) => Number(a.level) - Number(b.level));
  const seen = new Set<string>();
  const unique: Array<{ agentId: string | null; label?: string }> = [];
  for (const seat of sorted) {
    const agentId = typeof seat.agentId === "string" && seat.agentId.trim() ? seat.agentId.trim() : null;
    if (agentId && seen.has(agentId)) continue;
    if (agentId) seen.add(agentId);
    unique.push({ agentId, ...(typeof seat.label === "string" && seat.label.trim() ? { label: seat.label.trim() } : {}) });
  }
  return unique.slice(0, 3).map((seat, index) => ({
    level: (index + 1) as 1 | 2 | 3,
    agentId: seat.agentId,
    label: seat.label ?? `Approved By #${index + 1}`,
  }));
}

export function defaultItemRequisitionApprovalMeta(): ItemRequisitionApprovalMeta {
  return {
    approvedBy: [],
    approvedByAgentId: null,
    canvassedByAgentId: null,
    canvassedAt: null,
    proceduralStep: "APPROVED_BY_1",
    completed: {},
  };
}

export function isItemRequisitionApprovalStep(value: unknown): value is ItemRequisitionApprovalStep {
  return typeof value === "string" && (ITEM_REQUISITION_APPROVAL_STEPS as readonly string[]).includes(value);
}

/** Reads both current metadata and legacy CANVASSED_BY → APPROVED_BY records. */
export function parseItemRequisitionApprovalMeta(raw: unknown): ItemRequisitionApprovalMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const rawSeats = Array.isArray(o.approvedBy)
    ? (o.approvedBy as Array<Record<string, unknown>>)
    : typeof o.approvedByAgentId === "string" && o.approvedByAgentId.trim()
      ? [{ level: 1, agentId: o.approvedByAgentId, label: "Approved By #1" }]
      : [];
  const approvedBy = normalizeItemRequisitionApprovedBySeats(
    rawSeats.map((seat, index) => ({
      level: Number(seat.level ?? index + 1) as 1 | 2 | 3,
      agentId: typeof seat.agentId === "string" ? seat.agentId : null,
      label: typeof seat.label === "string" ? seat.label : undefined,
    })),
  );

  const oldStep = o.proceduralStep;
  const step: ItemRequisitionProceduralStep =
    oldStep === "DONE"
      ? "DONE"
      : isItemRequisitionApprovalStep(oldStep)
        ? oldStep
        : "APPROVED_BY_1";
  const completed: ItemRequisitionApprovalMeta["completed"] = {};
  if (o.completed && typeof o.completed === "object") {
    const oldCompleted = o.completed as Record<string, unknown>;
    for (const approvalStep of ITEM_REQUISITION_APPROVAL_STEPS) {
      const value = oldCompleted[approvalStep];
      if (typeof value === "string" && value.trim()) completed[approvalStep] = value.trim();
    }
    // The old single APPROVED_BY timestamp maps to the first saved approval seat.
    const legacyApprovedAt = oldCompleted.APPROVED_BY;
    if (!completed.APPROVED_BY_1 && typeof legacyApprovedAt === "string" && legacyApprovedAt.trim()) {
      completed.APPROVED_BY_1 = legacyApprovedAt.trim();
    }
  }
  const legacyCanvassedAt =
    o.completed && typeof o.completed === "object"
      ? (o.completed as Record<string, unknown>).CANVASSED_BY
      : null;
  const canvassedAt =
    typeof o.canvassedAt === "string" && o.canvassedAt.trim()
      ? o.canvassedAt.trim()
      : typeof legacyCanvassedAt === "string" && legacyCanvassedAt.trim()
        ? legacyCanvassedAt.trim()
        : null;

  return {
    approvedBy,
    approverAgentIds: approvedBy.flatMap((seat) => seat.agentId ? [seat.agentId] : []),
    approvedByAgentId: approvedBy[0]?.agentId ?? null,
    canvassedByAgentId:
      typeof o.canvassedByAgentId === "string" && o.canvassedByAgentId.trim()
        ? o.canvassedByAgentId.trim()
        : null,
    canvassedAt,
    // Legacy CANVASSED_BY and APPROVED_BY both become the first approval level.
    proceduralStep: step,
    completed,
  };
}

export function itemRequisitionProceduralStatusLabel(
  step: ItemRequisitionProceduralStep | null | undefined,
  meta?: ItemRequisitionApprovalMeta | null,
): string | null {
  if (!step || step === "DONE") return null;
  if (isItemRequisitionAwaitingCanvass(meta)) return "TO BE CANVASSED BY";
  return formatNeedsToBeProceduralLabel(ITEM_REQUISITION_APPROVAL_STEP_LABELS[step]);
}

export function isItemRequisitionAwaitingCanvass(
  meta: ItemRequisitionApprovalMeta | null | undefined,
): boolean {
  return Boolean(meta && meta.proceduralStep !== "DONE" && meta.completed.APPROVED_BY_1 && !meta.canvassedAt);
}

export function itemRequisitionAssigneeIdForStep(
  meta: ItemRequisitionApprovalMeta,
  step: ItemRequisitionApprovalStep,
): string | null {
  return meta.approvedBy.find((seat) => seat.level === stepLevel(step))?.agentId ?? null;
}

/** Board assignment is a routing hint only; approval authority comes from saved seats. */
export function currentItemRequisitionStepBoardAssigneeId(meta: ItemRequisitionApprovalMeta): string | null {
  if (meta.proceduralStep === "DONE") return null;
  // The requestor's team lead approves before canvass. Once that first seat is
  // complete, route through the canvasser before continuing to seat #2.
  if (meta.completed.APPROVED_BY_1 && !meta.canvassedAt) {
    return meta.canvassedByAgentId;
  }
  return itemRequisitionAssigneeIdForStep(meta, meta.proceduralStep);
}

export function nextItemRequisitionApprovalStep(
  step: ItemRequisitionProceduralStep,
  approvedBy: readonly ItemRequisitionApprovedBySeat[] = [],
): ItemRequisitionProceduralStep {
  if (step === "DONE") return "DONE";
  const next = stepForLevel(stepLevel(step) + 1);
  return next && approvedBy.some((seat) => seat.level === stepLevel(next)) ? next : "DONE";
}

/** Only the agent saved on the current Approved By seat may complete it. */
export function canCompleteItemRequisitionApprovalStep(opts: {
  meta: ItemRequisitionApprovalMeta;
  actorAgentId: string | null;
  ticketAssignedAgentId?: string | null;
}): { ok: true } | { ok: false; error: string } {
  const { meta, actorAgentId } = opts;
  if (meta.proceduralStep === "DONE") {
    return { ok: false, error: "All Item Requisition Slip approval levels are already complete." };
  }
  if (isItemRequisitionAwaitingCanvass(meta)) {
    return { ok: false, error: "Complete canvass work and save item pricing before the next approval." };
  }
  const seatAgentId = itemRequisitionAssigneeIdForStep(meta, meta.proceduralStep);
  if (!seatAgentId) {
    return {
      ok: false,
      error: `${ITEM_REQUISITION_APPROVAL_STEP_LABELS[meta.proceduralStep]} has no assigned approver. Set the seat in Ticket Controls.`,
    };
  }
  if (!actorAgentId || actorAgentId !== seatAgentId) {
    return { ok: false, error: `Only the saved ${ITEM_REQUISITION_APPROVAL_STEP_LABELS[meta.proceduralStep]} agent can approve this level.` };
  }
  return { ok: true };
}

export function completeItemRequisitionApprovalStep(
  meta: ItemRequisitionApprovalMeta,
): ItemRequisitionApprovalMeta {
  if (meta.proceduralStep === "DONE") return meta;
  const step = meta.proceduralStep;
  return {
    ...meta,
    proceduralStep:
      step === "APPROVED_BY_1" && !meta.canvassedAt && nextItemRequisitionApprovalStep(step, meta.approvedBy) === "DONE"
        ? "APPROVED_BY_1"
        : nextItemRequisitionApprovalStep(step, meta.approvedBy),
    completed: { ...meta.completed, [step]: new Date().toISOString() },
  };
}

/** SuperAdmin may clear canvass details without changing approval progress. */
export function undoItemRequisitionCanvass(
  meta: ItemRequisitionApprovalMeta,
): { ok: true; meta: ItemRequisitionApprovalMeta } | { ok: false; error: string } {
  if (!meta.canvassedAt) return { ok: false, error: "Canvass work has not been completed yet." };
  return { ok: true, meta: { ...meta, canvassedByAgentId: null, canvassedAt: null } };
}

export function applyItemRequisitionApprovalAssignees(
  meta: ItemRequisitionApprovalMeta,
  assignees: Partial<ItemRequisitionApprovalAssignees> & { approvedByAgentId?: string | null },
): ItemRequisitionApprovalMeta {
  let approvedBy = meta.approvedBy;
  if (assignees.approvedBy !== undefined) {
    approvedBy = normalizeItemRequisitionApprovedBySeats(assignees.approvedBy);
  } else if (assignees.approvedByAgentId !== undefined) {
    const existing = meta.approvedBy.filter((seat) => seat.level !== 1);
    approvedBy = normalizeItemRequisitionApprovedBySeats([
      { level: 1, agentId: assignees.approvedByAgentId, label: "Approved By #1" },
      ...existing,
    ]);
  }
  return {
    ...meta,
    canvassedByAgentId:
      assignees.canvassedByAgentId !== undefined ? assignees.canvassedByAgentId : meta.canvassedByAgentId,
    approvedBy,
    approvedByAgentId: approvedBy[0]?.agentId ?? null,
  };
}

export function setItemRequisitionApprovalSeat(
  meta: ItemRequisitionApprovalMeta,
  step: ItemRequisitionApprovalStep,
  agentId: string | null,
): ItemRequisitionApprovalMeta {
  const level = stepLevel(step);
  const seats = meta.approvedBy.filter((seat) => seat.level !== level);
  seats.push({ level, agentId, label: ITEM_REQUISITION_APPROVAL_STEP_LABELS[step] });
  const approvedBy = normalizeItemRequisitionApprovedBySeats(seats);
  return { ...meta, approvedBy, approvedByAgentId: approvedBy[0]?.agentId ?? null };
}
