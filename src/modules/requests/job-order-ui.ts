/** Maps Job Order procedural seats into the shared ApprovalStep contract. */

import type { ApprovalStep } from "@/components/ui/approval-stepper";
import { jobOrderKpiCreditAgentIds } from "@/modules/requests/job-order-workers";
import {
  JOB_ORDER_APPROVAL_STEP_LABELS,
  jobOrderApprovalStepsFor,
  jobOrderAssigneeIdForStep,
  isJobOrderCurrentStepLastApprover,
  isJobOrderExecutionWorkspaceOpen,
  type JobOrderApprovalMeta,
} from "@/modules/requests/job-order-approval";

export function jobOrderApprovalUiSteps(args: {
  meta: JobOrderApprovalMeta;
  hasJobOutput?: boolean;
  ticketAssignedAgentId?: string | null;
  agentNameById: (agentId: string | null) => string | null;
}): ApprovalStep[] {
  const { meta, agentNameById } = args;
  const awaitingExecution = args.hasJobOutput !== undefined && isJobOrderExecutionWorkspaceOpen(meta) && isJobOrderCurrentStepLastApprover(meta) && (!meta.executionAssignedAt || !args.hasJobOutput);
  const steps: ApprovalStep[] = jobOrderApprovalStepsFor(meta).map((step) => {
    const decidedAt = meta.completed[step] ?? null;
    const isCurrent = !decidedAt && meta.proceduralStep === step && !awaitingExecution;
    return {
      id: step,
      label: JOB_ORDER_APPROVAL_STEP_LABELS[step],
      state: decidedAt ? "done" : isCurrent ? "current" : "upcoming",
      actorName: agentNameById(jobOrderAssigneeIdForStep(meta, step)),
      decidedAt,
    };
  });
  if (awaitingExecution) {
    const confirmationIndex = steps.findIndex(step => step.id === meta.proceduralStep);
    steps.splice(confirmationIndex, 0, {
      id: "EXECUTION", label: meta.executionAssignedAt ? "JOB OUTPUT" : "ASSIGN PERSONNEL", state: "current",
      actorName: jobOrderKpiCreditAgentIds({
        meta,
        ticketAssignedAgentId:
          meta.pendingExecutionAssigneeAgentId ||
          (meta.executionAssignedAt ? args.ticketAssignedAgentId : null),
      })
        .map(agentNameById)
        .filter(Boolean)
        .join(" · ") || null,
      decidedAt: null,
    });
  }
  return steps;
}
