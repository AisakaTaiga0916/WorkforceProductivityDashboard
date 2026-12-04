import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  applyPicOfPicApproverRule,
  mergePicIntoApprovalAncestors,
} from "../../src/modules/work-plans/work-plan-org-chart-path";
import type {
  TravelOrderOrgChartAncestor,
  TravelOrderOrgChartPathSeat,
} from "../../src/modules/work-plans/travel-order";
import { WORK_PLAN_COO_LABEL } from "../../src/modules/work-plans/work-plan-trip-ticket-approvals";

function seat(
  sequenceLevel: number,
  agentId: string | null,
  agentName: string,
  mergedSourceUserId: string,
): TravelOrderOrgChartPathSeat {
  return {
    sequenceLevel,
    orgChartLayer: 3,
    label: "Approved by",
    hint: "",
    recommendedOptional: false,
    agentId,
    agentName,
    mergedSourceUserId,
    alternateAgents: [],
  };
}

const COO = {
  agentId: "agent-coo",
  agentName: WORK_PLAN_COO_LABEL,
  mergedSourceUserId: "1842",
  orgChartLayer: 2,
};

const lead = seat(1, "agent-lead", "Team Lead", "500");
const hr = seat(2, "agent-hr", "HR Head", "600");

function ancestor(
  agentId: string,
  agentName: string,
  mergedSourceUserId: string,
  orgChartLayer = 3,
): TravelOrderOrgChartAncestor {
  return {
    orgChartLayer,
    agentId,
    agentName,
    mergedSourceUserId,
    alternateAgents: [],
  };
}

describe("mergePicIntoApprovalAncestors", () => {
  const leadAncestor = ancestor("agent-lead", "Team Lead", "500");
  const pic = ancestor("agent-pic", "Person In Charge", "400");
  const picBoss = ancestor("agent-boss", "Division Head", "300", 2);

  it("prepends the PIC when missing and appends the PIC's own boss", () => {
    const out = mergePicIntoApprovalAncestors({
      ancestors: [leadAncestor],
      pic,
      upward: [picBoss],
      requestorAgentId: "agent-requestor",
    });

    assert.deepEqual(
      out.map((a) => a.agentId),
      ["agent-pic", "agent-lead", "agent-boss"],
    );
  });

  it("keeps the existing order when the PIC already approves", () => {
    const out = mergePicIntoApprovalAncestors({
      ancestors: [leadAncestor, ancestor("agent-pic", "Person In Charge", "400")],
      pic,
      upward: [picBoss],
      requestorAgentId: "agent-requestor",
    });

    assert.deepEqual(
      out.map((a) => a.agentId),
      ["agent-lead", "agent-pic", "agent-boss"],
    );
  });

  it("never recommends the requestor and dedupes by agent or merged id", () => {
    const out = mergePicIntoApprovalAncestors({
      ancestors: [pic, ancestor("agent-requestor", "Requestor", "100")],
      pic,
      upward: [picBoss, ancestor("agent-boss-alias", "Division Head", "300")],
      requestorAgentId: "agent-requestor",
    });

    assert.deepEqual(
      out.map((a) => a.agentId),
      ["agent-pic", "agent-boss"],
    );
  });

  it("fills the PIC agent id when the chain only knew the merged id", () => {
    const out = mergePicIntoApprovalAncestors({
      ancestors: [ancestor("", "Team Lead", "400")],
      pic,
      upward: [],
      requestorAgentId: "agent-requestor",
    });

    assert.deepEqual(
      out.map((a) => a.agentId),
      ["agent-pic"],
    );
    assert.deepEqual(
      out.map((a) => a.agentName),
      ["Team Lead"],
    );
  });
});

describe("applyPicOfPicApproverRule", () => {
  it("inserts the PIC's PIC after the team seats and before the HR terminal", () => {
    const out = applyPicOfPicApproverRule({
      seats: [lead, hr],
      approver: {
        agentId: "agent-boss",
        agentName: "Division Head",
        mergedSourceUserId: "700",
        orgChartLayer: 2,
        hint: "Division Head — Operations",
      },
      cooIncluded: false,
      insertBeforeTerminal: true,
    });

    assert.deepEqual(
      out.map((s) => s.agentId),
      ["agent-lead", "agent-boss", "agent-hr"],
    );
    assert.deepEqual(
      out.map((s) => s.sequenceLevel),
      [1, 2, 3],
    );
    assert.equal(out[1]?.hint, "Division Head — Operations");
    assert.equal(out[1]?.recommendedOptional, false);
  });

  it("keeps the PIC's PIC seat when that person is the COO and Add COO is off", () => {
    const withCoo = [
      lead,
      seat(2, "agent-coo", WORK_PLAN_COO_LABEL, "1842"),
      hr,
    ];

    const out = applyPicOfPicApproverRule({
      seats: withCoo,
      approver: COO,
      cooIncluded: false,
      insertBeforeTerminal: true,
    });

    // The COO is filtered out of the chain, then re-added as the PIC-of-PIC seat.
    assert.deepEqual(
      out.map((s) => s.agentId),
      ["agent-lead", "agent-coo", "agent-hr"],
    );
    assert.deepEqual(
      out.map((s) => s.sequenceLevel),
      [1, 2, 3],
    );
  });

  it("does not duplicate the PIC's PIC when they already approve", () => {
    const out = applyPicOfPicApproverRule({
      seats: [lead, seat(2, "agent-boss", "Division Head", "700"), hr],
      approver: {
        agentId: "agent-boss",
        agentName: "Division Head",
        mergedSourceUserId: "700",
        orgChartLayer: 2,
      },
      cooIncluded: true,
      insertBeforeTerminal: true,
    });

    assert.equal(out.length, 3);
    assert.deepEqual(
      out.map((s) => s.agentId),
      ["agent-lead", "agent-boss", "agent-hr"],
    );
  });

  it("matches an existing seat by merged source id when the agent id differs", () => {
    const out = applyPicOfPicApproverRule({
      seats: [lead, seat(2, null, "Division Head", "700"), hr],
      approver: {
        agentId: "agent-boss",
        agentName: "Division Head",
        mergedSourceUserId: "700",
        orgChartLayer: 2,
      },
      cooIncluded: true,
      insertBeforeTerminal: true,
    });

    assert.equal(out.length, 3);
  });

  it("appends the seat when the chain has no terminal seat", () => {
    const out = applyPicOfPicApproverRule({
      seats: [lead],
      approver: {
        agentId: "agent-boss",
        agentName: "Division Head",
        mergedSourceUserId: "700",
        orgChartLayer: 2,
      },
      cooIncluded: true,
      insertBeforeTerminal: false,
    });

    assert.deepEqual(
      out.map((s) => s.agentId),
      ["agent-lead", "agent-boss"],
    );
    assert.deepEqual(
      out.map((s) => s.sequenceLevel),
      [1, 2],
    );
  });

  it("still filters the COO from the chain when the PIC's PIC is someone else", () => {
    const out = applyPicOfPicApproverRule({
      seats: [lead, seat(2, "agent-coo", WORK_PLAN_COO_LABEL, "1842"), hr],
      approver: {
        agentId: "agent-boss",
        agentName: "Division Head",
        mergedSourceUserId: "700",
        orgChartLayer: 2,
      },
      cooIncluded: false,
      insertBeforeTerminal: true,
    });

    assert.deepEqual(
      out.map((s) => s.agentId),
      ["agent-lead", "agent-boss", "agent-hr"],
    );
  });

  it("adds the seat even when no other seat was recommended", () => {
    const out = applyPicOfPicApproverRule({
      seats: [],
      approver: COO,
      cooIncluded: false,
      insertBeforeTerminal: true,
    });

    assert.equal(out.length, 1);
    assert.equal(out[0]?.agentId, "agent-coo");
    assert.equal(out[0]?.sequenceLevel, 1);
  });

  it("leaves the seats alone when there is no PIC-of-PIC approver", () => {
    const out = applyPicOfPicApproverRule({
      seats: [lead, hr],
      approver: null,
      cooIncluded: true,
      insertBeforeTerminal: true,
    });

    assert.deepEqual(
      out.map((s) => s.agentId),
      ["agent-lead", "agent-hr"],
    );
  });
});
