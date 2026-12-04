/**
 * COO seat on Work Plans.
 * The COO is identified by HRIS merged source id (or name fallback) and shown
 * as the COO's name in recommendations. The COO is auto-included only when a
 * direct report of the COO is in Personnel Involved (see the resolver), and is
 * otherwise removed from the sequence (leader-chain after reports-to, and Audit
 * Team terminal alike). Trip ticket is only a tag and does not change the chain.
 */

export const WORK_PLAN_COO_LABEL = "Rocelyn Cortez";
const WORK_PLAN_COO_NAME_RE = /rocelyn/i;
/** Known merged source id for the COO in production HRIS. */
export const WORK_PLAN_COO_MERGED_SOURCE_USER_ID = "1842";
/** @deprecated use WORK_PLAN_COO_MERGED_SOURCE_USER_ID */
export const ROCELYN_MERGED_SOURCE_USER_ID = WORK_PLAN_COO_MERGED_SOURCE_USER_ID;

export function isWorkPlanCooApprover(person: {
  agentName?: string | null;
  name?: string | null;
  mergedSourceUserId?: string | null;
}): boolean {
  const merged = String(person.mergedSourceUserId ?? "").trim();
  if (merged && merged === WORK_PLAN_COO_MERGED_SOURCE_USER_ID) return true;
  const name = (person.agentName ?? person.name ?? "").trim();
  return Boolean(name && WORK_PLAN_COO_NAME_RE.test(name));
}

export function filterCooFromWorkPlanSeats<
  T extends {
    agentId?: string | null;
    agentName?: string | null;
    mergedSourceUserId?: string | null;
    sequenceLevel?: number;
  },
>(seats: readonly T[]): T[] {
  const kept = seats.filter((seat) => !isWorkPlanCooApprover(seat));
  return kept.map((seat, index) =>
    seat.sequenceLevel != null
      ? { ...seat, sequenceLevel: index + 1 }
      : { ...seat },
  );
}

/** @deprecated use isWorkPlanCooApprover */
export const isRocelynWorkPlanApprover = isWorkPlanCooApprover;
/** @deprecated use filterCooFromWorkPlanSeats */
export const filterRocelynFromWorkPlanSeats = filterCooFromWorkPlanSeats;
