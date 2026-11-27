import { describe, expect, it } from "vitest";
import {
  DASHBOARD_TAB_IDS,
  allowedDashboardTabs,
  clampDashboardPage,
  dashboardPageCount,
  formatDashboardBadge,
  hasAnyDashboardPermission,
  parseDashboardPage,
  resolveDashboardTab,
} from "@/modules/dashboard/dashboard-tabs";
import { DEFAULT_SYSTEM_MODULE_VISIBILITY } from "@/modules/platform/settings/system-modules";
import { PERMISSION_CATALOG } from "@/modules/platform/rbac/permission-catalog";
import { defaultGrantsForRoleKey } from "@/modules/platform/rbac/rbac-seed";

const ALL_TAB_PERMISSIONS = [
  "dashboard.needs_action",
  "dashboard.assigned_to_me",
  "dashboard.tasks_assigned_to_me",
  "dashboard.team_queue",
  "dashboard.recent_activity",
];

function access(
  permissions: string[],
  opts: { modules?: Partial<typeof DEFAULT_SYSTEM_MODULE_VISIBILITY>; hasAgent?: boolean } = {},
) {
  return {
    permissions: new Set(permissions),
    modules: { ...DEFAULT_SYSTEM_MODULE_VISIBILITY, ...opts.modules },
    hasAgent: opts.hasAgent ?? true,
  };
}

describe("dashboard tab gating", () => {
  it("every tab permission exists in the RBAC catalog", () => {
    const keys = new Set(PERMISSION_CATALOG.map((entry) => entry.key));
    for (const key of ALL_TAB_PERMISSIONS) expect(keys.has(key as never)).toBe(true);
  });

  it("seeds Employee with the personal tabs and Admin / Super Admin with all five", () => {
    const grants = (key: string) => new Set<string>(defaultGrantsForRoleKey(key) ?? []);
    expect(ALL_TAB_PERMISSIONS.filter((key) => !grants("employee").has(key))).toEqual([
      "dashboard.team_queue",
    ]);
    for (const role of ["admin", "super_admin"]) {
      for (const key of ALL_TAB_PERMISSIONS) expect(grants(role).has(key)).toBe(true);
    }
  });

  it("shows nothing without dashboard permissions (fail closed)", () => {
    expect(allowedDashboardTabs(access(["requests.read", "tasks.read"]))).toEqual([]);
    expect(hasAnyDashboardPermission(new Set(["requests.read"]))).toBe(false);
  });

  it("requires the module read permission behind each list", () => {
    expect(allowedDashboardTabs(access(ALL_TAB_PERMISSIONS))).toEqual(["needs_action"]);
    expect(allowedDashboardTabs(access([...ALL_TAB_PERMISSIONS, "requests.read", "tasks.read"]))).toEqual([
      ...DASHBOARD_TAB_IDS,
    ]);
  });

  it("hides tabs whose module is turned off", () => {
    const tabs = allowedDashboardTabs(
      access([...ALL_TAB_PERMISSIONS, "requests.read", "tasks.read"], { modules: { requests: false } }),
    );
    expect(tabs).toEqual(["needs_action", "my_tasks"]);
  });

  it("hides personal assignment tabs when the user has no staff agent", () => {
    const tabs = allowedDashboardTabs(
      access([...ALL_TAB_PERMISSIONS, "requests.read", "tasks.read"], { hasAgent: false }),
    );
    expect(tabs).toEqual(["needs_action", "team_queue", "recent_activity"]);
  });
});

describe("dashboard tab URL + paging helpers", () => {
  it("falls back to the first allowed tab for unknown or forbidden ?tab=", () => {
    expect(resolveDashboardTab("team_queue", ["needs_action", "my_tasks"])).toBe("needs_action");
    expect(resolveDashboardTab("bogus", ["my_tasks"])).toBe("my_tasks");
    expect(resolveDashboardTab("my_tasks", ["needs_action", "my_tasks"])).toBe("my_tasks");
    expect(resolveDashboardTab("my_tasks", [])).toBeNull();
  });

  it("parses and clamps pages", () => {
    expect(parseDashboardPage(undefined)).toBe(1);
    expect(parseDashboardPage("0")).toBe(1);
    expect(parseDashboardPage("-3")).toBe(1);
    expect(parseDashboardPage("abc")).toBe(1);
    expect(parseDashboardPage("4")).toBe(4);
    expect(dashboardPageCount(0, 10)).toBe(1);
    expect(dashboardPageCount(21, 10)).toBe(3);
    expect(clampDashboardPage(9, 21, 10)).toBe(3);
    expect(clampDashboardPage(2, 0, 10)).toBe(1);
  });

  it("caps tab badges at 9+", () => {
    expect(formatDashboardBadge(0)).toBe("0");
    expect(formatDashboardBadge(9)).toBe("9");
    expect(formatDashboardBadge(10)).toBe("9+");
  });
});
