/** Maps Item Requisition Slip procedural seats into the shared ApprovalStep contract. */

import type { ApprovalStep } from "@/components/ui/approval-stepper";
import {
  ITEM_REQUISITION_APPROVAL_STEPS,
  ITEM_REQUISITION_APPROVAL_STEP_LABELS,
  itemRequisitionAssigneeIdForStep,
  isItemRequisitionAwaitingCanvass,
  type ItemRequisitionApprovalMeta,
} from "@/modules/requests/item-requisition-approval";

export function itemRequisitionApprovalUiSteps(args: {
  meta: ItemRequisitionApprovalMeta;
  agentNameById: (agentId: string | null) => string | null;
}): ApprovalStep[] {
  const { meta, agentNameById } = args;
  const awaitingCanvass = isItemRequisitionAwaitingCanvass(meta);
  const approvalSteps: ApprovalStep[] = ITEM_REQUISITION_APPROVAL_STEPS.map((step) => {
    const decidedAt = meta.completed[step] ?? null;
    const isCurrent = !awaitingCanvass && !decidedAt && meta.proceduralStep === step;
    return {
      id: step,
      label: ITEM_REQUISITION_APPROVAL_STEP_LABELS[step],
      state: decidedAt ? "done" : isCurrent ? "current" : "upcoming",
      actorName: agentNameById(itemRequisitionAssigneeIdForStep(meta, step)),
      decidedAt,
    };
  });
  approvalSteps.splice(1, 0, {
    id: "CANVASSED_BY",
    label: "CANVASSED BY",
    actorName: agentNameById(meta.canvassedByAgentId),
    decidedAt: meta.canvassedAt,
    state: meta.canvassedAt || meta.proceduralStep === "DONE" ? "done" : awaitingCanvass ? "current" : "upcoming",
  });
  return approvalSteps;
}
