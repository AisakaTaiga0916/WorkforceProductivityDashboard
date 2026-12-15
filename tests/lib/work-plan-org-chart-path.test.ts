import assert from "node:assert/strict";
import { describe, it, vi } from "vitest";

/**
 * Tiny org chart:
 *   Alice Requestor (Layer 4, agent-a)
 *     └─ Bob Person-in-Charge (Layer 3, agent-b, leads TEAM A)
 *          └─ Carol Boss (Layer 2, agent-c)
 *   Helen HR (Layer 2, agent-hr, HUMAN RESOURCE head → terminal seat)
 *
 * Alice's team chain only yields Bob + HR, so Carol can only appear when the
 * resolver continues the upward walk from the PIC's own node.
 */
const SECTION_A = {
  id: "sec-a",
  name: "TEAM A",
  parentId: null,
  headNodeId: "nB",
  displayLeadNodeId: "nB",
  reportsToUserId: null,
  oics: [] as Array<{ nodeId: string; sortOrder: number }>,
};
const SECTION_HR = {
  id: "sec-hr",
  name: "HUMAN RESOURCE",
  parentId: null,
  headNodeId: "nH",
  displayLeadNodeId: "nH",
  reportsToUserId: null,
  oics: [] as Array<{ nodeId: string; sortOrder: number }>,
};
const SECTION_C = {
  id: "sec-c",
  name: "TEAM C",
  parentId: null,
  headNodeId: "nCarl",
  displayLeadNodeId: "nCarl",
  reportsToUserId: "1687",
  oics: [] as Array<{ nodeId: string; sortOrder: number }>,
};
/** Two teams under Cortez so she qualifies as a shared parent. */
const SECTION_COO_A = {
  id: "sec-coo-a",
  name: "TEAM COO A",
  parentId: null,
  headNodeId: "nCarl",
  displayLeadNodeId: "nCarl",
  reportsToUserId: "1842",
  oics: [] as Array<{ nodeId: string; sortOrder: number }>,
};
const SECTION_COO_B = {
  id: "sec-coo-b",
  name: "TEAM COO B",
  parentId: null,
  headNodeId: "nB",
  displayLeadNodeId: "nB",
  reportsToUserId: "1842",
  oics: [] as Array<{ nodeId: string; sortOrder: number }>,
};
/** Party with chart OIC only (no team lead). */
const SECTION_OIC_ONLY = {
  id: "sec-oic",
  name: "TEAM OIC ONLY",
  parentId: null,
  headNodeId: null as string | null,
  displayLeadNodeId: null as string | null,
  reportsToUserId: null,
  oics: [{ nodeId: "nOic", sortOrder: 0 }],
};
/** Party with neither lead nor OIC. */
const SECTION_EMPTY = {
  id: "sec-empty",
  name: "TEAM EMPTY",
  parentId: null,
  headNodeId: null as string | null,
  displayLeadNodeId: null as string | null,
  reportsToUserId: null,
  oics: [] as Array<{ nodeId: string; sortOrder: number }>,
};

const ALL_SECTIONS = [
  SECTION_A,
  SECTION_C,
  SECTION_COO_A,
  SECTION_COO_B,
  SECTION_HR,
  SECTION_OIC_ONLY,
  SECTION_EMPTY,
];

vi.mock("@/modules/platform/db/prisma", () => ({
  prisma: {
    orgChartNode: {
      findMany: async () => [
        { id: "nA", parentId: null, mergedSourceUserId: "100", personName: "Alice Requestor" },
        { id: "nB", parentId: null, mergedSourceUserId: "200", personName: "Bob PIC" },
        { id: "nC", parentId: null, mergedSourceUserId: "300", personName: "Carol Boss" },
        { id: "nH", parentId: null, mergedSourceUserId: "600", personName: "Helen HR" },
        { id: "nRuth", parentId: null, mergedSourceUserId: "900", personName: "Ruth Requestor" },
        { id: "nCarl", parentId: null, mergedSourceUserId: "500", personName: "Carl Lead" },
        { id: "nS", parentId: null, mergedSourceUserId: "1687", personName: "Satorre, Engelbert" },
        { id: "nCOO", parentId: null, mergedSourceUserId: "1842", personName: "Cortez, Rocelyn" },
        { id: "nU", parentId: null, mergedSourceUserId: "1676", personName: "Uykimpang, Manuel" },
        { id: "nOic", parentId: null, mergedSourceUserId: "770", personName: "Olivia OIC" },
        { id: "nMem", parentId: null, mergedSourceUserId: "771", personName: "Member Empty" },
        {
          id: "nReyes",
          parentId: null,
          mergedSourceUserId: "950",
          personName: "Reyes, Maria",
        },
      ],
      findUnique: async () => ({ personName: "Alice Requestor", personRole: "Staff" }),
    },
    orgChartSection: {
      findMany: async () => ALL_SECTIONS,
      findUnique: async ({ where }: { where: { id: string } }) =>
        ALL_SECTIONS.find((section) => section.id === where.id) ?? null,
    },
    orgChartPersonParent: {
      // Reyes reports to Cortez as an individual; Cortez also has 2+ teams.
      findMany: async () => [
        {
          mergedSourceUserId: "950",
          parentMergedSourceUserId: "1842",
        },
      ],
      findFirst: async ({ where }: { where: { mergedSourceUserId: string } }) => {
        if (where.mergedSourceUserId === "1687") {
          return { parentMergedSourceUserId: "1842" };
        }
        if (where.mergedSourceUserId === "1842") {
          return { parentMergedSourceUserId: "1676" };
        }
        if (where.mergedSourceUserId === "950") {
          return { parentMergedSourceUserId: "1842" };
        }
        return null;
      },
    },
    company: { findUnique: async () => null },
  },
}));

vi.mock("@/modules/platform/approvals/approval-position-resolver", () => ({
  resolveMergedSourceUserIdForAgent: async (agentId: string) =>
    ({
      "agent-a": "100",
      "agent-b": "200",
      "agent-c": "300",
      "agent-hr": "600",
      "agent-ruth": "900",
      "agent-carl": "500",
      "agent-satorre": "1687",
      "agent-coo": "1842",
      "agent-oic": "770",
      "agent-mem": "771",
      "agent-reyes": "950",
    })[agentId] ?? null,
}));

vi.mock("@/modules/hierarchy/hris-staff-roster", () => {
  const row = (agentId: string, name: string, mergedSourceUserId: string) => ({
    agentId,
    name,
    mergedSourceUserId,
    email: `${agentId}@example.com`,
    portalRole: null,
    headPrivileges: false,
    assignmentCompany: null,
    teamLabel: "",
  });
  return {
    loadHrisAssignableStaff: async () => [
      row("agent-a", "Alice Requestor", "100"),
      row("agent-b", "Bob PIC", "200"),
      row("agent-c", "Carol Boss", "300"),
      row("agent-hr", "Helen HR", "600"),
      row("agent-ruth", "Ruth Requestor", "900"),
      row("agent-carl", "Carl Lead", "500"),
      row("agent-satorre", "Satorre, Engelbert", "1687"),
      row("agent-coo", "Cortez, Rocelyn", "1842"),
      row("agent-u", "Uykimpang, Manuel", "1676"),
      row("agent-oic", "Olivia OIC", "770"),
      row("agent-mem", "Member Empty", "771"),
      row("agent-reyes", "Reyes, Maria", "950"),
    ],
  };
});

vi.mock("@/modules/hierarchy/org-chart-section-roster", () => ({
  resolveOrgChartSectionIdsForMergedUser: async (mergedSourceUserId: string) =>
    mergedSourceUserId === "900" || mergedSourceUserId === "950"
      ? ["sec-c"]
      : mergedSourceUserId === "100" || mergedSourceUserId === "200"
        ? ["sec-a"]
        : [],
  pickDeepestOrgChartSectionId: async (ids: readonly string[]) => ids[0] ?? null,
  resolveOrgChartSectionContext: async (sectionId: string) => {
    if (sectionId === "sec-c") {
      return {
        selected: { id: "sec-c", name: "TEAM C", parentId: null, headNodeId: "nCarl" },
        main: { id: "sec-c", name: "TEAM C", parentId: null, headNodeId: "nCarl" },
        isSubsection: false,
      };
    }
    if (sectionId === "sec-oic") {
      return {
        selected: {
          id: "sec-oic",
          name: "TEAM OIC ONLY",
          parentId: null,
          headNodeId: null,
        },
        main: {
          id: "sec-oic",
          name: "TEAM OIC ONLY",
          parentId: null,
          headNodeId: null,
        },
        isSubsection: false,
      };
    }
    if (sectionId === "sec-empty") {
      return {
        selected: {
          id: "sec-empty",
          name: "TEAM EMPTY",
          parentId: null,
          headNodeId: null,
        },
        main: {
          id: "sec-empty",
          name: "TEAM EMPTY",
          parentId: null,
          headNodeId: null,
        },
        isSubsection: false,
      };
    }
    return {
      selected: { id: "sec-a", name: "TEAM A", parentId: null, headNodeId: "nB" },
      main: { id: "sec-a", name: "TEAM A", parentId: null, headNodeId: "nB" },
      isSubsection: false,
    };
  },
  resolveDepartmentDesignationsByMergedIds: async () => new Map<string, string>(),
}));

vi.mock("@/modules/platform/scope/staff-company-scope", () => ({
  resolveAgentDesignatedCompanyId: async () => null,
}));

// People chart: Alice → Bob (PIC) → Carol. Layers: 4 / 3 / 2.
// Team C: Ruth → Carl (lead); Carl's team reports to Satorre → Rocelyn (COO).
vi.mock("@/app/admin/superadmin-settings/org-chart-layers", () => ({
  orgChartReportingParentByNodeId: () =>
    new Map([
      ["nA", "nB"],
      ["nB", "nC"],
      ["nRuth", "nCarl"],
      ["nS", "nCOO"],
      ["nCOO", "nU"],
    ]),
  orgChartLayerById: () =>
    new Map([
      ["nA", 4],
      ["nB", 3],
      ["nC", 2],
      ["nH", 2],
      ["nRuth", 4],
      ["nCarl", 3],
      ["nS", 3],
      ["nCOO", 2],
      ["nU", 1],
      ["nOic", 3],
      ["nMem", 4],
      ["nReyes", 3],
    ]),
}));

const { resolveWorkPlanOrgChartApprovalPath } = await import(
  "@/modules/work-plans/work-plan-org-chart-path"
);
const {
  expandWorkPlanApprovalAncestors,
  isIndividualChildOfSharedParent,
  isSharedParentApprovalCandidate,
  pickWorkPlanRecommendedConfirmer,
  shouldIncludeSharedParentApprover,
  workPlanApproverDesignation,
  workPlanApprovalAncestorKey,
} = await import("@/modules/work-plans/work-plan-org-chart-path");
const { buildWorkPlanApprovalLevelsFromSeats } = await import(
  "@/modules/work-plans/work-plan"
);

describe("resolveWorkPlanOrgChartApprovalPath — PIC approval path", () => {
  it("recommends the PIC and continues upward to the PIC's boss", async () => {
    const path = await resolveWorkPlanOrgChartApprovalPath("agent-a", {
      picAgentId: "agent-b",
    });

    assert.deepEqual(
      path.seats.map((seat) => seat.agentId),
      ["agent-b", "agent-c", "agent-hr"],
    );
    assert.equal(path.usedFallback, false);
    assert.equal(path.requestorHasTeamDesignation, true);
    // Every seat is required — no optional approvers.
    assert.equal(path.seats.every((seat) => seat.recommendedOptional === false), true);
    // Requestor never approves their own Work Plan, and no seat is duplicated.
    assert.equal(
      path.seats.some((seat) => seat.agentId === "agent-a"),
      false,
    );
    assert.equal(
      new Set(path.seats.map((seat) => seat.agentId)).size,
      path.seats.length,
    );
    // The PIC's boss only appears because the walk continues from the PIC.
    assert.deepEqual(
      path.seats.map((seat) => seat.orgChartLayer),
      [3, 2, 2],
    );
  });

  it("does not duplicate the PIC when they are already the team lead", async () => {
    const path = await resolveWorkPlanOrgChartApprovalPath("agent-a", {
      picAgentId: "agent-b",
    });
    assert.equal(
      path.seats.filter((seat) => seat.agentId === "agent-b").length,
      1,
    );
  });

  it("keeps the full chain for legacy tripTicket rows", async () => {
    const path = await resolveWorkPlanOrgChartApprovalPath("agent-a", {
      picAgentId: "agent-b",
    });
    const levels = buildWorkPlanApprovalLevelsFromSeats(path.seats, {
      tripTicket: true,
    });
    assert.deepEqual(
      levels.map((level) => level.agentId),
      ["agent-b", "agent-c", "agent-hr"],
    );
    assert.equal(levels.every((level) => level.optional === false), true);
  });

  it("defaults the PIC to the department head and still walks upward", async () => {
    // No explicit PIC on the draft → the team lead (Bob) is the default PIC,
    // so Bob's boss (Carol) is recommended as well.
    const path = await resolveWorkPlanOrgChartApprovalPath("agent-a");
    assert.deepEqual(
      path.seats.map((seat) => seat.agentId),
      ["agent-b", "agent-c", "agent-hr"],
    );
    assert.equal(path.defaults.departmentHeadAgentId, "agent-b");
    assert.equal(path.recommendedConfirmation.agentId, "agent-b");
  });
});

describe("resolveWorkPlanOrgChartApprovalPath — Party OIC / HR allow-list", () => {
  it("allows submit when Party has a linked chart OIC and no lead", async () => {
    const path = await resolveWorkPlanOrgChartApprovalPath("agent-a", {
      requestingPartySectionId: "sec-oic",
    });
    assert.equal(path.blockingError, null);
    assert.equal(
      path.seats.some((seat) => seat.agentId === "agent-oic"),
      true,
    );
    assert.equal(path.recommendedConfirmation.agentId, "agent-oic");
  });

  it("blocks submit when Party has neither lead nor OIC", async () => {
    const path = await resolveWorkPlanOrgChartApprovalPath("agent-a", {
      requestingPartySectionId: "sec-empty",
    });
    assert.match(
      path.blockingError ?? "",
      /no lead or OIC/i,
    );
  });

  it("includes HR for every Party when allow-list is unset (legacy)", async () => {
    const path = await resolveWorkPlanOrgChartApprovalPath("agent-a", {
      requestingPartySectionId: "sec-a",
      hrEligibleTeamIds: null,
    });
    assert.equal(
      path.seats.some((seat) => seat.agentId === "agent-hr"),
      true,
    );
  });

  it("includes HR only for Parties on the allow-list", async () => {
    const allowed = await resolveWorkPlanOrgChartApprovalPath("agent-a", {
      requestingPartySectionId: "sec-a",
      hrEligibleTeamIds: ["sec-a"],
    });
    assert.equal(
      allowed.seats.some((seat) => seat.agentId === "agent-hr"),
      true,
    );

    const denied = await resolveWorkPlanOrgChartApprovalPath("agent-a", {
      requestingPartySectionId: "sec-a",
      hrEligibleTeamIds: ["sec-other"],
    });
    assert.equal(
      denied.seats.some((seat) => seat.agentId === "agent-hr"),
      false,
    );

    const emptyList = await resolveWorkPlanOrgChartApprovalPath("agent-a", {
      requestingPartySectionId: "sec-a",
      hrEligibleTeamIds: [],
    });
    assert.equal(
      emptyList.seats.some((seat) => seat.agentId === "agent-hr"),
      false,
    );
  });
});

describe("resolveWorkPlanOrgChartApprovalPath — COO seat gating", () => {
  // Ruth's team recommends Carl → Satorre → (COO) → HR. The COO is only kept
  // when Personnel Involved has someone who reports directly to the COO.
  it("omits the COO when only the requestor is involved", async () => {
    const path = await resolveWorkPlanOrgChartApprovalPath("agent-ruth", {
      personnelAgentIds: ["agent-ruth"],
    });
    assert.equal(path.cooIncluded, false);
    assert.deepEqual(
      path.seats.map((seat) => seat.agentId),
      ["agent-carl", "agent-satorre", "agent-hr"],
    );
  });

  it("includes the COO when a direct report of the COO is in personnel", async () => {
    const path = await resolveWorkPlanOrgChartApprovalPath("agent-ruth", {
      personnelAgentIds: ["agent-ruth", "agent-satorre"],
    });
    assert.equal(path.cooIncluded, true);
    assert.deepEqual(
      path.seats.map((seat) => seat.agentId),
      ["agent-carl", "agent-satorre", "agent-coo", "agent-hr"],
    );
  });

  it("honors an explicit Add COO on/off override", async () => {
    const on = await resolveWorkPlanOrgChartApprovalPath("agent-ruth", {
      personnelAgentIds: ["agent-ruth"],
      includeCoo: true,
    });
    assert.equal(on.cooIncluded, true);
    assert.equal(
      on.seats.some((seat) => seat.agentId === "agent-coo"),
      true,
    );

    const off = await resolveWorkPlanOrgChartApprovalPath("agent-ruth", {
      personnelAgentIds: ["agent-ruth"],
      includeCoo: false,
    });
    assert.equal(off.cooIncluded, false);
    assert.equal(
      off.seats.some((seat) => seat.agentId === "agent-coo"),
      false,
    );
  });
});

describe("personnel-superior approval expansion", () => {
  it("adds Satorre's Cortez parent once, excludes the top layer, and keeps required seats", () => {
    const satorre = {
      orgChartLayer: 3,
      agentId: "agent-satorre",
      agentName: "Satorre",
      mergedSourceUserId: "1687",
      alternateAgents: [],
    };
    const existing = [
      { ...satorre },
      { orgChartLayer: 2, agentId: "agent-hr", agentName: "HR", mergedSourceUserId: "600", alternateAgents: [] },
    ];
    const cortez = {
      orgChartLayer: 2,
      agentId: "agent-coo",
      agentName: "Cortez",
      mergedSourceUserId: "1842",
      alternateAgents: [],
    };
    const top = {
      orgChartLayer: 1,
      agentId: "agent-top",
      agentName: "Top",
      mergedSourceUserId: "top",
      alternateAgents: [],
    };
    const result = expandWorkPlanApprovalAncestors({
      ancestors: existing,
      subjects: [satorre],
      superiorsBySubjectKey: new Map([
        [workPlanApprovalAncestorKey(satorre), [cortez, { ...cortez }, top]],
      ]),
      requestorAgentId: "agent-ruth",
      terminalKey: workPlanApprovalAncestorKey(existing[1]!),
    });
    assert.deepEqual(result.map((person) => person.agentId), ["agent-satorre", "agent-coo", "agent-hr"]);
    assert.equal(result.every((person) => person.orgChartLayer >= 2), true);
  });

  it("uses another eligible head as confirmer when the default is already an approver", () => {
    const picked = pickWorkPlanRecommendedConfirmer({
      current: {
        agentId: "head-a",
        agentName: "Head A",
        sectionId: "section-a",
        sectionName: "Team A",
        hint: "Department head — Team A",
      },
      seatAgentIds: ["head-a", "approver-b"],
      candidates: [
        { agentId: "requestor", agentName: "Requestor", sectionName: "Team A" },
        { agentId: "approver-b", agentName: "Approver B", sectionName: "Team B" },
        { agentId: "head-c", agentName: "Head C", sectionName: "Team C" },
      ],
      requestorAgentId: "requestor",
    });
    assert.equal(picked.agentId, "head-c");
  });
});

describe("shared parent approval conditions", () => {
  const eligibleParent = {
    teamChildren: 2,
    individualChildren: 1,
  };

  it("only treats a parent with multiple teams and individual reports as eligible", () => {
    assert.equal(isSharedParentApprovalCandidate(eligibleParent), true);
    assert.equal(
      isSharedParentApprovalCandidate({ teamChildren: 1, individualChildren: 3 }),
      false,
    );
    assert.equal(
      isSharedParentApprovalCandidate({ teamChildren: 2, individualChildren: 0 }),
      false,
    );
  });

  it("detects direct individual children of a shared parent", () => {
    const parents = new Map<string, string | null>([
      ["alice", "cortez"],
      ["bob", "cortez"],
      ["team-lead", "other"],
    ]);
    const shared = new Set(["cortez"]);
    assert.equal(
      isIndividualChildOfSharedParent({
        childMergedId: "alice",
        parentMergedIdByChild: parents,
        qualifyingSharedParentIds: shared,
      }),
      true,
    );
    assert.equal(
      isIndividualChildOfSharedParent({
        childMergedId: "bob",
        parentMergedIdByChild: parents,
        qualifyingSharedParentIds: shared,
      }),
      true,
    );
    assert.equal(
      isIndividualChildOfSharedParent({
        childMergedId: "team-lead",
        parentMergedIdByChild: parents,
        qualifyingSharedParentIds: shared,
      }),
      false,
    );
  });

  it("adds the parent when an included personnel member directly reports to them", () => {
    assert.equal(
      shouldIncludeSharedParentApprover({
        isCandidate: true,
        hasDirectReportPersonnel: true,
        isRequestorTeamLead: false,
        hasTeamLeadAsPersonnel: false,
        budgetTotal: 0,
        budgetThreshold: 3001,
      }),
      true,
    );
  });

  it("adds the parent for a team lead requestor or when that team lead is personnel", () => {
    const base = {
      isCandidate: true,
      hasDirectReportPersonnel: false,
      isRequestorTeamLead: false,
      hasTeamLeadAsPersonnel: false,
      budgetTotal: 0,
      budgetThreshold: 3001,
    };
    assert.equal(shouldIncludeSharedParentApprover({ ...base, isRequestorTeamLead: true }), true);
    assert.equal(shouldIncludeSharedParentApprover(base), false);
    assert.equal(shouldIncludeSharedParentApprover({ ...base, hasTeamLeadAsPersonnel: true }), true);
  });

  it("uses a configurable strict-greater-than budget threshold", () => {
    const base = {
      isCandidate: true,
      hasDirectReportPersonnel: false,
      isRequestorTeamLead: false,
      hasTeamLeadAsPersonnel: false,
      budgetThreshold: 5000,
    };
    assert.equal(shouldIncludeSharedParentApprover({ ...base, budgetTotal: 5000 }), false);
    assert.equal(shouldIncludeSharedParentApprover({ ...base, budgetTotal: 5000.01 }), true);
    assert.equal(
      shouldIncludeSharedParentApprover({ ...base, isCandidate: false, budgetTotal: 9000 }),
      false,
    );
  });

  it("labels a qualifying shared parent COO and preserves GM for multi-team personnel", () => {
    assert.equal(
      workPlanApproverDesignation({
        designation: "Personnel",
        isSharedParent: true,
        reportingTeamCount: 2,
      }),
      "COO",
    );
    assert.equal(
      workPlanApproverDesignation({
        designation: "Personnel",
        isSharedParent: false,
        reportingTeamCount: 2,
      }),
      "GM",
    );
  });

  it("shared-parent individual path skips incidental team Reports-to GM", async () => {
    // Reyes is on TEAM C (reports to Satorre/GM) but personally reports to
    // Cortez (shared parent). Without a Requesting Party the path must be
    // Cortez → HR, not Carl/Satorre from team membership.
    const path = await resolveWorkPlanOrgChartApprovalPath("agent-reyes", {
      requestingPartySectionId: null,
      personnelAgentIds: ["agent-reyes"],
      hrEligibleTeamIds: null,
    });
    assert.equal(path.sharedParentIndividualPath, true);
    assert.equal(path.sharedParentName, "Cortez, Rocelyn");
    assert.deepEqual(
      path.seats.map((seat) => seat.agentId),
      ["agent-coo", "agent-hr"],
    );
    assert.equal(
      path.seats.some((seat) => seat.agentId === "agent-satorre"),
      false,
    );
    assert.equal(
      path.seats.some((seat) => seat.agentId === "agent-carl"),
      false,
    );
  });
});
