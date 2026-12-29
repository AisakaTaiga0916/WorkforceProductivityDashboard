/**
 * Work Plan for Management Approval — replaces Field Assignment Travel Order create form.
 * Persisted on TravelOrder.workPlanMeta; approval chain follows org-chart layers
 * from the requestor up through Layer 2 (Layer 1 / top of the main org chart is excluded).
 */

import {
  buildApprovalLevelsFromOrgChartPath,
  emptyGatePassDraft,
  validateTravelOrderGatePass,
  type TravelOrderApprovalLevelDraft,
  type TravelOrderOrgChartPathSeat,
} from "@/modules/work-plans/travel-order";

export const WORK_PLAN_FORMAT_VERSION = "work_plan_v1" as const;

/** Most senior org-chart layer included in Work Plan approvals (Layer 1 is excluded). */
export const WORK_PLAN_APPROVAL_TOP_ORG_LAYER = 2;

export const WORK_PLAN_BUDGET_TEMPLATES = [
  "Fuel",
  "Toll",
  "Meals",
  "Lodging",
  "Transportation",
  "Supplies",
  "Miscellaneous",
] as const;

export type WorkPlanSectionId =
  | "general"
  | "details"
  | "people"
  | "budget"
  | "justification"
  | "results"
  | "approval";

export const WORK_PLAN_WIZARD_STEPS: Array<{
  id: WorkPlanSectionId;
  label: string;
  title: string;
}> = [
  { id: "general", label: "General", title: "I. General Information" },
  { id: "details", label: "Details", title: "II. Travel Order Details" },
  { id: "people", label: "People", title: "III. Personnel Involved" },
  { id: "budget", label: "Budget", title: "IV. Budget (optional)" },
  { id: "justification", label: "Justification", title: "V. Justification" },
  {
    id: "results",
    label: "Results",
    title: "VI. Expected Results / Key Deliverables (optional)",
  },
  { id: "approval", label: "Approval", title: "VII. Management Approval" },
];

export const WORK_PLAN_SECTION_CHECKLIST: Array<{
  id: WorkPlanSectionId;
  label: string;
}> = WORK_PLAN_WIZARD_STEPS.map(({ id, label }) => ({ id, label }));

export function isWorkPlanSectionComplete(
  sectionId: WorkPlanSectionId,
  draft: WorkPlanDraft,
): boolean {
  const m = draft.workPlan;
  switch (sectionId) {
    case "general":
      return isWorkPlanGeneralSectionComplete(m);
    case "details":
      return Boolean(
        m.activityProposedWorkPlan.trim() &&
        m.purposeObjective.trim() &&
        displayWorkPlanImplementationPeriod(m) &&
        workPlanVenueLabels(m).length > 0,
      );
    case "people":
      return isWorkPlanPeopleSectionComplete(m);
    case "budget":
      return isWorkPlanBudgetSectionComplete(m);
    case "justification":
      return Boolean(m.justification.trim());
    case "results": {
      // Align with Full submit: at least one complete row.
      const filled = m.expectedResults.filter(
        (r) => r.deliverable.trim() || r.targetDate.trim(),
      );
      if (filled.length === 0) return false;
      return filled.every((r) => r.deliverable.trim() && r.targetDate.trim());
    }
    case "approval":
      // All listed seats are required (optional flags ignored / treated as required).
      return (
        draft.approvalLevels.length > 0 &&
        draft.approvalLevels.every((l) => l.agentId.trim()) &&
        Boolean(draft.confirmationByAgentId.trim())
      );
    default:
      return false;
  }
}

/** @deprecated Legacy fixed seats — kept for reading older stored levels. */
export const WORK_PLAN_COO_ROLE = "COO" as const;
/** @deprecated Legacy fixed seats — kept for reading older stored levels. */
export const WORK_PLAN_CEO_ROLE = "CEO" as const;

/** @deprecated */
export const WORK_PLAN_COO_LABEL = "Chief Operating Officer (COO)";
/** @deprecated */
export const WORK_PLAN_CEO_LABEL = "Chief Executive Officer (CEO)";

/** @deprecated Position codes from the fixed COO/CEO era. */
export const WPMA_COO_POSITION_CODE = "WPMA_COO";
/** @deprecated */
export const WPMA_CEO_POSITION_CODE = "WPMA_CEO";

export type WorkPlanPersonnelMode = "only_me" | "me_and_others";

export type WorkPlanPersonnelRow = {
  /** Roster agent id when picked from company users (optional for free-typed names). */
  agentId?: string | null;
  name: string;
  positionDepartment: string;
  responsibilityRole: string;
  /** Tagged as a driver when Driver Present is on. */
  isDriver: boolean;
  /** Free-text vehicle description when this person is the driver. */
  vehicle?: string;
  /** Plate number for the driver's vehicle. */
  plateNumber?: string;
};

export type WorkPlanBudgetLine = {
  particulars: string;
  basisQuantity: string;
  amount: string;
};

export type WorkPlanExpectedResult = {
  deliverable: string;
  targetDate: string;
};

export type WorkPlanVenue = {
  label: string;
  /** @deprecated Unused in intake; visit Start/End buttons own timing. Kept for legacy meta. */
  startAt: string;
  /** @deprecated Unused in intake; visit Start/End buttons own timing. Kept for legacy meta. */
  endAt: string;
};

/** Optional travel block nested in the Work Plan (not a separate Travel Order). */
export type WorkPlanTravelLocation = {
  label: string;
};

export type WorkPlanTravelBlock = {
  locations: WorkPlanTravelLocation[];
  vehicle: string;
  plateNumber: string;
  driverPresent: boolean;
  driverAgentId: string;
  driverLicenseNo: string;
  /** Estimated departure (datetime-local string). */
  estDepartureAt: string;
  /** Estimated arrival (datetime-local string). */
  estArrivalAt: string;
};

export type WorkPlanMeta = {
  formatVersion: typeof WORK_PLAN_FORMAT_VERSION;
  /** Display label for Department / Business Unit (company name). */
  departmentBusinessUnit: string;
  /** Company team id for Department / BU select (nullable for legacy free-text). */
  departmentCompanyTeamId: string | null;
  /** Display label for Requesting Party (section / team name). */
  requestingParty: string;
  /** Org-chart section id for Requesting Party select. */
  requestingPartySectionId: string | null;
  /**
   * Requestor is a direct individual child of a shared parent (multiple teams +
   * individual reports). Requesting Party is not required; approval path is the
   * shared people-chart route for those siblings.
   */
  sharedParentIndividualPath?: boolean;
  /** Audit snapshot written when recommendations are applied / submitted. */
  approvalPathAudit?: {
    requestingPartySectionId: string;
    approverAgentIds: string[];
    confirmerAgentId: string;
    recordedAt: string;
    sharedParentIndividualPath?: boolean;
  } | null;
  personInChargeAgentId: string | null;
  personInChargeName: string | null;
  /** Internal draft metadata distinguishes the auto Party lead from a manual PIC choice. */
  personInChargeAutoAssigned?: boolean;
  personInChargeAutoPartySectionId?: string | null;
  datePrepared: string;
  /** Optional deadline for budget; not required when budget is skipped. */
  budgetRequiredBy: string;
  purposeObjective: string;
  /** Short activity title (required). */
  activityProposedWorkPlan: string;
  /** Optional longer activity detail / notes. */
  activityDetail: string;
  /**
   * Display / legacy period text. Prefer `implementationStartAt` (single day)
   * when present; this string is kept in sync for older readers and list chips.
   */
  implementationPeriod: string;
  /** Planned implementation date (YYYY-MM-DD). */
  implementationStartAt: string;
  /** Same as `implementationStartAt` (kept for legacy readers). */
  implementationEndAt: string;
  /** Joined venue labels (newline-separated) for older readers. */
  venueLocation: string;
  venues: WorkPlanVenue[];
  /**
   * Legacy optional outcome on the details step. Prefer Expected Results (VI);
   * kept for historical tickets that already stored a value.
   */
  expectedOutcome: string;
  personnel: WorkPlanPersonnelRow[];
  totalPersonnel: number;
  /** When true, personnel can be tagged as drivers. */
  driverPresent: boolean;
  budgetLines: WorkPlanBudgetLine[];
  totalEstimatedBudget: string;
  justification: string;
  expectedResults: WorkPlanExpectedResult[];
  /**
   * When true, budget is explicitly skipped (total ₱0). Prefer this over empty lines.
   * Does not create a Request for Payment.
   */
  budgetNotRequired: boolean;
  /** People step: requestor-only vs requestor + others. */
  personnelMode: WorkPlanPersonnelMode;
  /** Trip ticket tag on this Work Plan (optional travel fields). Does not change approvers. */
  includesTravel: boolean;
  /** When true, a gate pass is required for this work plan (departure/arrival capture). */
  gatePassIncluded?: boolean;
  /** When true, the COO seat is included in the approval sequence.
   * Auto-on only when Personnel Involved contains a direct report of the COO.
   */
  cooIncluded?: boolean;
  travel: WorkPlanTravelBlock | null;
  /** @deprecated Legacy "Add COO" value; recommendations use `cooIncluded`. */
  addCoo?: boolean;
  /**
   * Legacy Trip Ticket mode. Retired: it never shortens the approval chain and
   * is always written as false.
   */
  tripTicket: boolean;
  /**
   * Intake layout persisted on submit.
   * `"simple"` = Trip Ticket view (Purpose, Locations, Personnel, Approvals).
   * `"full"` = full Work Plan document. Omitted on legacy rows → treat as full.
   */
  layoutMode?: WorkPlanLayoutMode | null;
};

/** Create UI layout — hide vs show fields; never clears draft data. */
export type WorkPlanLayoutMode = "simple" | "full";

export type ValidateWorkPlanDraftOptions = {
  /** Defaults to `"full"` for backward compatibility. */
  mode?: WorkPlanLayoutMode;
};

/** Create-time draft for Work Plan (UI + offline). */
export type WorkPlanDraft = {
  workPlan: WorkPlanMeta;
  /** Sequential org-chart approval seats (layer above requestor → Layer 2). */
  approvalLevels: TravelOrderApprovalLevelDraft[];
  /** Management confirmer after the approval chain (To be Confirmed by). */
  confirmationByAgentId: string;
  /**
   * Intake layout. New drafts default to `"simple"`; resumed drafts without a
   * stored value use `"full"`.
   */
  layoutMode: WorkPlanLayoutMode;
};

export function normalizeWorkPlanLayoutMode(
  raw: unknown,
): WorkPlanLayoutMode | null {
  return raw === "simple" || raw === "full" ? raw : null;
}

/**
 * Resolve layout for emptyWorkPlanDraft.
 * - Explicit simple/full wins
 * - Hydrating any prior draft content without mode → full (legacy resume)
 * - Brand-new draft → simple
 */
export function resolveWorkPlanLayoutMode(
  partial?: Partial<WorkPlanDraft> | null,
): WorkPlanLayoutMode {
  const explicit = normalizeWorkPlanLayoutMode(partial?.layoutMode);
  if (explicit) return explicit;
  if (
    partial &&
    (partial.workPlan != null ||
      partial.approvalLevels != null ||
      (typeof partial.confirmationByAgentId === "string" &&
        partial.confirmationByAgentId.trim().length > 0))
  ) {
    return "full";
  }
  return "simple";
}

/** A Work Plan draft saved to the account (server), resumable from any device. */
export type WorkPlanSavedDraftDto = {
  id: string;
  title: string;
  companyTeamId: string | null;
  draft: WorkPlanDraft;
  createdAt: string;
  updatedAt: string;
};

export function emptyVenue(partial?: Partial<WorkPlanVenue>): WorkPlanVenue {
  return {
    label: partial?.label ?? "",
    startAt: partial?.startAt ?? "",
    endAt: partial?.endAt ?? "",
  };
}

export function joinWorkPlanVenues(venues: readonly WorkPlanVenue[]): string {
  return venues
    .map((v) => v.label.trim())
    .filter(Boolean)
    .join("\n");
}

/** Format YYYY-MM-DD start/end into the legacy `implementationPeriod` display string. */
export function formatWorkPlanImplementationPeriod(
  startAt: string,
  endAt: string,
): string {
  const start = startAt.trim();
  const end = endAt.trim();
  if (!start && !end) return "";
  if (start && (!end || end === start)) return start;
  if (!start) return end;
  return `${start} – ${end}`;
}

/** True when implementation is a single calendar day (end empty or equal to start). */
export function isWorkPlanImplementationSingleDay(meta: {
  implementationStartAt?: string | null;
  implementationEndAt?: string | null;
}): boolean {
  const start = (meta.implementationStartAt ?? "").trim();
  const end = (meta.implementationEndAt ?? "").trim();
  return Boolean(start && (!end || end === start));
}

/**
 * Prefer structured dates; fall back to legacy free-text `implementationPeriod`.
 */
export function displayWorkPlanImplementationPeriod(meta: {
  implementationPeriod?: string | null;
  implementationStartAt?: string | null;
  implementationEndAt?: string | null;
}): string {
  const fromDates = formatWorkPlanImplementationPeriod(
    meta.implementationStartAt ?? "",
    meta.implementationEndAt ?? "",
  );
  if (fromDates) return fromDates;
  return (meta.implementationPeriod ?? "").trim();
}

/** Try to pull YYYY-MM-DD start/end out of a legacy period string. */
export function parseImplementationPeriodDates(raw: string): {
  startAt: string;
  endAt: string;
} {
  const text = raw.trim();
  if (!text) return { startAt: "", endAt: "" };
  const range = text.match(
    /^(\d{4}-\d{2}-\d{2})\s*[–—-]\s*(\d{4}-\d{2}-\d{2})$/,
  );
  if (range) {
    return { startAt: range[1]!, endAt: range[2]! };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return { startAt: text, endAt: text };
  }
  return { startAt: "", endAt: "" };
}

export function filledWorkPlanVenues(
  meta: Pick<WorkPlanMeta, "venues" | "venueLocation">,
): WorkPlanVenue[] {
  const rows = (meta.venues ?? []).map((v) => emptyVenue(v));
  const labeled = rows.filter((v) => v.label.trim());
  if (labeled.length > 0) return labeled;
  return workPlanVenueLabels(meta).map((label) => emptyVenue({ label }));
}

/**
 * Record a stop added while the work plan or trip ticket is running.
 * Keeps the document venue list, the joined location text, and any travel block aligned.
 */
export function appendWorkPlanRunningVenue(
  meta: WorkPlanMeta,
  label: string,
): WorkPlanMeta {
  const trimmed = label.trim().slice(0, 300);
  const existing = (meta.venues ?? [])
    .map((venue) => emptyVenue(venue))
    .filter((venue) => venue.label.trim());
  const venues =
    existing.length > 0
      ? existing
      : workPlanVenueLabels(meta).map((venueLabel) =>
          emptyVenue({ label: venueLabel }),
        );
  venues.push(emptyVenue({ label: trimmed }));
  return {
    ...meta,
    venues,
    venueLocation: joinWorkPlanVenues(venues),
    travel: meta.travel
      ? {
          ...meta.travel,
          locations: [...(meta.travel.locations ?? []), { label: trimmed }],
        }
      : meta.travel,
  };
}

export function workPlanVenueLabels(
  meta: Pick<WorkPlanMeta, "venues" | "venueLocation">,
): string[] {
  const fromList = (meta.venues ?? [])
    .map((v) => v.label.trim())
    .filter(Boolean);
  if (fromList.length > 0) return fromList;
  const legacy = (meta.venueLocation ?? "").trim();
  if (!legacy) return [];
  return legacy
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function venuesFromPartial(partial?: Partial<WorkPlanMeta>): WorkPlanVenue[] {
  if (Array.isArray(partial?.venues) && partial!.venues!.length > 0) {
    return partial!.venues!.map((v) => emptyVenue(v));
  }
  const labels = workPlanVenueLabels({
    venues: [],
    venueLocation: partial?.venueLocation ?? "",
  });
  if (labels.length > 0) return labels.map((label) => emptyVenue({ label }));
  return [emptyVenue()];
}

export function emptyWorkPlanTravelBlock(
  partial?: Partial<WorkPlanTravelBlock>,
): WorkPlanTravelBlock {
  const locations =
    Array.isArray(partial?.locations) && partial!.locations!.length > 0
      ? partial!.locations!.map((l) => ({ label: l.label ?? "" }))
      : [{ label: "" }];
  return {
    locations,
    vehicle: partial?.vehicle ?? "",
    plateNumber: partial?.plateNumber ?? "",
    driverPresent: partial?.driverPresent === true,
    driverAgentId: partial?.driverAgentId ?? "",
    driverLicenseNo: partial?.driverLicenseNo ?? "",
    estDepartureAt: partial?.estDepartureAt ?? "",
    estArrivalAt: partial?.estArrivalAt ?? "",
  };
}

export function emptyPersonnelRow(
  partial?: Partial<WorkPlanPersonnelRow>,
): WorkPlanPersonnelRow {
  const isDriver = partial?.isDriver === true;
  return {
    agentId: partial?.agentId?.trim() || null,
    name: partial?.name ?? "",
    positionDepartment: partial?.positionDepartment ?? "",
    responsibilityRole: partial?.responsibilityRole ?? "",
    isDriver,
    vehicle: isDriver ? (partial?.vehicle ?? "").trim() : "",
    plateNumber: isDriver ? (partial?.plateNumber ?? "").trim() : "",
  };
}

export function normalizeWorkPlanPersonnelMode(
  raw: unknown,
): WorkPlanPersonnelMode {
  return raw === "me_and_others" ? "me_and_others" : "only_me";
}

export function isWorkPlanGeneralSectionComplete(meta: WorkPlanMeta): boolean {
  const partyOk =
    meta.sharedParentIndividualPath === true ||
    (Boolean(meta.requestingParty.trim()) &&
      Boolean(meta.requestingPartySectionId?.trim()));
  return Boolean(
    meta.departmentBusinessUnit.trim() &&
    partyOk &&
    (meta.personInChargeName?.trim() || meta.personInChargeAgentId?.trim()) &&
    meta.datePrepared.trim(),
  );
}

export function isWorkPlanBudgetSectionComplete(meta: WorkPlanMeta): boolean {
  if (meta.budgetNotRequired === true) return true;
  return meta.budgetLines.some(
    (l) => l.particulars.trim() && parseWorkPlanAmount(l.amount) != null,
  );
}

export function isWorkPlanPeopleSectionComplete(meta: WorkPlanMeta): boolean {
  const named = meta.personnel.filter((p) => p.name.trim());
  if (named.length === 0) return false;
  if (meta.personnelMode === "only_me" && named.length !== 1) return false;
  const rowsOk = named.every(
    (p) => p.name.trim() && p.responsibilityRole.trim(),
  );
  if (!rowsOk) return false;
  if (meta.driverPresent && !named.some((p) => p.isDriver)) return false;
  if (meta.driverPresent) {
    const drivers = named.filter((p) => p.isDriver === true);
    for (const driver of drivers) {
      if (!(driver.vehicle ?? "").trim()) return false;
      if (!(driver.plateNumber ?? "").trim()) return false;
    }
  }
  return true;
}

/** Same person by agent id or case-insensitive name. */
export function isSameWorkPlanPerson(
  a: Pick<WorkPlanPersonnelRow, "agentId" | "name">,
  b: Pick<WorkPlanPersonnelRow, "agentId" | "name">,
): boolean {
  const aId = (a.agentId ?? "").trim();
  const bId = (b.agentId ?? "").trim();
  if (aId && bId) return aId === bId;
  const aName = a.name.trim().toLowerCase();
  const bName = b.name.trim().toLowerCase();
  return Boolean(aName && bName && aName === bName);
}

/** Org-chart defaults for a new Work Plan (requestor + department head). */
export type WorkPlanRequestorDefaults = {
  requestorAgentId?: string | null;
  requestorName?: string | null;
  requestorRole?: string | null;
  sectionId?: string | null;
  sectionName?: string | null;
  majorSectionName?: string | null;
  designatedCompanyTeamId?: string | null;
  designatedCompanyName?: string | null;
  departmentHeadAgentId?: string | null;
  departmentHeadName?: string | null;
};

/**
 * Fill empty General / People fields from org-chart defaults.
 * Never overwrites non-empty values (safe for restored drafts).
 */
export function applyWorkPlanRequestorDefaults(
  draft: WorkPlanDraft,
  defaults: WorkPlanRequestorDefaults | null | undefined,
): WorkPlanDraft {
  if (!defaults) return draft;
  const wp = draft.workPlan;
  const sectionId = defaults.sectionId?.trim() || "";
  const sectionName = defaults.sectionName?.trim() || "";
  const majorName = defaults.majorSectionName?.trim() || "";
  const designatedCompanyId = defaults.designatedCompanyTeamId?.trim() || "";
  const designatedCompany = defaults.designatedCompanyName?.trim() || "";
  const designation = sectionName || majorName;
  const requestorName = defaults.requestorName?.trim() || "";
  const requestorRole = defaults.requestorRole?.trim() || "";
  const headName = defaults.departmentHeadName?.trim() || "";
  const headId = defaults.departmentHeadAgentId?.trim() || "";

  const next = { ...wp };
  let changed = false;
  if (!next.departmentBusinessUnit.trim() && designatedCompany) {
    next.departmentBusinessUnit = designatedCompany;
    changed = true;
  }
  if (!next.departmentCompanyTeamId?.trim() && designatedCompanyId) {
    next.departmentCompanyTeamId = designatedCompanyId;
    changed = true;
  }
  if (!next.requestingParty.trim() && designation) {
    next.requestingParty = designation;
    changed = true;
  }
  if (!next.requestingPartySectionId?.trim() && sectionId) {
    next.requestingPartySectionId = sectionId;
    changed = true;
  }
  if (
    !next.personInChargeName?.trim() &&
    !next.personInChargeAgentId?.trim() &&
    (headName || headId)
  ) {
    next.personInChargeName = headName || null;
    next.personInChargeAgentId = headId || null;
    changed = true;
  }
  if (!next.datePrepared.trim()) {
    next.datePrepared = workPlanTodayDate();
    changed = true;
  }
  const hasNamedPersonnel = next.personnel.some((p) => p.name.trim());
  if (!hasNamedPersonnel && requestorName) {
    next.personnel = [
      emptyPersonnelRow({
        agentId: defaults.requestorAgentId?.trim() || null,
        name: requestorName,
        positionDepartment: designation || requestorRole,
        responsibilityRole: requestorRole || "Requestor",
      }),
    ];
    next.totalPersonnel = 1;
    next.personnelMode = "only_me";
    changed = true;
  }
  let confirmationByAgentId = draft.confirmationByAgentId;
  if (!confirmationByAgentId.trim() && headId) {
    confirmationByAgentId = headId;
    changed = true;
  }
  if (!changed) return draft;
  return { ...draft, workPlan: next, confirmationByAgentId };
}

export function emptyBudgetLine(
  partial?: Partial<WorkPlanBudgetLine>,
): WorkPlanBudgetLine {
  return {
    particulars: partial?.particulars ?? "",
    basisQuantity: partial?.basisQuantity ?? "",
    amount: partial?.amount ?? "",
  };
}

export function emptyExpectedResult(
  partial?: Partial<WorkPlanExpectedResult>,
): WorkPlanExpectedResult {
  return {
    deliverable: partial?.deliverable ?? "",
    targetDate: partial?.targetDate ?? "",
  };
}

/** Local calendar date as YYYY-MM-DD for Date Prepared defaults. */
export function workPlanTodayDate(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function emptyWorkPlanMeta(
  partial?: Partial<WorkPlanMeta>,
): WorkPlanMeta {
  const personnel =
    Array.isArray(partial?.personnel) && partial!.personnel!.length > 0
      ? partial!.personnel!.map((r) => emptyPersonnelRow(r))
      : [emptyPersonnelRow()];
  const budgetLines =
    Array.isArray(partial?.budgetLines) && partial!.budgetLines!.length > 0
      ? partial!.budgetLines!.map((r) => emptyBudgetLine(r))
      : [emptyBudgetLine()];
  const expectedResults =
    Array.isArray(partial?.expectedResults) &&
    partial!.expectedResults!.length > 0
      ? partial!.expectedResults!.map((r) => emptyExpectedResult(r))
      : [emptyExpectedResult()];
  const venues = venuesFromPartial(partial);
  const legacyPeriod = partial?.implementationPeriod ?? "";
  const parsedPeriod = parseImplementationPeriodDates(legacyPeriod);
  // Implementation is a single calendar day; keep end in sync for legacy readers.
  const implementationDay =
    (partial?.implementationStartAt ?? "").trim() ||
    (partial?.implementationEndAt ?? "").trim() ||
    parsedPeriod.startAt ||
    parsedPeriod.endAt;
  const implementationStartAt = implementationDay;
  const implementationEndAt = implementationDay;
  const implementationPeriod =
    formatWorkPlanImplementationPeriod(
      implementationStartAt,
      implementationEndAt,
    ) || legacyPeriod;
  // Gate Pass is the single source of truth; `includesTravel` is the legacy alias.
  const gatePassIncluded =
    partial?.gatePassIncluded ?? partial?.includesTravel === true;
  return {
    formatVersion: WORK_PLAN_FORMAT_VERSION,
    departmentBusinessUnit: partial?.departmentBusinessUnit ?? "",
    departmentCompanyTeamId: partial?.departmentCompanyTeamId?.trim() || null,
    requestingParty: partial?.requestingParty ?? "",
    requestingPartySectionId: partial?.requestingPartySectionId?.trim() || null,
    sharedParentIndividualPath: partial?.sharedParentIndividualPath === true,
    approvalPathAudit: partial?.approvalPathAudit ?? null,
    personInChargeAgentId: partial?.personInChargeAgentId ?? null,
    personInChargeName: partial?.personInChargeName ?? null,
    personInChargeAutoAssigned: partial?.personInChargeAutoAssigned === true,
    personInChargeAutoPartySectionId:
      partial?.personInChargeAutoPartySectionId?.trim() || null,
    datePrepared: partial?.datePrepared ?? workPlanTodayDate(),
    budgetRequiredBy: partial?.budgetRequiredBy ?? "",
    purposeObjective: partial?.purposeObjective ?? "",
    activityProposedWorkPlan: partial?.activityProposedWorkPlan ?? "",
    activityDetail: partial?.activityDetail ?? "",
    implementationPeriod,
    implementationStartAt,
    implementationEndAt,
    venues,
    venueLocation: joinWorkPlanVenues(venues) || (partial?.venueLocation ?? ""),
    expectedOutcome: partial?.expectedOutcome ?? "",
    personnel,
    totalPersonnel:
      typeof partial?.totalPersonnel === "number" &&
      Number.isFinite(partial.totalPersonnel)
        ? Math.max(0, Math.floor(partial.totalPersonnel))
        : personnel.filter((p) => p.name.trim()).length,
    driverPresent: partial?.driverPresent === true,
    budgetLines,
    totalEstimatedBudget: partial?.totalEstimatedBudget ?? "",
    justification: partial?.justification ?? "",
    expectedResults,
    budgetNotRequired: partial?.budgetNotRequired === true,
    personnelMode: normalizeWorkPlanPersonnelMode(partial?.personnelMode),
    includesTravel: gatePassIncluded === true,
    gatePassIncluded,
    cooIncluded: partial?.cooIncluded,
    ...(typeof partial?.addCoo === "boolean" ? { addCoo: partial.addCoo } : {}),
    travel:
      gatePassIncluded === true || partial?.travel
        ? emptyWorkPlanTravelBlock(partial?.travel ?? undefined)
        : null,
    // Trip Ticket approval-chain flag is retired: never persisted as on.
    tripTicket: false,
    layoutMode: normalizeWorkPlanLayoutMode(partial?.layoutMode),
  };
}

/** True when this Work Plan was created / stored as Trip Ticket (simple) intake. */
export function isWorkPlanTripTicketLayout(
  meta: Pick<WorkPlanMeta, "layoutMode"> | null | undefined,
): boolean {
  return meta?.layoutMode === "simple";
}

const REFERENCE_DATE_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Manila",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Human-facing Trip Ticket / Work Plan ID, e.g. `TT-20261223-7F3K9`.
 * Derived from the plan type, creation day (PH time) and the stored id, so it is
 * stable for existing plans without a numbering column.
 */
export function workPlanReferenceId(order: {
  id: string;
  createdAt?: string | Date | null;
  workPlanMeta?: unknown;
}): string {
  const meta = order.workPlanMeta as { layoutMode?: unknown } | null | undefined;
  const prefix = meta?.layoutMode === "simple" ? "TT" : "WP";
  const suffix = order.id.replace(/[^a-z0-9]/gi, "").slice(-5).toUpperCase();
  const created = order.createdAt ? new Date(order.createdAt) : null;
  const day =
    created && Number.isFinite(created.getTime())
      ? REFERENCE_DATE_FORMAT.format(created).replace(/-/g, "")
      : null;
  return day ? `${prefix}-${day}-${suffix}` : `${prefix}-${suffix}`;
}

/** Case-insensitive match on ID, title, party, people, places, and status. */
export function workPlanMatchesSearch(
  order: {
    id: string;
    createdAt?: string | Date | null;
    orderRequest?: string | null;
    status?: string | null;
    kpiTitle?: string | null;
    workPlanMeta?: WorkPlanMeta | null;
    createdByAgent?: { name?: string | null } | null;
  },
  query: string,
): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const meta = order.workPlanMeta;
  const haystack = [
    workPlanReferenceId(order),
    order.id,
    order.orderRequest,
    order.status?.replace(/_/g, " "),
    order.kpiTitle,
    order.createdByAgent?.name,
    meta ? deriveWorkPlanOrderRequest(meta) : "",
    meta?.layoutMode === "simple" ? "trip ticket" : "work plan",
    meta?.requestingParty,
    meta?.departmentBusinessUnit,
    meta?.personInChargeName,
    meta?.datePrepared,
    ...(meta?.personnel ?? []).map((p) => p.name),
    ...(meta ? workPlanVenueLabels(meta) : []),
  ]
    .filter(Boolean)
    .join(" \n ")
    .toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

export function emptyWorkPlanDraft(
  partial?: Partial<WorkPlanDraft> & {
    /** @deprecated migrated from fixed COO/CEO draft shape */
    cooAgentId?: string;
    ceoAgentId?: string;
  },
): WorkPlanDraft {
  const legacyLevels: TravelOrderApprovalLevelDraft[] = [];
  const legacyCoo =
    typeof partial?.cooAgentId === "string" ? partial.cooAgentId.trim() : "";
  const legacyCeo =
    typeof partial?.ceoAgentId === "string" ? partial.ceoAgentId.trim() : "";
  if (!Array.isArray(partial?.approvalLevels) && (legacyCoo || legacyCeo)) {
    if (legacyCoo) {
      legacyLevels.push({ level: 1, agentId: legacyCoo, optional: false });
    }
    if (legacyCeo && legacyCeo !== legacyCoo) {
      legacyLevels.push({
        level: legacyLevels.length + 1,
        agentId: legacyCeo,
        optional: false,
      });
    }
  }

  const layoutMode = resolveWorkPlanLayoutMode(partial);
  const workPlanPartial = partial?.workPlan;
  const seedBudgetSkip =
    layoutMode === "simple" &&
    (workPlanPartial == null ||
      typeof (workPlanPartial as { budgetNotRequired?: unknown })
        .budgetNotRequired !== "boolean");

  return {
    workPlan: emptyWorkPlanMeta({
      ...(workPlanPartial ?? {}),
      ...(seedBudgetSkip ? { budgetNotRequired: true } : {}),
    }),
    approvalLevels: Array.isArray(partial?.approvalLevels)
      ? partial!.approvalLevels!.map((lvl, i) => ({
          level:
            typeof lvl.level === "number" && Number.isFinite(lvl.level)
              ? Math.floor(lvl.level)
              : i + 1,
          agentId: typeof lvl.agentId === "string" ? lvl.agentId : "",
          // Work Plans: all seats required (legacy optional drafts treated as required).
          optional: false,
          alternateAgentIds: Array.isArray(lvl.alternateAgentIds)
            ? lvl.alternateAgentIds.filter(
                (id): id is string => typeof id === "string",
              )
            : [],
        }))
      : legacyLevels,
    confirmationByAgentId:
      typeof partial?.confirmationByAgentId === "string"
        ? partial.confirmationByAgentId.trim()
        : "",
    layoutMode,
  };
}

/**
 * Fill payload fields Simple intake does not collect so Full validators / store
 * stay coherent. Does not clear user-entered Full-only fields.
 */
export function applyWorkPlanSimpleSubmitDefaults(
  draft: WorkPlanDraft,
): WorkPlanDraft {
  const m = draft.workPlan;
  const purpose = m.purposeObjective.trim();
  const today = workPlanTodayDate();
  const implementationDay =
    (m.implementationStartAt ?? "").trim() ||
    (m.implementationEndAt ?? "").trim() ||
    today;
  const activity = m.activityProposedWorkPlan.trim() || purpose;
  return {
    ...draft,
    layoutMode: "simple",
    workPlan: emptyWorkPlanMeta({
      ...m,
      purposeObjective: purpose,
      activityProposedWorkPlan: activity,
      datePrepared: m.datePrepared.trim() || today,
      implementationStartAt: implementationDay,
      implementationEndAt: implementationDay,
      implementationPeriod: formatWorkPlanImplementationPeriod(
        implementationDay,
        implementationDay,
      ),
      budgetNotRequired: true,
      // Trip Tickets always leave through the gate.
      gatePassIncluded: true,
      includesTravel: true,
      layoutMode: "simple",
    }),
  };
}

export function isWorkPlanMeta(raw: unknown): raw is WorkPlanMeta {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  return r.formatVersion === WORK_PLAN_FORMAT_VERSION;
}

/** True when this order was created as a Work Plan (vs legacy Travel Order). */
export function isWorkPlanOrder(order: {
  workPlanMeta?: unknown | null;
}): boolean {
  return isWorkPlanMeta(order.workPlanMeta);
}

/** Work Plans with Gate Pass on use the same Gate Pass Start/End flow as Travel Orders. */
export function workPlanUsesGatePass(order: {
  workPlanMeta?: {
    includesTravel?: boolean;
    gatePassIncluded?: boolean;
  } | null;
  gatePassIncluded?: boolean | null;
}): boolean {
  if (!isWorkPlanOrder(order)) return false;
  const meta = order.workPlanMeta;
  return (
    order.gatePassIncluded === true ||
    (meta?.gatePassIncluded ?? meta?.includesTravel) === true
  );
}

export function parseWorkPlanMeta(raw: unknown): WorkPlanMeta | null {
  if (!isWorkPlanMeta(raw)) return null;
  return emptyWorkPlanMeta(raw);
}

/** Parse peso-like amount strings to a finite number (strips commas/currency). */
export function parseWorkPlanAmount(
  raw: string | null | undefined,
): number | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[^\d.-]/g, "").trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function formatWorkPlanAmount(n: number): string {
  if (!Number.isFinite(n)) return "";
  return n.toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function sumWorkPlanBudgetLines(
  lines: readonly WorkPlanBudgetLine[],
): number {
  let total = 0;
  for (const line of lines) {
    const n = parseWorkPlanAmount(line.amount);
    if (n != null) total += n;
  }
  return total;
}

export function deriveWorkPlanOrderRequest(meta: WorkPlanMeta): string {
  const activity = meta.activityProposedWorkPlan.trim();
  const purpose = meta.purposeObjective.trim();
  const fallback = "Travel Order for Management Approval";

  // Trip Ticket / simple intake only collects Purpose — do not join the mirrored Activity.
  if (isWorkPlanTripTicketLayout(meta)) {
    return (purpose || activity || fallback).slice(0, 500);
  }

  if (activity && purpose) {
    if (activity.localeCompare(purpose, undefined, { sensitivity: "accent" }) === 0) {
      return activity.slice(0, 500);
    }
    return `${activity} — ${purpose}`.slice(0, 500);
  }
  return (activity || purpose || fallback).slice(0, 500);
}

export type WorkPlanApprovalSeatOptions = {
  /**
   * @deprecated Trip Ticket is retired and no longer shortens the chain.
   * Kept so existing call sites keep compiling.
   */
  tripTicket?: boolean;
};

/**
 * @deprecated Trip Ticket no longer removes the final approver (seat builders
 * treat it as off, including legacy rows with `tripTicket: true`).
 * Returns the seats unchanged, renumbered for safety.
 */
export function workPlanApprovalSeatsForTripTicket(
  seats: readonly TravelOrderOrgChartPathSeat[],
  tripTicket?: boolean,
): TravelOrderOrgChartPathSeat[] {
  // Retired flag: any value (including legacy `true`) leaves the chain intact.
  void tripTicket;
  return seats.map((seat, index) => ({ ...seat, sequenceLevel: index + 1 }));
}

/**
 * @deprecated Trip Ticket no longer drops approval levels. Every level is kept
 * and renumbered; required flags are normalized.
 */
export function truncateApprovalLevelsForTripTicket(
  levels: readonly TravelOrderApprovalLevelDraft[],
): TravelOrderApprovalLevelDraft[] {
  return levels.map((lvl, index) => ({
    ...lvl,
    level: index + 1,
    optional: false,
  }));
}

export function uniqueWorkPlanApprovalPathSeats(
  seats: readonly TravelOrderOrgChartPathSeat[],
  options?: { dropUnresolvedWhenAnyResolved?: boolean },
): TravelOrderOrgChartPathSeat[] {
  // A seat without a resolved company user cannot approve anything. Keep a
  // single empty fallback only when the intake explicitly asks to drop these
  // seats and the entire path has no resolved approver.
  const resolvedSeats = seats.filter((seat) => seat.agentId?.trim());
  const candidates =
    options?.dropUnresolvedWhenAnyResolved && resolvedSeats.length > 0
      ? resolvedSeats
      : seats;
  return candidates.reduce<TravelOrderOrgChartPathSeat[]>(
    (result, seat) => {
      const agentId = seat.agentId?.trim() || "";
      const mergedId = seat.mergedSourceUserId?.trim() || "";
      const alreadyIncluded = result.some((existing) => {
        const existingAgentId = existing.agentId?.trim() || "";
        const existingMergedId = existing.mergedSourceUserId?.trim() || "";
        return Boolean(
          (agentId && existingAgentId === agentId) ||
            (mergedId && existingMergedId === mergedId),
        );
      });
      if (!alreadyIncluded) {
        result.push({ ...seat, sequenceLevel: result.length + 1 });
      }
      return result;
    },
    [],
  );
}

export function buildWorkPlanApprovalLevelsFromSeats(
  seats: readonly TravelOrderOrgChartPathSeat[],
  options?: WorkPlanApprovalSeatOptions,
): TravelOrderApprovalLevelDraft[] {
  const uniqueSeats = uniqueWorkPlanApprovalPathSeats(seats);
  const effective = workPlanApprovalSeatsForTripTicket(
    uniqueSeats,
    options?.tripTicket === true,
  );
  // Work Plans never use optional middle seats — every recommended seat is required.
  return buildApprovalLevelsFromOrgChartPath(effective).map((lvl) => ({
    ...lvl,
    optional: false,
  }));
}

/** Build store-ready levels with Layer labels from recommended seats. */
export function buildWorkPlanApprovalLevelsForStore(
  seats: readonly TravelOrderOrgChartPathSeat[],
  options?: WorkPlanApprovalSeatOptions,
): Array<
  TravelOrderApprovalLevelDraft & { label?: string; roleCode?: string | null }
> {
  const effective = workPlanApprovalSeatsForTripTicket(
    seats,
    options?.tripTicket === true,
  );
  return effective.map((seat) => ({
    level: seat.sequenceLevel,
    agentId: seat.agentId?.trim() || "",
    optional: false,
    alternateAgentIds: seat.alternateAgents
      .map((a) => a.agentId?.trim() || "")
      .filter(Boolean)
      .filter((id) => id !== (seat.agentId?.trim() || "")),
    label: seat.label?.trim() || "Approved by",
    roleCode: null,
  }));
}

/** @deprecated Prefer buildWorkPlanApprovalLevelsFromSeats / draft.approvalLevels. */
export function buildWorkPlanApprovalLevels(
  cooAgentId: string,
  ceoAgentId: string,
) {
  return [
    {
      level: 1,
      agentId: cooAgentId.trim(),
      optional: false,
      roleCode: WORK_PLAN_COO_ROLE,
      label: WORK_PLAN_COO_LABEL,
    },
    {
      level: 2,
      agentId: ceoAgentId.trim(),
      optional: false,
      roleCode: WORK_PLAN_CEO_ROLE,
      label: WORK_PLAN_CEO_LABEL,
    },
  ];
}

export function workPlanApprovalSeatLabel(
  level:
    | {
        level?: number;
        label?: string | null;
        roleCode?: string | null;
      }
    | null
    | undefined,
  _totalLevels?: number,
): string {
  const raw = level?.label?.trim() || "";
  if (raw && !/^level\s+\d+$/i.test(raw)) return raw;
  if (level?.roleCode === WORK_PLAN_CEO_ROLE) return WORK_PLAN_CEO_LABEL;
  if (level?.roleCode === WORK_PLAN_COO_ROLE) return WORK_PLAN_COO_LABEL;
  return "Approved by";
}

function validateWorkPlanPersonnel(m: WorkPlanMeta): string | null {
  const namedPersonnel = m.personnel.filter((p) => p.name.trim());
  if (namedPersonnel.length === 0) {
    return "Add at least one person under Personnel Involved.";
  }
  if (m.personnelMode === "only_me" && namedPersonnel.length !== 1) {
    return "Only Me mode allows exactly one person (the requestor).";
  }
  for (let i = 0; i < namedPersonnel.length; i++) {
    const p = namedPersonnel[i]!;
    if (!p.responsibilityRole.trim()) {
      return `Responsibility / Role is required for personnel row ${i + 1}.`;
    }
  }
  if (m.driverPresent && !namedPersonnel.some((p) => p.isDriver)) {
    return "Select at least one driver among Personnel Involved.";
  }
  if (m.driverPresent) {
    const drivers = namedPersonnel.filter((p) => p.isDriver);
    for (const driver of drivers) {
      const who = driver.name.trim() || "personnel";
      if (!(driver.vehicle ?? "").trim()) {
        return `Enter a vehicle for driver ${who}.`;
      }
      if (!(driver.plateNumber ?? "").trim()) {
        return `Enter a plate number for driver ${who}.`;
      }
    }
  }
  return null;
}

function validateWorkPlanApprovals(draft: WorkPlanDraft): string | null {
  if (draft.approvalLevels.length === 0) {
    return "Add at least one approver.";
  }
  for (const lvl of draft.approvalLevels) {
    if (!lvl.agentId.trim()) {
      return "Assign an approver.";
    }
  }
  const ids = draft.approvalLevels.map((l) => l.agentId.trim()).filter(Boolean);
  if (new Set(ids).size !== ids.length) {
    return "Each approval seat must be a different person.";
  }
  if (!draft.confirmationByAgentId.trim()) {
    return "Select who will confirm this travel order.";
  }
  return null;
}

function validateWorkPlanGatePassFields(m: WorkPlanMeta): string | null {
  return validateTravelOrderGatePass(
    emptyGatePassDraft({
      included: m.gatePassIncluded === true,
      estDepartureAt: m.travel?.estDepartureAt ?? "",
      estArrivalAt: m.travel?.estArrivalAt ?? "",
    }),
  );
}

/** Validate Work Plan create draft. Returns error message or null. */
export function validateWorkPlanDraft(
  draft: WorkPlanDraft,
  options?: ValidateWorkPlanDraftOptions,
): string | null {
  const mode = options?.mode === "simple" ? "simple" : "full";
  const prepared =
    mode === "simple" ? applyWorkPlanSimpleSubmitDefaults(draft) : draft;
  const m = prepared.workPlan;

  if (mode === "simple") {
    if (!m.purposeObjective.trim()) {
      return "Purpose / Objective is required.";
    }
    if (workPlanVenueLabels(m).length === 0) {
      return "Add at least one location.";
    }
    if (
      m.sharedParentIndividualPath !== true &&
      (!m.requestingParty.trim() || !m.requestingPartySectionId?.trim())
    ) {
      return "Choose a Requesting Party team.";
    }
    if (!m.personInChargeName?.trim() && !m.personInChargeAgentId?.trim()) {
      return "Person-in-Charge is required.";
    }
    // Department / activity / dates are defaulted for Simple submit; still guard empties.
    if (!m.departmentBusinessUnit.trim()) {
      return "Department / Business Unit is required.";
    }
    const personnelError = validateWorkPlanPersonnel(m);
    if (personnelError) return personnelError;
    const gatePassError = validateWorkPlanGatePassFields(m);
    if (gatePassError) return gatePassError;
    return validateWorkPlanApprovals(prepared);
  }

  if (!m.departmentBusinessUnit.trim()) {
    return "Department / Business Unit is required.";
  }
  if (
    m.sharedParentIndividualPath !== true &&
    (!m.requestingParty.trim() || !m.requestingPartySectionId?.trim())
  ) {
    return "Choose a Requesting Party team.";
  }
  if (!m.personInChargeName?.trim() && !m.personInChargeAgentId?.trim()) {
    return "Person-in-Charge is required.";
  }
  if (!m.datePrepared.trim()) {
    return "Date Prepared is required.";
  }
  // Budget Required By is optional — never blocks a no-budget plan.
  if (!m.activityProposedWorkPlan.trim()) {
    return "Activity is required.";
  }
  if (!m.purposeObjective.trim()) {
    return "Purpose / Objective is required.";
  }
  if (
    !m.implementationStartAt.trim() &&
    !displayWorkPlanImplementationPeriod(m)
  ) {
    return "Implementation date is required.";
  }
  if (workPlanVenueLabels(m).length === 0) {
    return "Add at least one location.";
  }

  const personnelError = validateWorkPlanPersonnel(m);
  if (personnelError) return personnelError;

  if (!m.budgetNotRequired) {
    const filledBudget = m.budgetLines.filter(
      (l) => l.particulars.trim() || l.basisQuantity.trim() || l.amount.trim(),
    );
    if (filledBudget.length === 0) {
      return "Add at least one budget line, or check “No budget required”.";
    }
    for (let i = 0; i < filledBudget.length; i++) {
      const line = filledBudget[i]!;
      if (!line.particulars.trim()) {
        return `Particulars / Expense is required for budget row ${i + 1}.`;
      }
      const amt = parseWorkPlanAmount(line.amount);
      if (amt == null || amt < 0) {
        return `Enter a valid amount for budget row ${i + 1}.`;
      }
    }
  }

  if (!m.justification.trim()) {
    return "Justification is required.";
  }

  // Expected results are required: at least one row with both deliverable and target date.
  const filledResults = m.expectedResults.filter(
    (r) => r.deliverable.trim() || r.targetDate.trim(),
  );
  if (filledResults.length === 0) {
    return "Add at least one Expected Result / Deliverable with a Target Date.";
  }
  for (let i = 0; i < filledResults.length; i++) {
    const r = filledResults[i]!;
    if (!r.deliverable.trim()) {
      return `Expected Result / Deliverable is required for row ${i + 1}.`;
    }
    if (!r.targetDate.trim()) {
      return `Target Date is required for expected result row ${i + 1}.`;
    }
  }

  const gatePassError = validateWorkPlanGatePassFields(m);
  if (gatePassError) return gatePassError;
  return validateWorkPlanApprovals(prepared);
}

/** Normalize meta before persist (totals, trim empty trailing rows). */
export function normalizeWorkPlanMetaForStore(
  meta: WorkPlanMeta,
): WorkPlanMeta {
  const driverPresent = meta.driverPresent === true;
  const personnel = meta.personnel
    .map((p) =>
      emptyPersonnelRow({
        ...p,
        isDriver: driverPresent && p.isDriver === true,
        vehicle: driverPresent && p.isDriver === true ? p.vehicle : "",
        plateNumber: driverPresent && p.isDriver === true ? p.plateNumber : "",
      }),
    )
    .filter(
      (p) =>
        p.name.trim() ||
        p.positionDepartment.trim() ||
        p.responsibilityRole.trim(),
    );
  const budgetNotRequired = meta.budgetNotRequired === true;
  const budgetLines = budgetNotRequired
    ? []
    : meta.budgetLines
        .map((l) => emptyBudgetLine(l))
        .filter(
          (l) =>
            l.particulars.trim() || l.basisQuantity.trim() || l.amount.trim(),
        );
  const expectedResults = meta.expectedResults
    .map((r) => emptyExpectedResult(r))
    .filter((r) => r.deliverable.trim() || r.targetDate.trim());
  const venues = (meta.venues ?? [])
    .map((v) => emptyVenue({ label: v.label }))
    .filter((v) => v.label.trim());
  const total = budgetNotRequired ? 0 : sumWorkPlanBudgetLines(budgetLines);
  // Gate Pass is authoritative; keep the legacy `includesTravel` alias in sync.
  // Trip Tickets always include one; Work Plans include it only when leaving from HQ.
  const gatePassIncluded =
    isWorkPlanTripTicketLayout(meta) ||
    (meta.gatePassIncluded ?? meta.includesTravel) === true;
  const includesTravel = gatePassIncluded;
  const primaryDriver = personnel.find((p) => p.isDriver) ?? null;
  const travel =
    gatePassIncluded || includesTravel || driverPresent
      ? emptyWorkPlanTravelBlock({
          ...(meta.travel ?? undefined),
          locations: (meta.travel?.locations ?? [])
            .map((l) => ({ label: l.label.trim() }))
            .filter((l) => l.label),
          driverPresent,
          driverAgentId:
            primaryDriver?.agentId?.trim() || meta.travel?.driverAgentId || "",
          vehicle:
            (primaryDriver?.vehicle ?? "").trim() ||
            (meta.travel?.vehicle ?? "").trim() ||
            "",
          plateNumber:
            (primaryDriver?.plateNumber ?? "").trim() ||
            (meta.travel?.plateNumber ?? "").trim() ||
            "",
        })
      : null;
  // Implementation is a single calendar day; keep end in sync for legacy readers.
  const implementationDay =
    (meta.implementationStartAt ?? "").trim() ||
    (meta.implementationEndAt ?? "").trim();
  const implementationStartAt = implementationDay;
  const implementationEndAt = implementationDay;
  const implementationPeriod =
    formatWorkPlanImplementationPeriod(
      implementationStartAt,
      implementationEndAt,
    ) || (meta.implementationPeriod ?? "").trim();
  const namedCount = personnel.filter((p) => p.name.trim()).length;
  return emptyWorkPlanMeta({
    ...meta,
    activityDetail: (meta.activityDetail ?? "").trim(),
    implementationStartAt,
    implementationEndAt,
    implementationPeriod,
    personnel: personnel.length > 0 ? personnel : [emptyPersonnelRow()],
    totalPersonnel: namedCount,
    personnelMode:
      namedCount > 1
        ? "me_and_others"
        : normalizeWorkPlanPersonnelMode(meta.personnelMode),
    driverPresent,
    budgetNotRequired,
    budgetLines: budgetNotRequired
      ? [emptyBudgetLine()]
      : budgetLines.length > 0
        ? budgetLines
        : [emptyBudgetLine()],
    totalEstimatedBudget: formatWorkPlanAmount(total),
    expectedResults:
      expectedResults.length > 0 ? expectedResults : [emptyExpectedResult()],
    venues: venues.length > 0 ? venues : [emptyVenue()],
    venueLocation: joinWorkPlanVenues(venues),
    includesTravel,
    gatePassIncluded,
    travel,
    tripTicket: false,
    layoutMode: normalizeWorkPlanLayoutMode(meta.layoutMode),
  });
}
