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

import { orgChartLayerById, orgChartReportingParentByNodeId } from "@/app/admin/superadmin-settings/org-chart-layers";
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
  filterRocelynFromWorkPlanSeats,
  isRocelynWorkPlanApprover,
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
};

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
  oics: Array<{ nodeId: string; sortOrder: number }>;
};

type PersonResolveOpts = {
  agentByMergedId: Map<string, { agentId: string; name: string }>;
  layerByNodeId: Map<string, number>;
  nodeById: Map<string, { id: string; mergedSourceUserId: string; personName: string | null }>;
  nodeByMergedId: Map<string, { id: string; mergedSourceUserId: string; personName: string | null }>;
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

function toAncestor(seat: SectionApprovalPerson): TravelOrderOrgChartAncestor | null {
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
 * Org-chart sequence for Work Plans:
 * OICs → Lead (deepest team, then parents) → reports-to → HR Head
 * (Audit Team: last seat is Rocelyn Cortez instead of HR Head).
 */
async function resolveSectionHeadAncestors(opts: {
  requestorAgentId: string;
  mergedSourceUserId: string | null;
  agentByMergedId: Map<string, { agentId: string; name: string }>;
  layerByNodeId: Map<string, number>;
  nodeById: Map<string, { id: string; mergedSourceUserId: string; personName: string | null }>;
  nodeByMergedId: Map<string, { id: string; mergedSourceUserId: string; personName: string | null }>;
  /** Trip ticket on: omit Rocelyn from after-reports-to and Audit terminal. */
  dropRocelyn?: boolean;
}): Promise<{
  sectionHeads: TravelOrderOrgChartAncestor[];
  departmentHeadAgentId: string | null;
  departmentHeadName: string | null;
  confirmerSectionName: string | null;
  sectionId: string | null;
  sectionName: string | null;
  majorSectionName: string | null;
}> {
  const empty = {
    sectionHeads: [] as TravelOrderOrgChartAncestor[],
    departmentHeadAgentId: null as string | null,
    departmentHeadName: null as string | null,
    confirmerSectionName: null as string | null,
    sectionId: null as string | null,
    sectionName: null as string | null,
    majorSectionName: null as string | null,
  };
  if (!opts.mergedSourceUserId) return empty;

  const sectionIds = await resolveOrgChartSectionIdsForMergedUser(opts.mergedSourceUserId);
  const deepestId = await pickDeepestOrgChartSectionId(sectionIds);
  const context = deepestId ? await resolveOrgChartSectionContext(deepestId) : null;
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
  let confirmerSectionName: string | null = null;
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
    const lead =
      personFromNodeId(current.displayLeadNodeId, resolveOpts) ??
      personFromNodeId(current.headNodeId, resolveOpts);
    teamChain.push({ oics, lead });

    if (!deepestLead && lead) {
      deepestLead = lead;
      confirmerSectionName = current.name?.trim() || null;
    }
    if (!reportsToMergedId && current.reportsToUserId?.trim()) {
      reportsToMergedId = current.reportsToUserId.trim();
    }

    if (!current.parentId) break;
    currentId = current.parentId;
  }

  async function resolveHrHead(): Promise<SectionApprovalPerson | null> {
    const hrSection = await prisma.orgChartSection.findFirst({
      where: {
        OR: [
          { name: { equals: "HUMAN RESOURCE", mode: "insensitive" } },
          { name: { equals: "HUMAN RESOURCES", mode: "insensitive" } },
        ],
      },
      select: {
        id: true,
        name: true,
        displayLeadNodeId: true,
        headNodeId: true,
      },
    });
    if (!hrSection || !isHumanResourceTeamName(hrSection.name)) return null;
    return (
      personFromNodeId(hrSection.displayLeadNodeId, resolveOpts) ??
      personFromNodeId(hrSection.headNodeId, resolveOpts)
    );
  }

  let terminal: SectionApprovalPerson | null = null;
  if (deepestIsAudit && !opts.dropRocelyn) {
    const matched =
      [...opts.agentByMergedId.entries()].find(([merged, row]) =>
        isRocelynWorkPlanApprover({
          name: row.name,
          mergedSourceUserId: merged,
        }),
      ) ?? null;
    terminal = matched ? personFromMergedId(matched[0], resolveOpts) : null;
    if (!terminal) terminal = await resolveHrHead();
  } else {
    terminal = await resolveHrHead();
  }

  // After the team's reports-to person, insert their leader-chain parent
  // (e.g. Sherryl → Rocelyn) before the HR / Audit terminal. Skip org tops
  // (null parent on the leader chain) — e.g. Manuel Go Uykimpang Iii.
  // Trip ticket: also skip Rocelyn.
  const afterReportsTo: SectionApprovalPerson[] = [];
  if (reportsToMergedId) {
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
          !(opts.dropRocelyn && isRocelynWorkPlanApprover(parentPerson))
        ) {
          afterReportsTo.push(parentPerson);
        }
      }
    }
  }

  const sequenced = buildWorkPlanOrgSequenceSeats(
    {
      teamChain,
      reportsTo: personFromMergedId(reportsToMergedId, resolveOpts),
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
  if (deepestLead?.agentId && deepestLead.agentId !== opts.requestorAgentId) {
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
    if (!requestorName && node?.personName?.trim()) requestorName = node.personName.trim();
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
    /** Trip ticket on: omit Rocelyn (after reports-to and Audit terminal). */
    includesTravel?: boolean | null;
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
    };
  }

  // Intentionally unscoped: company filter must not drop cross-company parents/heads.
  const [mergedSourceUserId, staff, orgNodes, sections] = await Promise.all([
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
        reportsToNodeId: true,
      },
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

  const parentByNodeId = orgChartReportingParentByNodeId(orgNodes, sections);
  const layerByNodeId = orgChartLayerById(orgNodes, parentByNodeId);
  const nodeByMergedId = new Map(
    orgNodes.map((n) => [String(n.mergedSourceUserId).trim(), n] as const),
  );
  const nodeById = new Map(orgNodes.map((n) => [n.id, n]));

  const sectionHeadResult = await resolveSectionHeadAncestors({
    requestorAgentId: agentId,
    mergedSourceUserId,
    agentByMergedId,
    layerByNodeId,
    nodeById,
    nodeByMergedId,
    // Only team-chained seats are affected; with no section the flag is inert.
    dropRocelyn: opts?.includesTravel === true,
  });

  // Individuals with no team designation (no org-chart section) keep the
  // original approval sequence — the trip-ticket Rocelyn drop does not apply.
  const requestorHasTeamDesignation = Boolean(sectionHeadResult.sectionId);
  const applyTripTicketSeats =
    opts?.includesTravel === true && requestorHasTeamDesignation;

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
    const start = nodeByMergedId.get(mergedSourceUserId);
    if (start) {
      requestorOrgLayer = layerByNodeId.get(start.id) ?? 1;
      let currentId = parentByNodeId.get(start.id) ?? null;
      const visiting = new Set<string>();
      while (currentId && !visiting.has(currentId)) {
        visiting.add(currentId);
        const current = nodeById.get(currentId);
        if (!current) break;
        const layer = layerByNodeId.get(current.id) ?? 1;
        const staffRow = agentByMergedId.get(current.mergedSourceUserId);
        const ancestorAgentId = staffRow?.agentId ?? null;
        // Include every ancestor up to Layer 2 (skip Layer 1).
        if (ancestorAgentId !== agentId && layer >= WORK_PLAN_APPROVAL_TOP_ORG_LAYER) {
          peopleAncestors.push({
            orgChartLayer: layer,
            agentId: ancestorAgentId,
            agentName: staffRow?.name ?? current.personName,
            mergedSourceUserId: current.mergedSourceUserId,
            alternateAgents: [],
          });
        }
        currentId = parentByNodeId.get(current.id) ?? null;
      }
    }
  }

  // Org sequence (Lead → reports-to → HR / Rocelyn) is authoritative when present.
  // People-chart ancestors are fallback only when the requestor has no team seats.
  const orderedAncestors =
    sectionHeadResult.sectionHeads.length > 0
      ? sectionHeadResult.sectionHeads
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

  const seats =
    sectionHeadResult.sectionHeads.length > 0
      ? buildTravelOrderRecommendedPathFromChain(orderedAncestors)
      : buildTravelOrderRecommendedPath({
          requestorOrgLayer,
          ancestors: orderedAncestors,
          topOrgLayer: WORK_PLAN_APPROVAL_TOP_ORG_LAYER,
        });

  let designations = new Map<string, string>();
  try {
    designations = await resolveDepartmentDesignationsByMergedIds(
      seats
        .map((seat) => seat.mergedSourceUserId)
        .filter((id): id is string => Boolean(id?.trim())),
    );
  } catch {
    designations = new Map();
  }
  // Work Plans: every recommended seat is required (ignore travel-order optional heuristics).
  let labeledSeats = seats.map((seat) => ({
    ...seat,
    recommendedOptional: false,
    label: "Approved by",
    hint:
      (seat.mergedSourceUserId
        ? designations.get(seat.mergedSourceUserId)
        : null) ?? "",
  }));
  if (applyTripTicketSeats) {
    labeledSeats = filterRocelynFromWorkPlanSeats(labeledSeats);
  }

  const recommendedConfirmation = confirmerFromDefaults(
    defaults,
    sectionHeadResult.confirmerSectionName,
  );

  if (labeledSeats.length === 0) {
    return {
      requestorAgentId: agentId,
      requestorHasTeamDesignation,
      requestorOrgLayer,
      seats: [emptyFallbackSeat()],
      usedFallback: true,
      defaults,
      recommendedConfirmation,
    };
  }

  const usedFallback =
    labeledSeats.some((s) => !s.agentId) || !recommendedConfirmation.agentId;
  return {
    requestorAgentId: agentId,
    requestorHasTeamDesignation,
    requestorOrgLayer,
    seats: labeledSeats,
    usedFallback,
    defaults,
    recommendedConfirmation,
  };
}
