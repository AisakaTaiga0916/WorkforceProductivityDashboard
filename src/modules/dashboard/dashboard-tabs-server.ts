import {
  listOpenTasksAssignedToAgent,
  listViewerNeedsActionItems,
  resolveStaffTicketScope,
  ticketToActionItem,
  type DashboardActionItem,
} from "@/lib/dashboard-home";
import { findSessionAgentId } from "@/lib/session-agent";
import { invalidateTtlCache, withTtlCache } from "@/lib/ttl-cache";
import {
  DASHBOARD_PAGE_SIZE,
  DASHBOARD_TABS,
  allowedDashboardTabs,
  clampDashboardPage,
  type DashboardTabId,
  type DashboardTabPage,
  type DashboardTabRow,
  type DashboardTabSummary,
} from "@/modules/dashboard/dashboard-tabs";
import { prisma } from "@/modules/platform/db/prisma";
import {
  getEffectivePermissions,
  permissionSubjectFromSession,
} from "@/modules/platform/rbac/permissions";
import { getCompanyAccess } from "@/modules/platform/scope/company-access";
import { resolveListScopeWhere } from "@/modules/platform/scope/list-scope";
import { resolveListScopeSettings } from "@/modules/platform/scope/list-scope-settings";
import { getSystemModuleVisibility } from "@/modules/platform/settings/system-modules-db";
import { OPEN_PIPELINE_STATUSES } from "@/modules/requests/active-request-statuses";
import { listAssignedWorkTicketsForAgent } from "@/modules/requests/request-approval-attention";
import { jobOrderPersonalAssignmentWhere } from "@/modules/requests/job-order-workers-server";
import {
  loadTicketBoardLaneEnteredAtMap,
  loadTicketForConfirmationEnteredAtMap,
  loadTicketLastActivityAtMap,
} from "@/modules/requests/request-board-columns";
import type { Prisma, TicketStatus } from "@prisma/client/primary";
import type { Session } from "next-auth";

const ACTIVE_TICKET_STATUSES: TicketStatus[] = [...OPEN_PIPELINE_STATUSES, "ESCALATED"];
const SUMMARY_CACHE_MS = 20_000;

const TICKET_ROW_SELECT = {
  id: true,
  ticketNumber: true,
  title: true,
  status: true,
  priority: true,
  requestType: true,
  description: true,
  updatedAt: true,
  createdAt: true,
  resolvedAt: true,
  contactName: true,
  boardLaneEnteredAt: true,
  resolutionDueAt: true,
  firstResponseAt: true,
  firstResponseDueAt: true,
} satisfies Prisma.TicketSelect;

export type DashboardViewer = {
  session: Session;
  portalAccountId: string | null;
  agentId: string | null;
  currentCompanyId: string | null;
  permissions: ReadonlySet<string>;
  listScopeCacheKey?: string;
  allowed: DashboardTabId[];
};

export async function resolveDashboardViewer(session: Session): Promise<DashboardViewer> {
  const [permissions, modules, agent, access] = await Promise.all([
    getEffectivePermissions(permissionSubjectFromSession(session)),
    getSystemModuleVisibility(),
    findSessionAgentId({ email: session.user.email, name: session.user.name }),
    getCompanyAccess(session),
  ]);
  const agentId = agent?.id ?? null;
  return {
    session,
    listScopeCacheKey: JSON.stringify(await resolveListScopeSettings(session)),
    portalAccountId: session.user.id ?? null,
    agentId,
    currentCompanyId: access.currentCompanyId,
    permissions,
    allowed: allowedDashboardTabs({ permissions, modules, hasAgent: Boolean(agentId) }),
  };
}

/** Company / team queue scope: Request Board scope; Super Admin follows the company switcher. */
async function teamTicketScope(viewer: DashboardViewer): Promise<Prisma.TicketWhereInput> {

  return (await resolveStaffTicketScope(viewer.session)).ticketScope;
}

// ---------- last seen ----------

async function loadSeenMap(portalAccountId: string | null): Promise<Map<string, Date>> {
  if (!portalAccountId) return new Map();
  try {
    const rows = await prisma.$queryRaw<Array<{ tab: string; seen_at: Date }>>`
      SELECT tab, seen_at FROM dashboard_tab_views WHERE portal_account_id = ${portalAccountId}
    `;
    return new Map(rows.map((row) => [row.tab, row.seen_at]));
  } catch {
    return new Map();
  }
}

function summaryCacheKey(viewer: Pick<DashboardViewer, "portalAccountId" | "session" | "listScopeCacheKey">) {
  return `dashboard-tabs:${viewer.portalAccountId ?? viewer.session.user.email ?? "anon"}:${viewer.listScopeCacheKey ?? ""}`;
}

export async function markDashboardTabSeen(viewer: DashboardViewer, tab: DashboardTabId) {
  if (!viewer.portalAccountId) return;
  await prisma.$executeRaw`
    INSERT INTO dashboard_tab_views (portal_account_id, tab, seen_at)
    VALUES (${viewer.portalAccountId}, ${tab}, NOW() AT TIME ZONE 'UTC')
    ON CONFLICT (portal_account_id, tab) DO UPDATE SET seen_at = EXCLUDED.seen_at
  `;
  invalidateTtlCache(`${summaryCacheKey(viewer)}:${viewer.currentCompanyId ?? "all"}`);
}

// ---------- tab sources (one definition per tab for both list and count) ----------

type TabSource =
  | { mode: "memory"; load: () => Promise<DashboardTabRow[]> }
  | {
      mode: "db";
      count: (since?: Date) => Promise<number>;
      page: (skip: number, take: number) => Promise<DashboardTabRow[]>;
    };

function actionItemToRow(item: DashboardActionItem): DashboardTabRow {
  const { updatedAt, ...rest } = item;
  return { ...rest, at: updatedAt };
}

function ticketSource(where: Prisma.TicketWhereInput): TabSource {
  return {
    mode: "db",
    count: (since) =>
      prisma.ticket.count({ where: since ? { AND: [where, { updatedAt: { gt: since } }] } : where }),
    page: async (skip, take) => {
      const rows = await prisma.ticket.findMany({
        where,
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        skip,
        take,
        select: TICKET_ROW_SELECT,
      });
      const ids = rows.map((row) => row.id);
      const [laneEnteredById, lastActivityById, forConfirmationById] = await Promise.all([
        loadTicketBoardLaneEnteredAtMap(ids),
        loadTicketLastActivityAtMap(ids),
        loadTicketForConfirmationEnteredAtMap(ids),
      ]);
      return rows.map((row) => {
        const boardLaneEnteredAt = laneEnteredById.get(row.id) ?? row.boardLaneEnteredAt;
        return actionItemToRow(
          ticketToActionItem({
            ...row,
            boardLaneEnteredAt,
            lastActivityAt: lastActivityById.get(row.id) ?? null,
            forConfirmationAt:
              forConfirmationById.get(row.id) ??
              (row.status === "FOR_CONFIRMATION" ? (row.resolvedAt ?? boardLaneEnteredAt) : null),
          }),
        );
      });
    },
  };
}

function activitySource(where: Prisma.TicketActivityWhereInput): TabSource {
  return {
    mode: "db",
    count: (since) =>
      prisma.ticketActivity.count({
        where: since ? { AND: [where, { createdAt: { gt: since } }] } : where,
      }),
    page: async (skip, take) => {
      const rows = await prisma.ticketActivity.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip,
        take,
        select: {
          id: true,
          summary: true,
          createdAt: true,
          ticket: { select: { id: true, ticketNumber: true, title: true } },
        },
      });
      return rows.map((row) => ({
        id: row.id,
        kind: "activity" as const,
        title: `${row.ticket.ticketNumber} · ${row.ticket.title}`,
        subtitle: row.summary,
        href: `/agent/tickets/${row.ticket.id}`,
        at: row.createdAt.toISOString(),
      }));
    },
  };
}

async function tabSource(viewer: DashboardViewer, tab: DashboardTabId): Promise<TabSource> {
  switch (tab) {
    case "needs_action":
      return {
        mode: "memory",
        load: async () => (await listViewerNeedsActionItems(viewer.session)).map(actionItemToRow),
      };
    case "assigned_to_me":
      return {
        mode: "memory",
        load: async () => {
          const rows = await listAssignedWorkTicketsForAgent(
            viewer.agentId,
            await teamTicketScope(viewer),
          );
          const ids = rows.map((row) => row.id);
          const [laneEnteredById, lastActivityById, forConfirmationById] = await Promise.all([
            loadTicketBoardLaneEnteredAtMap(ids),
            loadTicketLastActivityAtMap(ids),
            loadTicketForConfirmationEnteredAtMap(ids),
          ]);
          return rows.map((row) => {
            const boardLaneEnteredAt = laneEnteredById.get(row.id) ?? row.boardLaneEnteredAt;
            return actionItemToRow(
              ticketToActionItem({
                ...row,
                boardLaneEnteredAt,
                lastActivityAt: lastActivityById.get(row.id) ?? null,
                forConfirmationAt:
                  forConfirmationById.get(row.id) ??
                  (row.status === "FOR_CONFIRMATION" ? (row.resolvedAt ?? boardLaneEnteredAt) : null),
              }),
            );
          });
        },
      };
    case "my_tasks":
      return {
        mode: "memory",
        load: async () => {
          if (!viewer.agentId) return [];
          const [items, allowed] = await Promise.all([
            listOpenTasksAssignedToAgent(viewer.agentId),
            prisma.kpiMaintenance.findMany({ where: await resolveListScopeWhere({ session: viewer.session, module: "tasks" }), select: { id: true } }),
          ]);
          const ids = new Set(allowed.map(row => row.id));
          return items.filter(item => ids.has(item.id)).map(actionItemToRow);
        },
      };
    case "team_queue":
      return ticketSource({
        AND: [{ status: { in: ACTIVE_TICKET_STATUSES } }, await teamTicketScope(viewer)],
      });
    case "recent_activity":
      return activitySource(
        viewer.allowed.includes("team_queue")
          ? { ticket: await teamTicketScope(viewer) }
          : { ticket: { AND: [await teamTicketScope(viewer), await jobOrderPersonalAssignmentWhere(viewer.agentId)] } },
      );
  }
}

function isAfter(atIso: string, seenAt: Date | undefined): boolean {
  return Boolean(seenAt) && new Date(atIso).getTime() > seenAt!.getTime();
}

// ---------- public loaders ----------

/** Total + "new" count per allowed tab (cached briefly; cleared when a tab is opened). */
export async function loadDashboardTabSummaries(
  viewer: DashboardViewer,
): Promise<DashboardTabSummary[]> {
  return withTtlCache(
    `${summaryCacheKey(viewer)}:${viewer.currentCompanyId ?? "all"}`,
    SUMMARY_CACHE_MS,
    async () => {
      const seen = await loadSeenMap(viewer.portalAccountId);
      return Promise.all(
        viewer.allowed.map(async (tab) => {
          const source = await tabSource(viewer, tab);
          const seenAt = seen.get(tab);
          let total = 0;
          let newCount = 0;
          if (source.mode === "memory") {
            const rows = await source.load();
            total = rows.length;
            newCount = seenAt ? rows.filter((row) => isAfter(row.at, seenAt)).length : 0;
          } else {
            [total, newCount] = await Promise.all([
              source.count(),
              seenAt ? source.count(seenAt) : Promise.resolve(0),
            ]);
          }
          return { id: tab, label: DASHBOARD_TABS[tab].label, total, newCount };
        }),
      );
    },
  );
}

/** One page of a tab. Callers must check `viewer.allowed` first. */
export async function loadDashboardTabPage(
  viewer: DashboardViewer,
  tab: DashboardTabId,
  requestedPage: number,
  pageSize = DASHBOARD_PAGE_SIZE,
): Promise<DashboardTabPage> {
  const [source, seen] = await Promise.all([
    tabSource(viewer, tab),
    loadSeenMap(viewer.portalAccountId),
  ]);
  const seenAt = seen.get(tab);
  let total: number;
  let page: number;
  let items: DashboardTabRow[];
  if (source.mode === "memory") {
    const rows = await source.load();
    total = rows.length;
    page = clampDashboardPage(requestedPage, total, pageSize);
    items = rows.slice((page - 1) * pageSize, page * pageSize);
  } else {
    total = await source.count();
    page = clampDashboardPage(requestedPage, total, pageSize);
    items = await source.page((page - 1) * pageSize, pageSize);
  }
  return {
    tab,
    items: items.map((row) => ({ ...row, isNew: isAfter(row.at, seenAt) })),
    total,
    page,
    pageSize,
  };
}
