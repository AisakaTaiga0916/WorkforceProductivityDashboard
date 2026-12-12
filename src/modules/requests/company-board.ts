import { loadStaffAssignmentColorsForAgents } from "@/lib/assignee-assignment-color";
import { companyHasLocalLogo } from "@/lib/company-logo";
import {
  collectOrgChartSectionDescendantIds,
  filterOrgChartSectionsByCompanyTeam,
  orgChartMajorDepartments,
  orgChartRootSectionId,
  orgChartScopeRootDepartments,
  orgChartSectionCompanyTeamId,
  type OrgChartSectionOption,
} from "@/modules/hierarchy/org-chart-section-display";
import { listOrgChartSectionOptions } from "@/modules/hierarchy/org-chart-section-roster";
import {
  ACTIVE_COMPANY_WHERE,
  COMPANY_ORDER_BY,
} from "@/modules/platform/companies/company-directory";
import { prisma } from "@/modules/platform/db/prisma";
import { resolveListScopeContext, resolveListScopeWhere } from "@/modules/platform/scope/list-scope";
import { ACTIVE_REQUEST_STATUSES, OPEN_PIPELINE_STATUSES } from "@/modules/requests/active-request-statuses";
import {
  applyGroupBoardDirectionFilters,
  type GroupBoardDirectionFilter,
} from "@/modules/requests/group-board-direction-filters";
import type { Prisma, TicketPriority, TicketStatus } from "@prisma/client/primary";
import type { Session } from "next-auth";

export type CompanyBoardCardMode = "staff" | "personnel";

export type CompanyBucketId = "unassigned" | "in_progress" | "for_confirmation" | "closed";

export type CompanyTicketCard = {
  id: string;
  ticketNumber: string;
  title: string;
  description: string;
  status: TicketStatus;
  priority: TicketPriority;
  updatedAt: Date;
  assignedAgentId: string | null;
  assignedAgentName: string | null;
  /** Portal registry rainbow tag for assigned staff (Admin/Personnel). */
  assigneeColorKey: string | null;
};

export type CompanyBoardColumn = {
  teamId: string;
  companyName: string;
  cardMode: CompanyBoardCardMode;
  /** True when a logo path or inlined image is stored for this company. */
  hasLogo: boolean;
  buckets: Record<CompanyBucketId, CompanyTicketCard[]>;
  /** company = Team card; department = org-chart section card. */
  entityKind?: "company" | "department";
  /** Department cards: true when this section has nested sub-departments. */
  canDrillDown?: boolean;
  /** Company team used for logos when entityKind is department (optional). */
  logoTeamId?: string | null;
};

export type DepartmentBoardBreadcrumb = { id: string; name: string };


function awaitingCustomer(status: TicketStatus) {
  return status === "FOR_CONFIRMATION" || status === "RESOLVED";
}

function bucketFor(t: CompanyTicketCard): CompanyBucketId {
  if (t.status === "CLOSED") return "closed";
  if (awaitingCustomer(t.status)) return "for_confirmation";
  if (!t.assignedAgentId) return "unassigned";
  return "in_progress";
}

function emptyBuckets(): Record<CompanyBucketId, CompanyTicketCard[]> {
  return { unassigned: [], in_progress: [], for_confirmation: [], closed: [] };
}

const CLOSED_CAP = 14;

type CompanyBoardScopeOpts = {
  session: Session;
  searchQuery?: string;
  priorityFilter?: TicketPriority | "ALL";
  companyTeamIds?: string[];
  requestTypeFilter?: string | "ALL";
  /** Group Board: requestor company/department filter. */
  sentByFilter?: GroupBoardDirectionFilter | null;
  /** Group Board: send-to company/department filter. */
  receivedFilter?: GroupBoardDirectionFilter | null;
};

type CompanyBoardScope =
  | {
      ok: true;
      cardMode: CompanyBoardCardMode;
      ticketWhereBase: Prisma.TicketWhereInput;
      displayTeamIds: string[];
      teams: { id: string; name: string; hasLogo: boolean }[];
      groupByRequestor: boolean;
      excludedTeamIds: string[];
      /** Admin Group Board: bucket tickets under send-to company, not requestor roster. */
      scopeBySendToCompany: boolean;
      sendToCompanyTeamId: string | null;
      /**
       * When set (Admin with org-chart membership), tickets/columns are limited to
       * these section ids (membership + descendants ∩ company sections).
       */
      restrictSectionIds: string[] | null;
    }
  | { ok: false; cardMode: CompanyBoardCardMode; emptyHint: string | null };

async function resolveCompanyBoardScope(opts: CompanyBoardScopeOpts): Promise<CompanyBoardScope> {
  const ctx = await resolveListScopeContext(opts.session);
  const teamsRaw = await prisma.company.findMany({ where: { AND: [ACTIVE_COMPANY_WHERE, { id: { in: ctx.companyIds } }] }, orderBy: COMPANY_ORDER_BY, select: { id: true, name: true, logoPath: true, logoImage: true } });
  const selected = (opts.companyTeamIds ?? []).filter(id => id !== "ALL");
  const teams = teamsRaw.filter(team => selected.length === 0 || selected.includes(team.id)).map(team => ({ ...team, hasLogo: companyHasLocalLogo(team.name) || Boolean(team.logoPath?.trim() || team.logoImage?.trim()) }));
  const clauses: Prisma.TicketWhereInput[] = [await resolveListScopeWhere({ session: opts.session, module: "requests" })];
  if (opts.priorityFilter && opts.priorityFilter !== "ALL") clauses.push({ priority: opts.priorityFilter });
  if (opts.requestTypeFilter && opts.requestTypeFilter !== "ALL") clauses.push({ requestType: opts.requestTypeFilter });
  const q = opts.searchQuery?.trim();
  if (q) clauses.push({ OR: [{ ticketNumber: { contains: q, mode: "insensitive" } }, { title: { contains: q, mode: "insensitive" } }, { contactName: { contains: q, mode: "insensitive" } }] });
  const ticketWhereBase: Prisma.TicketWhereInput = { AND: clauses };
  await applyGroupBoardDirectionFilters(ticketWhereBase, { sentBy: opts.sentByFilter ?? null, received: opts.receivedFilter ?? null });
  return { ok: true, cardMode: "staff", ticketWhereBase, displayTeamIds: teams.map(team => team.id), teams,
    groupByRequestor: false, excludedTeamIds: [], scopeBySendToCompany: true,
    sendToCompanyTeamId: ctx.companyAccess.currentCompanyId, restrictSectionIds: null };

}

/** Counts cards actually placed on the board (includes capped closed cards). */
export function summarizeCompanyBoardColumns(columns: CompanyBoardColumn[]): {
  total: number;
  critical: number;
  openPipeline: number;
  slaEscalated: number;
} {
  let total = 0;
  let critical = 0;
  let openPipeline = 0;
  let slaEscalated = 0;
  for (const col of columns) {
    for (const cards of Object.values(col.buckets)) {
      for (const t of cards) {
        total += 1;
        if (t.priority === "URGENT") critical += 1;
        if ((OPEN_PIPELINE_STATUSES as TicketStatus[]).includes(t.status)) {
          openPipeline += 1;
        }
        if (t.status === "ESCALATED") slaEscalated += 1;
      }
    }
  }
  return { total, critical, openPipeline, slaEscalated };
}

export async function loadCompanyBoard(opts: CompanyBoardScopeOpts): Promise<{
  columns: CompanyBoardColumn[];
  cardMode: CompanyBoardCardMode;
  emptyHint: string | null;
}> {
  const scope = await resolveCompanyBoardScope(opts);
  if (!scope.ok) {
    return { columns: [], cardMode: scope.cardMode, emptyHint: scope.emptyHint };
  }

  const {
    cardMode,
    ticketWhereBase,
    displayTeamIds,
    teams,
    groupByRequestor,
    excludedTeamIds,
    scopeBySendToCompany,
    sendToCompanyTeamId,
    restrictSectionIds,
  } = scope;
  const teamById = new Map(teams.map((t) => [t.id, t]));

  const sectionCompanyById = new Map<string, string>();
  if (restrictSectionIds && restrictSectionIds.length > 0) {
    const allSections = await listOrgChartSectionOptions();
    for (const sid of restrictSectionIds) {
      const companyId = orgChartSectionCompanyTeamId(allSections, sid);
      if (companyId) sectionCompanyById.set(sid, companyId);
    }
  }

  const rawTickets = await prisma.ticket.findMany({
    where: ticketWhereBase,
    orderBy: { updatedAt: "desc" },
    take: 800,
    select: {
      id: true,
      teamId: true,
      orgChartSectionId: true,
      ticketNumber: true,
      title: true,
      description: true,
      status: true,
      priority: true,
      updatedAt: true,
      assignedAgentId: true,
      assignedAgent: { select: { name: true, email: true } },
      requestorEmail: true,
      contactEmail: true,
    },
  });
  const assigneeColorByEmail = await loadStaffAssignmentColorsForAgents(
    rawTickets.map((x) => ({ email: x.assignedAgent?.email, name: x.assignedAgent?.name })),
  );
  const requestorEmails = Array.from(
    new Set(
      rawTickets
        .map((x) => (x.requestorEmail?.trim() || x.contactEmail?.trim() || "").toLowerCase())
        .filter(Boolean),
    ),
  );
  const requestorAccounts =
    requestorEmails.length > 0
      ? await prisma.portalAccount.findMany({
          where: { email: { in: requestorEmails } },
          select: {
            email: true,
            companyId: true,
            staffDesignatedCompanyId: true,
          },
        })
      : [];
  const requestorCompanyByEmail = new Map<string, string>();
  for (const a of requestorAccounts) {
    const e = a.email.trim().toLowerCase();
    const cid = a.companyId ?? a.staffDesignatedCompanyId ?? null;
    if (e && cid) requestorCompanyByEmail.set(e, cid);
  }

  const columnsByTeam = new Map<string, CompanyBoardColumn>();
  for (const t of teams) {
    if (!displayTeamIds.includes(t.id)) continue;
    columnsByTeam.set(t.id, {
      teamId: t.id,
      companyName: t.name,
      cardMode,
      hasLogo: t.hasLogo,
      entityKind: "company",
      canDrillDown: false,
      buckets: emptyBuckets(),
    });
  }

  const seenTicketIds = new Set<string>();

  for (const x of rawTickets) {
    if (seenTicketIds.has(x.id)) continue;

    let teamIdForColumn: string | null;
    if (groupByRequestor) {
      const email = (x.requestorEmail?.trim() || x.contactEmail?.trim() || "").toLowerCase();
      const requestorCompanyId = email ? requestorCompanyByEmail.get(email) : undefined;
      if (!requestorCompanyId || excludedTeamIds.includes(requestorCompanyId)) continue;
      if (!displayTeamIds.includes(requestorCompanyId)) continue;
      teamIdForColumn = requestorCompanyId;
    } else if (scopeBySendToCompany && sendToCompanyTeamId) {
      teamIdForColumn = sendToCompanyTeamId;
    } else if (restrictSectionIds && restrictSectionIds.length > 0) {
      // HighAdmin (and similar): place under ticket company when in scope, else
      // the send-to department's linked company.
      if (x.teamId && displayTeamIds.includes(x.teamId)) {
        teamIdForColumn = x.teamId;
      } else {
        const sectionId = (x.orgChartSectionId ?? "").trim();
        const fromSection = sectionId ? sectionCompanyById.get(sectionId) : undefined;
        teamIdForColumn =
          fromSection && displayTeamIds.includes(fromSection) ? fromSection : null;
      }
    } else {
      teamIdForColumn = x.teamId;
    }

    if (!teamIdForColumn || !displayTeamIds.includes(teamIdForColumn)) continue;
    const team = teamById.get(teamIdForColumn);
    if (!team) continue;
    const col = columnsByTeam.get(team.id);
    if (!col) continue;

    const assigneeEmail = x.assignedAgent?.email?.trim().toLowerCase();
    const assigneeColorKey = assigneeEmail ? (assigneeColorByEmail.get(assigneeEmail) ?? null) : null;
    const card: CompanyTicketCard = {
      id: x.id,
      ticketNumber: x.ticketNumber,
      title: x.title,
      description: x.description,
      status: x.status,
      priority: x.priority,
      updatedAt: x.updatedAt,
      assignedAgentId: x.assignedAgentId,
      assignedAgentName: x.assignedAgent?.name ?? null,
      assigneeColorKey,
    };
    const b = bucketFor(card);
    if (b === "closed" && col.buckets.closed.length >= CLOSED_CAP) continue;
    col.buckets[b].push(card);
    seenTicketIds.add(x.id);
  }

  const columns = teams
    .map((t) => columnsByTeam.get(t.id))
    .filter((c): c is CompanyBoardColumn => Boolean(c));

  return {
    columns,
    cardMode,
    emptyHint: columns.length === 0 ? "No companies found for your account." : null,
  };
}

function orgChartDirectChildren(
  sections: OrgChartSectionOption[],
  parentId: string,
): OrgChartSectionOption[] {
  return sections.filter((s) => s.parentId === parentId);
}

function sectionHasChildren(
  sections: Array<Pick<OrgChartSectionOption, "id" | "parentId">>,
  sectionId: string,
): boolean {
  return sections.some((s) => s.parentId === sectionId);
}

/**
 * Department overview for Company Board: major departments (or children of
 * `parentSectionId`), with request counts rolled up from each section tree.
 */
export async function loadDepartmentBoard(
  opts: CompanyBoardScopeOpts & { parentSectionId?: string | null },
): Promise<{
  columns: CompanyBoardColumn[];
  cardMode: CompanyBoardCardMode;
  emptyHint: string | null;
  parentSection: DepartmentBoardBreadcrumb | null;
  breadcrumb: DepartmentBoardBreadcrumb[];
}> {
  const scope = await resolveCompanyBoardScope(opts);
  if (!scope.ok) {
    return {
      columns: [],
      cardMode: scope.cardMode,
      emptyHint: scope.emptyHint,
      parentSection: null,
      breadcrumb: [],
    };
  }

  const { cardMode, ticketWhereBase, displayTeamIds, restrictSectionIds } = scope;
  const allSections = await listOrgChartSectionOptions();
  const restrictSectionIdSet =
    restrictSectionIds && restrictSectionIds.length > 0
      ? new Set(restrictSectionIds)
      : null;

  const companyFilterIds = (opts.companyTeamIds ?? []).map((s) => s.trim()).filter(Boolean);
  const companyFilter =
    companyFilterIds.length > 0 && !companyFilterIds.includes("ALL")
      ? companyFilterIds[0]!
      : displayTeamIds.length === 1
        ? displayTeamIds[0]!
        : null;

  let sections = restrictSectionIdSet
    ? allSections.filter((s) => restrictSectionIdSet.has(s.id))
    : companyFilter
      ? filterOrgChartSectionsByCompanyTeam(allSections, companyFilter)
      : allSections;

  if (!restrictSectionIdSet && displayTeamIds.length > 0 && !companyFilter) {
    const allowed = new Set(displayTeamIds);
    sections = sections.filter((s) => {
      const team = s.companyTeamId;
      if (!team) return true;
      return allowed.has(team);
    });
  }

  if (restrictSectionIds && restrictSectionIds.length === 0) {
    return {
      columns: [],
      cardMode,
      emptyHint:
        "No teams in your org-chart scope. Ask a SuperAdmin to place you on the chart.",
      parentSection: null,
      breadcrumb: [],
    };
  }

  const parentId = (opts.parentSectionId ?? "").trim() || null;
  let columnSections: OrgChartSectionOption[] = [];
  let parentSection: DepartmentBoardBreadcrumb | null = null;
  const breadcrumb: DepartmentBoardBreadcrumb[] = [];

  if (parentId) {
    const parent = sections.find((s) => s.id === parentId) ?? allSections.find((s) => s.id === parentId);
    if (!parent) {
      return {
        columns: [],
        cardMode,
        emptyHint: "Team not found.",
        parentSection: null,
        breadcrumb: [],
      };
    }
    parentSection = { id: parent.id, name: parent.name };
    // Walk ancestors for breadcrumb (root → parent).
    const byId = new Map(allSections.map((s) => [s.id, s]));
    const chain: DepartmentBoardBreadcrumb[] = [];
    let cur: OrgChartSectionOption | undefined = parent;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift({ id: cur.id, name: cur.name });
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    breadcrumb.push(...chain);

    columnSections = orgChartDirectChildren(allSections, parent.id);
    if (restrictSectionIdSet) {
      columnSections = columnSections.filter((s) => restrictSectionIdSet.has(s.id));
    }
    // Include the parent as its own card for requests sent directly to it.
    columnSections = [parent, ...columnSections];
  } else {
    // Company-wide: major departments. Scoped viewers (e.g. sub-department heads):
    // tops of their membership tree so the sub shows as a Group Board column.
    columnSections =
      restrictSectionIds != null
        ? orgChartScopeRootDepartments(sections)
        : orgChartMajorDepartments(sections);
  }

  const columnsBySection = new Map<string, CompanyBoardColumn>();
  const treeIdsByColumn = new Map<string, Set<string>>();

  for (const section of columnSections) {
    const isParentSelfCard = Boolean(parentId && section.id === parentId);
    const treeIds = isParentSelfCard
      ? new Set([section.id])
      : collectOrgChartSectionDescendantIds(section.id, allSections);
    // When showing children under a parent, exclude the parent id from child trees
    // (parent has its own card for direct tickets only).
    if (parentId && section.id !== parentId) {
      treeIds.delete(parentId);
    }
    // Scope ticket rollups to sections the viewer is allowed to see.
    if (restrictSectionIdSet) {
      for (const id of [...treeIds]) {
        if (!restrictSectionIdSet.has(id)) treeIds.delete(id);
      }
    }
    treeIdsByColumn.set(section.id, treeIds);
    columnsBySection.set(section.id, {
      teamId: section.id,
      companyName: isParentSelfCard ? `${section.name} (direct)` : section.name,
      cardMode,
      hasLogo: false,
      logoTeamId: section.companyTeamId,
      entityKind: "department",
      // Use full chart for children detection so majors with nested subs always drill.
      canDrillDown: !isParentSelfCard && sectionHasChildren(allSections, section.id),
      buckets: emptyBuckets(),
    });
  }

  const rawTickets = await prisma.ticket.findMany({
    where: {
      ...ticketWhereBase,
      orgChartSectionId: { not: null },
    },
    orderBy: { updatedAt: "desc" },
    take: 800,
    select: {
      id: true,
      orgChartSectionId: true,
      ticketNumber: true,
      title: true,
      description: true,
      status: true,
      priority: true,
      updatedAt: true,
      assignedAgentId: true,
      assignedAgent: { select: { name: true, email: true } },
    },
  });

  const assigneeColorByEmail = await loadStaffAssignmentColorsForAgents(
    rawTickets.map((x) => ({ email: x.assignedAgent?.email, name: x.assignedAgent?.name })),
  );

  const sectionIdSet = new Set(sections.map((s) => s.id));
  const seenTicketIds = new Set<string>();

  for (const x of rawTickets) {
    if (seenTicketIds.has(x.id)) continue;
    const sectionId = (x.orgChartSectionId ?? "").trim();
    if (!sectionId || !sectionIdSet.has(sectionId)) continue;

    let columnId: string | null = null;
    if (parentId) {
      // Prefer deepest matching child column, else parent direct card.
      let bestDepth = -1;
      for (const [colId, treeIds] of treeIdsByColumn) {
        if (!treeIds.has(sectionId)) continue;
        const depth = sections.find((s) => s.id === colId)?.depth ?? 0;
        if (colId === parentId) {
          if (sectionId === parentId && columnId === null) columnId = parentId;
          continue;
        }
        if (depth >= bestDepth) {
          bestDepth = depth;
          columnId = colId;
        }
      }
      if (!columnId && sectionId === parentId) columnId = parentId;
      // Ticket under this major but not matching a listed child (deeper nested under
      // a child we already matched via tree) — walk to nearest column ancestor.
      if (!columnId) {
        let walk = sectionId;
        const byId = new Map(sections.map((s) => [s.id, s]));
        const seen = new Set<string>();
        while (walk && !seen.has(walk)) {
          seen.add(walk);
          if (columnsBySection.has(walk)) {
            columnId = walk;
            break;
          }
          walk = byId.get(walk)?.parentId ?? "";
        }
      }
    } else {
      const majorId = orgChartRootSectionId(sections, sectionId);
      if (columnsBySection.has(majorId)) columnId = majorId;
    }

    if (!columnId) continue;
    const col = columnsBySection.get(columnId);
    if (!col) continue;

    const assigneeEmail = x.assignedAgent?.email?.trim().toLowerCase();
    const assigneeColorKey = assigneeEmail ? (assigneeColorByEmail.get(assigneeEmail) ?? null) : null;
    const card: CompanyTicketCard = {
      id: x.id,
      ticketNumber: x.ticketNumber,
      title: x.title,
      description: x.description,
      status: x.status,
      priority: x.priority,
      updatedAt: x.updatedAt,
      assignedAgentId: x.assignedAgentId,
      assignedAgentName: x.assignedAgent?.name ?? null,
      assigneeColorKey,
    };
    const b = bucketFor(card);
    if (b === "closed" && col.buckets.closed.length >= CLOSED_CAP) continue;
    col.buckets[b].push(card);
    seenTicketIds.add(x.id);
  }

  const columns = columnSections
    .map((s) => columnsBySection.get(s.id))
    .filter((c): c is CompanyBoardColumn => Boolean(c));

  return {
    columns,
    cardMode,
    emptyHint:
      columns.length === 0
        ? parentId
          ? "No sub-teams under this team."
          : "No major teams found for this view."
        : null,
    parentSection,
    breadcrumb,
  };
}

/**
 * Active pipeline totals for the company board (excludes CLOSED).
 * Matches Request Board “active events” / Insights active requests for the same team scope.
 */
export async function getCompanyBoardAggregates(opts: CompanyBoardScopeOpts): Promise<{
  total: number;
  critical: number;
  openPipeline: number;
  slaEscalated: number;
}> {
  const empty = { total: 0, critical: 0, openPipeline: 0, slaEscalated: 0 };
  const scope = await resolveCompanyBoardScope(opts);
  if (!scope.ok) return empty;

  const activeWhere: Prisma.TicketWhereInput = {
    ...scope.ticketWhereBase,
    ...(scope.cardMode === "personnel"
      ? {}
      : { status: { in: ACTIVE_REQUEST_STATUSES } }),
  };

  const [total, critical, openPipeline, slaEscalated] = await Promise.all([
    prisma.ticket.count({ where: activeWhere }),
    prisma.ticket.count({ where: { ...activeWhere, priority: "URGENT" } }),
    prisma.ticket.count({
      where: { ...activeWhere, status: { in: OPEN_PIPELINE_STATUSES } },
    }),
    prisma.ticket.count({ where: { ...activeWhere, status: "ESCALATED" } }),
  ]);

  return { total, critical, openPipeline, slaEscalated };
}
