import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";
import { resetBoardContextFilters, resolveDepartmentFilter } from "@/modules/platform/scope/board-filter-navigation";

const state = vi.hoisted(() => ({
  currentCompanyId: "a" as string | null,
  global: false,
  primarySectionId: "a-team" as string | null,
  membershipIds: ["a-team", "a-other"],
  companies: [{ id: "a", name: "Company A" }, { id: "b", name: "Company B" }],
}));
vi.mock("@/modules/platform/scope/company-access", () => ({
  getCompanyAccess: async () => state,
}));
vi.mock("@/modules/platform/approvals/approval-position-resolver", () => ({
  resolveMergedSourceUserIdForSessionEmail: async () => "merged-user",
}));
vi.mock("@/modules/platform/db/prisma", () => ({
  prisma: { orgChartNode: { findFirst: async () => ({ sectionId: state.primarySectionId }) } },
}));
vi.mock("@/modules/hierarchy/org-chart-section-roster", () => ({
  resolveOrgChartSectionIdsForMergedUser: async () => state.membershipIds,
  listOrgChartSectionOptions: async () => [
    { id: "a-team", name: "Requesting team", companyTeamId: "a", parentId: null, depth: 0 },
    { id: "a-other", name: "Personnel team", companyTeamId: null, parentId: "a-team", depth: 1 },
    { id: "b-team", name: "Other company", companyTeamId: "b", parentId: null, depth: 0 },
  ],
}));
import { resolveBoardFilterContext } from "@/modules/platform/scope/board-filter-context";

describe("board filters follow company context without legacy role restrictions", () => {
  beforeEach(() => {
    state.currentCompanyId = "a";
    state.global = false;
    state.primarySectionId = "a-team";
    state.membershipIds = ["a-team", "a-other"];
    state.companies = [{ id: "a", name: "Company A" }, { id: "b", name: "Company B" }];
  });
  it.each(["Personnel", "Admin", "HighAdmin", "SuperAdmin"])("keeps both teams in the selected company for %s", async (role) => {
    const context = await resolveBoardFilterContext({ user: { role } } as Session);
    expect(context.companies.map((company) => company.id)).toEqual(["a"]);
    expect(context.sections.map((section) => section.id)).toEqual(["a-team", "a-other"]);
    expect(context.canFilterCompany).toBe(false);
    expect(context.defaultSectionId).toBe("a-team");
  });
  it("changes department choices when company changes", async () => {
    state.currentCompanyId = "b";
    const context = await resolveBoardFilterContext({} as Session);
    expect(context.sections.map((section) => section.id)).toEqual(["b-team"]);
    expect(context.defaultSectionId).toBeNull();
  });
  it("uses the most specific membership when no primary designation exists", async () => {
    state.primarySectionId = null;
    expect((await resolveBoardFilterContext({} as Session)).defaultSectionId).toBe("a-other");
  });
  it("offers a company narrowing filter only in a global all-company context", async () => {
    state.currentCompanyId = null;
    state.global = true;
    const context = await resolveBoardFilterContext({} as Session);
    expect(context.canFilterCompany).toBe(true);
    expect(context.sections).toHaveLength(3);
  });
  it("offers no departments without an accessible company", async () => {
    state.currentCompanyId = null;
    state.companies = [];
    expect((await resolveBoardFilterContext({} as Session)).sections).toEqual([]);
  });
});

describe("scope and company navigation", () => {
  it("defaults to the designated team while respecting explicit selections and clearing", () => {
    expect(resolveDepartmentFilter(undefined, "a-team", ["a-team", "a-other"])).toBe("a-team");
    expect(resolveDepartmentFilter("a-other", "a-team", ["a-team", "a-other"])).toBe("a-other");
    expect(resolveDepartmentFilter("ALL", "a-team", ["a-team"])).toBeNull();
    expect(resolveDepartmentFilter("foreign-team", "a-team", ["a-team"])).toBe("a-team");
    expect(resolveDepartmentFilter(undefined, "foreign-team", ["a-team"])).toBeNull();
  });
  it("clears stale personnel and department filters while keeping explicit search and status", () => {
    const url = new URL("https://example.test/agent?board=ticket&company=a&section=old&assigned=old&scope=company&page=5&logsPage=2&status=OPEN&q=repair&plan=old#details");
    const next = resetBoardContextFilters(url);
    expect(next.search).toBe("?board=ticket&status=OPEN&q=repair");
    expect(next.hash).toBe("");
    expect(url.searchParams.get("section")).toBe("old");
  });
  it("resets task department filters without removing frequency or category", () => {
    const next = resetBoardContextFilters(new URL("https://example.test/work/tasks?department=old&assignee=old&task=old&category=task&frequency=DAILY"));
    expect(next.search).toBe("?category=task&frequency=DAILY");
  });
});
