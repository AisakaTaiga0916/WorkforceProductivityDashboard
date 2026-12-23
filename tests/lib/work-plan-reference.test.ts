import { describe, expect, it } from "vitest";
import {
  applyWorkPlanSimpleSubmitDefaults,
  emptyWorkPlanDraft,
  emptyWorkPlanMeta,
  normalizeWorkPlanMetaForStore,
  workPlanMatchesSearch,
  workPlanReferenceId,
} from "../../src/modules/work-plans/work-plan";

const ID = "a1b2c3d4e5f60718293a4b5c6";
// 2026-12-22T17:30Z is already Dec 23 in the Philippines.
const CREATED = "2026-12-22T17:30:00.000Z";

describe("workPlanReferenceId", () => {
  it("prefixes Trip Tickets with TT and uses the PH creation day", () => {
    const meta = emptyWorkPlanMeta({ layoutMode: "simple" });
    expect(workPlanReferenceId({ id: ID, createdAt: CREATED, workPlanMeta: meta })).toBe(
      "TT-20261223-4B5C6",
    );
  });

  it("prefixes full Work Plans with WP", () => {
    const meta = emptyWorkPlanMeta({ layoutMode: "full" });
    expect(workPlanReferenceId({ id: ID, createdAt: CREATED, workPlanMeta: meta })).toBe(
      "WP-20261223-4B5C6",
    );
  });

  it("omits the date when it is missing", () => {
    expect(workPlanReferenceId({ id: ID, createdAt: null, workPlanMeta: null })).toBe("WP-4B5C6");
  });
});

describe("workPlanMatchesSearch", () => {
  const order = {
    id: ID,
    createdAt: CREATED,
    status: "SUBMITTED",
    orderRequest: "Site inspection",
    workPlanMeta: emptyWorkPlanMeta({
      layoutMode: "simple",
      purposeObjective: "Site inspection",
      requestingParty: "Engineering",
      personnel: [{ name: "Dela Cruz, Juan" } as never],
      venues: [{ label: "Makati Warehouse" } as never],
    }),
  };

  it("matches by reference ID, partial and case-insensitive", () => {
    expect(workPlanMatchesSearch(order, "tt-20261223-4b5c6")).toBe(true);
    expect(workPlanMatchesSearch(order, "4B5C6")).toBe(true);
  });

  it("matches every term across title, team, people and places", () => {
    expect(workPlanMatchesSearch(order, "engineering juan")).toBe(true);
    expect(workPlanMatchesSearch(order, "makati trip ticket")).toBe(true);
    expect(workPlanMatchesSearch(order, "makati payroll")).toBe(false);
  });

  it("treats a blank query as a match", () => {
    expect(workPlanMatchesSearch(order, "   ")).toBe(true);
  });
});

describe("Trip Ticket gate pass", () => {
  it("always includes the gate pass on Trip Ticket submit", () => {
    const draft = emptyWorkPlanDraft({
      layoutMode: "simple",
      workPlan: emptyWorkPlanMeta({ layoutMode: "simple", gatePassIncluded: false }),
    });
    const prepared = applyWorkPlanSimpleSubmitDefaults(draft);
    expect(prepared.workPlan.gatePassIncluded).toBe(true);
    expect(prepared.workPlan.includesTravel).toBe(true);
  });

  it("forces the gate pass on stored Trip Tickets but leaves Work Plans to the HQ choice", () => {
    const trip = normalizeWorkPlanMetaForStore(
      emptyWorkPlanMeta({ layoutMode: "simple", gatePassIncluded: false }),
    );
    expect(trip.gatePassIncluded).toBe(true);

    const notFromHq = normalizeWorkPlanMetaForStore(
      emptyWorkPlanMeta({ layoutMode: "full", gatePassIncluded: false }),
    );
    expect(notFromHq.gatePassIncluded).toBe(false);

    const fromHq = normalizeWorkPlanMetaForStore(
      emptyWorkPlanMeta({ layoutMode: "full", gatePassIncluded: true }),
    );
    expect(fromHq.gatePassIncluded).toBe(true);
  });
});
