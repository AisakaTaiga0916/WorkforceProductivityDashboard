import { describe, expect, it } from "vitest";
import {
  buildTeamApprovalSeatsBeforeParents,
  buildWorkPlanOrgSequenceSeats,
  isAuditTeamName,
  isHumanResourceTeamName,
} from "./work-plan-section-approval-seats";

const person = (
  id: string,
  agentId: string,
  opts?: { layer?: number; merged?: string; nodeId?: string | null },
) => ({
  nodeId: opts?.nodeId === undefined ? id : opts.nodeId,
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

describe("buildWorkPlanOrgSequenceSeats", () => {
  it("sequences Lead → reports-to → leader parent → HR Head", () => {
    const seats = buildWorkPlanOrgSequenceSeats(
      {
        teamChain: [{ oics: [], lead: person("ritchelle", "a-lead") }],
        reportsTo: person("sherryl", "a-reports", { nodeId: null, merged: "1852" }),
        afterReportsTo: [
          person("rocelyn", "a-rocelyn", { nodeId: null, merged: "1842" }),
        ],
        terminal: person("manilyn", "a-hr"),
      },
      "a-awic-staff",
    );
    expect(seats.map((s) => s.agentId)).toEqual([
      "a-lead",
      "a-reports",
      "a-rocelyn",
      "a-hr",
    ]);
  });

  it("uses Rocelyn as terminal for Audit Team style chains", () => {
    const seats = buildWorkPlanOrgSequenceSeats(
      {
        teamChain: [
          {
            oics: [person("ailyn", "a-oic")],
            lead: person("juan", "a-lead"),
          },
        ],
        reportsTo: person("manuel", "a-reports"),
        terminal: person("rocelyn", "a-rocelyn"),
      },
      "a-auditor",
    );
    expect(seats.map((s) => s.agentId)).toEqual([
      "a-oic",
      "a-lead",
      "a-reports",
      "a-rocelyn",
    ]);
  });

  it("walks nested teams before reports-to and terminal", () => {
    const seats = buildWorkPlanOrgSequenceSeats(
      {
        teamChain: [
          { oics: [person("area-oic", "a-area")], lead: null },
          { oics: [person("main-oic", "a-main")], lead: null },
        ],
        reportsTo: person("engelbert", "a-reports"),
        terminal: person("hr", "a-hr"),
      },
      "a-staff",
    );
    expect(seats.map((s) => s.agentId)).toEqual([
      "a-area",
      "a-main",
      "a-reports",
      "a-hr",
    ]);
  });
});

describe("team name helpers", () => {
  it("detects Audit Team and Human Resource names", () => {
    expect(isAuditTeamName("AUDIT TEAM")).toBe(true);
    expect(isAuditTeamName("Audit Committee")).toBe(false);
    expect(isHumanResourceTeamName("HUMAN RESOURCE")).toBe(true);
    expect(isHumanResourceTeamName("Human Resources")).toBe(true);
    expect(isHumanResourceTeamName("HR TEAM")).toBe(true);
  });
});
