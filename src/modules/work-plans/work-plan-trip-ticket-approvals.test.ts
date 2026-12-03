import { describe, expect, it } from "vitest";
import {
  filterRocelynFromWorkPlanSeats,
  isRocelynWorkPlanApprover,
  ROCELYN_MERGED_SOURCE_USER_ID,
} from "@/modules/work-plans/work-plan-trip-ticket-approvals";

describe("work-plan-trip-ticket-approvals", () => {
  it("matches Rocelyn by name or known merged id", () => {
    expect(
      isRocelynWorkPlanApprover({
        agentName: "Cortez, Rocelyn Gantilis",
      }),
    ).toBe(true);
    expect(
      isRocelynWorkPlanApprover({
        mergedSourceUserId: ROCELYN_MERGED_SOURCE_USER_ID,
        agentName: "Someone Else",
      }),
    ).toBe(true);
    expect(
      isRocelynWorkPlanApprover({
        agentName: "Sherryl",
        mergedSourceUserId: "999",
      }),
    ).toBe(false);
  });

  it("drops Rocelyn seats and renumbers sequence levels (Audit + after-reports-to)", () => {
    const seats = [
      {
        sequenceLevel: 1,
        agentId: "a1",
        agentName: "Lead",
        mergedSourceUserId: "1",
      },
      {
        sequenceLevel: 2,
        agentId: "a2",
        agentName: "Sherryl",
        mergedSourceUserId: "2",
      },
      {
        sequenceLevel: 3,
        agentId: "a3",
        agentName: "Rocelyn Cortez",
        mergedSourceUserId: ROCELYN_MERGED_SOURCE_USER_ID,
      },
      {
        sequenceLevel: 4,
        agentId: "a4",
        agentName: "HR Head",
        mergedSourceUserId: "4",
      },
    ];
    const filtered = filterRocelynFromWorkPlanSeats(seats);
    expect(filtered.map((s) => s.agentId)).toEqual(["a1", "a2", "a4"]);
    expect(filtered.map((s) => s.sequenceLevel)).toEqual([1, 2, 3]);
  });
});
