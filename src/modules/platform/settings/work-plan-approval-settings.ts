/** Tenant-wide thresholds that affect Work Plan approval routing. */
export const WORK_PLAN_APPROVAL_SETTING_KEY = "work_plan_approval_routing";

export type WorkPlanApprovalSettings = {
  /** Budget strictly above this amount adds the selected team's parent approver. */
  parentBudgetThreshold: number;
  /**
   * Who may include HR on the recommendation path.
   * Entries are Requesting Party section ids and/or individual requestor
   * merged HRIS ids (shared-parent people-chart paths with no party).
   * `null` = legacy everyone (HR included whenever HR resolves).
   * `[]` = HR never included.
   * Non-empty = only listed Parties / individuals get HR.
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
  /**
   * When true, if the natural recommended path already has 3 or more seats,
   * exclude GM (and the Requesting Party reports-to / higher manager) from
   * that path before intake/submit snapshots it. HR/COO terminals are kept.
   */
  dropLastApproverWhenMultiple: boolean;
};

export const DEFAULT_WORK_PLAN_APPROVAL_SETTINGS: WorkPlanApprovalSettings = {
  parentBudgetThreshold: 3001,
  // Preserve prior production behavior until Superadmin configures an allow-list.
  hrEligibleTeamIds: null,
  absentNextEligibleTeamIds: null,
  absentNextAllowRequestor: false,
  dropLastApproverWhenMultiple: false,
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
  const dropLastRaw = body.dropLastApproverWhenMultiple;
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
    dropLastApproverWhenMultiple:
      typeof dropLastRaw === "boolean"
        ? dropLastRaw
        : DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.dropLastApproverWhenMultiple,
  };
}

/** True when a seat hint/designation marks the person as GM / General Manager. */
export function isWorkPlanGmSeatHint(hint: string | null | undefined): boolean {
  const raw = (hint ?? "").trim();
  if (!raw) return false;
  if (/^gm$/i.test(raw)) return true;
  return /\bgeneral\s+manager\b/i.test(raw);
}

/** Natural-seat count at which GM / reports-to may be excluded. */
export const WORK_PLAN_EXCLUDE_GM_MIN_NATURAL_SEATS = 3;

/** True when this person is treated as a GM on Work Plan paths. */
export function isWorkPlanGmPerson(input: {
  designation?: string | null;
  reportingTeamCount?: number;
  hint?: string | null;
}): boolean {
  if (isWorkPlanGmSeatHint(input.hint)) return true;
  if (isWorkPlanGmSeatHint(input.designation)) return true;
  const teamCount = input.reportingTeamCount ?? 0;
  // Multiple teams reporting to this person = GM / higher manager, even when
  // the HRIS designation string is blank or not "Personnel".
  return teamCount > 1;
}

/**
 * Drop fellow / peer GM seats for a GM requestor (or a shared-parent individual
 * child who sits alongside GMs). Keeps people-chart ancestors and HR/COO
 * terminals; removes other GMs who are not above the requestor.
 */
export function applyExcludeFellowGmSeatsWhenRequestorIsGm<
  T extends {
    sequenceLevel?: number;
    mergedSourceUserId?: string | null;
    hint?: string | null;
  },
>(
  seats: readonly T[],
  options: {
    /** Requestor is a GM, or an individual child of a shared parent (peer band). */
    excludeFellowGms: boolean;
    requestorMergedSourceUserId: string | null | undefined;
    isTerminalSeat?: (seat: T) => boolean;
    isGmSeat?: (seat: T) => boolean;
    reportingParentMergedId: (mergedSourceUserId: string) => string | null;
  },
): T[] {
  if (!options.excludeFellowGms) return [...seats];
  const requestorMerged = (options.requestorMergedSourceUserId ?? "").trim();
  if (!requestorMerged) return [...seats];
  const isTerminal = options.isTerminalSeat ?? (() => false);
  const isGm = options.isGmSeat ?? ((seat: T) => isWorkPlanGmSeatHint(seat.hint));

  const ancestorMergedIds = new Set<string>();
  let current = requestorMerged;
  const visiting = new Set<string>();
  while (current && !visiting.has(current)) {
    visiting.add(current);
    const parent = options.reportingParentMergedId(current)?.trim() || "";
    if (!parent || visiting.has(parent)) break;
    ancestorMergedIds.add(parent);
    current = parent;
  }

  const next = seats.filter((seat) => {
    if (isTerminal(seat)) return true;
    if (!isGm(seat)) return true;
    const merged = seat.mergedSourceUserId?.trim() || "";
    // Keep the requestor's own boss / chain; drop peer GMs only.
    return Boolean(merged && ancestorMergedIds.has(merged));
  });
  return next.map((seat, index) => ({
    ...seat,
    sequenceLevel: index + 1,
  }));
}

/**
 * When enabled and the natural path has 3+ seats, exclude GM / higher-manager
 * seats (trailing HR/COO terminals are kept) and renumber.
 */
export function applyDropLastApproverWhenMultiple<
  T extends { sequenceLevel?: number },
>(
  seats: readonly T[],
  enabled: boolean,
  options?: {
    isTerminalSeat?: (seat: T) => boolean;
    /** GM or Requesting Party reports-to / higher manager to omit when 3+. */
    isGmSeat?: (seat: T) => boolean;
  },
): T[] {
  if (!enabled) return [...seats];
  const isTerminal = options?.isTerminalSeat ?? (() => false);
  const isGm = options?.isGmSeat ?? (() => false);
  let terminalStart = seats.length;
  while (terminalStart > 0 && isTerminal(seats[terminalStart - 1]!)) {
    terminalStart -= 1;
  }
  const natural = seats.slice(0, terminalStart);
  const terminals = seats.slice(terminalStart);
  if (natural.length < WORK_PLAN_EXCLUDE_GM_MIN_NATURAL_SEATS) return [...seats];
  const withoutGm = natural.filter((seat) => !isGm(seat));
  // Never wipe the whole natural path if every seat was tagged GM.
  const nextNatural = withoutGm.length > 0 ? withoutGm : natural;
  return [...nextNatural, ...terminals].map((seat, index) => ({
    ...seat,
    sequenceLevel: index + 1,
  }));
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

/**
 * True when HR should be appended for this request.
 * Matches either the Requesting Party section id or the requestor's merged
 * HRIS id (individual / shared-parent paths) against the same allow-list.
 */
export function workPlanPartyAllowsHrSeat(
  requestingPartySectionId: string | null | undefined,
  hrEligibleTeamIds: string[] | null | undefined,
  requestorMergedSourceUserId?: string | null,
): boolean {
  if (hrEligibleTeamIds == null) return true;
  if (hrEligibleTeamIds.length === 0) return false;
  const eligible = new Set(
    hrEligibleTeamIds.map((id) => id.trim()).filter(Boolean),
  );
  const partyId = (requestingPartySectionId ?? "").trim();
  if (partyId && eligible.has(partyId)) return true;
  const merged = (requestorMergedSourceUserId ?? "").trim();
  if (merged && eligible.has(merged)) return true;
  return false;
}

/** True when absent-next tagging is enabled for this Requesting Party section. */
export function workPlanPartyAllowsAbsentNext(
  requestingPartySectionId: string | null | undefined,
  absentNextEligibleTeamIds: string[] | null | undefined,
): boolean {
  return partyOnAllowList(requestingPartySectionId, absentNextEligibleTeamIds);
}
