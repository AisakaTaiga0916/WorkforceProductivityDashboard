import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  applyAbsentNextRouting,
  applyRequestorAbsentFirstApprover,
  canTagAbsentNextOnLevel,
} from "@/modules/work-plans/work-plan-absent-next-core";
import {
  normalizeApprovalLevelsForStore,
  type TravelOrderApprovalLevelStored,
} from "@/modules/work-plans/travel-order";
import {
  applyDropLastApproverWhenMultiple,
  applyExcludeFellowGmSeatsWhenRequestorIsGm,
  isWorkPlanGmPerson,
  isWorkPlanGmSeatHint,
  parseWorkPlanApprovalSettings,
  workPlanPartyAllowsAbsentNext,
  workPlanPartyAllowsHrSeat,
} from "@/modules/platform/settings/work-plan-approval-settings";

function levels(
  agentIds: string[],
): TravelOrderApprovalLevelStored[] {
  return agentIds.map((agentId, index) => ({
    level: index + 1,
    agentId,
    approvedAt: null,
    approvedByAgentId: null,
    optional: false,
  }));
}

describe("canTagAbsentNextOnLevel", () => {
  it("allows levels 1–2 when a next seat exists", () => {
    assert.equal(canTagAbsentNextOnLevel(1, 3), true);
    assert.equal(canTagAbsentNextOnLevel(2, 3), true);
    assert.equal(canTagAbsentNextOnLevel(1, 2), true);
    assert.equal(canTagAbsentNextOnLevel(3, 3), false);
    assert.equal(canTagAbsentNextOnLevel(1, 1), false);
  });
});

describe("applyAbsentNextRouting", () => {
  it("routes to an on-path reports-to and dedupes later duplicates", () => {
    const next = applyAbsentNextRouting({
      levels: levels(["oic", "lead", "boss"]),
      currentLevel: 1,
      remarks: "Lead away",
      taggedByAgentId: "oic",
      routedToAgentId: "boss",
      taggedAt: "2026-05-01T00:00:00.000Z",
    });
    assert.deepEqual(
      next.map((lvl) => ({ level: lvl.level, agentId: lvl.agentId })),
      [
        { level: 1, agentId: "oic" },
        { level: 2, agentId: "boss" },
      ],
    );
    assert.equal(next[0]?.absentNext, true);
    assert.equal(next[0]?.skippedAgentId, "lead");
    assert.equal(next[0]?.routedToAgentId, "boss");
  });

  it("drops the last seat when marked absent (approvals stop; no off-path add)", () => {
    const next = applyAbsentNextRouting({
      levels: levels(["oic", "lead", "last"]),
      currentLevel: 2,
      remarks: "Last approver absent",
      taggedByAgentId: "lead",
      routedToAgentId: "outside-coo",
    });
    assert.deepEqual(
      next.map((lvl) => ({ level: lvl.level, agentId: lvl.agentId })),
      [
        { level: 1, agentId: "oic" },
        { level: 2, agentId: "lead" },
      ],
    );
    assert.equal(next[1]?.absentNext, true);
    assert.equal(next[1]?.skippedAgentId, "last");
    assert.equal(next[1]?.routedToAgentId, null);
  });

  it("drops next seat when reports-to is unresolved", () => {
    const next = applyAbsentNextRouting({
      levels: levels(["oic", "lead"]),
      currentLevel: 1,
      remarks: "Lead absent",
      taggedByAgentId: "oic",
      routedToAgentId: null,
    });
    assert.deepEqual(
      next.map((lvl) => ({ level: lvl.level, agentId: lvl.agentId })),
      [{ level: 1, agentId: "oic" }],
    );
    assert.equal(next[0]?.skippedAgentId, "lead");
    assert.equal(next[0]?.routedToAgentId, null);
  });

  it("requires remarks", () => {
    assert.throws(
      () =>
        applyAbsentNextRouting({
          levels: levels(["oic", "lead", "boss"]),
          currentLevel: 1,
          remarks: "   ",
          taggedByAgentId: "oic",
          routedToAgentId: "boss",
        }),
      /Remarks are required/,
    );
  });
});

describe("applyRequestorAbsentFirstApprover", () => {
  it("routes the first seat to an on-path reports-to", () => {
    const next = applyRequestorAbsentFirstApprover({
      levels: levels(["first", "mid", "boss"]),
      remarks: "First away",
      taggedByAgentId: "requestor",
      routedToAgentId: "boss",
      taggedAt: "2026-05-01T00:00:00.000Z",
    });
    assert.deepEqual(
      next.map((lvl) => ({ level: lvl.level, agentId: lvl.agentId })),
      [
        { level: 1, agentId: "boss" },
        { level: 2, agentId: "mid" },
      ],
    );
    assert.equal(next[0]?.taggedByRequestor, true);
    assert.equal(next[0]?.skippedAgentId, "first");
    assert.equal(next[0]?.routedToAgentId, "boss");
  });

  it("drops the first seat when reports-to is off-path", () => {
    const next = applyRequestorAbsentFirstApprover({
      levels: levels(["first", "mid", "last"]),
      remarks: "First away",
      taggedByAgentId: "requestor",
      routedToAgentId: "outside",
    });
    assert.deepEqual(
      next.map((lvl) => ({ level: lvl.level, agentId: lvl.agentId })),
      [
        { level: 1, agentId: "mid" },
        { level: 2, agentId: "last" },
      ],
    );
    assert.equal(next[0]?.taggedByRequestor, true);
    assert.equal(next[0]?.skippedAgentId, "first");
    assert.equal(next[0]?.routedToAgentId, null);
  });

  it("rejects when an approval already exists", () => {
    const seeded = levels(["first", "mid"]);
    seeded[0]!.approvedAt = "2026-05-01T00:00:00.000Z";
    assert.throws(
      () =>
        applyRequestorAbsentFirstApprover({
          levels: seeded,
          remarks: "Too late",
          taggedByAgentId: "requestor",
          routedToAgentId: "mid",
        }),
      /before any approval/,
    );
  });

  it("survives normalizeApprovalLevelsForStore on create persist", () => {
    const routed = applyRequestorAbsentFirstApprover({
      levels: levels(["first", "mid", "boss"]),
      remarks: "First away",
      taggedByAgentId: "requestor",
      routedToAgentId: "boss",
      taggedAt: "2026-05-01T00:00:00.000Z",
    });
    const persisted = normalizeApprovalLevelsForStore(routed);
    // Same gate the summary panel + markTravelOrderFirstApproverAbsentByRequestor use.
    assert.equal(persisted.some((lvl) => lvl.absentNext === true), true);
    assert.equal(persisted[0]?.taggedByRequestor, true);
    assert.equal(persisted[0]?.skippedAgentId, "first");
    assert.equal(persisted[0]?.absentRemarks, "First away");
    assert.equal(persisted[0]?.taggedByAgentId, "requestor");
    assert.equal(persisted[0]?.routedToAgentId, "boss");
    assert.equal(persisted[0]?.taggedAt, "2026-05-01T00:00:00.000Z");
    assert.deepEqual(
      persisted.map((lvl) => ({ level: lvl.level, agentId: lvl.agentId })),
      [
        { level: 1, agentId: "boss" },
        { level: 2, agentId: "mid" },
      ],
    );
  });
});

describe("workPlanPartyAllowsHrSeat / settings parse", () => {
  it("treats null allow-list as all Parties", () => {
    assert.equal(workPlanPartyAllowsHrSeat("sec-a", null), true);
    assert.equal(workPlanPartyAllowsHrSeat("sec-a", undefined), true);
  });

  it("gates HR to listed Parties only", () => {
    assert.equal(workPlanPartyAllowsHrSeat("sec-a", ["sec-a", "sec-b"]), true);
    assert.equal(workPlanPartyAllowsHrSeat("sec-c", ["sec-a"]), false);
    assert.equal(workPlanPartyAllowsHrSeat("sec-a", []), false);
  });

  it("gates HR for individual requestors on the same allow-list", () => {
    assert.equal(
      workPlanPartyAllowsHrSeat(null, ["merged-reyes"], "merged-reyes"),
      true,
    );
    assert.equal(
      workPlanPartyAllowsHrSeat(null, ["merged-reyes"], "merged-other"),
      false,
    );
    assert.equal(
      workPlanPartyAllowsHrSeat("sec-a", ["merged-reyes", "sec-a"], "merged-reyes"),
      true,
    );
    assert.equal(workPlanPartyAllowsHrSeat(null, [], "merged-reyes"), false);
    assert.equal(workPlanPartyAllowsHrSeat(null, null, "merged-reyes"), true);
  });

  it("parses hrEligibleTeamIds including explicit empty and null", () => {
    assert.deepEqual(
      parseWorkPlanApprovalSettings({
        parentBudgetThreshold: 3001,
        hrEligibleTeamIds: null,
      }).hrEligibleTeamIds,
      null,
    );
    assert.deepEqual(
      parseWorkPlanApprovalSettings({
        parentBudgetThreshold: 3001,
        hrEligibleTeamIds: [" sec-a ", "sec-a", "sec-b"],
      }).hrEligibleTeamIds,
      ["sec-a", "sec-b"],
    );
    assert.deepEqual(
      parseWorkPlanApprovalSettings({
        parentBudgetThreshold: 3001,
        hrEligibleTeamIds: [],
      }).hrEligibleTeamIds,
      [],
    );
  });

  it("gates absent-next to listed Parties and parses the allow-list", () => {
    assert.equal(workPlanPartyAllowsAbsentNext("sec-a", null), true);
    assert.equal(workPlanPartyAllowsAbsentNext("sec-a", ["sec-a"]), true);
    assert.equal(workPlanPartyAllowsAbsentNext("sec-a", ["sec-b"]), false);
    assert.equal(workPlanPartyAllowsAbsentNext("sec-a", []), false);
    assert.deepEqual(
      parseWorkPlanApprovalSettings({
        parentBudgetThreshold: 3001,
        absentNextEligibleTeamIds: [" sec-oic ", "sec-oic"],
      }).absentNextEligibleTeamIds,
      ["sec-oic"],
    );
  });

  it("parses absentNextAllowRequestor", () => {
    assert.equal(
      parseWorkPlanApprovalSettings({
        parentBudgetThreshold: 3001,
      }).absentNextAllowRequestor,
      false,
    );
    assert.equal(
      parseWorkPlanApprovalSettings({
        parentBudgetThreshold: 3001,
        absentNextAllowRequestor: true,
      }).absentNextAllowRequestor,
      true,
    );
  });

  it("parses dropLastApproverWhenMultiple", () => {
    assert.equal(
      parseWorkPlanApprovalSettings({
        parentBudgetThreshold: 3001,
      }).dropLastApproverWhenMultiple,
      false,
    );
    assert.equal(
      parseWorkPlanApprovalSettings({
        parentBudgetThreshold: 3001,
        dropLastApproverWhenMultiple: true,
      }).dropLastApproverWhenMultiple,
      true,
    );
  });

});

describe("applyDropLastApproverWhenMultiple (exclude GM when 3+)", () => {
  it("removes GM seats when natural path has 3+", () => {
    const seats = [
      { sequenceLevel: 1, agentId: "area-lead", gm: false },
      { sequenceLevel: 2, agentId: "mid", gm: false },
      { sequenceLevel: 3, agentId: "gm", gm: true },
    ];
    assert.deepEqual(
      applyDropLastApproverWhenMultiple(seats, true, {
        isGmSeat: (seat) => seat.gm,
      }),
      [
        { sequenceLevel: 1, agentId: "area-lead", gm: false },
        { sequenceLevel: 2, agentId: "mid", gm: false },
      ],
    );
  });

  it("keeps GM when natural path has only 2 seats", () => {
    const seats = [
      { sequenceLevel: 1, agentId: "area-lead", gm: false },
      { sequenceLevel: 2, agentId: "gm", gm: true },
    ];
    assert.deepEqual(
      applyDropLastApproverWhenMultiple(seats, true, {
        isGmSeat: (seat) => seat.gm,
      }),
      seats,
    );
  });

  it("leaves a single seat and disabled paths unchanged", () => {
    const one = [{ sequenceLevel: 1, agentId: "gm", gm: true }];
    assert.deepEqual(
      applyDropLastApproverWhenMultiple(one, true, {
        isGmSeat: (seat) => seat.gm,
      }),
      one,
    );
    const three = [
      { sequenceLevel: 1, agentId: "a", gm: false },
      { sequenceLevel: 2, agentId: "b", gm: false },
      { sequenceLevel: 3, agentId: "gm", gm: true },
    ];
    assert.deepEqual(
      applyDropLastApproverWhenMultiple(three, false, {
        isGmSeat: (seat) => seat.gm,
      }),
      three,
    );
  });

  it("excludes GM and keeps trailing HR/COO terminal", () => {
    const seats = [
      { sequenceLevel: 1, agentId: "area-lead", terminal: false, gm: false },
      { sequenceLevel: 2, agentId: "mid", terminal: false, gm: false },
      { sequenceLevel: 3, agentId: "sianson-main", terminal: false, gm: true },
      { sequenceLevel: 4, agentId: "hr", terminal: true, gm: false },
    ];
    assert.deepEqual(
      applyDropLastApproverWhenMultiple(seats, true, {
        isTerminalSeat: (seat) => seat.terminal,
        isGmSeat: (seat) => seat.gm,
      }),
      [
        { sequenceLevel: 1, agentId: "area-lead", terminal: false, gm: false },
        { sequenceLevel: 2, agentId: "mid", terminal: false, gm: false },
        { sequenceLevel: 3, agentId: "hr", terminal: true, gm: false },
      ],
    );
  });

  it("keeps sole natural GM before a terminal", () => {
    const seats = [
      { sequenceLevel: 1, agentId: "gm", terminal: false, gm: true },
      { sequenceLevel: 2, agentId: "hr", terminal: true, gm: false },
    ];
    assert.deepEqual(
      applyDropLastApproverWhenMultiple(seats, true, {
        isTerminalSeat: (seat) => seat.terminal,
        isGmSeat: (seat) => seat.gm,
      }),
      seats,
    );
  });
});

describe("isWorkPlanGmSeatHint", () => {
  it("detects GM and General Manager labels", () => {
    assert.equal(isWorkPlanGmSeatHint("GM"), true);
    assert.equal(isWorkPlanGmSeatHint("General Manager"), true);
    assert.equal(isWorkPlanGmSeatHint("MCONPINCO LPG MAIN"), false);
  });
});

describe("fellow GM exclusion", () => {
  const parents = new Map<string, string | null>([
    ["gm-a", "coo"],
    ["gm-b", "coo"],
    ["coo", "top"],
    ["top", null],
  ]);

  it("detects GM people via designation or multi-team reports-to", () => {
    assert.equal(isWorkPlanGmPerson({ designation: "GM" }), true);
    assert.equal(
      isWorkPlanGmPerson({ designation: "Personnel", reportingTeamCount: 2 }),
      true,
    );
    assert.equal(
      isWorkPlanGmPerson({ designation: "", reportingTeamCount: 4 }),
      true,
    );
    assert.equal(
      isWorkPlanGmPerson({ designation: "Personnel", reportingTeamCount: 1 }),
      false,
    );
  });

  it("drops peer GMs but keeps the requestor's boss and HR terminal", () => {
    const seats = [
      { sequenceLevel: 1, mergedSourceUserId: "gm-b", hint: "GM" },
      { sequenceLevel: 2, mergedSourceUserId: "coo", hint: "COO" },
      { sequenceLevel: 3, mergedSourceUserId: "hr", hint: "HUMAN RESOURCES" },
    ];
    const next = applyExcludeFellowGmSeatsWhenRequestorIsGm(seats, {
      excludeFellowGms: true,
      requestorMergedSourceUserId: "gm-a",
      isTerminalSeat: (seat) => seat.mergedSourceUserId === "hr",
      isGmSeat: (seat) => seat.hint === "GM",
      reportingParentMergedId: (id) => parents.get(id) ?? null,
    });
    assert.deepEqual(
      next.map((seat) => seat.mergedSourceUserId),
      ["coo", "hr"],
    );
  });

  it("is a no-op when fellow exclusion is off", () => {
    const seats = [
      { sequenceLevel: 1, mergedSourceUserId: "gm-b", hint: "GM" },
      { sequenceLevel: 2, mergedSourceUserId: "hr", hint: "HUMAN RESOURCES" },
    ];
    assert.deepEqual(
      applyExcludeFellowGmSeatsWhenRequestorIsGm(seats, {
        excludeFellowGms: false,
        requestorMergedSourceUserId: "gm-a",
        isTerminalSeat: (seat) => seat.mergedSourceUserId === "hr",
        isGmSeat: (seat) => seat.hint === "GM",
        reportingParentMergedId: (id) => parents.get(id) ?? null,
      }),
      seats,
    );
  });
});
