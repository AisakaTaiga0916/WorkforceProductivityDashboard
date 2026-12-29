import { describe, expect, it } from "vitest";
import {
  MAX_TRAVEL_ORDER_LOCATIONS,
  travelOrderAddLocationDecision,
} from "@/modules/work-plans/travel-order";
import {
  appendWorkPlanRunningVenue,
  emptyWorkPlanMeta,
  emptyWorkPlanTravelBlock,
} from "@/modules/work-plans/work-plan";

const runningTrip = {
  status: "APPROVED",
  kpiSubmittedAt: null,
  operatorAgentId: "worker",
  travelerAgentIds: ["creator", "worker"],
  createdByAgentId: "creator",
  workPlan: true,
  locationCount: 2,
};

describe("adding a location while a trip is running", () => {
  it("lets listed personnel add a stop on a running work plan", () => {
    expect(travelOrderAddLocationDecision(runningTrip)).toEqual({ ok: true });
  });

  it("blocks people who are not on the work plan", () => {
    expect(
      travelOrderAddLocationDecision({
        ...runningTrip,
        operatorAgentId: "viewer",
        canAssignWork: true,
      }),
    ).toEqual({
      ok: false,
      error: "Only personnel involved in this trip can add a location.",
    });
  });

  it("blocks adds before approval, after confirmation, and after KPI submit", () => {
    expect(
      travelOrderAddLocationDecision({ ...runningTrip, status: "SUBMITTED" }).ok,
    ).toBe(false);
    expect(
      travelOrderAddLocationDecision({ ...runningTrip, status: "CONFIRMED" }),
    ).toEqual({
      ok: false,
      error: "Locations cannot be added after this trip is confirmed.",
    });
    expect(
      travelOrderAddLocationDecision({
        ...runningTrip,
        kpiSubmittedAt: "2026-12-29T01:00:00.000Z",
      }).ok,
    ).toBe(false);
  });

  it("still lets an assigner add a stop on a legacy travel order", () => {
    expect(
      travelOrderAddLocationDecision({
        ...runningTrip,
        workPlan: false,
        operatorAgentId: "admin",
        travelerAgentIds: ["traveler"],
        canAssignWork: true,
      }),
    ).toEqual({ ok: true });
  });

  it("stops at the location limit", () => {
    expect(
      travelOrderAddLocationDecision({
        ...runningTrip,
        locationCount: MAX_TRAVEL_ORDER_LOCATIONS,
      }).ok,
    ).toBe(false);
  });

  it("appends the new stop to the work plan venue list", () => {
    const meta = emptyWorkPlanMeta({
      venues: [{ label: "Client site", startAt: "2026-12-29", endAt: "" }],
      venueLocation: "Client site",
      travel: {
        ...emptyWorkPlanTravelBlock(),
        locations: [{ label: "Client site" }],
      },
    });
    const next = appendWorkPlanRunningVenue(meta, "  Warehouse  ");
    expect(next.venues.map((venue) => venue.label)).toEqual([
      "Client site",
      "Warehouse",
    ]);
    expect(next.venues[0]?.startAt).toBe("2026-12-29");
    expect(next.venueLocation).toBe("Client site\nWarehouse");
    expect(next.travel?.locations.map((location) => location.label)).toEqual([
      "Client site",
      "Warehouse",
    ]);
  });
});
