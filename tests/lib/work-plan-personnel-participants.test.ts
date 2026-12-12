import { describe, expect, it } from "vitest";
import { collectWorkPlanParticipantAgentIds } from "@/modules/work-plans/work-plan-participants";
import { isTravelOrderTraveler } from "@/modules/work-plans/travel-order";
describe("work plan listed personnel visibility", () => {
  it("includes every saved personnel identity across teams without requiring approval seats", () => {
    const ids = collectWorkPlanParticipantAgentIds(
      {
        requestingPartySectionId: "requester-team",
        personInChargeAgentId: "pic",
        personnel: [{ agentId: "team-a-worker" }, { agentId: "team-b-worker" }],
      },
      "creator",
    );
    expect(ids).toEqual(["creator", "pic", "team-a-worker", "team-b-worker"]);
    expect(
      isTravelOrderTraveler("team-b-worker", { travelerAgentIds: ids }),
    ).toBe(true);
    expect(isTravelOrderTraveler("unlisted", { travelerAgentIds: ids })).toBe(
      false,
    );
  });
  it("repairs old traveler lists in memory and preserves already assigned people", () => {
    expect(
      collectWorkPlanParticipantAgentIds(
        { personnel: [{ agentId: "listed" }] },
        "creator",
        ["creator", "existing"],
      ),
    ).toEqual(["creator", "existing", "listed"]);
  });
  it("ignores free-typed names, missing identities, blanks and duplicates", () => {
    expect(
      collectWorkPlanParticipantAgentIds({
        personnel: [
          { name: "Somebody" },
          { agentId: null },
          { agentId: " person " },
          { agentId: "person" },
          { agentId: 123 },
        ],
      }),
    ).toEqual(["person"]);
  });
  it("preserves normal legacy travel orders without work plan metadata", () => {
    expect(
      collectWorkPlanParticipantAgentIds(null, "creator", ["traveler"]),
    ).toEqual(["traveler", "creator"]);
  });
});
