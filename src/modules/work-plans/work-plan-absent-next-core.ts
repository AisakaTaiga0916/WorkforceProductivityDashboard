/**
 * Pure helpers for Work Plan “next approver not present” routing (levels 1–2).
 * Safe for client bundles — no Prisma / roster imports.
 */

import type { TravelOrderApprovalLevelStored } from "@/modules/work-plans/travel-order";

export const WORK_PLAN_ABSENT_NEXT_MAX_LEVEL = 2;

export type WorkPlanAbsentNextTag = {
  absentNext: true;
  absentRemarks: string;
  skippedAgentId: string;
  routedToAgentId: string | null;
  taggedByAgentId: string;
  taggedAt: string;
};

/**
 * True when this seat may tag the next approver absent (levels 1–2 with a next seat).
 */
export function canTagAbsentNextOnLevel(
  level: number,
  totalLevels: number,
): boolean {
  return (
    level >= 1 &&
    level <= WORK_PLAN_ABSENT_NEXT_MAX_LEVEL &&
    totalLevels > level
  );
}

function renumberLevels(
  levels: TravelOrderApprovalLevelStored[],
): TravelOrderApprovalLevelStored[] {
  return levels
    .sort((a, b) => a.level - b.level)
    .map((lvl, index) => ({ ...lvl, level: index + 1 }));
}

/**
 * Mark current seat + either:
 * - rewrite next seat to an on-path reports-to (and drop later duplicates), or
 * - drop the skipped next seat when they are last / reports-to is off-path
 *   so approvals stop after the current seat (no auto-add outside the snapshot).
 */
export function applyAbsentNextRouting(input: {
  levels: TravelOrderApprovalLevelStored[];
  currentLevel: number;
  remarks: string;
  taggedByAgentId: string;
  /** Org-chart reports-to; may be null when unresolved — then skip/drop next seat. */
  routedToAgentId: string | null;
  taggedAt?: string;
}): TravelOrderApprovalLevelStored[] {
  const remarks = input.remarks.trim();
  if (!remarks) {
    throw new Error(
      "Remarks are required when tagging the next approver as not present.",
    );
  }
  if (!canTagAbsentNextOnLevel(input.currentLevel, input.levels.length)) {
    throw new Error(
      "Absent-next routing is only available on approval levels 1 and 2.",
    );
  }
  const nextLevel = input.currentLevel + 1;
  const next = input.levels.find((lvl) => lvl.level === nextLevel);
  const skippedAgentId = next?.agentId?.trim() || "";
  if (!skippedAgentId) {
    throw new Error("There is no next approver to mark as not present.");
  }

  const routedRaw = input.routedToAgentId?.trim() || "";
  const routedToAgentId =
    routedRaw && routedRaw !== skippedAgentId ? routedRaw : null;
  const onLaterSeat = Boolean(
    routedToAgentId &&
      input.levels.some(
        (lvl) =>
          lvl.level > nextLevel &&
          (lvl.agentId?.trim() || "") === routedToAgentId,
      ),
  );

  const taggedAt = input.taggedAt ?? new Date().toISOString();
  const currentTagged: TravelOrderApprovalLevelStored = {
    ...input.levels.find((lvl) => lvl.level === input.currentLevel)!,
    absentNext: true,
    absentRemarks: remarks,
    skippedAgentId,
    routedToAgentId: onLaterSeat ? routedToAgentId : null,
    taggedByAgentId: input.taggedByAgentId.trim(),
    taggedAt,
  };

  if (onLaterSeat && routedToAgentId) {
    const rewritten = input.levels.map((lvl) => {
      if (lvl.level === input.currentLevel) return currentTagged;
      if (lvl.level === nextLevel) {
        return {
          ...lvl,
          agentId: routedToAgentId,
          approvedAt: null,
          approvedByAgentId: null,
        };
      }
      return lvl;
    });
    const deduped = rewritten.filter((lvl) => {
      if (lvl.level <= nextLevel) return true;
      return (lvl.agentId?.trim() || "") !== routedToAgentId;
    });
    return renumberLevels(deduped);
  }

  // Skip/drop the absent next seat (and do not invent an off-path replacement).
  // Approvals continue with whatever seats remain after the current one, or end
  // here when the skipped person was last on the path.
  const kept = input.levels
    .filter((lvl) => lvl.level !== nextLevel)
    .map((lvl) =>
      lvl.level === input.currentLevel ? currentTagged : lvl,
    );
  return renumberLevels(kept);
}

/**
 * Requestor marks the first approver as not present before any seat has acted.
 * Same on-path / drop rules as absent-next, without approving a current seat.
 * Audit fields are stored on the seat that becomes level 1 after routing.
 */
export function applyRequestorAbsentFirstApprover(input: {
  levels: TravelOrderApprovalLevelStored[];
  remarks: string;
  taggedByAgentId: string;
  routedToAgentId: string | null;
  taggedAt?: string;
}): TravelOrderApprovalLevelStored[] {
  const remarks = input.remarks.trim();
  if (!remarks) {
    throw new Error(
      "Remarks are required when tagging the first approver as not present.",
    );
  }
  if (input.levels.length < 1) {
    throw new Error("There is no first approver to mark as not present.");
  }
  if (input.levels.some((lvl) => Boolean(lvl.approvedAt))) {
    throw new Error(
      "The first approver can only be marked not present before any approval is recorded.",
    );
  }

  const sorted = [...input.levels].sort((a, b) => a.level - b.level);
  const first = sorted[0]!;
  const skippedAgentId = first.agentId?.trim() || "";
  if (!skippedAgentId) {
    throw new Error("There is no first approver to mark as not present.");
  }

  const routedRaw = input.routedToAgentId?.trim() || "";
  const routedToAgentId =
    routedRaw && routedRaw !== skippedAgentId ? routedRaw : null;
  const onLaterSeat = Boolean(
    routedToAgentId &&
      sorted.some(
        (lvl) =>
          lvl.level > first.level &&
          (lvl.agentId?.trim() || "") === routedToAgentId,
      ),
  );
  const taggedAt = input.taggedAt ?? new Date().toISOString();
  const tagFields = {
    absentNext: true as const,
    taggedByRequestor: true as const,
    absentRemarks: remarks,
    skippedAgentId,
    routedToAgentId: onLaterSeat ? routedToAgentId : null,
    taggedByAgentId: input.taggedByAgentId.trim(),
    taggedAt,
  };

  if (onLaterSeat && routedToAgentId) {
    const rewritten = sorted.map((lvl) => {
      if (lvl.level === first.level) {
        return {
          ...lvl,
          agentId: routedToAgentId,
          approvedAt: null,
          approvedByAgentId: null,
          ...tagFields,
        };
      }
      return lvl;
    });
    const deduped = rewritten.filter((lvl) => {
      if (lvl.level <= first.level) return true;
      return (lvl.agentId?.trim() || "") !== routedToAgentId;
    });
    return renumberLevels(deduped);
  }

  // Drop the first seat; stamp the audit tag on the new first remaining seat.
  const rest = sorted.filter((lvl) => lvl.level !== first.level);
  if (rest.length === 0) {
    throw new Error(
      "Cannot mark the only approver as not present — there is no remaining seat.",
    );
  }
  const stamped = rest.map((lvl, index) =>
    index === 0 ? { ...lvl, ...tagFields } : lvl,
  );
  return renumberLevels(stamped);
}
