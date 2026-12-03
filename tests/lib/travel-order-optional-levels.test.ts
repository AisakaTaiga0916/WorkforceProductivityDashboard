import { describe, expect, it } from "vitest";
import {
  approvalLevelsAllowOptional,
  canApproveTravelOrderNow,
  canConfirmTravelOrderNow,
  getCurrentApprovalLevel,
  getOperatorActionableApprovalLevel,
  getUnlockedIncompleteLevels,
  isApprovalHierarchySatisfied,
  isApprovalLevelUnlocked,
  normalizeApprovalLevelsForStore,
  parseApprovalLevels,
  sortTravelOrderLevelsByDisplayLayer,
  travelOrderApprovalDisplayLayer,
  travelOrderApprovalSeatCountFromRequestorLayer,
  travelOrderApprovedByLabel,
  travelOrderOrgChartLayersInApprovalPath,
  travelOrderRecommendedOptionalForSeat,
  buildTravelOrderRecommendedPath,
  buildTravelOrderRecommendedPathFromChain,
  mergeTravelOrderApprovalAncestors,
  buildApprovalLevelsFromOrgChartPath,
  travelOrderDraftToFieldAssignmentPayload,
  emptyTravelOrderDraft,
  emptyTravelLocation,
  type TravelOrderApprovalLevelStored,
} from "@/modules/work-plans/travel-order";

function lvl(
  partial: Partial<TravelOrderApprovalLevelStored> & { level: number; agentId: string },
): TravelOrderApprovalLevelStored {
  return {
    approvedAt: null,
    approvedByAgentId: null,
    optional: false,
    ...partial,
  };
}

describe("optional approval levels", () => {
  it("may still persist optional flags on normalize/parse for legacy rows", () => {
    expect(approvalLevelsAllowOptional(2)).toBe(false);
    expect(approvalLevelsAllowOptional(3)).toBe(true);
    expect(
      normalizeApprovalLevelsForStore([
        { level: 1, agentId: "a", optional: true },
        { level: 2, agentId: "b", optional: true },
      ]).every((l) => !l.optional),
    ).toBe(true);
    expect(
      normalizeApprovalLevelsForStore([
        { level: 1, agentId: "a", optional: false },
        { level: 2, agentId: "b", optional: true },
        { level: 3, agentId: "c", optional: false },
      ])[1]?.optional,
    ).toBe(true);

    const parsed = parseApprovalLevels([
      { level: 1, agentId: "a", optional: true },
      { level: 2, agentId: "b" },
    ]);
    expect(parsed[0]?.optional).toBe(true);
    expect(parsed[1]?.optional).toBe(false);
  });

  it("treats legacy optional=true as required at runtime (ordered chain, no skip)", () => {
    const levels = [
      lvl({ level: 1, agentId: "a1" }),
      lvl({ level: 2, agentId: "a2", optional: true }),
      lvl({ level: 3, agentId: "a3" }),
    ];
    expect(isApprovalLevelUnlocked(levels, 1)).toBe(true);
    expect(isApprovalLevelUnlocked(levels, 2)).toBe(false);
    expect(isApprovalLevelUnlocked(levels, 3)).toBe(false);
    expect(getUnlockedIncompleteLevels(levels).map((l) => l.level)).toEqual([1]);
    expect(canApproveTravelOrderNow("a2", { status: "SUBMITTED", approvalLevels: levels })).toBe(
      false,
    );
    expect(getOperatorActionableApprovalLevel(levels, "a1")?.level).toBe(1);
    expect(getOperatorActionableApprovalLevel(levels, "a2")).toBeNull();
  });

  it("unlocks the next seat only after the prior seat (including legacy optional) approves", () => {
    const levels = [
      lvl({ level: 1, agentId: "a1", approvedAt: "2026-01-01T00:00:00.000Z" }),
      lvl({ level: 2, agentId: "a2", optional: true }),
      lvl({ level: 3, agentId: "a3" }),
    ];
    expect(isApprovalLevelUnlocked(levels, 2)).toBe(true);
    expect(isApprovalLevelUnlocked(levels, 3)).toBe(false);
    expect(getUnlockedIncompleteLevels(levels).map((l) => l.level)).toEqual([2]);
    expect(getCurrentApprovalLevel(levels)?.level).toBe(2);
    expect(canApproveTravelOrderNow("a2", { status: "SUBMITTED", approvalLevels: levels })).toBe(
      true,
    );
    expect(canApproveTravelOrderNow("a3", { status: "SUBMITTED", approvalLevels: levels })).toBe(
      false,
    );
  });

  it("does not complete while any seat (including legacy optional) is pending", () => {
    const levels = [
      lvl({ level: 1, agentId: "a1", approvedAt: "2026-01-01T00:00:00.000Z" }),
      lvl({
        level: 2,
        agentId: "a2",
        optional: true,
        approvedAt: "2026-01-02T00:00:00.000Z",
        approvedByAgentId: "a2",
      }),
      lvl({ level: 3, agentId: "a3" }),
      lvl({ level: 4, agentId: "a4", optional: true }),
    ];
    expect(isApprovalHierarchySatisfied(levels)).toBe(false);
    expect(getUnlockedIncompleteLevels(levels).map((l) => l.level)).toEqual([3]);
  });

  it("completes only when every saved seat has approved", () => {
    const withMiddlePending = [
      lvl({ level: 1, agentId: "a1", approvedAt: "2026-01-01T00:00:00.000Z" }),
      lvl({ level: 2, agentId: "a2", optional: true }),
      lvl({ level: 3, agentId: "a3", approvedAt: "2026-01-03T00:00:00.000Z" }),
    ];
    expect(isApprovalHierarchySatisfied(withMiddlePending)).toBe(false);

    const allDone = [
      lvl({ level: 1, agentId: "a1", approvedAt: "2026-01-01T00:00:00.000Z" }),
      lvl({
        level: 2,
        agentId: "a2",
        optional: true,
        approvedAt: "2026-01-02T00:00:00.000Z",
        approvedByAgentId: "a2",
      }),
      lvl({ level: 3, agentId: "a3", approvedAt: "2026-01-03T00:00:00.000Z" }),
    ];
    expect(isApprovalHierarchySatisfied(allDone)).toBe(true);
  });

  it("does not let a non-assignee (including admins) approve another person's seat", () => {
    const levels = [
      lvl({ level: 1, agentId: "reginald" }),
      lvl({ level: 2, agentId: "a2", optional: true }),
      lvl({ level: 3, agentId: "a3" }),
    ];
    expect(
      canApproveTravelOrderNow("admin-other", {
        status: "SUBMITTED",
        approvalLevels: levels,
      }, { canAssignWork: true }),
    ).toBe(false);
    expect(
      getOperatorActionableApprovalLevel(levels, "admin-other", { canAssignWork: true }),
    ).toBeNull();
    expect(
      canApproveTravelOrderNow("reginald", {
        status: "SUBMITTED",
        approvalLevels: levels,
      }, { canAssignWork: true }),
    ).toBe(true);
  });

  it("does not let fellow admins confirm for the designated confirmer", () => {
    const order = {
      status: "APPROVED",
      confirmationByAgentId: "confirmer-1",
    };
    expect(
      canConfirmTravelOrderNow("admin-other", order, { canAssignWork: true }),
    ).toBe(false);
    expect(canConfirmTravelOrderNow("confirmer-1", order, { canAssignWork: true })).toBe(true);
  });

  it("requires Gate Pass start and end before confirm when gate pass is included", () => {
    const base = {
      status: "APPROVED",
      confirmationByAgentId: "confirmer-1",
      gatePassIncluded: true,
    };
    expect(canConfirmTravelOrderNow("confirmer-1", { ...base })).toBe(false);
    expect(
      canConfirmTravelOrderNow("confirmer-1", { ...base, actualDepartureStartedAt: "2026-08-06T01:00:00.000Z" }),
    ).toBe(false);
    expect(
      canConfirmTravelOrderNow("confirmer-1", { ...base, actualDepartureEndedAt: "2026-08-06T03:00:00.000Z" }),
    ).toBe(false);
    expect(
      canConfirmTravelOrderNow("confirmer-1", {
        ...base,
        actualDepartureStartedAt: "2026-08-06T01:00:00.000Z",
        actualDepartureEndedAt: "2026-08-06T03:00:00.000Z",
      }),
    ).toBe(true);
    expect(
      canConfirmTravelOrderNow("confirmer-1", {
        ...base,
        actualDepartureStartedAt: "2026-08-06T03:00:00.000Z",
        actualDepartureEndedAt: "2026-08-06T01:00:00.000Z",
      }),
    ).toBe(false);
    // Gate pass not in use: confirm stays gated only by approval + confirmer.
    expect(
      canConfirmTravelOrderNow("confirmer-1", {
        status: "APPROVED",
        confirmationByAgentId: "confirmer-1",
        gatePassIncluded: false,
      }),
    ).toBe(true);
    expect(
      canConfirmTravelOrderNow("confirmer-1", {
        status: "APPROVED",
        confirmationByAgentId: "confirmer-1",
      }),
    ).toBe(true);
  });
});

describe("work plan confirmation scenarios (gate pass gating)", () => {
  const confirmer = "Edmund Magbanua";

  const approvedOrder = (gatePass: {
    included?: boolean;
    startedAt?: string | null;
    endedAt?: string | null;
  }) => ({
    status: "APPROVED",
    confirmationByAgentId: confirmer,
    gatePassIncluded: gatePass.included ?? true,
    actualDepartureStartedAt: gatePass.startedAt ?? null,
    actualDepartureEndedAt: gatePass.endedAt ?? null,
  });

  it("happy path — Laurence's work plan, all approvers done (Edmund, Engelbert, Manilyn), gate pass start + end captured: Edmund can confirm (not yet confirmed)", () => {
    const order = approvedOrder({
      included: true,
      startedAt: "2026-08-06T01:00:00.000Z",
      endedAt: "2026-08-06T03:00:00.000Z",
    });
    expect(canConfirmTravelOrderNow(confirmer, order)).toBe(true);
  });

  it("fail path 1 — all approvers done, only gate pass start pressed (no end): Edmund cannot confirm", () => {
    const order = approvedOrder({
      included: true,
      startedAt: "2026-08-06T01:00:00.000Z",
      endedAt: null,
    });
    expect(canConfirmTravelOrderNow(confirmer, order)).toBe(false);
  });

  it("fail path 2 — all approvers done, no gate pass action at all: Edmund cannot confirm", () => {
    const order = approvedOrder({
      included: true,
      startedAt: null,
      endedAt: null,
    });
    expect(canConfirmTravelOrderNow(confirmer, order)).toBe(false);
  });

  it("gate pass not in use: confirm stays gated only by approval + confirmer", () => {
    const order = approvedOrder({ included: false, startedAt: null, endedAt: null });
    expect(canConfirmTravelOrderNow(confirmer, order)).toBe(true);
  });

  it("non-confirmer cannot confirm even when gate pass is complete", () => {
    const order = approvedOrder({
      included: true,
      startedAt: "2026-08-06T01:00:00.000Z",
      endedAt: "2026-08-06T03:00:00.000Z",
    });
    expect(canConfirmTravelOrderNow("someone-else", order)).toBe(false);
  });
});

describe("inverted approval layer display", () => {
  it("maps the last sequence seat to Layer 2", () => {
    expect(travelOrderApprovalDisplayLayer(1, 2)).toBe(3);
    expect(travelOrderApprovalDisplayLayer(2, 2)).toBe(2);
    expect(travelOrderApprovalDisplayLayer(1, 3)).toBe(4);
    expect(travelOrderApprovalDisplayLayer(3, 3)).toBe(2);
  });

  it("sorts Layer 2 (final approver) first", () => {
    const sorted = sortTravelOrderLevelsByDisplayLayer([
      { level: 1 },
      { level: 2 },
    ]);
    expect(sorted.map((l) => l.level)).toEqual([2, 1]);
    expect(travelOrderApprovedByLabel(false, 1, 2)).toMatch(/^Level 3/);
    expect(travelOrderApprovedByLabel(false, 2, 2)).toMatch(/^Level 2/);
  });

  it("sizes the chain from the layer above the requestor up to Layer 2", () => {
    expect(travelOrderApprovalSeatCountFromRequestorLayer(4)).toBe(2);
    expect(travelOrderApprovalSeatCountFromRequestorLayer(3)).toBe(1);
    expect(travelOrderApprovalSeatCountFromRequestorLayer(2)).toBe(0);
    expect(travelOrderApprovalSeatCountFromRequestorLayer(1)).toBe(0);
    expect(travelOrderApprovalSeatCountFromRequestorLayer(null)).toBe(0);
    expect(travelOrderApprovalSeatCountFromRequestorLayer(undefined)).toBe(0);
    expect(travelOrderApprovalDisplayLayer(1, 2)).toBe(3);
    expect(travelOrderApprovalDisplayLayer(2, 2)).toBe(2);
  });
});

describe("offline create payload", () => {
  it("rebuilds field-assignment form fields from a draft", () => {
    const payload = travelOrderDraftToFieldAssignmentPayload({
      mainTaskName: "Site visit",
      scopedCompanyTeamId: "co-1",
      draft: {
        ...emptyTravelOrderDraft(),
        orderRequest: "Site visit",
        confirmationByAgentId: "c1",
        vehicle: "PERSONAL",
        approvalLevels: [{ level: 1, agentId: "a1", optional: false }],
        locations: [emptyTravelLocation({ label: "HQ" })],
      },
    });
    expect(payload.mainTask).toBe("Site visit");
    expect(payload.confirmationByAgentId).toBe("c1");
    expect(payload.approvalLevels).toContain("a1");
    expect(payload.scopedCompanyTeamId).toBe("co-1");
    expect(payload.locationsJson).toContain("HQ");
  });
});

describe("org-chart recommended approval path", () => {
  it("lists layers from the seat above the requestor up to Layer 2", () => {
    expect(travelOrderOrgChartLayersInApprovalPath(5)).toEqual([4, 3, 2]);
    expect(travelOrderOrgChartLayersInApprovalPath(3)).toEqual([2]);
    expect(travelOrderOrgChartLayersInApprovalPath(2)).toEqual([]);
  });

  it("marks middle seats optional when the chain has 3+ layers", () => {
    expect(travelOrderRecommendedOptionalForSeat(1, 3)).toBe(false);
    expect(travelOrderRecommendedOptionalForSeat(2, 3)).toBe(true);
    expect(travelOrderRecommendedOptionalForSeat(3, 3)).toBe(false);
    expect(travelOrderRecommendedOptionalForSeat(1, 2)).toBe(false);
  });

  it("fills seats from the org-chart ancestor path", () => {
    const seats = buildTravelOrderRecommendedPath({
      requestorOrgLayer: 5,
      ancestors: [
        {
          orgChartLayer: 4,
          agentId: "mgr4",
          agentName: "Manager Four",
          mergedSourceUserId: "m4",
        },
        {
          orgChartLayer: 2,
          agentId: "mgr2",
          agentName: "Manager Two",
          mergedSourceUserId: "m2",
        },
      ],
    });
    expect(seats).toHaveLength(3);
    expect(seats[0]).toMatchObject({
      sequenceLevel: 1,
      orgChartLayer: 4,
      agentId: "mgr4",
      recommendedOptional: false,
    });
    expect(seats[1]).toMatchObject({
      sequenceLevel: 2,
      orgChartLayer: 3,
      agentId: null,
      recommendedOptional: true,
    });
    expect(seats[2]).toMatchObject({
      sequenceLevel: 3,
      orgChartLayer: 2,
      agentId: "mgr2",
      recommendedOptional: false,
    });

    const levels = buildApprovalLevelsFromOrgChartPath(seats);
    expect(levels.map((l) => ({ level: l.level, agentId: l.agentId, optional: l.optional }))).toEqual([
      { level: 1, agentId: "mgr4", optional: false },
      { level: 2, agentId: "", optional: true },
      { level: 3, agentId: "mgr2", optional: false },
    ]);
  });

  it("merges section-head superiors ahead of people-chart parents without duplicates", () => {
    const merged = mergeTravelOrderApprovalAncestors({
      sectionHeads: [
        {
          orgChartLayer: 3,
          agentId: "engelbert",
          agentName: "Engelbert",
          mergedSourceUserId: "1687",
        },
      ],
      peopleAncestors: [
        {
          orgChartLayer: 2,
          agentId: "rocelyn",
          agentName: "Rocelyn",
          mergedSourceUserId: "1842",
        },
        {
          orgChartLayer: 3,
          agentId: "engelbert",
          agentName: "Engelbert",
          mergedSourceUserId: "1687",
        },
      ],
    });
    expect(merged.map((a) => a.agentId)).toEqual(["engelbert", "rocelyn"]);
  });

  it("builds one seat per ordered ancestor including same-layer section heads", () => {
    const seats = buildTravelOrderRecommendedPathFromChain([
      {
        orgChartLayer: 3,
        agentId: "engelbert",
        agentName: "Engelbert",
        mergedSourceUserId: "1687",
      },
      {
        orgChartLayer: 2,
        agentId: "rocelyn",
        agentName: "Rocelyn",
        mergedSourceUserId: "1842",
      },
    ]);
    expect(seats).toHaveLength(2);
    expect(seats[0]).toMatchObject({
      sequenceLevel: 1,
      agentId: "engelbert",
      orgChartLayer: 3,
      recommendedOptional: false,
    });
    expect(seats[1]).toMatchObject({
      sequenceLevel: 2,
      agentId: "rocelyn",
      orgChartLayer: 2,
      recommendedOptional: false,
    });
  });
});
