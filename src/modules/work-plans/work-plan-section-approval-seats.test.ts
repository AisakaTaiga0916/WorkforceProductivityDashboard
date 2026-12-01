import { describe, expect, it } from "vitest";
import { buildTeamApprovalSeatsBeforeParents } from "./work-plan-section-approval-seats";

const person = (
  id: string,
  agentId: string,
  opts?: { layer?: number; merged?: string },
) => ({
  nodeId: id,
  agentId,
  agentName: id,
  mergedSourceUserId: opts?.merged ?? `m-${id}`,
  orgChartLayer: opts?.layer ?? 2,
});

describe("buildTeamApprovalSeatsBeforeParents", () => {
  it("puts every OIC before Lead", () => {
    const seats = buildTeamApprovalSeatsBeforeParents(
      {
        oics: [person("oic1", "a-oic1"), person("oic2", "a-oic2")],
        lead: person("lead", "a-lead"),
      },
      "a-staff",
    );
    expect(seats.map((s) => s.agentId)).toEqual(["a-oic1", "a-oic2", "a-lead"]);
  });

  it("skips the requestor OIC so Lead comes first among remaining seats", () => {
    const seats = buildTeamApprovalSeatsBeforeParents(
      {
        oics: [person("oic1", "a-oic1"), person("oic2", "a-oic2")],
        lead: person("lead", "a-lead"),
      },
      "a-oic1",
    );
    expect(seats.map((s) => s.agentId)).toEqual(["a-oic2", "a-lead"]);
  });

  it("skips Lead when the requestor is Lead", () => {
    const seats = buildTeamApprovalSeatsBeforeParents(
      {
        oics: [person("oic1", "a-oic1")],
        lead: person("lead", "a-lead"),
      },
      "a-lead",
    );
    expect(seats.map((s) => s.agentId)).toEqual(["a-oic1"]);
  });

  it("dedupes when Lead is also listed as OIC", () => {
    const seats = buildTeamApprovalSeatsBeforeParents(
      {
        oics: [person("lead", "a-lead"), person("oic2", "a-oic2")],
        lead: person("lead", "a-lead"),
      },
      "a-staff",
    );
    expect(seats.map((s) => s.agentId)).toEqual(["a-lead", "a-oic2"]);
  });
});
