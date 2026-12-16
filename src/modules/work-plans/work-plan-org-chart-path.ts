/**
 * Work Plan approval recommendations from the **single group-wide org graph**.
 *
 * Architecture (locked):
 *   Full org graph (nodes, parents, sections, heads)
 *     → this resolver (never company-scoped)
 *     → recommend seats + defaults → user edits → SAVE SNAPSHOT on Work Plan
 *     → approve / confirm against SNAPSHOT only (no live re-walk)
 *
 * `scopeOrgChartToCompany` is for View/Manage chart UI only — do not pass its
 * filtered node/section sets into this resolver. `opts.companyTeamId` may set
 * designated-company defaults on the form; it must not truncate the ancestor walk.
 *
 * Policy: people-chart walk keeps Layer ≥ 2 (`WORK_PLAN_APPROVAL_TOP_ORG_LAYER`)
 * and excludes Layer 1. Team OIC/Lead seats are always kept (many Leads are
 * people-chart roots at Layer 1). All recommended seats are required.
 * Special case: Internal Audit head before Audit Committee head (kept).
 */

import {
  orgChartLayerById,
  orgChartReportingParentByNodeId,
} from "@/app/admin/superadmin-settings/org-chart-layers";
import { resolveMergedSourceUserIdForAgent } from "@/modules/platform/approvals/approval-position-resolver";
import { loadHrisAssignableStaff } from "@/modules/hierarchy/hris-staff-roster";
import {
  pickDeepestOrgChartSectionId,
  resolveDepartmentDesignationsByMergedIds,
  resolveOrgChartSectionContext,
  resolveOrgChartSectionIdsForMergedUser,
} from "@/modules/hierarchy/org-chart-section-roster";
import { prisma } from "@/modules/platform/db/prisma";
import { resolveAgentDesignatedCompanyId } from "@/modules/platform/scope/staff-company-scope";
import {
  applyDropLastApproverWhenMultiple,
  applyExcludeFellowGmSeatsWhenRequestorIsGm,
  isWorkPlanGmPerson,
  isWorkPlanGmSeatHint,
  workPlanPartyAllowsHrSeat,
} from "@/modules/platform/settings/work-plan-approval-settings";
import {
  buildTravelOrderRecommendedPath,
  buildTravelOrderRecommendedPathFromChain,
  mergeTravelOrderApprovalAncestors,
  type TravelOrderOrgChartAncestor,
  type TravelOrderOrgChartPathSeat,
} from "@/modules/work-plans/travel-order";
import {
  WORK_PLAN_APPROVAL_TOP_ORG_LAYER,
  type WorkPlanRequestorDefaults,
} from "@/modules/work-plans/work-plan";
import {
  buildWorkPlanOrgSequenceSeats,
  isAuditTeamName,
  isHumanResourceTeamName,
  type SectionApprovalPerson,
} from "@/modules/work-plans/work-plan-section-approval-seats";
import {
  filterCooFromWorkPlanSeats,
  isWorkPlanCooApprover,
} from "@/modules/work-plans/work-plan-trip-ticket-approvals";
import type { TravelOrderRecommendedConfirmer } from "@/modules/work-plans/travel-order-org-chart-path";

const AUDIT_COMMITTEE_SECTION_RE = /^audit\s*committee$/i;
const INTERNAL_AUDIT_SECTION_RE = /^internal\s*audit$/i;

/**
 * When Audit Committee head is in the chain, ensure Internal Audit head
 * (Ailyn Silana) sits immediately before them: Ailyn → Juan Miguel.
 */
export function ensureInternalAuditBeforeAuditCommittee(opts: {
  ancestors: readonly TravelOrderOrgChartAncestor[];
  requestorAgentId: string;
  sections: Array<{
    id: string;
    name: string;
    parentId: string | null;
    headNodeId: string | null;
  }>;
  nodeById: Map<
    string,
    { id: string; mergedSourceUserId: string; personName: string | null }
  >;
  agentByMergedId: Map<string, { agentId: string; name: string }>;
  layerByNodeId: Map<string, number>;
}): TravelOrderOrgChartAncestor[] {
  const auditCommittee = opts.sections.find((s) =>
    AUDIT_COMMITTEE_SECTION_RE.test(s.name.trim()),
  );
  const internalAudit = opts.sections.find(
    (s) =>
      INTERNAL_AUDIT_SECTION_RE.test(s.name.trim()) &&
      (!auditCommittee || s.parentId === auditCommittee.id),
  );
  if (!auditCommittee?.headNodeId || !internalAudit?.headNodeId) {
    return [...opts.ancestors];
  }

  const auditHeadNode = opts.nodeById.get(auditCommittee.headNodeId);
  const internalHeadNode = opts.nodeById.get(internalAudit.headNodeId);
  const auditMerged = auditHeadNode?.mergedSourceUserId?.trim() || "";
  const internalMerged = internalHeadNode?.mergedSourceUserId?.trim() || "";
  if (!auditMerged || !internalMerged) return [...opts.ancestors];

  const auditStaff = opts.agentByMergedId.get(auditMerged);
  const internalStaff = opts.agentByMergedId.get(internalMerged);
  const auditAgentId = auditStaff?.agentId ?? null;
  const internalAgentId = internalStaff?.agentId ?? null;

  const matches = (
    ancestor: TravelOrderOrgChartAncestor,
    agentId: string | null,
    mergedId: string,
  ) =>
    Boolean(
      (agentId && ancestor.agentId === agentId) ||
      ancestor.mergedSourceUserId === mergedId,
    );

  const auditIdx = opts.ancestors.findIndex((a) =>
    matches(a, auditAgentId, auditMerged),
  );
  // Audit Committee not in this recommendation path — leave chain alone.
  if (auditIdx < 0) return [...opts.ancestors];

  // Requestor is Internal Audit head — do not recommend themselves.
  if (internalAgentId && internalAgentId === opts.requestorAgentId) {
    return [...opts.ancestors];
  }

  const withoutInternal = opts.ancestors.filter(
    (a) => !matches(a, internalAgentId, internalMerged),
  );
  const insertAt = withoutInternal.findIndex((a) =>
    matches(a, auditAgentId, auditMerged),
  );
  if (insertAt < 0) return withoutInternal;

  const internalAncestor: TravelOrderOrgChartAncestor = {
    orgChartLayer:
      (internalHeadNode?.id
        ? opts.layerByNodeId.get(internalHeadNode.id)
        : undefined) ?? WORK_PLAN_APPROVAL_TOP_ORG_LAYER,
    agentId: internalAgentId,
    agentName:
      internalStaff?.name?.trim() ||
      internalHeadNode?.personName?.trim() ||
      null,
    mergedSourceUserId: internalMerged,
    alternateAgents: [],
  };

  const out = [...withoutInternal];
  out.splice(insertAt, 0, internalAncestor);
  return out;
}

export type WorkPlanOrgChartApprovalPath = {
  requestorAgentId: string;
  /**
   * Requestor belongs to an org-chart team (section). Individuals with no team
   * designation keep the original approval sequence: trip-ticket adjustments
   * are not applied to their seats.
   */
  requestorHasTeamDesignation: boolean;
  requestorOrgLayer: number | null;
  seats: TravelOrderOrgChartPathSeat[];
  /** True when no seats could be filled, or requestor is already at Layer 2 or above. */
  usedFallback: boolean;
  /** Prefill Requesting Party, PIC, and Personnel Involved. */
  defaults: WorkPlanRequestorDefaults;
  /** Department head for To be Confirmed by. */
  recommendedConfirmation: TravelOrderRecommendedConfirmer;
  /**
   * COO seat is included in the recommendation. Auto-on only when Personnel
   * Involved contains someone who reports directly to the COO (the requestor
   * is a personnel row in `only_me` mode), unless `opts.includeCoo` overrides.
   */
  cooIncluded: boolean;
  requestingPartySectionId?: string | null;
  requestingPartyName?: string | null;
  blockingError?: string | null;
  requestingPartyLeadAgentId?: string | null;
  /** Current system-wide threshold used for budget-triggered parent approval. */
  budgetApprovalThreshold?: number;
  /**
   * Requestor is a direct individual child of a shared parent (Cortez/Rocelyn
   * pattern). Requesting Party is not required; siblings share this path.
   */
  sharedParentIndividualPath?: boolean;
  /** Display name of the shared parent when `sharedParentIndividualPath`. */
  sharedParentName?: string | null;
};

/** A shared parent is eligible only when it manages multiple teams and at least one individual. */
export function isSharedParentApprovalCandidate(input: {
  teamChildren: number;
  individualChildren: number;
}): boolean {
  return input.teamChildren >= 2 && input.individualChildren >= 1;
}

/**
 * True when this person is a direct individual report of a shared parent
 * (multiple teams + individual children — e.g. Cortez / Rocelyn). Those
 * requestors share one people-chart approval path and do not need a
 * Requesting Party team.
 */
export function isIndividualChildOfSharedParent(input: {
  childMergedId: string | null | undefined;
  parentMergedIdByChild: ReadonlyMap<string, string | null>;
  qualifyingSharedParentIds: ReadonlySet<string>;
}): boolean {
  const child = input.childMergedId?.trim() || "";
  if (!child) return false;
  const parent = input.parentMergedIdByChild.get(child)?.trim() || "";
  if (!parent) return false;
  return input.qualifyingSharedParentIds.has(parent);
}

/** Decide whether an eligible shared parent is required on this Work Plan. */
export function shouldIncludeSharedParentApprover(input: {
  isCandidate: boolean;
  hasDirectReportPersonnel: boolean;
  isRequestorTeamLead: boolean;
  hasTeamLeadAsPersonnel: boolean;
  budgetTotal?: number | null;
  budgetThreshold: number;
}): boolean {
  if (!input.isCandidate) return false;
  const exceedsBudgetThreshold =
    typeof input.budgetTotal === "number" &&
    Number.isFinite(input.budgetTotal) &&
    input.budgetTotal > input.budgetThreshold;
  return (
    input.hasDirectReportPersonnel ||
    input.isRequestorTeamLead ||
    input.hasTeamLeadAsPersonnel ||
    exceedsBudgetThreshold
  );
}

export function workPlanApproverDesignation(input: {
  designation: string;
  isSharedParent: boolean;
  reportingTeamCount: number;
}): string {
  if (input.isSharedParent) return "COO";
  // Anyone multiple teams report to is GM-class on Work Plan paths (covers
  // blank / non-Personnel designations such as Satorre over BRANCHES+).
  if (input.reportingTeamCount > 1) return "GM";
  return input.designation;
}

function sameWorkPlanPerson(
  a: { agentId?: string | null; mergedSourceUserId?: string | null },
  b: { agentId?: string | null; mergedSourceUserId?: string | null },
): boolean {
  const aAgent = a.agentId?.trim() || "";
  const bAgent = b.agentId?.trim() || "";
  if (aAgent && bAgent && aAgent === bAgent) return true;
  const aMerged = a.mergedSourceUserId?.trim() || "";
  const bMerged = b.mergedSourceUserId?.trim() || "";
  return Boolean(aMerged && bMerged && aMerged === bMerged);
}

/**
 * Ensure the PIC is part of the ancestor chain (prepend when missing), drop the
 * requestor, dedupe by agent/merged id, and append the PIC's superiors.
 * `upward` is appended after the existing chain so callers that push a terminal
 * seat later keep the terminal last.
 */
export function mergePicIntoApprovalAncestors(opts: {
  ancestors: readonly TravelOrderOrgChartAncestor[];
  pic: TravelOrderOrgChartAncestor | null;
  upward?: readonly TravelOrderOrgChartAncestor[];
  requestorAgentId: string;
}): TravelOrderOrgChartAncestor[] {
  const requestor = opts.requestorAgentId.trim();
  const out: TravelOrderOrgChartAncestor[] = [];
  const push = (ancestor: TravelOrderOrgChartAncestor) => {
    const agentId = ancestor.agentId?.trim() || "";
    if (agentId && agentId === requestor) return;
    const key = agentId || ancestor.mergedSourceUserId?.trim() || "";
    if (!key) return;
    if (out.some((existing) => sameWorkPlanPerson(existing, ancestor))) return;
    out.push(ancestor);
  };

  let picIndex = -1;
  if (opts.pic) {
    picIndex = opts.ancestors.findIndex((ancestor) =>
      sameWorkPlanPerson(ancestor, opts.pic!),
    );
  }
  for (const ancestor of opts.ancestors) {
    if (opts.pic && sameWorkPlanPerson(ancestor, opts.pic)) {
      // Chain already knew this person (possibly only by merged id): fill the
      // resolved agent id, keep the original name/order.
      push({
        ...ancestor,
        agentId: ancestor.agentId?.trim() || opts.pic.agentId,
        agentName: ancestor.agentName?.trim() || opts.pic.agentName,
      });
      continue;
    }
    push(ancestor);
  }
  if (opts.pic && picIndex < 0) {
    out.unshift({
      ...opts.pic,
      alternateAgents: opts.pic.alternateAgents ?? [],
    });
  }
  for (const ancestor of opts.upward ?? []) push(ancestor);
  return out;
}

/** Stable dedupe key for an approval person (agent id first, then merged HRIS id). */
export function workPlanApprovalAncestorKey(person: {
  agentId?: string | null;
  mergedSourceUserId?: string | null;
}): string {
  const agentId = person.agentId?.trim() || "";
  if (agentId) return `a:${agentId}`;
  const merged = person.mergedSourceUserId?.trim() || "";
  return merged ? `m:${merged}` : "";
}

/**
 * Merge each subject's direct/indirect superiors into the approval chain.
 *
 * - A superior is inserted right after the subject who reports to them
 *   (personnel not already on the path land before the terminal seat).
 * - Layer 1 (top of the org chart) is excluded; every added seat is required.
 * - Dedupes by agent id / merged id, never adds the requestor.
 * - Does not invent an unrelated department head: only real org-chart parents
 *   and real section heads (walked from the subject's own section) are added.
 */
export function expandWorkPlanApprovalAncestors(opts: {
  ancestors: readonly TravelOrderOrgChartAncestor[];
  subjects: readonly TravelOrderOrgChartAncestor[];
  superiorsBySubjectKey: ReadonlyMap<
    string,
    readonly TravelOrderOrgChartAncestor[]
  >;
  requestorAgentId: string;
  cooIncluded?: boolean;
  topOrgLayer?: number;
  /** Key of the terminal (HR/COO) seat — new ancestors are inserted before it. */
  terminalKey?: string | null;
}): TravelOrderOrgChartAncestor[] {
  const top = opts.topOrgLayer ?? WORK_PLAN_APPROVAL_TOP_ORG_LAYER;
  const requestor = opts.requestorAgentId.trim();
  const out = [...opts.ancestors];

  const isEligible = (person: TravelOrderOrgChartAncestor) => {
    if (!workPlanApprovalAncestorKey(person)) return false;
    if (person.agentId?.trim() && person.agentId.trim() === requestor)
      return false;
    // The COO is normally a Layer 2 approver, but some org-chart snapshots put
    // her on Layer 1. When COO approval is enabled, keep her even at that layer
    // so a selected direct report's manager is not silently dropped.
    return (
      (Number.isFinite(person.orgChartLayer) && person.orgChartLayer >= top) ||
      (opts.cooIncluded === true && isWorkPlanCooApprover(person))
    );
  };

  for (const subject of opts.subjects) {
    const chain =
      opts.superiorsBySubjectKey.get(workPlanApprovalAncestorKey(subject)) ??
      [];
    const seen = new Set(out.map(workPlanApprovalAncestorKey));
    const additions: TravelOrderOrgChartAncestor[] = [];
    for (const superior of chain) {
      const key = workPlanApprovalAncestorKey(superior);
      if (!key || seen.has(key) || !isEligible(superior)) continue;
      seen.add(key);
      additions.push(superior);
    }
    if (additions.length === 0) continue;

    const anchorIndex = out.findIndex((person) =>
      sameWorkPlanPerson(person, subject),
    );
    const terminalIndex = opts.terminalKey
      ? out.findIndex(
          (person) => workPlanApprovalAncestorKey(person) === opts.terminalKey,
        )
      : -1;
    let insertAt: number;
    if (anchorIndex >= 0) {
      insertAt = anchorIndex + 1;
      if (terminalIndex >= 0 && insertAt > terminalIndex)
        insertAt = terminalIndex;
    } else {
      insertAt = terminalIndex >= 0 ? terminalIndex : out.length;
    }
    out.splice(insertAt, 0, ...additions);
  }

  return out;
}

/**
 * Confirmer default: keep the department head unless that person is already an
 * approver. In that case use the next eligible head (never the requestor).
 */
export function pickWorkPlanRecommendedConfirmer(opts: {
  current: TravelOrderRecommendedConfirmer;
  seatAgentIds: readonly string[];
  candidates: ReadonlyArray<{
    agentId?: string | null;
    agentName?: string | null;
    sectionName?: string | null;
    hint?: string | null;
  }>;
  requestorAgentId: string;
}): TravelOrderRecommendedConfirmer {
  const seatIds = new Set(
    opts.seatAgentIds.map((id) => id.trim()).filter(Boolean),
  );
  const requestor = opts.requestorAgentId.trim();
  const currentId = opts.current.agentId?.trim() || "";
  if (!currentId) return opts.current;
  if (!seatIds.has(currentId)) return opts.current;

  for (const candidate of opts.candidates) {
    const id = candidate.agentId?.trim() || "";
    if (!id || id === requestor || seatIds.has(id) || id === currentId)
      continue;
    const sectionName =
      candidate.sectionName?.trim() || opts.current.sectionName;
    return {
      agentId: id,
      agentName: candidate.agentName?.trim() || null,
      sectionId: opts.current.sectionId,
      sectionName: sectionName ?? null,
      hint:
        candidate.hint?.trim() ||
        (sectionName ? `Department head — ${sectionName}` : "Department head"),
    };
  }

  // No other eligible head exists — keep the original recommendation.
  return opts.current;
}

/**
 * Insert the PIC's immediate superior before the HR/COO terminal seat.
 * The COO is filtered from the chain when `cooIncluded` is false, then re-added
 * when the PIC's superior *is* the COO (a real reporting-line approver).
 */
export function applyPicOfPicApproverRule(opts: {
  seats: readonly TravelOrderOrgChartPathSeat[];
  approver: {
    agentId?: string | null;
    agentName?: string | null;
    mergedSourceUserId?: string | null;
    orgChartLayer?: number | null;
    hint?: string | null;
  } | null;
  cooIncluded: boolean;
  insertBeforeTerminal: boolean;
}): TravelOrderOrgChartPathSeat[] {
  const base = opts.cooIncluded
    ? opts.seats.map((seat) => ({ ...seat }))
    : filterCooFromWorkPlanSeats(opts.seats).map((seat) => ({ ...seat }));
  const approver = opts.approver;
  const approverAgentId = approver?.agentId?.trim() || "";
  const approverMergedId = approver?.mergedSourceUserId?.trim() || "";
  if (!approver || (!approverAgentId && !approverMergedId)) {
    return base.map((seat, index) => ({ ...seat, sequenceLevel: index + 1 }));
  }
  const alreadyThere = base.some((seat) => sameWorkPlanPerson(seat, approver));
  if (!alreadyThere) {
    const seat: TravelOrderOrgChartPathSeat = {
      sequenceLevel: 0,
      orgChartLayer: approver.orgChartLayer ?? WORK_PLAN_APPROVAL_TOP_ORG_LAYER,
      label: "Approved by",
      hint: approver.hint?.trim() || "",
      recommendedOptional: false,
      agentId: approverAgentId || null,
      agentName: approver.agentName?.trim() || null,
      mergedSourceUserId: approverMergedId || null,
      alternateAgents: [],
    };
    const insertAt =
      opts.insertBeforeTerminal && base.length > 1
        ? base.length - 1
        : base.length;
    base.splice(insertAt, 0, seat);
  }
  return base.map((seat, index) => ({ ...seat, sequenceLevel: index + 1 }));
}

function emptyConfirmer(): TravelOrderRecommendedConfirmer {
  return {
    agentId: null,
    agentName: null,
    sectionId: null,
    sectionName: null,
    hint: null,
  };
}

function confirmerFromDefaults(
  defaults: WorkPlanRequestorDefaults,
  confirmerSectionName?: string | null,
): TravelOrderRecommendedConfirmer {
  const agentId = defaults.departmentHeadAgentId?.trim() || null;
  const sectionName =
    confirmerSectionName?.trim() ||
    defaults.sectionName?.trim() ||
    defaults.majorSectionName?.trim() ||
    null;
  if (!agentId && !defaults.departmentHeadName?.trim()) return emptyConfirmer();
  return {
    agentId,
    agentName: defaults.departmentHeadName?.trim() || null,
    sectionId: null,
    sectionName,
    hint: sectionName ? `Department head — ${sectionName}` : "Department head",
  };
}

function emptyDefaults(
  partial?: Partial<WorkPlanRequestorDefaults>,
): WorkPlanRequestorDefaults {
  return {
    requestorAgentId: partial?.requestorAgentId ?? "",
    requestorName: partial?.requestorName ?? null,
    requestorRole: partial?.requestorRole ?? null,
    sectionId: partial?.sectionId ?? null,
    sectionName: partial?.sectionName ?? null,
    majorSectionName: partial?.majorSectionName ?? null,
    designatedCompanyTeamId: partial?.designatedCompanyTeamId ?? null,
    designatedCompanyName: partial?.designatedCompanyName ?? null,
    departmentHeadAgentId: partial?.departmentHeadAgentId ?? null,
    departmentHeadName: partial?.departmentHeadName ?? null,
  };
}

function emptyFallbackSeat(): TravelOrderOrgChartPathSeat {
  return {
    sequenceLevel: 1,
    orgChartLayer: WORK_PLAN_APPROVAL_TOP_ORG_LAYER,
    label: "Approved by",
    hint: "Assign an approver.",
    recommendedOptional: false,
    agentId: null,
    agentName: null,
    mergedSourceUserId: null,
    alternateAgents: [],
  };
}

type StaffRow = { agentId: string; name: string; mergedSourceUserId: string };

type SectionWalkRow = {
  id: string;
  name: string;
  parentId: string | null;
  headNodeId: string | null;
  displayLeadNodeId: string | null;
  reportsToUserId: string | null;
  reportsToNodeId: string | null;
  oics: Array<{ nodeId: string; sortOrder: number }>;
};

type PersonResolveOpts = {
  agentByMergedId: Map<string, { agentId: string; name: string }>;
  layerByNodeId: Map<string, number>;
  nodeById: Map<
    string,
    { id: string; mergedSourceUserId: string; personName: string | null }
  >;
  nodeByMergedId: Map<
    string,
    { id: string; mergedSourceUserId: string; personName: string | null }
  >;
};

function personFromMergedId(
  mergedSourceUserId: string | null | undefined,
  opts: PersonResolveOpts,
): SectionApprovalPerson | null {
  const merged = String(mergedSourceUserId ?? "").trim();
  if (!merged) return null;
  const staff = opts.agentByMergedId.get(merged);
  const node = opts.nodeByMergedId.get(merged);
  return {
    nodeId: node?.id ?? null,
    agentId: staff?.agentId ?? null,
    agentName: staff?.name?.trim() || node?.personName?.trim() || null,
    mergedSourceUserId: merged,
    orgChartLayer:
      (node?.id ? opts.layerByNodeId.get(node.id) : undefined) ??
      WORK_PLAN_APPROVAL_TOP_ORG_LAYER,
  };
}

function personFromNodeId(
  nodeId: string | null | undefined,
  opts: PersonResolveOpts,
): SectionApprovalPerson | null {
  const id = nodeId?.trim();
  if (!id) return null;
  const node = opts.nodeById.get(id);
  return personFromMergedId(node?.mergedSourceUserId, opts);
}

function toAncestor(
  seat: SectionApprovalPerson,
): TravelOrderOrgChartAncestor | null {
  if (!seat.agentId) return null;
  return {
    orgChartLayer: seat.orgChartLayer,
    agentId: seat.agentId,
    agentName: seat.agentName,
    mergedSourceUserId: seat.mergedSourceUserId,
    alternateAgents: [],
  };
}

/**
 * Party-rooted Work Plan sequence:
 * selected-team OICs → team lead → lead's reporting-team lead →
 * selected team's Reports-to individual.
 */
async function resolveSectionHeadAncestors(opts: {
  requestorAgentId: string;
  mergedSourceUserId: string | null;
  agentByMergedId: Map<string, { agentId: string; name: string }>;
  layerByNodeId: Map<string, number>;
  nodeById: Map<
    string,
    { id: string; mergedSourceUserId: string; personName: string | null }
  >;
  nodeByMergedId: Map<
    string,
    { id: string; mergedSourceUserId: string; personName: string | null }
  >;
  /** Full section list (name/heads) used to resolve the HR terminal. */
  sections: ReadonlyArray<{
    id: string;
    name: string;
    headNodeId: string | null;
    displayLeadNodeId: string | null;
    reportsToNodeId?: string | null;
    reportsToUserId?: string | null;
  }>;
  reportingParentMergedId: (mergedSourceUserId: string) => string | null;
  /** COO off: omit the COO from after-reports-to and the Audit terminal. */
  dropCoo?: boolean;
  requestingPartySectionId?: string | null;
  /**
   * When null/undefined, HR terminal is included for everyone (legacy).
   * When an array, HR is included only if the Requesting Party section id or
   * the requestor's merged HRIS id is listed.
   */
  hrEligibleTeamIds?: string[] | null;
  /**
   * Shared-parent individual children (no Requesting Party): skip incidental
   * team membership walks so a team's Reports-to GM is not pulled into the
   * people-chart path (shared parent → HR).
   */
  skipSectionMembershipWalk?: boolean;
}): Promise<{
  sectionHeads: TravelOrderOrgChartAncestor[];
  departmentHeadAgentId: string | null;
  departmentHeadName: string | null;
  confirmerSectionName: string | null;
  sectionId: string | null;
  sectionName: string | null;
  majorSectionName: string | null;
  blockingError: string | null;
  partyLeadAgentId: string | null;
  selectedTeamReportsToMergedId: string | null;
  /** Merged HRIS id of the HR/COO terminal seat when one was appended. */
  terminalMergedId: string | null;
}> {
  const empty = {
    sectionHeads: [] as TravelOrderOrgChartAncestor[],
    departmentHeadAgentId: null as string | null,
    departmentHeadName: null as string | null,
    confirmerSectionName: null as string | null,
    sectionId: null as string | null,
    sectionName: null as string | null,
    majorSectionName: null as string | null,
    blockingError: null as string | null,
    partyLeadAgentId: null as string | null,
    selectedTeamReportsToMergedId: null as string | null,
    terminalMergedId: null as string | null,
  };
  if (!opts.mergedSourceUserId && !opts.requestingPartySectionId) return empty;

  const sectionIds =
    opts.skipSectionMembershipWalk || !opts.mergedSourceUserId
      ? []
      : await resolveOrgChartSectionIdsForMergedUser(opts.mergedSourceUserId);
  const deepestId =
    opts.requestingPartySectionId?.trim() ||
    (opts.skipSectionMembershipWalk
      ? null
      : await pickDeepestOrgChartSectionId(sectionIds));
  const context = deepestId
    ? await resolveOrgChartSectionContext(deepestId)
    : null;
  const section = context?.selected ?? null;
  const major = context?.main ?? section;

  const resolveOpts: PersonResolveOpts = {
    agentByMergedId: opts.agentByMergedId,
    layerByNodeId: opts.layerByNodeId,
    nodeById: opts.nodeById,
    nodeByMergedId: opts.nodeByMergedId,
  };

  const teamChain: Array<{
    oics: SectionApprovalPerson[];
    lead: SectionApprovalPerson | null;
  }> = [];
  let reportsToMergedId: string | null = null;
  let deepestIsAudit = false;
  let deepestLead: SectionApprovalPerson | null = null;
  let blockingError: string | null = null;
  let confirmerSectionName: string | null = null;
  let selectedTeamReportsToMergedId: string | null = null;
  let currentId = section?.id ?? null;
  const visiting = new Set<string>();

  while (currentId && !visiting.has(currentId)) {
    visiting.add(currentId);
    const current = (await prisma.orgChartSection.findUnique({
      where: { id: currentId },
      select: {
        id: true,
        name: true,
        parentId: true,
        headNodeId: true,
        displayLeadNodeId: true,
        reportsToUserId: true,
        reportsToNodeId: true,
        oics: {
          select: { nodeId: true, sortOrder: true },
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        },
      },
    })) as SectionWalkRow | null;
    if (!current) break;

    if (current.id === section?.id) {
      deepestIsAudit = isAuditTeamName(current.name);
    }

    const oics = current.oics
      .map((row) => personFromNodeId(row.nodeId, resolveOpts))
      .filter((p): p is SectionApprovalPerson => Boolean(p));
    const linkedOics = oics.filter((oic) => Boolean(oic.agentId?.trim()));
    const configuredLeadNodeId =
      current.displayLeadNodeId || current.headNodeId;
    const lead = current.displayLeadNodeId
      ? personFromNodeId(current.displayLeadNodeId, resolveOpts)
      : personFromNodeId(current.headNodeId, resolveOpts);
    // Party may submit with a linked team lead OR a linked chart OIC.
    if (current.id === deepestId && !lead?.agentId && linkedOics.length === 0) {
      const configuredOicCount = current.oics.length;
      if (configuredLeadNodeId) {
        blockingError =
          "The Requesting Party team lead is not linked to a personnel agent.";
      } else if (configuredOicCount > 0) {
        blockingError =
          "The Requesting Party team OIC is not linked to a personnel agent.";
      } else {
        blockingError =
          "The Requesting Party team has no lead or OIC. Set a team lead or OIC before applying or submitting.";
      }
    }
    teamChain.push({ oics, lead });

    if (!deepestLead && lead) {
      deepestLead = lead;
      confirmerSectionName = current.name?.trim() || null;
    }
    // When the Party has no lead, the first linked OIC seeds confirmer defaults.
    if (!deepestLead && linkedOics[0]) {
      deepestLead = linkedOics[0]!;
      confirmerSectionName = current.name?.trim() || null;
    }
    if (!reportsToMergedId) {
      const reportsToNode = current.reportsToNodeId
        ? opts.nodeById.get(current.reportsToNodeId)
        : null;
      reportsToMergedId =
        reportsToNode?.mergedSourceUserId?.trim() ||
        current.reportsToUserId?.trim() ||
        null;
    }
    if (current.id === section?.id) {
      const selectedReportsToNode = current.reportsToNodeId
        ? opts.nodeById.get(current.reportsToNodeId)
        : null;
      selectedTeamReportsToMergedId =
        selectedReportsToNode?.mergedSourceUserId?.trim() ||
        current.reportsToUserId?.trim() ||
        null;
    }

    // A selected Requesting Party is the approval root. `parentId` nests teams
    // for chart layout; it is not an approval/reporting edge. Follow the
    // selected team's explicit reports-to person below instead of importing
    // every enclosing team's lead into this Party's approval chain.
    if (opts.requestingPartySectionId?.trim() || !current.parentId) break;
    currentId = current.parentId;
  }

  function partyAllowsHrTerminal(): boolean {
    return workPlanPartyAllowsHrSeat(
      opts.requestingPartySectionId,
      opts.hrEligibleTeamIds,
      opts.mergedSourceUserId,
    );
  }

  function resolveHrHead(): SectionApprovalPerson | null {
    if (!partyAllowsHrTerminal()) return null;
    const hrSection =
      opts.sections.find((section) => isHumanResourceTeamName(section.name)) ??
      null;
    if (!hrSection) return null;
    return (
      personFromNodeId(hrSection.displayLeadNodeId, resolveOpts) ??
      personFromNodeId(hrSection.headNodeId, resolveOpts)
    );
  }

  let terminal: SectionApprovalPerson | null = null;
  if (opts.requestingPartySectionId) {
    // Party-rooted approvals finish at the HR team lead when the Party is eligible.
    terminal = resolveHrHead();
  } else if (deepestIsAudit && !opts.dropCoo) {
    const matched =
      [...opts.agentByMergedId.entries()].find(([merged, row]) =>
        isWorkPlanCooApprover({
          name: row.name,
          mergedSourceUserId: merged,
        }),
      ) ?? null;
    terminal = matched ? personFromMergedId(matched[0], resolveOpts) : null;
    if (!terminal) terminal = resolveHrHead();
  } else {
    terminal = resolveHrHead();
  }

  // After the team's reports-to person, insert their leader-chain parent
  // (e.g. Sherryl → Rocelyn) before the HR / Audit terminal. Skip org tops
  // (null parent on the leader chain) — e.g. Manuel Go Uykimpang Iii.
  // COO off: also skip the COO.
  const afterReportsTo: SectionApprovalPerson[] = [];
  if (reportsToMergedId && !opts.requestingPartySectionId) {
    const link = await prisma.orgChartPersonParent.findFirst({
      where: {
        mergedSourceUserId: reportsToMergedId,
        parentMergedSourceUserId: { not: null },
      },
      select: { parentMergedSourceUserId: true },
      orderBy: { updatedAt: "desc" },
    });
    const parentMerged = link?.parentMergedSourceUserId?.trim() || "";
    if (parentMerged) {
      const parentOwnLink = await prisma.orgChartPersonParent.findFirst({
        where: { mergedSourceUserId: parentMerged },
        select: { parentMergedSourceUserId: true },
        orderBy: { updatedAt: "desc" },
      });
      const parentIsOrgTop =
        !parentOwnLink || !parentOwnLink.parentMergedSourceUserId?.trim();
      if (!parentIsOrgTop) {
        const parentPerson = personFromMergedId(parentMerged, resolveOpts);
        if (
          parentPerson &&
          !(opts.dropCoo && isWorkPlanCooApprover(parentPerson))
        ) {
          afterReportsTo.push(parentPerson);
        }
      }
    }
  }

  let leadReportsToTeamLead: SectionApprovalPerson | null = null;
  if (opts.requestingPartySectionId && section?.parentId) {
    // Follow the selected team's parent team. A team lead's global person-chart
    // parent is a separate relationship and can belong to another Party path.
    const parentTeam = await prisma.orgChartSection.findUnique({
      where: { id: section.parentId },
      select: {
        parentId: true,
        displayLeadNodeId: true,
        headNodeId: true,
        reportsToUserId: true,
        reportsToNodeId: true,
      },
    });
    if (parentTeam) {
      leadReportsToTeamLead = personFromNodeId(
        parentTeam.displayLeadNodeId || parentTeam.headNodeId,
        resolveOpts,
      );
      const parentReportsToNode = parentTeam.reportsToNodeId
        ? opts.nodeById.get(parentTeam.reportsToNodeId)
        : null;
      const parentReportsToMergedId =
        parentReportsToNode?.mergedSourceUserId?.trim() ||
        parentTeam.reportsToUserId?.trim() ||
        null;
      // Do not add a parent-team Lead who is already at the top of the
      // configured team hierarchy and has no Reports-to person above them.
      if (!parentTeam.parentId && !parentReportsToMergedId) {
        leadReportsToTeamLead = null;
      }
      reportsToMergedId = parentReportsToMergedId;
    }
  }

  const reportsToPerson = reportsToMergedId
    ? personFromMergedId(reportsToMergedId, resolveOpts)
    : null;
  const reportsToHasParent = Boolean(
    reportsToMergedId && opts.reportingParentMergedId(reportsToMergedId),
  );
  const reportsToIsEligibleRootCoo = Boolean(
    reportsToPerson &&
      !opts.dropCoo &&
      isWorkPlanCooApprover({
        agentName: reportsToPerson.agentName,
        mergedSourceUserId: reportsToPerson.mergedSourceUserId,
      }),
  );
  // A selected team's Reports-to person can itself be the root of the people
  // chart (for example, Manuel above Audit Team). Exclude that root just like
  // other parent-chain roots; retain the COO only when the plan requires COO
  // approval.
  const eligibleReportsTo =
    reportsToHasParent || reportsToIsEligibleRootCoo ? reportsToPerson : null;

  const sequenced = buildWorkPlanOrgSequenceSeats(
    {
      teamChain,
      leadReportsToTeamLead,
      reportsTo: eligibleReportsTo,
      afterReportsTo,
      terminal,
    },
    opts.requestorAgentId,
  );

  const sectionHeads = sequenced
    .map(toAncestor)
    .filter((a): a is TravelOrderOrgChartAncestor => Boolean(a));

  let departmentHeadAgentId: string | null = null;
  let departmentHeadName: string | null = null;
  if (deepestLead?.agentId) {
    departmentHeadAgentId = deepestLead.agentId;
    departmentHeadName = deepestLead.agentName;
  } else if (sectionHeads[0]) {
    departmentHeadAgentId = sectionHeads[0].agentId;
    departmentHeadName = sectionHeads[0].agentName;
  }

  return {
    sectionHeads,
    departmentHeadAgentId,
    departmentHeadName,
    confirmerSectionName,
    sectionId: section?.id?.trim() || null,
    sectionName: section?.name?.trim() || null,
    majorSectionName: major?.name?.trim() || null,
    blockingError,
    partyLeadAgentId: deepestLead?.agentId ?? null,
    selectedTeamReportsToMergedId,
    terminalMergedId: terminal?.mergedSourceUserId?.trim() || null,
  };
}

async function resolveWorkPlanRequestorDefaults(
  requestorAgentId: string,
  mergedSourceUserId: string | null,
  staff: StaffRow[],
  designatedCompanyTeamId: string | null | undefined,
  sectionContext: {
    sectionId: string | null;
    sectionName: string | null;
    majorSectionName: string | null;
    departmentHeadAgentId: string | null;
    departmentHeadName: string | null;
  },
): Promise<WorkPlanRequestorDefaults> {
  const staffRow = staff.find((s) => s.agentId === requestorAgentId) ?? null;

  let requestorRole: string | null = null;
  let requestorName = staffRow?.name?.trim() || null;
  if (mergedSourceUserId) {
    const node = await prisma.orgChartNode.findUnique({
      where: { mergedSourceUserId },
      select: { personName: true, personRole: true },
    });
    if (node?.personRole?.trim()) requestorRole = node.personRole.trim();
    if (!requestorName && node?.personName?.trim())
      requestorName = node.personName.trim();
  }

  let designatedCompanyName: string | null = null;
  const companyTeamId =
    designatedCompanyTeamId?.trim() ||
    (await resolveAgentDesignatedCompanyId(requestorAgentId));
  if (companyTeamId) {
    const team = await prisma.company.findUnique({
      where: { id: companyTeamId },
      select: { name: true },
    });
    designatedCompanyName = team?.name?.trim() || null;
  }

  return emptyDefaults({
    requestorAgentId,
    requestorName,
    requestorRole,
    sectionId: sectionContext.sectionId,
    sectionName: sectionContext.sectionName,
    majorSectionName: sectionContext.majorSectionName,
    designatedCompanyTeamId: companyTeamId?.trim() || null,
    designatedCompanyName,
    departmentHeadAgentId: sectionContext.departmentHeadAgentId,
    departmentHeadName: sectionContext.departmentHeadName,
  });
}

/**
 * Resolve recommended Work Plan approvers from the requestor's org-chart position
 * upward until Layer 2 (Layer 1 / top of the main org chart is excluded).
 *
 * Loads the **full** people + section graph (no company filter). Cross-company
 * parents/section heads remain in the walk. `opts.companyTeamId` only informs
 * designated-company defaults for print/budget entity — not ACL / path length.
 */
export async function resolveWorkPlanOrgChartApprovalPath(
  requestorAgentId: string,
  opts?: {
    companyTeamId?: string | null;
    /** Explicit "Add COO" override; omit/null = auto from Personnel Involved. */
    includeCoo?: boolean | null;
    /** Personnel Involved agent ids — COO seat trigger + PIC-of-PIC rule. */
    personnelAgentIds?: readonly string[];
    /** Person in charge on the draft; defaults to the department head. */
    picAgentId?: string | null;
    requestingPartySectionId?: string | null;
    budgetTotal?: number | null;
    parentBudgetThreshold?: number;
    /**
     * When null/undefined, HR is included for everyone (legacy).
     * When an array, only listed Requesting Party section ids and/or
     * individual requestor merged HRIS ids get the HR seat.
     */
    hrEligibleTeamIds?: string[] | null;
    /**
     * When true and the natural path already has 3+ seats, exclude GM /
     * Requesting Party reports-to (higher manager) from that path.
     */
    dropLastApproverWhenMultiple?: boolean;
  },
): Promise<WorkPlanOrgChartApprovalPath> {
  const agentId = requestorAgentId.trim();
  if (!agentId) {
    return {
      requestorAgentId: "",
      requestorHasTeamDesignation: false,
      requestorOrgLayer: null,
      seats: [emptyFallbackSeat()],
      usedFallback: true,
      defaults: emptyDefaults(),
      recommendedConfirmation: emptyConfirmer(),
      cooIncluded: false,
    };
  }

  // Intentionally unscoped: company filter must not drop cross-company parents/heads.
  const [mergedSourceUserId, staff, orgNodes, sections, personParentLinks] =
    await Promise.all([
      resolveMergedSourceUserIdForAgent(agentId),
      loadHrisAssignableStaff({}),
      prisma.orgChartNode.findMany({
        select: {
          id: true,
          parentId: true,
          mergedSourceUserId: true,
          personName: true,
        },
      }),
      prisma.orgChartSection.findMany({
        select: {
          id: true,
          name: true,
          parentId: true,
          headNodeId: true,
          displayLeadNodeId: true,
          reportsToNodeId: true,
          reportsToUserId: true,
        },
      }),
      prisma.orgChartPersonParent.findMany({
        select: {
          companyId: true,
          mergedSourceUserId: true,
          parentMergedSourceUserId: true,
          createdAt: true,
          updatedAt: true,
        },
        // A chart edit updates the existing company link. Order by update time
        // so an older, stale link cannot overwrite the current reporting path.
        orderBy: [{ updatedAt: "asc" }, { createdAt: "asc" }],
      }),
    ]);

  const agentByMergedId = new Map(
    staff
      .filter((s) => s.mergedSourceUserId)
      .map(
        (s) =>
          [
            String(s.mergedSourceUserId).trim(),
            { agentId: s.agentId, name: s.name },
          ] as const,
      ),
  );
  const agentMergedIdByAgentId = new Map(
    staff
      .filter((s) => s.mergedSourceUserId)
      .map((s) => [s.agentId, String(s.mergedSourceUserId).trim()] as const),
  );

  const nodeByMergedId = new Map(
    orgNodes.map((n) => [String(n.mergedSourceUserId).trim(), n] as const),
  );
  const nodeById = new Map(orgNodes.map((n) => [n.id, n]));
  const parentByNodeId = orgChartReportingParentByNodeId(orgNodes, sections);
  const personParentByMergedId = new Map<string, string | null>();
  // The Workforce org chart stores person-to-person reporting separately from
  // org-chart node parents. Use the same saved links shown in View Chart when
  // walking Personnel Involved, with the most recently ordered company link
  // taking precedence when a person appears in multiple company charts.
  for (const link of personParentLinks) {
    const child = nodeByMergedId.get(String(link.mergedSourceUserId).trim());
    const childMergedId = String(link.mergedSourceUserId).trim();
    const parentMergedId = link.parentMergedSourceUserId?.trim() || null;
    personParentByMergedId.set(childMergedId, parentMergedId);
    const parent = link.parentMergedSourceUserId
      ? nodeByMergedId.get(String(link.parentMergedSourceUserId).trim())
      : null;
    if (child && parent) parentByNodeId.set(child.id, parent.id);
    else if (child && !parentMergedId) parentByNodeId.set(child.id, null);
  }
  const individualChildrenByParent = new Map<string, Set<string>>();
  for (const [childMergedId, parentMergedId] of personParentByMergedId) {
    if (!parentMergedId) continue;
    const children = individualChildrenByParent.get(parentMergedId) ?? new Set<string>();
    children.add(childMergedId);
    individualChildrenByParent.set(parentMergedId, children);
  }
  const teamChildrenByParent = new Map<string, Set<string>>();
  for (const section of sections) {
    const reportsToNode = section.reportsToNodeId
      ? nodeById.get(section.reportsToNodeId)
      : null;
    const parentMergedId =
      section.reportsToUserId?.trim() ||
      reportsToNode?.mergedSourceUserId?.trim() ||
      "";
    if (!parentMergedId) continue;
    const children = teamChildrenByParent.get(parentMergedId) ?? new Set<string>();
    children.add(section.id);
    teamChildrenByParent.set(parentMergedId, children);
  }
  const qualifyingSharedParents = new Set<string>();
  for (const [parentMergedId, teamChildren] of teamChildrenByParent) {
    if (isSharedParentApprovalCandidate({
      teamChildren: teamChildren.size,
      individualChildren: individualChildrenByParent.get(parentMergedId)?.size ?? 0,
    })) {
      qualifyingSharedParents.add(parentMergedId);
    }
  }
  const requestorSharedParentMergedId =
    mergedSourceUserId &&
    isIndividualChildOfSharedParent({
      childMergedId: mergedSourceUserId,
      parentMergedIdByChild: personParentByMergedId,
      qualifyingSharedParentIds: qualifyingSharedParents,
    })
      ? personParentByMergedId.get(mergedSourceUserId)?.trim() || null
      : null;
  const sharedParentIndividualPath =
    !opts?.requestingPartySectionId?.trim() &&
    Boolean(requestorSharedParentMergedId);
  const sharedParentName = requestorSharedParentMergedId
    ? agentByMergedId.get(requestorSharedParentMergedId)?.name?.trim() ||
      nodeByMergedId.get(requestorSharedParentMergedId)?.personName?.trim() ||
      null
    : null;
  const layerByNodeId = orgChartLayerById(orgNodes, parentByNodeId);

  function reportingParentMergedId(mergedId: string): string | null {
    const merged = mergedId.trim();
    if (!merged) return null;
    if (personParentByMergedId.has(merged)) {
      return personParentByMergedId.get(merged) ?? null;
    }
    const node = nodeByMergedId.get(merged);
    if (!node) return null;
    const parentId = parentByNodeId.get(node.id) ?? null;
    return parentId
      ? (nodeById.get(parentId)?.mergedSourceUserId.trim() ?? null)
      : null;
  }

  function layerForMergedId(mergedId: string): number {
    const merged = mergedId.trim();
    const node = nodeByMergedId.get(merged);
    if (node && !personParentByMergedId.has(merged)) {
      return layerByNodeId.get(node.id) ?? WORK_PLAN_APPROVAL_TOP_ORG_LAYER;
    }

    // Person-parent links can exist for HRIS people who have no org-chart node.
    // Calculate their layer from the same saved merged-user chain.
    let layer = 1;
    let current = merged;
    const visited = new Set<string>();
    while (current && !visited.has(current)) {
      visited.add(current);
      const parent = reportingParentMergedId(current);
      if (!parent || visited.has(parent)) break;
      layer += 1;
      current = parent;
    }
    return layer;
  }

  function ancestorFromMergedId(mergedId: string): TravelOrderOrgChartAncestor {
    const merged = mergedId.trim();
    const staffRow = agentByMergedId.get(merged);
    const node = nodeByMergedId.get(merged);
    return {
      orgChartLayer: layerForMergedId(merged),
      agentId: staffRow?.agentId ?? null,
      agentName: staffRow?.name ?? node?.personName ?? merged,
      mergedSourceUserId: merged,
      alternateAgents: [],
    };
  }

  /** True when the agent's reporting parent is the COO in the org chart. */
  function reportsDirectlyToCoo(id: string): boolean {
    const mergedId = agentMergedIdByAgentId.get(id.trim()) ?? "";
    if (!mergedId) return false;
    const parentMergedId = reportingParentMergedId(mergedId);
    if (!parentMergedId) return false;
    const parentNode = nodeByMergedId.get(parentMergedId);
    return isWorkPlanCooApprover({
      agentName:
        agentByMergedId.get(parentMergedId)?.name ?? parentNode?.personName,
      mergedSourceUserId: parentMergedId,
    });
  }

  // Team-level Reports to can name the COO independently of each leader's
  // person-to-person parent link. Keep those links in the recommendation path
  // for involved team leaders as well.
  const cooMergedId =
    [...agentByMergedId.entries()].find(([mergedId, person]) =>
      isWorkPlanCooApprover({
        agentName: person.name,
        mergedSourceUserId: mergedId,
      }),
    )?.[0] ?? null;
  const teamLeaderReportsToCoo = new Set<string>();
  for (const section of sections) {
    const reportsToNode = section.reportsToNodeId
      ? nodeById.get(section.reportsToNodeId)
      : null;
    const reportsToMergedId =
      section.reportsToUserId?.trim() ||
      reportsToNode?.mergedSourceUserId.trim() ||
      "";
    if (!reportsToMergedId) continue;
    if (
      !isWorkPlanCooApprover({
        agentName:
          agentByMergedId.get(reportsToMergedId)?.name ??
          reportsToNode?.personName,
        mergedSourceUserId: reportsToMergedId,
      })
    ) {
      continue;
    }
    for (const leaderNodeId of [
      section.displayLeadNodeId,
      section.headNodeId,
    ]) {
      const leaderNode = leaderNodeId ? nodeById.get(leaderNodeId) : null;
      const leaderMergedId = leaderNode?.mergedSourceUserId.trim() || "";
      if (leaderMergedId) teamLeaderReportsToCoo.add(leaderMergedId);
    }
  }

  // COO default: on only when Personnel Involved has a direct report of the
  // COO (the requestor is a personnel row in only_me mode). Explicit off wins.
  const personnelAgentIds = (opts?.personnelAgentIds ?? [])
    .map((id) => id?.trim() || "")
    .filter(Boolean);
  const distinctPersonnelAgentIds = [...new Set(personnelAgentIds)];
  const onlyRequestorPersonnel =
    distinctPersonnelAgentIds.length === 0 ||
    (distinctPersonnelAgentIds.length === 1 &&
      distinctPersonnelAgentIds[0] === agentId);
  const personnelMergedIds = new Set(
    personnelAgentIds
      .map((id) => agentMergedIdByAgentId.get(id) ?? "")
      .filter(Boolean),
  );
  const personnelReportsDirectlyToCoo =
    personnelAgentIds.some(reportsDirectlyToCoo);
  const cooIncluded = opts?.requestingPartySectionId
    ? personnelReportsDirectlyToCoo
    : typeof opts?.includeCoo === "boolean"
      ? opts.includeCoo
      : personnelReportsDirectlyToCoo ||
        [...personnelMergedIds].some((id) => teamLeaderReportsToCoo.has(id));

  const sectionHeadResult = await resolveSectionHeadAncestors({
    requestorAgentId: agentId,
    mergedSourceUserId,
    agentByMergedId,
    layerByNodeId,
    nodeById,
    nodeByMergedId,
    sections,
    reportingParentMergedId,
    requestingPartySectionId: opts?.requestingPartySectionId,
    hrEligibleTeamIds: opts?.hrEligibleTeamIds,
    // Individual children of a shared parent use the people-chart path only.
    skipSectionMembershipWalk: sharedParentIndividualPath,
    // Only team-chained/terminal seats are affected; inert without a section.
    dropCoo: !cooIncluded,
  });

  const configuredParentBudgetThreshold = opts?.parentBudgetThreshold;
  const parentBudgetThreshold =
    typeof configuredParentBudgetThreshold === "number" &&
    Number.isFinite(configuredParentBudgetThreshold) &&
    configuredParentBudgetThreshold >= 0
      ? configuredParentBudgetThreshold
      : 3001;
  const selectedTeamParentId =
    sectionHeadResult.selectedTeamReportsToMergedId?.trim() || "";
  const selectedTeamLeadId = sectionHeadResult.partyLeadAgentId?.trim() || "";
  const requestorIsSelectedTeamLead =
    Boolean(selectedTeamLeadId) && selectedTeamLeadId === agentId;
  const selectedTeamLeadIsPersonnel =
    Boolean(selectedTeamLeadId) && personnelAgentIds.includes(selectedTeamLeadId);
  const triggeredParentMergedIds = new Set<string>();

  // Personnel can trigger each shared parent through their direct reporting
  // line. A member requestor is excluded: only a team lead requestor or the
  // selected team lead explicitly listed as personnel invokes the team rule.
  const directPersonnelParentIds = new Set<string>();
  for (const personnelId of personnelAgentIds) {
    if (personnelId === agentId && !requestorIsSelectedTeamLead) continue;
    const personnelMergedId = agentMergedIdByAgentId.get(personnelId) ?? "";
    const parentMergedId = personnelMergedId
      ? reportingParentMergedId(personnelMergedId)
      : null;
    if (parentMergedId && qualifyingSharedParents.has(parentMergedId)) {
      directPersonnelParentIds.add(parentMergedId);
    }
  }

  for (const parentMergedId of qualifyingSharedParents) {
    const isSelectedTeamParent = parentMergedId === selectedTeamParentId;
    if (
      shouldIncludeSharedParentApprover({
        isCandidate: true,
        hasDirectReportPersonnel: directPersonnelParentIds.has(parentMergedId),
        isRequestorTeamLead: isSelectedTeamParent && requestorIsSelectedTeamLead,
        hasTeamLeadAsPersonnel: isSelectedTeamParent && selectedTeamLeadIsPersonnel,
        budgetTotal: opts?.budgetTotal,
        budgetThreshold: parentBudgetThreshold,
      })
    ) {
      triggeredParentMergedIds.add(parentMergedId);
    }
  }
  const selectedTeamParentQualifies = qualifyingSharedParents.has(selectedTeamParentId);
  const includeSelectedTeamParent =
    !selectedTeamParentQualifies ||
    triggeredParentMergedIds.has(selectedTeamParentId);

  const requestorHasTeamDesignation = Boolean(sectionHeadResult.sectionId);

  const defaults = await resolveWorkPlanRequestorDefaults(
    agentId,
    mergedSourceUserId,
    staff,
    opts?.companyTeamId,
    {
      sectionId: sectionHeadResult.sectionId,
      sectionName: sectionHeadResult.sectionName,
      majorSectionName: sectionHeadResult.majorSectionName,
      departmentHeadAgentId: sectionHeadResult.departmentHeadAgentId,
      departmentHeadName: sectionHeadResult.departmentHeadName,
    },
  );

  let requestorOrgLayer: number | null = null;
  const peopleAncestors: TravelOrderOrgChartAncestor[] = [];

  if (mergedSourceUserId) {
    requestorOrgLayer = layerForMergedId(mergedSourceUserId);
    let currentMergedId = mergedSourceUserId;
    const visiting = new Set<string>([currentMergedId]);
    let parentMergedId = reportingParentMergedId(currentMergedId);
    while (parentMergedId && !visiting.has(parentMergedId)) {
      visiting.add(parentMergedId);
      const ancestor = ancestorFromMergedId(parentMergedId);
      // Include every ancestor up to Layer 2 (skip Layer 1), except the COO
      // when Personnel Involved makes her an eligible required approver.
      if (
        ancestor.agentId !== agentId &&
        (ancestor.orgChartLayer >= WORK_PLAN_APPROVAL_TOP_ORG_LAYER ||
          (cooIncluded && isWorkPlanCooApprover(ancestor)))
      ) {
        peopleAncestors.push(ancestor);
      }
      currentMergedId = parentMergedId;
      parentMergedId = reportingParentMergedId(currentMergedId);
    }
  }

  // Org sequence (Lead → reports-to → HR / COO) is authoritative when present.
  // People-chart ancestors are fallback only when the requestor has no team seats.
  // Shared-parent individuals: shared parent (+ HR terminal), never incidental
  // team Reports-to GMs from chart membership.
  const partySectionHeads = opts?.requestingPartySectionId
    ? sectionHeadResult.sectionHeads.filter((person) => {
        if (
          !includeSelectedTeamParent &&
          person.mergedSourceUserId === selectedTeamParentId
        ) {
          return false;
        }
        return (
          personnelReportsDirectlyToCoo ||
          !isWorkPlanCooApprover({
            agentName: person.agentName,
            mergedSourceUserId: person.mergedSourceUserId,
          })
        );
      })
    : sectionHeadResult.sectionHeads;
  const sharedParentAncestor = requestorSharedParentMergedId
    ? ancestorFromMergedId(requestorSharedParentMergedId)
    : null;
  const orderedAncestors = sharedParentIndividualPath
    ? (() => {
        const chain: TravelOrderOrgChartAncestor[] = [];
        if (
          sharedParentAncestor?.agentId &&
          sharedParentAncestor.agentId !== agentId
        ) {
          chain.push(sharedParentAncestor);
        }
        for (const seat of sectionHeadResult.sectionHeads) {
          if (chain.some((row) => sameWorkPlanPerson(row, seat))) continue;
          chain.push(seat);
        }
        return chain;
      })()
    : partySectionHeads.length > 0
      ? partySectionHeads
      : ensureInternalAuditBeforeAuditCommittee({
          ancestors: mergeTravelOrderApprovalAncestors({
            sectionHeads: [],
            peopleAncestors,
          }),
          requestorAgentId: agentId,
          sections,
          nodeById,
          agentByMergedId,
          layerByNodeId,
        });

  // Ensure the PIC approves: explicit draft PIC, else the department head.
  const effectivePicAgentId =
    opts?.picAgentId?.trim() || defaults.departmentHeadAgentId?.trim() || "";
  const picMergedId = agentMergedIdByAgentId.get(effectivePicAgentId) ?? "";
  const picNode = picMergedId
    ? (nodeByMergedId.get(picMergedId) ?? null)
    : null;
  const picAncestor: TravelOrderOrgChartAncestor | null =
    effectivePicAgentId && effectivePicAgentId !== agentId && picMergedId
      ? {
          orgChartLayer:
            (picNode ? layerByNodeId.get(picNode.id) : undefined) ??
            WORK_PLAN_APPROVAL_TOP_ORG_LAYER,
          agentId: effectivePicAgentId,
          agentName:
            agentByMergedId.get(picMergedId)?.name ??
            picNode?.personName ??
            null,
          mergedSourceUserId: picMergedId,
          alternateAgents: [],
        }
      : null;
  const ancestorsWithPic = mergePicIntoApprovalAncestors({
    ancestors: orderedAncestors,
    // An explicit Party path is the team's configured route. A custom PIC
    // must not inject a person from another team's hierarchy into that path.
    pic: opts?.requestingPartySectionId ? null : picAncestor,
    upward: [],
    requestorAgentId: agentId,
  });
  // Personnel Involved can add an employee who reports to a different parent
  // than the requestor (for example Satorre → Cortez). Walk each selected
  // personnel member's own reporting chain and merge those real superiors into
  // the required approval seats before the terminal HR/COO seat.
  const personnelSubjects: TravelOrderOrgChartAncestor[] = [];
  const superiorsBySubjectKey = new Map<
    string,
    TravelOrderOrgChartAncestor[]
  >();
  for (const personnelId of personnelAgentIds) {
    // With no additional personnel, keep the selected Party path authoritative.
    // The requestor's own personnel superiors can otherwise cross into another team.
    if (
      onlyRequestorPersonnel &&
      personnelId === agentId &&
      !opts?.requestingPartySectionId
    ) {
      continue;
    }
    const personnelMergedId = agentMergedIdByAgentId.get(personnelId) ?? "";
    if (!personnelMergedId) continue;
    const subject: TravelOrderOrgChartAncestor = {
      ...ancestorFromMergedId(personnelMergedId),
      agentId: personnelId,
    };
    personnelSubjects.push(subject);
    const superiors: TravelOrderOrgChartAncestor[] = [];
    if (
      !opts?.requestingPartySectionId &&
      cooMergedId &&
      teamLeaderReportsToCoo.has(personnelMergedId)
    ) {
      superiors.push(ancestorFromMergedId(cooMergedId));
    }
    let currentMergedId = personnelMergedId;
    const visited = new Set<string>([currentMergedId]);
    let parentMergedId = reportingParentMergedId(currentMergedId);
    if (opts?.requestingPartySectionId) {
      // For a selected-team route, add Cortez only when a listed personnel
      // member directly reports to her. Do not import the rest of that
      // person's global hierarchy into the team's natural approval path.
      if (
        parentMergedId &&
        isWorkPlanCooApprover(ancestorFromMergedId(parentMergedId))
      ) {
        superiors.push(ancestorFromMergedId(parentMergedId));
      }
      superiorsBySubjectKey.set(
        workPlanApprovalAncestorKey(subject),
        superiors,
      );
      continue;
    }
    while (parentMergedId && !visited.has(parentMergedId)) {
      visited.add(parentMergedId);
      superiors.push(ancestorFromMergedId(parentMergedId));
      currentMergedId = parentMergedId;
      parentMergedId = reportingParentMergedId(currentMergedId);
    }
    superiorsBySubjectKey.set(workPlanApprovalAncestorKey(subject), superiors);
  }
  // Party routes only add the direct Cortez personnel exception above.
  // Legacy routes continue expanding PIC and personnel hierarchies.
  const superiorSubjects = opts?.requestingPartySectionId
    ? personnelSubjects
    : [...ancestorsWithPic, ...personnelSubjects];

  for (const subject of superiorSubjects) {
    const subjectKey = workPlanApprovalAncestorKey(subject);
    if (!subjectKey || superiorsBySubjectKey.has(subjectKey)) continue;
    const merged =
      subject.mergedSourceUserId?.trim() ||
      (subject.agentId ? agentMergedIdByAgentId.get(subject.agentId) : "") ||
      "";
    const subjectNode = merged ? nodeByMergedId.get(merged) : null;
    if (!subjectNode) continue;
    const superiors: TravelOrderOrgChartAncestor[] = [];
    let parentId = parentByNodeId.get(subjectNode.id) ?? null;
    const visited = new Set<string>([subjectNode.id]);
    while (parentId && !visited.has(parentId)) {
      visited.add(parentId);
      const parent = nodeById.get(parentId);
      if (!parent) break;
      const staffRow = agentByMergedId.get(
        String(parent.mergedSourceUserId).trim(),
      );
      superiors.push({
        orgChartLayer: layerByNodeId.get(parent.id) ?? 1,
        agentId: staffRow?.agentId ?? null,
        agentName: staffRow?.name ?? parent.personName,
        mergedSourceUserId: String(parent.mergedSourceUserId).trim(),
        alternateAgents: [],
      });
      parentId = parentByNodeId.get(parent.id) ?? null;
    }
    superiorsBySubjectKey.set(subjectKey, superiors);
  }
  const expandedAncestors = expandWorkPlanApprovalAncestors({
    ancestors: ancestorsWithPic,
    subjects: superiorSubjects,
    superiorsBySubjectKey,
    requestorAgentId: agentId,
    cooIncluded,
    terminalKey:
      ancestorsWithPic.length > 0
        ? workPlanApprovalAncestorKey(
            ancestorsWithPic[ancestorsWithPic.length - 1]!,
          )
        : null,
  });

  const seats =
    sectionHeadResult.sectionHeads.length > 0
      ? buildTravelOrderRecommendedPathFromChain(expandedAncestors)
      : buildTravelOrderRecommendedPath({
          requestorOrgLayer,
          ancestors: expandedAncestors,
          topOrgLayer: WORK_PLAN_APPROVAL_TOP_ORG_LAYER,
        });
  // The PIC's immediate resolvable superior (the "PIC of PIC") approves before
  // the HR/COO terminal. Find the first superior at Layer 2+ with an agent id.
  let picOfPicAncestor: TravelOrderOrgChartAncestor | null = null;
  if (picNode && !opts?.requestingPartySectionId) {
    let currentId = parentByNodeId.get(picNode.id) ?? null;
    const visiting = new Set<string>([picNode.id]);
    while (currentId && !visiting.has(currentId)) {
      visiting.add(currentId);
      const current = nodeById.get(currentId);
      if (!current) break;
      const layer = layerByNodeId.get(current.id) ?? 1;
      const staffRow = agentByMergedId.get(
        String(current.mergedSourceUserId).trim(),
      );
      const superiorAgentId = staffRow?.agentId ?? null;
      if (
        layer >= WORK_PLAN_APPROVAL_TOP_ORG_LAYER &&
        superiorAgentId &&
        superiorAgentId !== agentId
      ) {
        picOfPicAncestor = {
          orgChartLayer: layer,
          agentId: superiorAgentId,
          agentName: staffRow?.name ?? current.personName,
          mergedSourceUserId: String(current.mergedSourceUserId).trim(),
          alternateAgents: [],
        };
        break;
      }
      currentId = parentByNodeId.get(current.id) ?? null;
    }
  }

  let designations = new Map<string, string>();
  try {
    designations = await resolveDepartmentDesignationsByMergedIds(
      [
        mergedSourceUserId,
        ...seats.map((seat) => seat.mergedSourceUserId),
        picOfPicAncestor?.mergedSourceUserId ?? null,
      ].filter((id): id is string => Boolean(id?.trim())),
    );
  } catch {
    designations = new Map();
  }
  const reportingTeamsByIndividual = new Map<string, Set<string>>();
  for (const section of sections) {
    const reportsToNode = section.reportsToNodeId
      ? nodeById.get(section.reportsToNodeId)
      : null;
    const individualMergedId =
      section.reportsToUserId?.trim() ||
      reportsToNode?.mergedSourceUserId?.trim() ||
      "";
    if (!individualMergedId || !agentByMergedId.has(individualMergedId))
      continue;
    const reportingTeams =
      reportingTeamsByIndividual.get(individualMergedId) ?? new Set<string>();
    reportingTeams.add(section.id);
    reportingTeamsByIndividual.set(individualMergedId, reportingTeams);
  }
  function designationForApprover(mergedId: string | null | undefined): string {
    const id = mergedId?.trim() || "";
    const designation = id ? (designations.get(id) ?? "") : "";
    return workPlanApproverDesignation({
      designation,
      isSharedParent: Boolean(id && qualifyingSharedParents.has(id)),
      reportingTeamCount: reportingTeamsByIndividual.get(id)?.size ?? 0,
    });
  }
  // Work Plans: every recommended seat is required (ignore travel-order optional heuristics).
  const baseLabeledSeats = applyPicOfPicApproverRule({
    seats: seats.map((seat) => ({
      ...seat,
      recommendedOptional: false,
      label: "Approved by",
      hint: designationForApprover(seat.mergedSourceUserId),
    })),
    approver: picOfPicAncestor
      ? {
          ...picOfPicAncestor,
          hint: designationForApprover(picOfPicAncestor.mergedSourceUserId),
        }
      : null,
    cooIncluded,
    insertBeforeTerminal: true,
  });
  const labeledSeats = [...baseLabeledSeats];
  const terminalMergedId =
    sectionHeadResult.terminalMergedId?.trim() || "";
  const isTerminalApproverSeat = (seat: {
    mergedSourceUserId?: string | null;
    agentName?: string | null;
  }) => {
    const merged = seat.mergedSourceUserId?.trim() || "";
    if (terminalMergedId && merged === terminalMergedId) return true;
    return isWorkPlanCooApprover({
      agentName: seat.agentName,
      mergedSourceUserId: merged || null,
    });
  };
  for (const parentMergedId of triggeredParentMergedIds) {
    const parent = ancestorFromMergedId(parentMergedId);
    if (
      !parent.agentId ||
      labeledSeats.some((seat) => sameWorkPlanPerson(seat, parent))
    ) {
      continue;
    }
    // Insert before trailing HR/COO terminal; otherwise append after team seats.
    // Never splice at 0 when the only seat is a team seat — that flipped order
    // to [parent, team] and made drop-last keep the parent.
    let insertAt = labeledSeats.length;
    for (let i = labeledSeats.length - 1; i >= 0; i -= 1) {
      if (isTerminalApproverSeat(labeledSeats[i]!)) {
        insertAt = i;
      } else {
        break;
      }
    }
    labeledSeats.splice(insertAt, 0, {
      sequenceLevel: 0,
      orgChartLayer: parent.orgChartLayer,
      label: "Approved by",
      hint: designationForApprover(parent.mergedSourceUserId),
      recommendedOptional: false,
      agentId: parent.agentId,
      agentName: parent.agentName,
      mergedSourceUserId: parent.mergedSourceUserId,
      alternateAgents: [],
    });
  }
  labeledSeats.forEach((seat, index) => {
    seat.sequenceLevel = index + 1;
  });

  const reportsToMergedIdForGm =
    sectionHeadResult.selectedTeamReportsToMergedId?.trim() || "";
  const gmMergedIds = new Set<string>();
  if (reportsToMergedIdForGm) gmMergedIds.add(reportsToMergedIdForGm);
  for (const [mergedId, teamIds] of reportingTeamsByIndividual) {
    const id = mergedId.trim();
    if (!id) continue;
    const designation = designations.get(id) ?? "";
    if (
      isWorkPlanGmPerson({
        designation,
        reportingTeamCount: teamIds.size,
      }) ||
      workPlanApproverDesignation({
        designation,
        isSharedParent: false,
        reportingTeamCount: teamIds.size,
      }) === "GM"
    ) {
      gmMergedIds.add(id);
    }
  }
  for (const [mergedId, designation] of designations) {
    if (isWorkPlanGmSeatHint(designation)) {
      gmMergedIds.add(mergedId.trim());
    }
  }

  const seatIsGm = (seat: {
    mergedSourceUserId?: string | null;
    hint?: string | null;
  }) => {
    if (isWorkPlanGmSeatHint(seat.hint)) return true;
    const merged = seat.mergedSourceUserId?.trim() || "";
    return Boolean(merged && gmMergedIds.has(merged));
  };

  const requestorIsGm = isWorkPlanGmPerson({
    designation: mergedSourceUserId
      ? designations.get(mergedSourceUserId)
      : null,
    reportingTeamCount: mergedSourceUserId
      ? (reportingTeamsByIndividual.get(mergedSourceUserId)?.size ?? 0)
      : 0,
  });
  // GMs and individual children of a shared parent sit in the same peer band —
  // other GMs must not appear as their approvers (boss / COO / HR stay).
  const excludeFellowGms =
    requestorIsGm || Boolean(requestorSharedParentMergedId);

  // Fellow GMs (peers under the same boss) never approve each other.
  const withoutFellowGms = applyExcludeFellowGmSeatsWhenRequestorIsGm(
    labeledSeats,
    {
      excludeFellowGms,
      requestorMergedSourceUserId: mergedSourceUserId,
      isTerminalSeat: isTerminalApproverSeat,
      isGmSeat: seatIsGm,
      reportingParentMergedId,
    },
  );

  const finalSeats = applyDropLastApproverWhenMultiple(
    withoutFellowGms,
    opts?.dropLastApproverWhenMultiple === true,
    {
      isTerminalSeat: isTerminalApproverSeat,
      isGmSeat: seatIsGm,
    },
  );

  const initialRecommendedConfirmation = confirmerFromDefaults(
    defaults,
    sectionHeadResult.confirmerSectionName,
  );
  // Party paths usually keep the team lead as confirmer; if that person is the
  // requestor (or missing), fall back to the same non-requestor picker used
  // for legacy routes so intake is not left with an empty confirmer.
  const partyConfirmerIsRequestor =
    Boolean(opts?.requestingPartySectionId) &&
    Boolean(initialRecommendedConfirmation.agentId?.trim()) &&
    initialRecommendedConfirmation.agentId?.trim() === agentId;
  const recommendedConfirmation =
    opts?.requestingPartySectionId &&
    initialRecommendedConfirmation.agentId &&
    !partyConfirmerIsRequestor
      ? initialRecommendedConfirmation
      : pickWorkPlanRecommendedConfirmer({
          current: initialRecommendedConfirmation,
          seatAgentIds: finalSeats
            .map((seat) => seat.agentId)
            .filter((id): id is string => Boolean(id)),
          candidates: sectionHeadResult.sectionHeads.map((person) => ({
            agentId: person.agentId,
            agentName: person.agentName,
            sectionName: defaults.sectionName,
            hint: defaults.sectionName
              ? `Department head — ${defaults.sectionName}`
              : null,
          })),
          requestorAgentId: agentId,
        });

  if (finalSeats.length === 0) {
    return {
      requestorAgentId: agentId,
      requestorHasTeamDesignation,
      requestorOrgLayer,
      seats: [emptyFallbackSeat()],
      usedFallback: true,
      defaults,
      recommendedConfirmation,
      cooIncluded,
      requestingPartySectionId: sectionHeadResult.sectionId,
      requestingPartyName: sectionHeadResult.sectionName,
      blockingError: sectionHeadResult.blockingError,
      requestingPartyLeadAgentId: sectionHeadResult.partyLeadAgentId,
      sharedParentIndividualPath,
      sharedParentName,
    };
  }

  const usedFallback =
    finalSeats.some((s) => !s.agentId) || !recommendedConfirmation.agentId;
  return {
    requestorAgentId: agentId,
    requestorHasTeamDesignation,
    requestorOrgLayer,
    seats: finalSeats,
    usedFallback,
    defaults,
    recommendedConfirmation,
    cooIncluded,
    requestingPartySectionId: sectionHeadResult.sectionId,
    requestingPartyName: sectionHeadResult.sectionName,
    blockingError: sectionHeadResult.blockingError,
    requestingPartyLeadAgentId: sectionHeadResult.partyLeadAgentId,
    sharedParentIndividualPath,
    sharedParentName,
  };
}
