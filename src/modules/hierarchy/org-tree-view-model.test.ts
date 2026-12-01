import { describe, expect, it } from "vitest";
import {
  buildOrgTreeViewModel,
  defaultExpandedTeamIds,
  filterOrgTree,
  orgTreeAncestors,
} from "@/modules/hierarchy/org-tree-view-model";

const COMPANY = "co-a";

function fixture() {
  return buildOrgTreeViewModel({
    companyIds: [COMPANY],
    sections: [
      { id: "lead", name: "Leadership", parentId: null, companyTeamId: COMPANY, displayLeadNodeId: "n1", displayLeadName: "Ana" },
      { id: "ops", name: "Operations", parentId: "lead", companyTeamId: COMPANY },
      { id: "fin", name: "Finance", parentId: "lead", companyTeamId: COMPANY },
      { id: "field", name: "Field Crew", parentId: "ops", companyTeamId: COMPANY },
      { id: "sales", name: "Sales", parentId: null, companyTeamId: COMPANY },
      { id: "old", name: "Old Team", parentId: null, companyTeamId: COMPANY, isActive: false },
      { id: "other", name: "Other Co Team", parentId: null, companyTeamId: "co-b" },
      { id: "child-of-other", name: "Bridge", parentId: "other", companyTeamId: COMPANY },
    ],
    nodes: [
      { id: "n1", mergedSourceUserId: "u1", personName: "Ana", personRole: "CEO", sectionMemberships: [{ sectionId: "lead" }] },
      { id: "n2", mergedSourceUserId: "u2", personName: "Ben", personRole: "Ops", sectionMemberships: [{ sectionId: "ops" }] },
      { id: "n3", mergedSourceUserId: "u3", personName: "Cara", personRole: "Crew", sectionMemberships: [{ sectionId: "field" }, { sectionId: "fin" }] },
      { id: "n4", mergedSourceUserId: "u4", personName: "Dev", personRole: null, sectionMemberships: [] },
      { id: "n5", mergedSourceUserId: "u5", personName: "Eli", personRole: null, sectionMemberships: [{ sectionId: "other" }] },
    ],
    roster: [
      { mergedSourceUserId: "u1", name: "Ana", email: "ana@x", staffRole: "Admin", teamId: COMPANY, companyIds: [COMPANY] },
      { mergedSourceUserId: "u6", name: "Mai", email: "mai@x", staffRole: "Personnel", teamId: COMPANY, companyIds: [COMPANY] },
      { mergedSourceUserId: "u7", name: "Zed", email: "zed@x", staffRole: "Personnel", teamId: "co-b", companyIds: ["co-b"] },
    ],
    labels: [
      { id: "l1", companyId: COMPANY, title: "Executive", body: "Board-facing" },
      { id: "l2", companyId: "co-b", title: "Hidden", body: null },
    ],
  });
}

describe("buildOrgTreeViewModel", () => {
  it("nests teams under their parent and keeps several roots", () => {
    const model = fixture();
    expect(model.roots.map((team) => team.name)).toEqual(["Bridge", "Leadership", "Sales"]);
    const leadership = model.roots.find((team) => team.id === "lead")!;
    expect(leadership.children.map((team) => team.name)).toEqual(["Finance", "Operations"]);
    const ops = leadership.children.find((team) => team.id === "ops")!;
    expect(ops.children.map((team) => team.id)).toEqual(["field"]);
    expect(ops.children[0]!.depth).toBe(2);
  });

  it("drops archived teams and teams from other companies", () => {
    const model = fixture();
    const ids = [...orgTreeAncestors(model.roots).keys()];
    expect(ids).not.toContain("old");
    expect(ids).not.toContain("other");
    expect(model.teamCount).toBe(6);
  });

  it("treats a team whose parent is outside the company as a root", () => {
    expect(fixture().roots.some((team) => team.id === "child-of-other")).toBe(true);
  });

  it("marks the display lead and counts people once across the subtree", () => {
    const leadership = fixture().roots.find((team) => team.id === "lead")!;
    expect(leadership.leadName).toBe("Ana");
    expect(leadership.members[0]).toMatchObject({ name: "Ana", isLead: true });
    expect(leadership.totalPeople).toBe(3);
  });

  it("lists company people with no team as Unassigned, without a fake team", () => {
    const model = fixture();
    expect(model.unassigned.map((person) => person.name)).toEqual(["Dev", "Mai"]);
    expect([...orgTreeAncestors(model.roots).keys()]).not.toContain("unassigned");
  });

  it("keeps only labels for the company", () => {
    expect(fixture().labels.map((label) => label.title)).toEqual(["Executive"]);
  });
});

describe("teams that report to a person", () => {
  function withPersonParent(membershipCompanyIds: string[]) {
    return buildOrgTreeViewModel({
      companyIds: [COMPANY],
      sections: [
        { id: "ops", name: "Operations", parentId: null, companyTeamId: COMPANY, reportsToUserId: "gm" },
        { id: "fin", name: "Finance", parentId: null, companyTeamId: COMPANY, reportsToUserId: "gm" },
        { id: "crew", name: "Crew", parentId: "ops", companyTeamId: COMPANY },
      ],
      nodes: [
        { id: "n1", mergedSourceUserId: "u1", personName: "Ben", personRole: null, sectionMemberships: [{ sectionId: "crew" }] },
      ],
      roster: [
        {
          mergedSourceUserId: "gm",
          name: "Grace",
          email: "gm@x",
          staffRole: "General Manager",
          teamId: COMPANY,
          companyIds: [COMPANY],
          membershipCompanyIds,
        },
      ],
      labels: [],
    });
  }

  it("nests the teams under one person node for that company", () => {
    const model = withPersonParent([COMPANY, "co-b"]);
    expect(model.roots).toHaveLength(1);
    const gm = model.roots[0]!;
    expect(gm).toMatchObject({ kind: "person", id: "person:gm", name: "Grace", depth: 0 });
    expect(gm.children.map((team) => team.name)).toEqual(["Finance", "Operations"]);
    expect(gm.children[0]!.depth).toBe(1);
    expect(gm.totalPeople).toBe(2);
    expect(model.unassigned.map((person) => person.name)).not.toContain("Grace");
  });

  it("nests teams under a reports-to person even without membership in the designation company", () => {
    const model = withPersonParent(["co-b"]);
    expect(model.roots).toHaveLength(1);
    const gm = model.roots[0]!;
    expect(gm).toMatchObject({ kind: "person", id: "person:gm", name: "Grace" });
    expect(gm.children.map((team) => team.name)).toEqual(["Finance", "Operations"]);
  });

  it("finds a team through its reports-to person", () => {
    const result = filterOrgTree(withPersonParent([COMPANY]), "grace");
    expect(result.roots[0]!.children).toHaveLength(2);
    expect(result.expandIds.has("person:gm")).toBe(true);
  });
});

describe("person → person leader chain", () => {
  const member = (id: string, name: string, memberships = [COMPANY]) => ({
    mergedSourceUserId: id,
    name,
    email: `${id}@x`,
    staffRole: "",
    teamId: COMPANY,
    companyIds: [COMPANY],
    membershipCompanyIds: memberships,
  });

  function chain(extraLinks: Array<{ companyId: string; mergedSourceUserId: string; parentMergedSourceUserId: string }> = []) {
    return buildOrgTreeViewModel({
      companyIds: [COMPANY],
      sections: [
        { id: "ops", name: "Operations", parentId: null, companyTeamId: COMPANY, reportsToUserId: "gm" },
      ],
      nodes: [],
      roster: [member("ceo", "Cleo"), member("coo", "Omar"), member("gm", "Grace"), member("ho", "Hal", ["co-b"])],
      labels: [],
      personParents: [
        { companyId: COMPANY, mergedSourceUserId: "gm", parentMergedSourceUserId: "coo" },
        { companyId: COMPANY, mergedSourceUserId: "coo", parentMergedSourceUserId: "ceo" },
        ...extraLinks,
      ],
    });
  }

  it("nests people under people, with teams under the lowest person", () => {
    const model = chain();
    expect(model.roots).toHaveLength(1);
    const ceo = model.roots[0]!;
    expect(ceo).toMatchObject({ kind: "person", name: "Cleo", depth: 0 });
    const coo = ceo.children[0]!;
    expect(coo).toMatchObject({ kind: "person", name: "Omar", depth: 1 });
    const gm = coo.children[0]!;
    expect(gm).toMatchObject({ kind: "person", name: "Grace", depth: 2 });
    expect(gm.children.map((team) => team.name)).toEqual(["Operations"]);
    expect(ceo.totalPeople).toBe(3);
    expect(model.unassigned.map((p) => p.name)).not.toEqual(expect.arrayContaining(["Cleo", "Omar", "Grace"]));
  });

  it("ignores links tagged for a company outside the chart lens", () => {
    const model = chain([
      { companyId: "co-b", mergedSourceUserId: "gm", parentMergedSourceUserId: "ho" },
    ]);
    // Base chain still places Cleo at the top; the co-b-tagged link is ignored.
    expect(model.roots[0]!.name).toBe("Cleo");
    expect(model.roots.some((root) => root.name === "Hal")).toBe(false);
  });

  it("keeps a leader-chain link when the designation company is not a membership", () => {
    const model = chain([
      { companyId: COMPANY, mergedSourceUserId: "ceo", parentMergedSourceUserId: "ho" },
    ]);
    expect(model.roots[0]!).toMatchObject({ kind: "person", name: "Hal" });
    expect(model.roots[0]!.children[0]!).toMatchObject({ kind: "person", name: "Cleo" });
  });

  it("finds a team through a person higher up the chain", () => {
    const result = filterOrgTree(chain(), "omar");
    expect(result.roots[0]!.children[0]!.children[0]!.children[0]!.name).toBe("Operations");
    expect(result.expandIds.has("person:ceo")).toBe(true);
  });
});

describe("defaultExpandedTeamIds", () => {
  it("opens the first two levels only", () => {
    const expanded = defaultExpandedTeamIds(fixture().roots, 2);
    expect(expanded.has("lead")).toBe(true);
    expect(expanded.has("ops")).toBe(true);
    expect(expanded.has("field")).toBe(false);
  });
});

describe("filterOrgTree", () => {
  it("keeps the path to a person hit and opens it", () => {
    const result = filterOrgTree(fixture(), "cara");
    const leadership = result.roots.find((team) => team.id === "lead")!;
    expect(leadership.members).toHaveLength(0);
    expect(leadership.children.map((team) => team.id).sort()).toEqual(["fin", "ops"]);
    expect(result.expandIds.has("lead")).toBe(true);
    expect(result.expandIds.has("field")).toBe(true);
    expect(result.roots.some((team) => team.id === "sales")).toBe(false);
  });

  it("keeps a whole team when its name matches", () => {
    const result = filterOrgTree(fixture(), "operations");
    const ops = result.roots[0]!.children[0]!;
    expect(ops.id).toBe("ops");
    expect(ops.members.map((member) => member.name)).toEqual(["Ben"]);
    expect(ops.children.map((team) => team.id)).toEqual(["field"]);
  });

  it("searches Unassigned and labels too", () => {
    const result = filterOrgTree(fixture(), "exec");
    expect(result.labels.map((label) => label.title)).toEqual(["Executive"]);
    expect(filterOrgTree(fixture(), "mai").unassigned.map((person) => person.name)).toEqual(["Mai"]);
  });
});
