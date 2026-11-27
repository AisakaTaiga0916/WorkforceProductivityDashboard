import { describe, expect, it, vi } from "vitest";

vi.mock("@/modules/platform/db/prisma", () => ({ prisma: {} }));

const { parseReportsToUserId, personParentProblem, teamParentConflict } = await import(
  "@/modules/hierarchy/org-chart-reports-to"
);

describe("personParentProblem", () => {
  const links = [
    { mergedSourceUserId: "gm", parentMergedSourceUserId: "coo" },
    { mergedSourceUserId: "coo", parentMergedSourceUserId: "ceo" },
  ];

  it("allows a new link up the chain", () => {
    expect(personParentProblem(links, "ops-head", "gm")).toBeNull();
    expect(personParentProblem(links, "gm", "ceo")).toBeNull();
  });

  it("rejects reporting to yourself", () => {
    expect(personParentProblem(links, "gm", "gm")).toMatch(/themselves/);
  });

  it("rejects a loop through the chain", () => {
    expect(personParentProblem(links, "ceo", "gm")).toMatch(/loop/);
  });
});

describe("teamParentConflict", () => {
  it("rejects a parent team and a reports-to person together", () => {
    expect(teamParentConflict({ parentId: "team-1", reportsToUserId: "42" })).toMatch(/not both/);
  });

  it("allows either one, or neither", () => {
    expect(teamParentConflict({ parentId: "team-1" })).toBeNull();
    expect(teamParentConflict({ reportsToUserId: "42" })).toBeNull();
    expect(teamParentConflict({ parentId: null, reportsToUserId: "" })).toBeNull();
  });
});

describe("parseReportsToUserId", () => {
  it("keeps numeric merged ids and clears empty values", () => {
    expect(parseReportsToUserId(" 1234 ")).toBe("1234");
    expect(parseReportsToUserId(null)).toBeNull();
    expect(parseReportsToUserId("")).toBeNull();
  });

  it("rejects ids that are not merged user ids", () => {
    expect(parseReportsToUserId("abc")).toBeNull();
  });
});
