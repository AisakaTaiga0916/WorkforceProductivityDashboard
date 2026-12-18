/**
 * Dashboard home tabs — definitions and gating (pure; shared by server and client).
 *
 * Tab definitions (no overlap):
 * - Needs your action: decisions waiting on you — request approval seats (RFP / IRS /
 *   FTR / JO), work plan approvals and confirmations, task verifications, and account
 *   requests (admins with users.update).
 * - Assigned to me: active requests you are doing as the assignee (not as an approver),
 *   the item-requisition canvasser, or the job-order execution team.
 * - My tasks: unfinished task cards where you are the main assignee, a sub-task assignee,
 *   or a work plan traveler.
 * - Team / company: active requests in your company / team scope (the Request Board scope;
 *   Super Admin follows the company switcher). Not an approval chain.
 * - Activity: request activity in your team scope if you hold the team queue, otherwise
 *   activity on requests assigned to you.
 *
 * A tab shows only when its dashboard.* permission is granted AND the user can read the
 * module its rows open (no list of items the user cannot click into).
 *
 * "New": items that entered / changed after the user last opened that tab. A tab never
 * opened shows no "new" marker (avoids every tab lighting up on first rollout).
 */

import type { SystemModuleId, SystemModuleVisibility } from "@/modules/platform/settings/system-modules";

export const DASHBOARD_TAB_IDS = [
  "needs_action",
  "assigned_to_me",
  "my_tasks",
  "team_queue",
  "recent_activity",
] as const;
export type DashboardTabId = (typeof DASHBOARD_TAB_IDS)[number];

export type DashboardTabDefinition = {
  id: DashboardTabId;
  label: string;
  /** The dashboard.* permission that shows this tab. */
  permission: string;
  /** Read permission for the module the rows link into. */
  readPermission?: string;
  module?: SystemModuleId;
  /** Needs the viewer's staff agent row (personal assignment). */
  needsAgent?: boolean;
  emptyMessage: string;
};

export const DASHBOARD_TABS: Record<DashboardTabId, DashboardTabDefinition> = {
  needs_action: {
    id: "needs_action",
    label: "NEEDS YOUR ACTION",
    permission: "dashboard.needs_action",
    emptyMessage: "You're caught up — nothing is waiting on your decision.",
  },
  assigned_to_me: {
    id: "assigned_to_me",
    label: "ASSIGNED TO ME",
    permission: "dashboard.assigned_to_me",
    readPermission: "requests.read",
    module: "requests",
    needsAgent: true,
    emptyMessage: "No active requests are assigned to you.",
  },
  my_tasks: {
    id: "my_tasks",
    label: "MY TASKS",
    permission: "dashboard.tasks_assigned_to_me",
    readPermission: "tasks.read",
    module: "tasks",
    needsAgent: true,
    emptyMessage: "No unfinished tasks are assigned to you.",
  },
  team_queue: {
    id: "team_queue",
    label: "TEAM / COMPANY",
    permission: "dashboard.team_queue",
    readPermission: "requests.read",
    module: "requests",
    emptyMessage: "No active requests in your scope.",
  },
  recent_activity: {
    id: "recent_activity",
    label: "ACTIVITY",
    permission: "dashboard.recent_activity",
    readPermission: "requests.read",
    module: "requests",
    emptyMessage: "No recent activity yet.",
  },
};

export const DASHBOARD_PAGE_SIZE = 10;

export type DashboardTabAccessInput = {
  permissions: ReadonlySet<string>;
  modules: SystemModuleVisibility;
  hasAgent: boolean;
};

export function isDashboardTabId(value: unknown): value is DashboardTabId {
  return typeof value === "string" && (DASHBOARD_TAB_IDS as readonly string[]).includes(value);
}

export function canViewDashboardTab(tab: DashboardTabId, input: DashboardTabAccessInput): boolean {
  const def = DASHBOARD_TABS[tab];
  if (!input.permissions.has(def.permission)) return false;
  if (def.readPermission && !input.permissions.has(def.readPermission)) return false;
  if (def.module && !input.modules[def.module]) return false;
  if (def.needsAgent && !input.hasAgent) return false;
  return true;
}

/** Tabs the viewer may see, in stable display order. */
export function allowedDashboardTabs(input: DashboardTabAccessInput): DashboardTabId[] {
  return DASHBOARD_TAB_IDS.filter((tab) => canViewDashboardTab(tab, input));
}

/** True when any dashboard.* permission is granted (drives the Dashboard nav link). */
export function hasAnyDashboardPermission(permissions: ReadonlySet<string>): boolean {
  return DASHBOARD_TAB_IDS.some((tab) => permissions.has(DASHBOARD_TABS[tab].permission));
}

/** `?tab=` when allowed, else the first allowed tab, else null. */
export function resolveDashboardTab(
  raw: string | null | undefined,
  allowed: readonly DashboardTabId[],
): DashboardTabId | null {
  if (isDashboardTabId(raw) && allowed.includes(raw)) return raw;
  return allowed[0] ?? null;
}

export function parseDashboardPage(raw: string | null | undefined): number {
  const n = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

export function dashboardPageCount(total: number, pageSize = DASHBOARD_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / pageSize));
}

/** Page clamped to what exists (an emptied queue never strands the user on page 5). */
export function clampDashboardPage(page: number, total: number, pageSize = DASHBOARD_PAGE_SIZE) {
  return Math.min(Math.max(1, page), dashboardPageCount(total, pageSize));
}

export function formatDashboardBadge(count: number): string {
  return count > 9 ? "9+" : String(Math.max(0, count));
}

/** One row in a tab list. `at` is the time the item entered / last changed in the queue. */
export type DashboardTabRow = {
  id: string;
  kind: "ticket" | "travel_order" | "task" | "approval" | "activity" | "case";
  title: string;
  subtitle?: string;
  href: string;
  status?: string;
  badge?: string;
  slaState?: "ON_TRACK" | "AT_RISK" | "BREACHED";
  priority?: string;
  at: string;
  isNew?: boolean;
};

export type DashboardTabPage = {
  tab: DashboardTabId;
  items: DashboardTabRow[];
  total: number;
  page: number;
  pageSize: number;
};

export type DashboardTabSummary = {
  id: DashboardTabId;
  label: string;
  total: number;
  newCount: number;
};
