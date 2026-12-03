/**
 * Trip ticket on Work Plans adjusts the recommended approval chain:
 * when trip ticket is on, Rocelyn Cortez is removed from the sequence
 * (leader-chain after reports-to, and Audit Team terminal alike).
 */

const ROCELYN_NAME_RE = /rocelyn/i;
/** Known merged source id for Cortez, Rocelyn Gantilis in production HRIS. */
export const ROCELYN_MERGED_SOURCE_USER_ID = "1842";

export function isRocelynWorkPlanApprover(person: {
  agentName?: string | null;
  name?: string | null;
  mergedSourceUserId?: string | null;
}): boolean {
  const merged = String(person.mergedSourceUserId ?? "").trim();
  if (merged && merged === ROCELYN_MERGED_SOURCE_USER_ID) return true;
  const name = (person.agentName ?? person.name ?? "").trim();
  return Boolean(name && ROCELYN_NAME_RE.test(name));
}

export function filterRocelynFromWorkPlanSeats<
  T extends {
    agentId?: string | null;
    agentName?: string | null;
    mergedSourceUserId?: string | null;
    sequenceLevel?: number;
  },
>(seats: readonly T[]): T[] {
  const kept = seats.filter((seat) => !isRocelynWorkPlanApprover(seat));
  return kept.map((seat, index) =>
    seat.sequenceLevel != null
      ? { ...seat, sequenceLevel: index + 1 }
      : { ...seat },
  );
}
