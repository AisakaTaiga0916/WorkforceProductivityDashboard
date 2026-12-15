import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  WORK_PLAN_TEAM_FOLDER_NONE_ID,
  groupWorkPlansByRequestingTeam,
} from "@/modules/work-plans/work-plan-team-folders";
import type { TravelOrderDto } from "@/modules/work-plans/travel-order";

function order(partial: {
  id: string;
  requestingParty?: string | null;
  requestingPartySectionId?: string | null;
}): TravelOrderDto {
  return {
    id: partial.id,
    kpiMaintenanceId: `kpi-${partial.id}`,
    orderRequest: "Test",
    status: "SUBMITTED",
    approvedByAgentId: null,
    approvedByAgent: null,
    approvedByAgentIds: [],
    approvedByAgents: [],
    approvalLevels: [],
    confirmationByAgentId: null,
    confirmationByAgent: null,
    workPlanMeta: {
      requestingParty: partial.requestingParty ?? "",
      requestingPartySectionId: partial.requestingPartySectionId ?? null,
    } as TravelOrderDto["workPlanMeta"],
  } as TravelOrderDto;
}

describe("groupWorkPlansByRequestingTeam", () => {
  it("groups by requesting party section id and sorts by name", () => {
    const folders = groupWorkPlansByRequestingTeam([
      order({
        id: "1",
        requestingParty: "Zebra Team",
        requestingPartySectionId: "sec-z",
      }),
      order({
        id: "2",
        requestingParty: "Alpha Team",
        requestingPartySectionId: "sec-a",
      }),
      order({
        id: "3",
        requestingParty: "Alpha Team",
        requestingPartySectionId: "sec-a",
      }),
    ]);
    assert.equal(folders.length, 2);
    assert.equal(folders[0]?.name, "Alpha Team");
    assert.equal(folders[0]?.orders.length, 2);
    assert.equal(folders[1]?.name, "Zebra Team");
  });

  it("buckets missing requesting party last", () => {
    const folders = groupWorkPlansByRequestingTeam([
      order({ id: "lonely" }),
      order({
        id: "named",
        requestingParty: "Ops",
        requestingPartySectionId: "sec-ops",
      }),
    ]);
    assert.equal(folders[0]?.name, "Ops");
    assert.equal(folders[1]?.id, WORK_PLAN_TEAM_FOLDER_NONE_ID);
    assert.equal(folders[1]?.name, "No requesting party");
  });
});
