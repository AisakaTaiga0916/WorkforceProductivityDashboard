import { describe, expect, it } from "vitest";
import {
  canAccessTeam,
  decodeTeamContextCookie,
  encodeTeamContextCookie,
  pickCurrentTeamId,
  type AccessibleTeam,
} from "./team-access-core";

const OPS: AccessibleTeam = {
  id: "ops",
  name: "Operations",
  companyId: "co-a",
  companyName: "AGC",
  reason: "head",
};
const FIN: AccessibleTeam = {
  id: "fin",
  name: "Finance",
  companyId: "co-a",
  companyName: "AGC",
  reason: "parent",
};

describe("canAccessTeam", () => {
  it("allows only listed teams", () => {
    expect(canAccessTeam({ teams: [OPS, FIN] }, "ops")).toBe(true);
    expect(canAccessTeam({ teams: [OPS, FIN] }, "other")).toBe(false);
    expect(canAccessTeam({ teams: [OPS] }, null)).toBe(false);
  });
});

describe("team context cookie", () => {
  it("round-trips account + team, and 'all'", () => {
    expect(decodeTeamContextCookie(encodeTeamContextCookie("u1", "ops"))).toEqual({
      portalAccountId: "u1",
      teamId: "ops",
    });
    expect(decodeTeamContextCookie(encodeTeamContextCookie("u1", null))).toEqual({
      portalAccountId: "u1",
      teamId: null,
    });
  });
});

describe("pickCurrentTeamId", () => {
  const base = { portalAccountId: "u1", teams: [OPS, FIN] };

  it("defaults to all teams (null) with no cookie", () => {
    expect(pickCurrentTeamId({ ...base, cookieValue: undefined })).toBeNull();
  });

  it("remembers a focused team", () => {
    expect(pickCurrentTeamId({ ...base, cookieValue: "u1:fin" })).toBe("fin");
  });

  it("falls back to all teams when remembered team is gone", () => {
    expect(pickCurrentTeamId({ ...base, cookieValue: "u1:gone" })).toBeNull();
  });

  it("ignores another account's cookie", () => {
    expect(pickCurrentTeamId({ ...base, cookieValue: "u2:ops" })).toBeNull();
  });
});
