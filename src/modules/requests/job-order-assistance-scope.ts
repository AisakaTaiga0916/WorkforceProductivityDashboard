/**
 * Detect when Job Order execution assignee is outside Send-to department scope.
 */
import type { JobOrderApprovalMeta } from "@/modules/requests/job-order-approval";

/**
 * Resolve who owns Job Output / execution work.
 * Prefer pendingExecutionAssigneeAgentId once execution is saved — the live board
 * assignee can be re-pointed to the Confirmed By seat while executionAssignedAt
 * remains set, which must not strip the execution personnel of upload rights.
 */
export function resolveJobOrderExecutionAssigneeId(opts: {
  meta: JobOrderApprovalMeta | null | undefined;
  ticketAssignedAgentId?: string | null;
  /** @deprecated Ignored — pending is preferred whenever present. */
  greenLit?: boolean;
}): string | null {
  const pending = opts.meta?.pendingExecutionAssigneeAgentId?.trim() || null;
  const live = opts.ticketAssignedAgentId?.trim() || null;
  if (opts.meta?.executionAssignedAt) {
    return pending || live;
  }
  return pending || live;
}

/**
 * True when an execution assignee is set and is not in the send-to department roster.
 * Company-only send-to (no section) never forces Assistance Team via this helper.
 */
export function isJobOrderExecutionOutsideSendToDepartment(opts: {
  executionAssigneeAgentId: string | null | undefined;
  sendToOrgChartSectionId: string | null | undefined;
  sendToSectionAgentIds: ReadonlySet<string> | readonly string[];
}): boolean {
  const execId = opts.executionAssigneeAgentId?.trim() || null;
  const sectionId = opts.sendToOrgChartSectionId?.trim() || null;
  if (!execId || !sectionId) return false;
  const allowed =
    opts.sendToSectionAgentIds instanceof Set
      ? opts.sendToSectionAgentIds
      : new Set(opts.sendToSectionAgentIds);
  if (allowed.size === 0) return true;
  return !allowed.has(execId);
}
