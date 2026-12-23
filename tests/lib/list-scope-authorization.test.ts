import {
  jsonHasAgent,
  resolveListScopeWhere,
} from "@/modules/platform/scope/list-scope";
import {
  clampListScope,
  seedListScopes,
} from "@/modules/platform/scope/list-scope-core";
import { resolveListScopeSettings } from "@/modules/platform/scope/list-scope-settings";
import type { Session } from "next-auth";
import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  role: "employee",
  preferred: "involved",
  company: "a",
  active: true,
}));
vi.mock("react", () => ({ cache: (fn: unknown) => fn }));
vi.mock("@/modules/platform/rbac/permissions", () => ({
  permissionSubjectFromSession: () => ({}),
  getEffectiveAccess: async () => ({
    role: state.active
      ? { id: "role", key: state.role, name: state.role }
      : null,
    permissions: new Set([
      "requests.read",
      "tasks.read",
      "projects.read",
      "work_plans.read",
    ]),
  }),
}));
vi.mock("@/modules/platform/scope/company-access", () => ({
  getCompanyAccess: async () => ({
    currentCompanyId: state.company || null,
    global: state.role === "super_admin",
    companies: [{ id: "a" }, { id: "b" }],
  }),
}));
vi.mock("@/modules/platform/approvals/approval-position-resolver", () => ({
  resolveMergedSourceUserIdForSessionEmail: async () => "merged",
}));
vi.mock("@/modules/hierarchy/org-chart-section-roster", () => ({
  resolveOrgChartSectionIdsForMergedUser: async () => ["team-a", "team-b"],
  resolveAgentIdsForOrgChartSection: async (id: string) =>
    id === "team-a" ? ["peer"] : ["other-peer"],
  listOrgChartSectionOptions: async () => [
    { id: "team-a", companyTeamId: "a", parentId: null },
    { id: "team-b", companyTeamId: "b", parentId: null },
  ],
}));
vi.mock("@/modules/requests/rfp-request-board", () => ({
  loadTicketIdsPendingTransferToAgent: async () => ["transfer"],
}));
vi.mock("@/modules/tasks/task-completion-verification-access", () => ({
  listPendingVerificationKpiIdsForOrgChartHead: async () => ["verify"],
}));
const tickets = [
  { id: "own", teamId: "a", assignedAgentId: "me" },
  {
    id: "execution",
    teamId: "a",
    jobOrderApprovalMeta: { workerAgentIds: ["me"] },
  },
  {
    id: "seat",
    teamId: "a",
    itemRequisitionApprovalMeta: { approvedBy: [{ level: 2, agentId: "me" }] },
  },
  { id: "requestor", teamId: "a", requestorEmail: "me@example.com" },
  { id: "transfer", teamId: "a" },
  { id: "team", teamId: "a", orgChartSectionId: "team-a" },
  { id: "company", teamId: "a" },
  {
    id: "foreign",
    teamId: "b",
    assignedAgentId: "me",
    orgChartSectionId: "team-b",
  },
];
// Small relational predicate evaluator so assertions inspect visible rows, not query shape.
function matches(
  row: Record<string, unknown>,
  where: Record<string, unknown>,
): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === "AND")
      return (Array.isArray(value) ? value : [value]).every((filter) =>
        matches(row, filter),
      );
    if (key === "OR")
      return (value as Record<string, unknown>[]).some((filter) =>
        matches(row, filter),
      );
    const field = row[key] ?? null;
    if (value && typeof value === "object") {
      const filter = value as Record<string, unknown>;
      if ("in" in filter) return (filter.in as unknown[]).includes(field);
      if ("equals" in filter)
        return filter.mode === "insensitive"
          ? String(field).toLowerCase() === String(filter.equals).toLowerCase()
          : field === filter.equals;
      if ("some" in filter)
        return (
          Array.isArray(field) &&
          field.some((item) =>
            matches(item, filter.some as Record<string, unknown>),
          )
        );
      return (
        field !== null && matches(field as Record<string, unknown>, filter)
      );
    }
    return field === value;
  });
}
const tasks = [
  {
    id: "primary",
    scopedCompanyTeamId: "a",
    assignedAgentId: "me",
    createdBy: "other",
    travelOrders: [],
    subKpis: [],
  },
  {
    id: "plan-seat",
    scopedCompanyTeamId: "a",
    createdBy: "other",
    travelOrders: [{ confirmationByAgentId: "me" }],
    subKpis: [],
  },
  {
    id: "verify",
    scopedCompanyTeamId: "a",
    createdBy: "other",
    travelOrders: [],
    subKpis: [],
  },
  {
    id: "team-task",
    scopedCompanyTeamId: "a",
    assignedAgentId: "peer",
    createdBy: "other",
    travelOrders: [],
    subKpis: [],
  },
  {
    id: "company-task",
    scopedCompanyTeamId: "a",
    createdBy: "other",
    travelOrders: [],
    subKpis: [],
  },
  {
    id: "foreign-task",
    scopedCompanyTeamId: "b",
    assignedAgentId: "me",
    createdBy: "other",
    travelOrders: [],
    subKpis: [],
  },
];
const plans = [
  {
    id: "traveler",
    companyTeamId: "a",
    createdBy: "other",
    travelerAgentIds: ["creator"],
    workPlanMeta: {
      requestingPartySectionId: "different-team",
      personnel: [{ agentId: "me", name: "Personnel from another team" }],
    },
  },
  {
    id: "alternate",
    companyTeamId: "a",
    createdBy: "other",
    approvalLevels: [{ alternateAgentIds: ["me"] }],
  },
  {
    id: "team-plan",
    companyTeamId: "a",
    createdBy: "other",
    createdByAgentId: "peer",
  },
  { id: "company-plan", companyTeamId: "a", createdBy: "other" },
  {
    id: "foreign-plan",
    companyTeamId: "b",
    createdBy: "other",
    travelerAgentIds: ["me"],
  },
];
const projects = [
  {
    id: "lead",
    scopedCompanyTeamId: "a",
    leadAgentId: "me",
    createdBy: "other",
    phases: [],
  },
  {
    id: "item",
    scopedCompanyTeamId: "a",
    createdBy: "other",
    phases: [{ items: [{ assignees: [{ agentId: "me" }] }] }],
  },
  {
    id: "team-project",
    scopedCompanyTeamId: "a",
    leadAgentId: "peer",
    createdBy: "other",
    phases: [],
  },
  {
    id: "company-project",
    scopedCompanyTeamId: "a",
    createdBy: "other",
    phases: [],
  },
  {
    id: "foreign-project",
    scopedCompanyTeamId: "b",
    leadAgentId: "me",
    createdBy: "other",
    phases: [],
  },
];
vi.mock("@/modules/platform/db/prisma", () => ({
  prisma: {
    portalAccount: {
      findUnique: async () => ({
        id: "account",
        preferredListScope: state.preferred,
      }),
    },
    role: {
      findUnique: async () => ({
        allowedListScopes: seedListScopes(state.role),
      }),
    },
    agent: { findMany: async () => [{ id: "me" }] },
    project: {
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        projects.filter((row) => matches(row, where)),
    },
    ticket: {
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        tickets.filter((row) => matches(row, where)),
    },
    kpiMaintenance: {
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        tasks.filter((row) => matches(row, where)),
    },
    travelOrder: {
      findMany: async ({
        where,
        select,
      }: {
        where: Record<string, unknown>;
        select: Record<string, boolean>;
      }) =>
        plans
          .filter((row) => matches(row, where))
          .map((row) =>
            Object.fromEntries(
              Object.keys(select)
                .filter((key) => select[key])
                .map((key) => [key, (row as Record<string, unknown>)[key]]),
            ),
          ),
    },
  },
}));
const session = {
  user: { id: "account", email: "me@example.com", role: "Admin" },
  expires: "",
} as Session;
beforeEach(() => {
  state.role = "employee";
  state.preferred = "involved";
  state.company = "a";
  state.active = true;
});
describe("list scope tenant and RBAC boundaries", () => {
  for (const role of ["employee", "admin", "super_admin"])
    for (const scope of ["involved", "team", "company"]) {
      it(`${role} requesting ${scope} stays within role metadata and company`, async () => {
        state.role = role;
        const effective = clampListScope(scope, seedListScopes(role));
        const where = await resolveListScopeWhere({
          session,
          module: "requests",
          preference: scope,
        });
        const visible = tickets
          .filter((row) => matches(row, where as Record<string, unknown>))
          .map((row) => row.id);
        // "team" = send-to viewer's section; visible for involved (department inbox)
        // as well as team/company. "company" is company-wide with no personal/team hook.
        expect(visible).toEqual([
          "own",
          "execution",
          "seat",
          "requestor",
          "transfer",
          "team",
          ...(effective === "company" ? ["company"] : []),
        ]);
      });
    }
  it("shows inbound send-to requests under involved (cross-team routing)", async () => {
    const where = await resolveListScopeWhere({
      session,
      module: "requests",
      preference: "involved",
    });
    expect(
      matches(
        {
          id: "agc-to-fames",
          teamId: "a",
          orgChartSectionId: "team-a",
          requestorOrgChartSectionId: "elsewhere",
          assignedAgentId: null,
        },
        where as Record<string, unknown>,
      ),
    ).toBe(true);
  });
  it("uses roleId metadata over a stale Admin session label", async () => {
    // Session label is Admin but IAM role is employee → only team is allowed.
    expect(
      (await resolveListScopeSettings(session, "company")).effectiveListScope,
    ).toBe("team");
  });
  it("clamps stale preferences after role changes", async () => {
    state.preferred = "company";
    expect((await resolveListScopeSettings(session)).preferredListScope).toBe(
      "team",
    );
  });
  it("seeds Admin/SuperAdmin/Employee without Involved", () => {
    expect(seedListScopes("super_admin")).toEqual(["company"]);
    expect(seedListScopes("high_admin")).toEqual(["company"]);
    expect(seedListScopes("admin")).toEqual(["team", "company"]);
    expect(seedListScopes("employee")).toEqual(["team"]);
    expect(seedListScopes("employee_guard")).toEqual(["involved", "team"]);
  });
  it("changes company context without carrying the old company's team rows", async () => {
    state.role = "admin";
    state.company = "b";
    const where = await resolveListScopeWhere({
      session,
      module: "requests",
      preference: "company",
    });
    expect(
      tickets
        .filter((row) => matches(row, where as Record<string, unknown>))
        .map((row) => row.id),
    ).toEqual(["foreign"]);
  });
  it("fails closed without an active role or company", async () => {
    state.active = false;
    expect(
      await resolveListScopeWhere({ session, module: "requests" }),
    ).toEqual({ id: "__none__" });
    state.active = true;
    state.company = "";
    const where = await resolveListScopeWhere({ session, module: "requests" });
    expect(
      tickets.filter((row) => matches(row, where as Record<string, unknown>)),
    ).toEqual([]);
  });
  it("includes task assignment, plan seat and implicit verifier without granting other company tasks", async () => {
    // Employee no longer has Involved; Guard still does for personal-only boards.
    state.role = "employee_guard";
    const where = await resolveListScopeWhere({
      session,
      module: "tasks",
      preference: "involved",
    });
    expect(
      tasks
        .filter((row) => matches(row, where as Record<string, unknown>))
        .map((row) => row.id),
    ).toEqual(["primary", "plan-seat", "verify"]);
  });
  it("includes plan travelers and alternate approvers before adding team records", async () => {
    const where = await resolveListScopeWhere({
      session,
      module: "work_plans",
      preference: "team",
    });
    expect(
      plans
        .filter((row) => matches(row, where as Record<string, unknown>))
        .map((row) => row.id),
    ).toEqual(["traveler", "alternate", "team-plan"]);
  });
  for (const role of ["employee", "admin", "super_admin"])
    for (const preference of ["involved", "team", "company"]) {
      it(`${role} ${preference} applies the same scope policy to tasks, plans and projects`, async () => {
        state.role = role;
        const effective = clampListScope(preference, seedListScopes(role));
        const taskWhere = await resolveListScopeWhere({
          session,
          module: "tasks",
          preference,
        });
        const planWhere = await resolveListScopeWhere({
          session,
          module: "work_plans",
          preference,
        });
        const projectWhere = await resolveListScopeWhere({
          session,
          module: "projects",
          preference,
        });
        const visible = (rows: Record<string, unknown>[], where: unknown) =>
          rows
            .filter((row) => matches(row, where as Record<string, unknown>))
            .map((row) => row.id);
        expect(visible(tasks, taskWhere)).toEqual([
          "primary",
          "plan-seat",
          "verify",
          ...(effective !== "involved" ? ["team-task"] : []),
          ...(effective === "company" ? ["company-task"] : []),
        ]);
        expect(visible(plans, planWhere)).toEqual([
          "traveler",
          "alternate",
          ...(effective !== "involved" ? ["team-plan"] : []),
          ...(effective === "company" ? ["company-plan"] : []),
        ]);
        expect(visible(projects, projectWhere)).toEqual([
          "lead",
          "item",
          ...(effective !== "involved" ? ["team-project"] : []),
          ...(effective === "company" ? ["company-project"] : []),
        ]);
      });
    }
  it("keeps all-companies available only through existing global company access", async () => {
    state.role = "super_admin";
    state.company = "";
    const where = await resolveListScopeWhere({
      session,
      module: "requests",
      preference: "company",
    });
    expect(
      tickets.filter((row) => matches(row, where as Record<string, unknown>)),
    ).toHaveLength(tickets.length);
  });
  it("keeps routed requests within a company recorded on either end of the request", async () => {
    const where = await resolveListScopeWhere({
      session,
      module: "requests",
      preference: "team",
    });
    expect(
      matches(
        { id: "routed", teamId: "b", orgChartSectionId: "team-a" },
        where as Record<string, unknown>,
      ),
    ).toBe(true);
    expect(
      matches(
        { id: "sent", teamId: "b", requestorOrgChartSectionId: "team-a" },
        where as Record<string, unknown>,
      ),
    ).toBe(true);
    expect(
      matches(
        {
          id: "outside",
          teamId: "b",
          orgChartSectionId: "team-b",
          assignedAgentId: "me",
        },
        where as Record<string, unknown>,
      ),
    ).toBe(false);
  });
  it("bounds legacy task items by company before applying personal/team visibility", async () => {
    const where = await resolveListScopeWhere({
      session,
      module: "task_items",
      preference: "team",
    });
    expect(
      matches(
        { assignedAgentId: "me", assignedAgent: { teamId: "a" } },
        where as Record<string, unknown>,
      ),
    ).toBe(true);
    expect(
      matches(
        { assignedAgentId: "peer", assignedAgent: { teamId: "a" } },
        where as Record<string, unknown>,
      ),
    ).toBe(true);
    expect(
      matches(
        { assignedAgentId: "me", assignedAgent: { teamId: "b" } },
        where as Record<string, unknown>,
      ),
    ).toBe(false);
  });
  it("never treats arbitrary text as an identity grant", () => {
    expect(jsonHasAgent({ notes: "me", name: "me" }, new Set(["me"]))).toBe(
      false,
    );
  });
});
