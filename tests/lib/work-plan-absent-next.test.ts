import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  applyAbsentNextRouting,
  canTagAbsentNextOnLevel,
} from "@/modules/work-plans/work-plan-absent-next-core";
import type { TravelOrderApprovalLevelStored } from "@/modules/work-plans/travel-order";
import {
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
});
