/** Sequential approval workflow for Item Requisition Slip. */

import { formatNeedsToBeProceduralLabel } from "@/modules/requests/procedural-status-label";

/** Legacy two-step flow remains readable; configured paths carry three approvers after canvassing. */
export const ITEM_REQUISITION_APPROVAL_STEPS = [
  "CANVASSED_BY",
  "APPROVED_BY",
  "REQUESTOR_LEAD",
  "TEAM_LEAD",
  "CORTEZ_APPROVAL",
] as const;

export type ItemRequisitionApprovalStep = (typeof ITEM_REQUISITION_APPROVAL_STEPS)[number];
export type ItemRequisitionProceduralStep = ItemRequisitionApprovalStep | "DONE";

export type ItemRequisitionApprovalAssignees = {
  canvassedByAgentId: string | null;
  approvedByAgentId: string | null;
  /** Present for the configured three-approver chain; Canvassed By stays a separate assignment. */
  approverAgentIds?: string[];
};

export type ItemRequisitionApprovalMeta = ItemRequisitionApprovalAssignees & {
  proceduralStep: ItemRequisitionProceduralStep;
  completed: Partial<Record<ItemRequisitionApprovalStep, string>>;
};

export const ITEM_REQUISITION_APPROVAL_STEP_LABELS: Record<ItemRequisitionApprovalStep, string> = {
  CANVASSED_BY: "CANVASSED BY",
  APPROVED_BY: "APPROVED BY",
  REQUESTOR_LEAD: "REQUESTOR'S LEAD",
  TEAM_LEAD: "SEND-TO TEAM LEAD",
  CORTEZ_APPROVAL: "CORTEZ, ROCELYN",
};

export const ITEM_REQUISITION_APPROVAL_FIELD_LABELS: Record<
  keyof ItemRequisitionApprovalAssignees,
  string
> = {
  canvassedByAgentId: "Canvassed By",
  approvedByAgentId: "Approved By",
  approverAgentIds: "Approvers",
};

export function itemRequisitionApprovalStepsFor(
  meta: Pick<ItemRequisitionApprovalMeta, "approverAgentIds"> | null | undefined,
): ItemRequisitionApprovalStep[] {
  return meta?.approverAgentIds?.length
    ? ["CANVASSED_BY", "REQUESTOR_LEAD", "TEAM_LEAD", "CORTEZ_APPROVAL"]
    : ["CANVASSED_BY", "APPROVED_BY"];
}

export function defaultItemRequisitionApprovalMeta(): ItemRequisitionApprovalMeta {
  return {
    canvassedByAgentId: null,
    approvedByAgentId: null,
    proceduralStep: "CANVASSED_BY",
    completed: {},
  };
}

export function isItemRequisitionApprovalStep(value: unknown): value is ItemRequisitionApprovalStep {
  return (
    typeof value === "string" &&
    (ITEM_REQUISITION_APPROVAL_STEPS as readonly string[]).includes(value)
  );
}

export function parseItemRequisitionApprovalMeta(
  raw: unknown,
): ItemRequisitionApprovalMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const approverAgentIds = Array.isArray(o.approverAgentIds)
    ? [...new Set(o.approverAgentIds.filter((id): id is string => typeof id === "string" && !!id.trim()).map((id) => id.trim()))]
    : undefined;
  const parsedBase = {
    approverAgentIds,
  };
  const validSteps = itemRequisitionApprovalStepsFor(parsedBase);
  const step =
    o.proceduralStep === "DONE"
      ? "DONE"
      : isItemRequisitionApprovalStep(o.proceduralStep) && validSteps.includes(o.proceduralStep)
        ? o.proceduralStep
        : "CANVASSED_BY";
  const completed: ItemRequisitionApprovalMeta["completed"] = {};
  if (o.completed && typeof o.completed === "object") {
    for (const key of validSteps) {
      const v = (o.completed as Record<string, unknown>)[key];
      if (typeof v === "string" && v.trim()) completed[key] = v.trim();
    }
  }
  return {
    canvassedByAgentId: typeof o.canvassedByAgentId === "string" ? o.canvassedByAgentId : null,
    approvedByAgentId: typeof o.approvedByAgentId === "string" ? o.approvedByAgentId : null,
    ...(approverAgentIds ? { approverAgentIds } : {}),
    proceduralStep: step,
    completed,
  };
}

export function itemRequisitionProceduralStatusLabel(
  step: ItemRequisitionProceduralStep | null | undefined,
): string | null {
  if (!step || step === "DONE") return null;
  return formatNeedsToBeProceduralLabel(ITEM_REQUISITION_APPROVAL_STEP_LABELS[step]);
}

export function itemRequisitionAssigneeIdForStep(
  meta: ItemRequisitionApprovalMeta,
  step: ItemRequisitionApprovalStep,
): string | null {
  if (step === "CANVASSED_BY") return meta.canvassedByAgentId;
  if (step === "APPROVED_BY") return meta.approvedByAgentId;
  const index = ["REQUESTOR_LEAD", "TEAM_LEAD", "CORTEZ_APPROVAL"].indexOf(step);
  return index >= 0 ? meta.approverAgentIds?.[index] ?? null : null;
}

export function itemRequisitionApprovalAgentIds(meta: ItemRequisitionApprovalMeta): string[] {
  return [...new Set([
    meta.canvassedByAgentId,
    meta.approvedByAgentId,
    ...(meta.approverAgentIds ?? []),
  ].filter((id): id is string => Boolean(id)))];
}

export function currentItemRequisitionStepBoardAssigneeId(
  meta: ItemRequisitionApprovalMeta,
): string | null {
  if (meta.proceduralStep === "DONE") return null;
  return itemRequisitionAssigneeIdForStep(meta, meta.proceduralStep);
}

export function nextItemRequisitionApprovalStep(
  meta: ItemRequisitionApprovalMeta,
  step: ItemRequisitionProceduralStep,
): ItemRequisitionProceduralStep {
  if (step === "DONE") return "DONE";
  const steps = itemRequisitionApprovalStepsFor(meta);
  const idx = steps.indexOf(step);
  if (idx < 0) return "CANVASSED_BY";
  if (idx >= steps.length - 1) return "DONE";
  return steps[idx + 1]!;
}

export function canCompleteItemRequisitionApprovalStep(opts: {
  meta: ItemRequisitionApprovalMeta;
  actorAgentId: string | null;
  ticketAssignedAgentId: string | null;
}): { ok: true } | { ok: false; error: string } {
  const { meta, actorAgentId, ticketAssignedAgentId } = opts;
  if (meta.proceduralStep === "DONE") {
    return { ok: false, error: "All item requisition approval steps are already complete." };
  }
  if (!ticketAssignedAgentId) {
    return { ok: false, error: "Assign this request on the Assignment Board before completing the approval step." };
  }
  if (!actorAgentId || actorAgentId !== ticketAssignedAgentId) {
    return { ok: false, error: "Only the assigned personnel can complete this approval step." };
  }
  const requiredAssignee = currentItemRequisitionStepBoardAssigneeId(meta);
  if (requiredAssignee && requiredAssignee !== ticketAssignedAgentId) {
    return { ok: false, error: "Assign this request to the person named for the current approval step." };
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
    proceduralStep: nextItemRequisitionApprovalStep(meta, step),
    completed: { ...meta.completed, [step]: new Date().toISOString() },
  };
}

export function undoItemRequisitionCanvass(
  meta: ItemRequisitionApprovalMeta,
): { ok: true; meta: ItemRequisitionApprovalMeta } | { ok: false; error: string } {
  const approvalSteps = itemRequisitionApprovalStepsFor(meta).filter((step) => step !== "CANVASSED_BY");
  if (meta.proceduralStep === "DONE" || approvalSteps.some((step) => meta.completed[step])) {
    return { ok: false, error: "Cannot undo Canvassed By after an approver has completed their step." };
  }
  if (!meta.completed.CANVASSED_BY && meta.proceduralStep === "CANVASSED_BY") {
    return { ok: false, error: "Canvassed By has not been completed yet." };
  }
  const { CANVASSED_BY: _removed, ...restCompleted } = meta.completed;
  return {
    ok: true,
    meta: { ...meta, canvassedByAgentId: null, proceduralStep: "CANVASSED_BY", completed: restCompleted },
  };
}

export function applyItemRequisitionApprovalAssignees(
  meta: ItemRequisitionApprovalMeta,
  assignees: Partial<ItemRequisitionApprovalAssignees>,
): ItemRequisitionApprovalMeta {
  return {
    ...meta,
    canvassedByAgentId:
      assignees.canvassedByAgentId !== undefined ? assignees.canvassedByAgentId : meta.canvassedByAgentId,
    approvedByAgentId:
      assignees.approvedByAgentId !== undefined ? assignees.approvedByAgentId : meta.approvedByAgentId,
    ...(assignees.approverAgentIds !== undefined ? { approverAgentIds: assignees.approverAgentIds } : {}),
  };
}
