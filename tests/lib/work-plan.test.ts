import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { scopeOrgChartToCompany } from "../../src/modules/hierarchy/org-chart-company-scope";
import {
  buildTravelOrderRecommendedPath,
  buildTravelOrderRecommendedPathFromChain,
  isApprovalHierarchySatisfied,
  isTravelOrderConfirmReady,
  mergeTravelOrderApprovalAncestors,
  normalizeApprovalLevelsForStore,
  type TravelOrderOrgChartPathSeat,
} from "../../src/modules/work-plans/travel-order";
import {
  buildWorkPlanApprovalLevelsFromSeats,
  buildWorkPlanApprovalLevelsForStore,
  deriveWorkPlanOrderRequest,
  displayWorkPlanImplementationPeriod,
  emptyWorkPlanDraft,
  emptyWorkPlanMeta,
  emptyWorkPlanTravelBlock,
  applyWorkPlanRequestorDefaults,
  formatWorkPlanAmount,
  formatWorkPlanImplementationPeriod,
  isWorkPlanImplementationSingleDay,
  isWorkPlanOrder,
  isWorkPlanPeopleSectionComplete,
  truncateApprovalLevelsForTripTicket,
  workPlanApprovalSeatsForTripTicket,
  workPlanUsesGatePass,
  normalizeWorkPlanMetaForStore,
  parseImplementationPeriodDates,
  parseWorkPlanAmount,
  sumWorkPlanBudgetLines,
  applyWorkPlanSimpleSubmitDefaults,
  isWorkPlanSectionComplete,
  isWorkPlanTripTicketLayout,
  resolveWorkPlanLayoutMode,
  validateWorkPlanDraft,
  WORK_PLAN_APPROVAL_TOP_ORG_LAYER,
  WORK_PLAN_FORMAT_VERSION,
  WORK_PLAN_WIZARD_STEPS,
  workPlanVenueLabels,
} from "../../src/modules/work-plans/work-plan";
import {
  filterCooFromWorkPlanSeats,
  isWorkPlanCooApprover,
  WORK_PLAN_COO_MERGED_SOURCE_USER_ID,
} from "../../src/modules/work-plans/work-plan-trip-ticket-approvals";

function completeMeta() {
  return emptyWorkPlanMeta({
    departmentBusinessUnit: "IT",
    requestingParty: "Jane Doe",
    personInChargeAgentId: "pic1",
    personInChargeName: "Jane Doe",
    datePrepared: "2026-09-15",
    budgetRequiredBy: "2026-09-30",
    purposeObjective: "Upgrade network",
    activityProposedWorkPlan: "Switch replacement",
    activityDetail: "Replace aging edge switches at HQ and Site B",
    implementationStartAt: "2026-10-01",
    implementationEndAt: "2026-10-05",
    venueLocation: "HQ",
    expectedOutcome: "",
    personnel: [
      {
        name: "Jane Doe",
        positionDepartment: "IT / Ops",
        responsibilityRole: "Lead",
        isDriver: false,
      },
    ],
    budgetLines: [{ particulars: "Switches", basisQuantity: "2 units", amount: "50,000.00" }],
    justification: "Aging hardware causes downtime.",
    expectedResults: [{ deliverable: "All switches installed", targetDate: "2026-10-31" }],
    venues: [
      { label: "HQ", startAt: "2026-10-01", endAt: "2026-10-03" },
      { label: "Site B", startAt: "2026-10-04", endAt: "2026-10-05" },
    ],
  });
}

describe("work plan validation", () => {
  it("rejects empty drafts", () => {
    const err = validateWorkPlanDraft(emptyWorkPlanDraft());
    assert.ok(err);
    assert.match(err!, /Department/i);
  });

  it("accepts a complete draft with org-chart approval levels", () => {
    const draft = emptyWorkPlanDraft({
      workPlan: completeMeta(),
      approvalLevels: [
        { level: 1, agentId: "mgr1", optional: false },
        { level: 2, agentId: "mgr2", optional: false },
      ],
      confirmationByAgentId: "confirm1",
    });
    assert.equal(validateWorkPlanDraft(draft), null);
  });

  it("allows skipping budget with No budget required", () => {
    const draft = emptyWorkPlanDraft({
      workPlan: emptyWorkPlanMeta({
        ...completeMeta(),
        budgetNotRequired: true,
        budgetLines: [{ particulars: "", basisQuantity: "", amount: "" }],
        totalEstimatedBudget: "0.00",
      }),
      approvalLevels: [
        { level: 1, agentId: "mgr1", optional: false },
        { level: 2, agentId: "mgr2", optional: false },
      ],
      confirmationByAgentId: "confirm1",
    });
    assert.equal(validateWorkPlanDraft(draft), null);
  });

  it("does not require Budget Required By on General / submit", () => {
    const draft = emptyWorkPlanDraft({
      workPlan: emptyWorkPlanMeta({
        ...completeMeta(),
        budgetRequiredBy: "",
      }),
      approvalLevels: [
        { level: 1, agentId: "mgr1", optional: false },
        { level: 2, agentId: "mgr2", optional: false },
      ],
      confirmationByAgentId: "confirm1",
    });
    assert.equal(validateWorkPlanDraft(draft), null);
  });

  it("applies org defaults only into empty General fields", () => {
    const base = emptyWorkPlanDraft({
      workPlan: emptyWorkPlanMeta({
        departmentBusinessUnit: "",
        requestingParty: "",
        personInChargeName: null,
        personInChargeAgentId: null,
      }),
    });
    const filled = applyWorkPlanRequestorDefaults(base, {
      designatedCompanyTeamId: "co1",
      designatedCompanyName: "Acme Corp",
      sectionId: "sec1",
      sectionName: "IT Support",
      departmentHeadAgentId: "head-1",
      departmentHeadName: "Alex Head",
    });
    assert.equal(filled.workPlan.departmentBusinessUnit, "Acme Corp");
    assert.equal(filled.workPlan.departmentCompanyTeamId, "co1");
    assert.equal(filled.workPlan.requestingParty, "IT Support");
    assert.equal(filled.workPlan.requestingPartySectionId, "sec1");
    assert.equal(filled.workPlan.personInChargeAgentId, "head-1");
    assert.equal(filled.workPlan.personInChargeName, "Alex Head");

    const kept = applyWorkPlanRequestorDefaults(filled, {
      designatedCompanyName: "Other Co",
      sectionName: "Finance",
      departmentHeadName: "Other Head",
    });
    assert.equal(kept.workPlan.departmentBusinessUnit, "Acme Corp");
    assert.equal(kept.workPlan.requestingParty, "IT Support");
    assert.equal(kept.workPlan.personInChargeName, "Alex Head");
  });

  it("treats legacy optional approval seats as required", () => {
    const draft = emptyWorkPlanDraft({
      workPlan: completeMeta(),
      approvalLevels: [
        { level: 1, agentId: "mgr1", optional: true },
        { level: 2, agentId: "mgr2", optional: true },
      ],
      confirmationByAgentId: "confirm1",
    });
    assert.equal(draft.approvalLevels.every((l) => l.optional === false), true);
    assert.equal(validateWorkPlanDraft(draft), null);
  });

  it("requires at least one expected result row with deliverable and target date", () => {
    const draft = emptyWorkPlanDraft({
      workPlan: emptyWorkPlanMeta({
        ...completeMeta(),
        expectedResults: [
          { deliverable: "Weekly activity report", targetDate: "2026-12-10" },
        ],
      }),
      approvalLevels: [
        { level: 1, agentId: "mgr1", optional: false },
        { level: 2, agentId: "mgr2", optional: false },
      ],
      confirmationByAgentId: "confirm1",
    });
    assert.equal(validateWorkPlanDraft(draft), null);
  });

  it("still requires both fields when an expected-result row is started", () => {
    const draft = emptyWorkPlanDraft({
      workPlan: emptyWorkPlanMeta({
        ...completeMeta(),
        expectedResults: [{ deliverable: "Report", targetDate: "" }],
      }),
      approvalLevels: [
        { level: 1, agentId: "mgr1", optional: false },
        { level: 2, agentId: "mgr2", optional: false },
      ],
      confirmationByAgentId: "confirm1",
    });
    assert.match(validateWorkPlanDraft(draft) ?? "", /Target Date/i);
  });

  it("requires a confirmer", () => {
    const draft = emptyWorkPlanDraft({
      workPlan: completeMeta(),
      approvalLevels: [
        { level: 1, agentId: "mgr1", optional: false },
        { level: 2, agentId: "mgr2", optional: false },
      ],
    });
    assert.match(validateWorkPlanDraft(draft) ?? "", /confirm/i);
  });

  it("requires distinct approvers", () => {
    const draft = emptyWorkPlanDraft({
      workPlan: completeMeta(),
      approvalLevels: [
        { level: 1, agentId: "same", optional: false },
        { level: 2, agentId: "same", optional: false },
      ],
    });
    assert.match(validateWorkPlanDraft(draft) ?? "", /different/i);
  });

  it("requires a tagged driver when Driver Present is on", () => {
    const draft = emptyWorkPlanDraft({
      workPlan: emptyWorkPlanMeta({
        ...completeMeta(),
        driverPresent: true,
        personnel: [
          {
            name: "Jane Doe",
            positionDepartment: "IT / Ops",
            responsibilityRole: "Lead",
            isDriver: false,
          },
        ],
      }),
      approvalLevels: [
        { level: 1, agentId: "mgr1", optional: false },
        { level: 2, agentId: "mgr2", optional: false },
      ],
    });
    assert.match(validateWorkPlanDraft(draft) ?? "", /driver/i);

    const taggedNoVehicle = emptyWorkPlanDraft({
      workPlan: emptyWorkPlanMeta({
        ...completeMeta(),
        driverPresent: true,
        personnel: [
          {
            name: "Jane Doe",
            positionDepartment: "IT / Ops",
            responsibilityRole: "Lead",
            isDriver: true,
          },
        ],
      }),
      approvalLevels: [
        { level: 1, agentId: "mgr1", optional: false },
        { level: 2, agentId: "mgr2", optional: false },
      ],
      confirmationByAgentId: "confirm1",
    });
    assert.match(validateWorkPlanDraft(taggedNoVehicle) ?? "", /vehicle/i);

    const taggedNoPlate = emptyWorkPlanDraft({
      workPlan: emptyWorkPlanMeta({
        ...completeMeta(),
        driverPresent: true,
        personnel: [
          {
            name: "Jane Doe",
            positionDepartment: "IT / Ops",
            responsibilityRole: "Lead",
            isDriver: true,
            vehicle: "Service vehicle",
          },
        ],
      }),
      approvalLevels: [
        { level: 1, agentId: "mgr1", optional: false },
        { level: 2, agentId: "mgr2", optional: false },
      ],
      confirmationByAgentId: "confirm1",
    });
    assert.match(validateWorkPlanDraft(taggedNoPlate) ?? "", /plate/i);

    const tagged = emptyWorkPlanDraft({
      workPlan: emptyWorkPlanMeta({
        ...completeMeta(),
        driverPresent: true,
        personnel: [
          {
            name: "Jane Doe",
            positionDepartment: "IT / Ops",
            responsibilityRole: "Lead",
            isDriver: true,
            vehicle: "Service vehicle",
            plateNumber: "ABC-1234",
          },
        ],
      }),
      approvalLevels: [
        { level: 1, agentId: "mgr1", optional: false },
        { level: 2, agentId: "mgr2", optional: false },
      ],
      confirmationByAgentId: "confirm1",
    });
    assert.equal(validateWorkPlanDraft(tagged), null);
  });

  it("people section is incomplete while a driver's vehicle or plate is blank", () => {
    const base = {
      name: "Jane Doe",
      positionDepartment: "IT / Ops",
      responsibilityRole: "Lead",
      isDriver: true,
    };
    const meta = (person: { vehicle?: string; plateNumber?: string }) =>
      emptyWorkPlanMeta({
        ...completeMeta(),
        driverPresent: true,
        personnel: [{ ...base, ...person }],
      });

    assert.equal(isWorkPlanPeopleSectionComplete(meta({ vehicle: "", plateNumber: "" })), false);
    assert.equal(
      isWorkPlanPeopleSectionComplete(
        meta({ vehicle: "Service vehicle", plateNumber: "" }),
      ),
      false,
    );
    assert.equal(
      isWorkPlanPeopleSectionComplete(
        meta({ vehicle: "Service vehicle", plateNumber: "ABC-1234" }),
      ),
      true,
    );
    assert.equal(
      isWorkPlanPeopleSectionComplete(
        emptyWorkPlanMeta({
          ...completeMeta(),
          driverPresent: false,
          personnel: [{ ...base, isDriver: false }],
        }),
      ),
      true,
    );
  });
});

describe("work plan budget helpers", () => {
  it("parses and sums amounts", () => {
    assert.equal(parseWorkPlanAmount("₱1,250.50"), 1250.5);
    assert.equal(
      sumWorkPlanBudgetLines([
        { particulars: "a", basisQuantity: "1", amount: "100" },
        { particulars: "b", basisQuantity: "2", amount: "50.5" },
      ]),
      150.5,
    );
    assert.equal(formatWorkPlanAmount(150.5), "150.50");
  });

  it("normalizes totals on store", () => {
    const meta = normalizeWorkPlanMetaForStore(
      emptyWorkPlanMeta({
        budgetLines: [
          { particulars: "A", basisQuantity: "1", amount: "1000" },
          { particulars: "", basisQuantity: "", amount: "" },
        ],
      }),
    );
    assert.equal(meta.formatVersion, WORK_PLAN_FORMAT_VERSION);
    assert.equal(meta.budgetLines.length, 1);
    assert.equal(meta.totalEstimatedBudget, "1,000.00");
  });
});

describe("work plan approval seats", () => {
  it("builds layered seats from org-chart path up to Layer 2 (Layer 1 excluded)", () => {
    const seats = buildTravelOrderRecommendedPath({
      requestorOrgLayer: 4,
      topOrgLayer: WORK_PLAN_APPROVAL_TOP_ORG_LAYER,
      ancestors: [
        {
          orgChartLayer: 3,
          agentId: "a3",
          agentName: "Layer 3",
          mergedSourceUserId: "m3",
        },
        {
          orgChartLayer: 2,
          agentId: "a2",
          agentName: "Layer 2",
          mergedSourceUserId: "m2",
        },
        {
          orgChartLayer: 1,
          agentId: "a1",
          agentName: "Top",
          mergedSourceUserId: "m1",
        },
      ],
    });
    assert.equal(seats.length, 2);
    assert.equal(seats[0]!.orgChartLayer, 3);
    assert.equal(seats[1]!.orgChartLayer, 2);

    const levels = normalizeApprovalLevelsForStore(
      buildWorkPlanApprovalLevelsForStore(seats),
    );
    assert.equal(levels.length, 2);
    assert.equal(levels[0]!.agentId, "a3");
    assert.equal(levels[1]!.agentId, "a2");
    assert.ok(levels.every((l) => !l.optional));
    assert.equal(isApprovalHierarchySatisfied(levels), false);

    const afterFirst = levels.map((l) =>
      l.level === 1
        ? { ...l, approvedAt: new Date().toISOString(), approvedByAgentId: "a3" }
        : l,
    );
    assert.equal(isApprovalHierarchySatisfied(afterFirst), false);

    const afterAll = afterFirst.map((l) =>
      l.level === 2
        ? { ...l, approvedAt: new Date().toISOString(), approvedByAgentId: "a2" }
        : l,
    );
    assert.equal(isApprovalHierarchySatisfied(afterAll), true);
  });

  it("applies recommendations with no optional seats even when low-level path marks middle optional", () => {
    const rawSeats = buildTravelOrderRecommendedPath({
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
    assert.ok(rawSeats.some((s) => s.recommendedOptional));
    const levels = buildWorkPlanApprovalLevelsFromSeats(rawSeats);
    assert.ok(levels.length >= 3);
    assert.ok(levels.every((l) => l.optional === false));
  });

  it("keeps a saved snapshot when a later chart recommendation changes", () => {
    const applied: TravelOrderOrgChartPathSeat[] = buildTravelOrderRecommendedPathFromChain([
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
    const saved = buildWorkPlanApprovalLevelsFromSeats(applied);
    assert.deepEqual(
      saved.map((l) => l.agentId),
      ["engelbert", "rocelyn"],
    );

    // Chart later adds a different Layer-2 head — draft snapshot stays until re-apply.
    const laterChart = buildTravelOrderRecommendedPathFromChain([
      {
        orgChartLayer: 3,
        agentId: "engelbert",
        agentName: "Engelbert",
        mergedSourceUserId: "1687",
      },
      {
        orgChartLayer: 2,
        agentId: "new-head",
        agentName: "New Head",
        mergedSourceUserId: "9999",
      },
    ]);
    assert.deepEqual(
      saved.map((l) => l.agentId),
      ["engelbert", "rocelyn"],
    );
    const reapplied = buildWorkPlanApprovalLevelsFromSeats(laterChart);
    assert.deepEqual(
      reapplied.map((l) => l.agentId),
      ["engelbert", "new-head"],
    );
  });

  it("includes section heads from another company home while company view scope stays narrower", () => {
    // Display lens for company B omits company-A-only sections unless on ancestor chain.
    const sections = [
      {
        id: "ceo",
        parentId: null,
        companyTeamId: "A",
        headNodeId: "n-ceo",
        reportsToNodeId: null,
      },
      {
        id: "ops-b",
        parentId: "ceo",
        companyTeamId: "B",
        headNodeId: "n-ops",
        reportsToNodeId: null,
      },
      {
        id: "crew-b",
        parentId: "ops-b",
        companyTeamId: "B",
        headNodeId: null,
        reportsToNodeId: null,
      },
    ];
    const nodes = [
      { id: "n-ceo", parentId: null, mergedSourceUserId: "ceo-m", sectionId: "ceo" },
      { id: "n-ops", parentId: "n-ceo", mergedSourceUserId: "ops-m", sectionId: "ops-b" },
      { id: "n-staff", parentId: "n-ops", mergedSourceUserId: "staff-m", sectionId: "crew-b" },
    ];
    const scoped = scopeOrgChartToCompany({
      companyId: "B",
      sections,
      nodes,
      companyMemberMergedIds: new Set(["ops-m", "staff-m"]),
    });
    // Company B view still pulls CEO ancestor for structure, but path merge is independent.
    assert.ok(scoped.sectionIds.has("ops-b"));
    assert.ok(scoped.nodeIds.has("n-ops"));

    const merged = mergeTravelOrderApprovalAncestors({
      sectionHeads: [
        {
          orgChartLayer: 3,
          agentId: "ops-agent",
          agentName: "Ops Head (home B)",
          mergedSourceUserId: "ops-m",
        },
      ],
      peopleAncestors: [
        {
          orgChartLayer: 2,
          agentId: "ceo-agent",
          agentName: "CEO (home A)",
          mergedSourceUserId: "ceo-m",
        },
      ],
    });
    assert.deepEqual(
      merged.map((a) => a.agentId),
      ["ops-agent", "ceo-agent"],
    );
    const seats = buildTravelOrderRecommendedPathFromChain(merged);
    const levels = buildWorkPlanApprovalLevelsFromSeats(seats);
    assert.ok(levels.every((l) => !l.optional));
    assert.equal(levels.length, 2);
  });

  it("Add COO keeps or removes the COO seat; Trip ticket alone keeps every seat", () => {
    const seats = buildTravelOrderRecommendedPathFromChain([
      { orgChartLayer: 3, agentId: "lead", agentName: "Team Lead", mergedSourceUserId: "m3" },
      {
        orgChartLayer: 2,
        agentId: "coo",
        agentName: "Cortez, Rocelyn",
        mergedSourceUserId: WORK_PLAN_COO_MERGED_SOURCE_USER_ID,
      },
    ]);
    assert.equal(isWorkPlanCooApprover(seats[1]!), true);
    assert.equal(isWorkPlanCooApprover(seats[0]!), false);
    assert.deepEqual(
      buildWorkPlanApprovalLevelsFromSeats(seats).map((l) => l.agentId),
      ["lead", "coo"],
    );
    assert.deepEqual(
      buildWorkPlanApprovalLevelsFromSeats(filterCooFromWorkPlanSeats(seats)).map(
        (l) => l.agentId,
      ),
      ["lead"],
    );
    assert.equal(emptyWorkPlanMeta().addCoo, undefined);
    assert.equal(emptyWorkPlanMeta({ addCoo: false }).addCoo, false);
    assert.equal(
      normalizeWorkPlanMetaForStore(emptyWorkPlanMeta({ addCoo: true })).addCoo,
      true,
    );
  });

  it("Trip Ticket no longer drops the final (Layer 2) approver from recommended seats", () => {
    const seats = buildTravelOrderRecommendedPathFromChain([
      {
        orgChartLayer: 3,
        agentId: "mgr3",
        agentName: "Manager Three",
        mergedSourceUserId: "m3",
      },
      {
        orgChartLayer: 2,
        agentId: "mgr2",
        agentName: "Manager Two",
        mergedSourceUserId: "m2",
      },
    ]);
    assert.deepEqual(
      buildWorkPlanApprovalLevelsFromSeats(seats).map((l) => l.agentId),
      ["mgr3", "mgr2"],
    );
    const tripSeats = workPlanApprovalSeatsForTripTicket(seats, true);
    assert.deepEqual(
      tripSeats.map((s) => s.agentId),
      ["mgr3", "mgr2"],
    );
    assert.deepEqual(
      buildWorkPlanApprovalLevelsFromSeats(seats, { tripTicket: true }).map(
        (l) => l.agentId,
      ),
      ["mgr3", "mgr2"],
    );
    assert.deepEqual(
      buildWorkPlanApprovalLevelsForStore(seats, { tripTicket: true }).map(
        (l) => l.agentId,
      ),
      ["mgr3", "mgr2"],
    );
    assert.deepEqual(
      truncateApprovalLevelsForTripTicket([
        { level: 1, agentId: "mgr3", optional: false },
        { level: 2, agentId: "mgr2", optional: false },
      ]).map((l) => l.agentId),
      ["mgr3", "mgr2"],
    );
    // Legacy rows with tripTicket: true never shorten seats or persist as on.
    assert.deepEqual(
      buildWorkPlanApprovalLevelsFromSeats(seats.slice(0, 1), {
        tripTicket: true,
      }).map((l) => l.agentId),
      ["mgr3"],
    );
    assert.equal(emptyWorkPlanMeta({ tripTicket: true }).tripTicket, false);
    assert.equal(
      normalizeWorkPlanMetaForStore(emptyWorkPlanMeta({ tripTicket: true }))
        .tripTicket,
      false,
    );
  });

  it("keeps Gate Pass inclusion and estimate times through a draft round-trip", () => {
    const meta = emptyWorkPlanMeta({
      gatePassIncluded: true,
      travel: emptyWorkPlanTravelBlock({
        estDepartureAt: "2026-12-04T08:30",
        estArrivalAt: "2026-12-04T17:00",
      }),
    });
    assert.equal(meta.gatePassIncluded, true);
    // Legacy alias stays in sync with the Gate Pass checkbox.
    assert.equal(meta.includesTravel, true);

    const stored = normalizeWorkPlanMetaForStore(meta);
    assert.equal(stored.gatePassIncluded, true);
    assert.equal(stored.includesTravel, true);
    assert.equal(stored.travel?.estDepartureAt, "2026-12-04T08:30");
    assert.equal(stored.travel?.estArrivalAt, "2026-12-04T17:00");

    // Unchecking keeps the entered times so re-checking restores them.
    const unchecked = emptyWorkPlanMeta({ ...stored, gatePassIncluded: false });
    assert.equal(unchecked.gatePassIncluded, false);
    assert.equal(unchecked.includesTravel, false);
  });

  it("detects work plan orders by meta", () => {
    assert.equal(isWorkPlanOrder({ workPlanMeta: null }), false);
    assert.equal(
      isWorkPlanOrder({
        workPlanMeta: emptyWorkPlanMeta(),
      }),
      true,
    );
  });

  it("enables gate pass only when the work plan includes travel", () => {
    assert.equal(
      workPlanUsesGatePass({ workPlanMeta: emptyWorkPlanMeta() }),
      false,
    );
    assert.equal(
      workPlanUsesGatePass({
        workPlanMeta: emptyWorkPlanMeta({ includesTravel: true }),
      }),
      true,
    );
    assert.equal(
      workPlanUsesGatePass({
        workPlanMeta: emptyWorkPlanMeta(),
        gatePassIncluded: true,
      }),
      true,
    );
  });

  it("uses the Gate pass checkbox independently of Trip ticket", () => {
    assert.equal(
      workPlanUsesGatePass({
        workPlanMeta: emptyWorkPlanMeta({ includesTravel: true, gatePassIncluded: false }),
      }),
      false,
    );
    assert.equal(
      workPlanUsesGatePass({
        workPlanMeta: emptyWorkPlanMeta({ includesTravel: false, gatePassIncluded: true }),
      }),
      true,
    );
  });

  it("requires locations + Gate Pass End before confirm when Work Plan includes travel", () => {
    assert.equal(
      isTravelOrderConfirmReady({
        status: "APPROVED",
        workPlanMeta: emptyWorkPlanMeta({ includesTravel: true }),
        gatePassIncluded: true,
        actualDepartureEndedAt: null,
        locations: [
          {
            startedAt: "2026-12-01T01:00:00.000Z",
            endedAt: "2026-12-01T02:00:00.000Z",
          },
        ],
      }),
      false,
    );
    assert.equal(
      isTravelOrderConfirmReady({
        status: "APPROVED",
        workPlanMeta: emptyWorkPlanMeta({ includesTravel: true }),
        gatePassIncluded: true,
        actualDepartureStartedAt: "2026-12-01T02:00:00.000Z",
        actualDepartureEndedAt: "2026-12-01T03:00:00.000Z",
        locations: [
          {
            startedAt: "2026-12-01T01:00:00.000Z",
            endedAt: "2026-12-01T02:00:00.000Z",
            attachments: [{ id: "photo-1" }],
          },
        ],
      }),
      true,
    );
    assert.equal(
      isTravelOrderConfirmReady({
        status: "APPROVED",
        workPlanMeta: emptyWorkPlanMeta(),
        locations: [],
      }),
      true,
    );
    assert.equal(
      isTravelOrderConfirmReady({
        status: "SUBMITTED",
        workPlanMeta: emptyWorkPlanMeta(),
        locations: [],
      }),
      false,
    );
  });

  it("prefills requesting party, department head PIC, and requestor personnel", () => {
    const filled = applyWorkPlanRequestorDefaults(emptyWorkPlanDraft(), {
      requestorName: "Jane Requestor",
      requestorRole: "Staff",
      sectionName: "IT Support",
      majorSectionName: "Information Technology",
      designatedCompanyName: "ACI",
      departmentHeadAgentId: "head-1",
      departmentHeadName: "Alex Head",
    });
    assert.equal(filled.workPlan.requestingParty, "IT Support");
    assert.equal(filled.workPlan.departmentBusinessUnit, "ACI");
    assert.equal(filled.workPlan.personInChargeName, "Alex Head");
    assert.equal(filled.workPlan.personInChargeAgentId, "head-1");
    assert.equal(filled.confirmationByAgentId, "head-1");
    assert.equal(filled.workPlan.personnel[0]?.name, "Jane Requestor");
    assert.equal(filled.workPlan.personnel[0]?.positionDepartment, "IT Support");
    assert.equal(filled.workPlan.totalPersonnel, 1);

    const kept = applyWorkPlanRequestorDefaults(filled, {
      requestorName: "Other",
      sectionName: "Finance",
      departmentHeadName: "Other Head",
    });
    assert.equal(kept.workPlan.requestingParty, "IT Support");
    assert.equal(kept.workPlan.personInChargeName, "Alex Head");
    assert.equal(kept.workPlan.personnel[0]?.name, "Jane Requestor");
  });

  it("derives a short order request summary", () => {
    const summary = deriveWorkPlanOrderRequest(
      emptyWorkPlanMeta({
        activityProposedWorkPlan: "Site audit",
        purposeObjective: "Compliance",
      }),
    );
    assert.match(summary, /Site audit/);
    assert.match(summary, /Compliance/);
  });

  it("derives trip-ticket titles from purpose only", () => {
    const summary = deriveWorkPlanOrderRequest(
      emptyWorkPlanMeta({
        layoutMode: "simple",
        activityProposedWorkPlan: "Testing testing",
        purposeObjective: "Testing testing",
      }),
    );
    assert.equal(summary, "Testing testing");
  });

  it("does not duplicate identical activity and purpose on full intake", () => {
    const summary = deriveWorkPlanOrderRequest(
      emptyWorkPlanMeta({
        layoutMode: "full",
        activityProposedWorkPlan: "Same text",
        purposeObjective: "Same text",
      }),
    );
    assert.equal(summary, "Same text");
  });

  it("keeps multiple venues and hydrates from legacy venueLocation", () => {
    const stored = normalizeWorkPlanMetaForStore(
      emptyWorkPlanMeta({
        venues: [
          { label: "HQ", startAt: "2026-10-01", endAt: "2026-10-02" },
          { label: "Plant 2", startAt: "2026-10-03", endAt: "2026-10-04" },
          { label: "", startAt: "", endAt: "" },
        ],
      }),
    );
    assert.deepEqual(workPlanVenueLabels(stored), ["HQ", "Plant 2"]);
    // Intake no longer collects per-location dates (visit Start/End owns timing).
    assert.equal(stored.venues[0]?.startAt, "");
    assert.equal(stored.venues[0]?.endAt, "");
    assert.match(stored.venueLocation, /HQ/);
    assert.match(stored.venueLocation, /Plant 2/);

    const legacy = emptyWorkPlanMeta({ venueLocation: "Warehouse A" });
    assert.deepEqual(workPlanVenueLabels(legacy), ["Warehouse A"]);
    assert.equal(legacy.venues[0]?.label, "Warehouse A");
  });

  it("formats and hydrates implementation as a single date", () => {
    assert.equal(formatWorkPlanImplementationPeriod("2026-10-01", "2026-10-01"), "2026-10-01");
    assert.equal(
      formatWorkPlanImplementationPeriod("2026-10-01", "2026-10-05"),
      "2026-10-01 – 2026-10-05",
    );
    assert.deepEqual(parseImplementationPeriodDates("2026-10-01 – 2026-10-05"), {
      startAt: "2026-10-01",
      endAt: "2026-10-05",
    });

    const stored = normalizeWorkPlanMetaForStore(
      emptyWorkPlanMeta({
        implementationStartAt: "2026-10-01",
        implementationEndAt: "2026-10-01",
        activityDetail: "  notes  ",
      }),
    );
    assert.equal(stored.implementationPeriod, "2026-10-01");
    assert.equal(stored.activityDetail, "notes");
    assert.equal(isWorkPlanImplementationSingleDay(stored), true);
    assert.equal(displayWorkPlanImplementationPeriod(stored), "2026-10-01");

    const collapsed = emptyWorkPlanMeta({
      implementationStartAt: "2026-10-01",
      implementationEndAt: "2026-10-05",
    });
    assert.equal(collapsed.implementationStartAt, "2026-10-01");
    assert.equal(collapsed.implementationEndAt, "2026-10-01");
    assert.equal(collapsed.implementationPeriod, "2026-10-01");

    const legacyText = emptyWorkPlanMeta({ implementationPeriod: "Oct 2026" });
    assert.equal(displayWorkPlanImplementationPeriod(legacyText), "Oct 2026");
  });
});

describe("work plan wizard", () => {
  it("omits travel and attachments steps", () => {
    const ids = WORK_PLAN_WIZARD_STEPS.map((s) => s.id);
    assert.deepEqual(ids, [
      "general",
      "details",
      "people",
      "budget",
      "justification",
      "results",
      "approval",
    ]);
  });

  it("requires at least one expected result for Full results step completeness", () => {
    const draft = emptyWorkPlanDraft({
      workPlan: emptyWorkPlanMeta({
        ...completeMeta(),
        expectedResults: [{ deliverable: "", targetDate: "" }],
      }),
      approvalLevels: [{ level: 1, agentId: "mgr1", optional: false }],
      confirmationByAgentId: "confirm1",
      layoutMode: "full",
    });
    assert.equal(isWorkPlanSectionComplete("results", draft), false);
    assert.equal(
      isWorkPlanSectionComplete("results", {
        ...draft,
        workPlan: emptyWorkPlanMeta({
          ...completeMeta(),
          expectedResults: [
            { deliverable: "Done", targetDate: "2026-10-31" },
          ],
        }),
      }),
      true,
    );
  });
});

describe("work plan simple layout", () => {
  it("defaults new drafts to simple with budget skipped", () => {
    const draft = emptyWorkPlanDraft();
    assert.equal(draft.layoutMode, "simple");
    assert.equal(draft.workPlan.budgetNotRequired, true);
  });

  it("resumes drafts without layoutMode as full", () => {
    assert.equal(
      resolveWorkPlanLayoutMode({
        workPlan: completeMeta(),
        approvalLevels: [],
        confirmationByAgentId: "",
      }),
      "full",
    );
    const resumed = emptyWorkPlanDraft({
      workPlan: completeMeta(),
      approvalLevels: [{ level: 1, agentId: "mgr1", optional: false }],
      confirmationByAgentId: "confirm1",
    });
    assert.equal(resumed.layoutMode, "full");
  });

  it("preserves approvalLevels when only layoutMode changes", () => {
    const draft = emptyWorkPlanDraft({
      workPlan: completeMeta(),
      approvalLevels: [
        { level: 1, agentId: "mgr1", optional: false },
        { level: 2, agentId: "mgr2", optional: false },
      ],
      confirmationByAgentId: "confirm1",
      layoutMode: "simple",
    });
    const toggled = emptyWorkPlanDraft({ ...draft, layoutMode: "full" });
    assert.deepEqual(
      toggled.approvalLevels.map((l) => l.agentId),
      ["mgr1", "mgr2"],
    );
    assert.equal(toggled.workPlan.purposeObjective, draft.workPlan.purposeObjective);
    assert.equal(toggled.layoutMode, "full");
  });

  it("accepts simple submit without justification or expected results", () => {
    const draft = emptyWorkPlanDraft({
      layoutMode: "simple",
      workPlan: emptyWorkPlanMeta({
        departmentBusinessUnit: "IT",
        requestingParty: "Ops",
        requestingPartySectionId: "sec-1",
        personInChargeAgentId: "pic1",
        personInChargeName: "Jane",
        purposeObjective: "Site visit",
        venues: [{ label: "HQ", startAt: "", endAt: "" }],
        personnel: [
          {
            name: "Jane",
            positionDepartment: "Ops",
            responsibilityRole: "Requestor",
            isDriver: false,
          },
        ],
        justification: "",
        expectedResults: [{ deliverable: "", targetDate: "" }],
        budgetNotRequired: true,
      }),
      approvalLevels: [{ level: 1, agentId: "mgr1", optional: false }],
      confirmationByAgentId: "confirm1",
    });
    assert.equal(validateWorkPlanDraft(draft, { mode: "simple" }), null);
    const prepared = applyWorkPlanSimpleSubmitDefaults(draft);
    assert.equal(prepared.workPlan.activityProposedWorkPlan, "Site visit");
    assert.equal(prepared.workPlan.budgetNotRequired, true);
    assert.ok(prepared.workPlan.datePrepared.trim());
    assert.equal(prepared.workPlan.layoutMode, "simple");
    assert.equal(isWorkPlanTripTicketLayout(prepared.workPlan), true);
    assert.equal(
      isWorkPlanTripTicketLayout(emptyWorkPlanMeta({ layoutMode: "full" })),
      false,
    );
  });

  it("still requires purpose, location, party, and approvals in simple mode", () => {
    const base = emptyWorkPlanDraft({
      layoutMode: "simple",
      workPlan: emptyWorkPlanMeta({
        departmentBusinessUnit: "IT",
        requestingParty: "Ops",
        requestingPartySectionId: "sec-1",
        personInChargeAgentId: "pic1",
        personInChargeName: "Jane",
        purposeObjective: "Site visit",
        venues: [{ label: "HQ", startAt: "", endAt: "" }],
        personnel: [
          {
            name: "Jane",
            positionDepartment: "Ops",
            responsibilityRole: "Requestor",
            isDriver: false,
          },
        ],
        budgetNotRequired: true,
      }),
      approvalLevels: [{ level: 1, agentId: "mgr1", optional: false }],
      confirmationByAgentId: "confirm1",
    });
    assert.match(
      validateWorkPlanDraft(
        {
          ...base,
          workPlan: emptyWorkPlanMeta({
            ...base.workPlan,
            purposeObjective: "",
          }),
        },
        { mode: "simple" },
      ) ?? "",
      /Purpose/i,
    );
    assert.match(
      validateWorkPlanDraft(
        {
          ...base,
          workPlan: emptyWorkPlanMeta({
            ...base.workPlan,
            venues: [{ label: "", startAt: "", endAt: "" }],
            venueLocation: "",
          }),
        },
        { mode: "simple" },
      ) ?? "",
      /location/i,
    );
    assert.match(
      validateWorkPlanDraft(
        {
          ...base,
          workPlan: emptyWorkPlanMeta({
            ...base.workPlan,
            requestingPartySectionId: null,
          }),
        },
        { mode: "simple" },
      ) ?? "",
      /Requesting Party/i,
    );
  });

  it("validates gate pass only when included in simple mode", () => {
    const draft = emptyWorkPlanDraft({
      layoutMode: "simple",
      workPlan: emptyWorkPlanMeta({
        departmentBusinessUnit: "IT",
        requestingParty: "Ops",
        requestingPartySectionId: "sec-1",
        personInChargeAgentId: "pic1",
        personInChargeName: "Jane",
        purposeObjective: "Site visit",
        venues: [{ label: "HQ", startAt: "", endAt: "" }],
        personnel: [
          {
            name: "Jane",
            positionDepartment: "Ops",
            responsibilityRole: "Requestor",
            isDriver: false,
          },
        ],
        budgetNotRequired: true,
        gatePassIncluded: true,
        travel: {
          locations: [],
          vehicle: "",
          plateNumber: "",
          driverPresent: false,
          driverAgentId: "",
          driverLicenseNo: "",
          estDepartureAt: "not-a-date",
          estArrivalAt: "",
        },
      }),
      approvalLevels: [{ level: 1, agentId: "mgr1", optional: false }],
      confirmationByAgentId: "confirm1",
    });
    assert.match(validateWorkPlanDraft(draft, { mode: "simple" }) ?? "", /./);
  });
});
