/** Tenant-wide thresholds that affect Work Plan approval routing. */
export const WORK_PLAN_APPROVAL_SETTING_KEY = "work_plan_approval_routing";

export type WorkPlanApprovalSettings = {
  /** Budget strictly above this amount adds the selected team's parent approver. */
  parentBudgetThreshold: number;
  /**
   * Requesting Party section ids that may include HR on the recommendation path.
   * `null` = legacy all Parties (HR included whenever HR resolves).
   * `[]` = HR never included.
   * Non-empty = only listed Parties get HR.
   */
  hrEligibleTeamIds: string[] | null;
  /**
   * Requesting Party section ids that may use absent-next routing (levels 1–2).
   * `null` = all Parties (legacy until Superadmin configures).
   * `[]` = feature off for everyone.
   * Non-empty = only listed Parties.
   */
  absentNextEligibleTeamIds: string[] | null;
  /**
   * When true (and the Party is on the absent-next allow-list), the Work Plan
   * requestor may mark the first approver as not present before any seat acts.
   */
  absentNextAllowRequestor: boolean;
};

export const DEFAULT_WORK_PLAN_APPROVAL_SETTINGS: WorkPlanApprovalSettings = {
  parentBudgetThreshold: 3001,
  // Preserve prior production behavior until Superadmin configures an allow-list.
  hrEligibleTeamIds: null,
  absentNextEligibleTeamIds: null,
  absentNextAllowRequestor: false,
};

function parseTeamIdAllowList(
  body: Record<string, unknown>,
  key: "hrEligibleTeamIds" | "absentNextEligibleTeamIds",
  fallback: string[] | null,
): string[] | null {
  if (!Object.prototype.hasOwnProperty.call(body, key)) {
    return fallback;
  }
  const raw = body[key];
  if (raw === null) return null;
  if (Array.isArray(raw)) {
    return [
      ...new Set(
        raw
          .map((id) => (typeof id === "string" ? id.trim() : ""))
          .filter(Boolean),
      ),
    ];
  }
  return [];
}

export function parseWorkPlanApprovalSettings(
  raw: unknown,
): WorkPlanApprovalSettings {
  const body = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const thresholdRaw = body.parentBudgetThreshold;
  const threshold = typeof thresholdRaw === "number" ? thresholdRaw : Number.NaN;

  const allowRequestorRaw = body.absentNextAllowRequestor;
  return {
    parentBudgetThreshold:
      Number.isFinite(threshold) && threshold >= 0
        ? threshold
        : DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.parentBudgetThreshold,
    hrEligibleTeamIds: parseTeamIdAllowList(
      body,
      "hrEligibleTeamIds",
      DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.hrEligibleTeamIds,
    ),
    absentNextEligibleTeamIds: parseTeamIdAllowList(
      body,
      "absentNextEligibleTeamIds",
      DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.absentNextEligibleTeamIds,
    ),
    absentNextAllowRequestor:
      typeof allowRequestorRaw === "boolean"
        ? allowRequestorRaw
        : DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.absentNextAllowRequestor,
  };
}

function partyOnAllowList(
  requestingPartySectionId: string | null | undefined,
  eligibleTeamIds: string[] | null | undefined,
): boolean {
  if (eligibleTeamIds == null) return true;
  const partyId = (requestingPartySectionId ?? "").trim();
  if (!partyId) return false;
  return eligibleTeamIds.some((id) => id.trim() === partyId);
}

/** True when HR should be appended for this Requesting Party section. */
export function workPlanPartyAllowsHrSeat(
  requestingPartySectionId: string | null | undefined,
  hrEligibleTeamIds: string[] | null | undefined,
): boolean {
  return partyOnAllowList(requestingPartySectionId, hrEligibleTeamIds);
}

/** True when absent-next tagging is enabled for this Requesting Party section. */
export function workPlanPartyAllowsAbsentNext(
  requestingPartySectionId: string | null | undefined,
  absentNextEligibleTeamIds: string[] | null | undefined,
): boolean {
  return partyOnAllowList(requestingPartySectionId, absentNextEligibleTeamIds);
}
