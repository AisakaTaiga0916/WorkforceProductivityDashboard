import { GET, PATCH } from "@/app/api/me/list-scope/route";
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  signedIn: true,
  role: true,
  allowed: ["team"],
  update: vi.fn(),
}));
vi.mock("@/lib/access", () => ({
  requireSession: async () =>
    mocks.signedIn
      ? { user: { id: "account", role: "Admin", email: "me@example.com" } }
      : null,
}));
vi.mock("@/modules/platform/scope/list-scope-settings", () => ({
  resolveListScopeSettings: async () => ({
    role: mocks.role ? { id: "custom-employee" } : null,
    accountId: "account",
    allowedListScopes: mocks.allowed,
    preferredListScope: "team",
  }),
}));
vi.mock("@/modules/platform/scope/company-access", () => ({
  getCompanyAccess: async () => ({
    currentCompanyId: "company-a",
    companies: [{ id: "company-a", name: "Company A" }],
  }),
}));
vi.mock("@/modules/platform/db/prisma", () => ({
  prisma: { portalAccount: { update: mocks.update } },
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.signedIn = true;
  mocks.role = true;
  mocks.allowed = ["team"];
});
const set = (value: unknown) =>
  PATCH(
    new Request("http://localhost/api/me/list-scope", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preferredListScope: value }),
    }),
  );
it("denies company preference even with a legacy Admin session label", async () => {
  expect((await set("company")).status).toBe(403);
  expect(mocks.update).not.toHaveBeenCalled();
});
it("denies involved when the role no longer allows it", async () => {
  expect((await set("involved")).status).toBe(403);
  expect(mocks.update).not.toHaveBeenCalled();
});
it("persists an allowed preference only for the current portal account", async () => {
  expect((await set("team")).status).toBe(200);
  expect(mocks.update).toHaveBeenCalledWith({
    where: { id: "account" },
    data: { preferredListScope: "team" },
  });
});
it("lets an allowed Admin choose company", async () => {
  mocks.allowed = ["team", "company"];
  expect((await set("company")).status).toBe(200);
});
it("rejects unknown values and an inactive role", async () => {
  expect((await set("global")).status).toBe(403);
  mocks.role = false;
  expect((await set("team")).status).toBe(403);
  expect(mocks.update).not.toHaveBeenCalled();
});
it("rejects anonymous access", async () => {
  mocks.signedIn = false;
  expect((await set("team")).status).toBe(401);
  expect((await GET()).status).toBe(401);
});
it("returns only role-allowed choices and current company context", async () => {
  const data = await (await GET()).json();
  expect(data.allowedListScopes).toEqual(["team"]);
  expect(data.companyName).toBe("Company A");
  expect(data).not.toHaveProperty("accountId");
});
