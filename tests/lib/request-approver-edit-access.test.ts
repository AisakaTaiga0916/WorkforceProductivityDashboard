import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

vi.mock("@/modules/platform/rbac/permissions", () => ({
  hasPermission: vi.fn(),
  permissionSubjectFromSession: (session: Session) => ({
    userId: session.user?.id ?? null,
    email: session.user?.email ?? null,
  }),
}));

import {
  canSetRequestApprovalAssignees,
  forbiddenUnlessCanSetRequestApprovalAssignees,
} from "@/modules/requests/request-approver-edit-access";
import { hasPermission } from "@/modules/platform/rbac/permissions";

const hasPermissionMock = vi.mocked(hasPermission);

function session(role: string, id = "u1"): Session {
  return {
    user: {
      id,
      email: `${role.toLowerCase()}@ex.com`,
      name: role,
      role,
    },
    expires: "2099-01-01T00:00:00.000Z",
  } as Session;
}

describe("canSetRequestApprovalAssignees", () => {
  beforeEach(() => {
    hasPermissionMock.mockReset();
    hasPermissionMock.mockResolvedValue(false);
  });

  it("denies when the ticket is outside mutate scope", async () => {
    await expect(
      canSetRequestApprovalAssignees({
        session: session("Personnel"),
        canStaffMutateTicket: false,
        isAssignedOperator: true,
        roleIsAdmin: false,
        roleIsCompanyAdmin: false,
      }),
    ).resolves.toBe(false);
  });

  it("allows the board assignee on an in-scope ticket", async () => {
    await expect(
      canSetRequestApprovalAssignees({
        session: session("Personnel"),
        canStaffMutateTicket: true,
        isAssignedOperator: true,
        roleIsAdmin: false,
        roleIsCompanyAdmin: false,
      }),
    ).resolves.toBe(true);
  });

  it("allows Admin and company coordinators", async () => {
    await expect(
      canSetRequestApprovalAssignees({
        session: session("Admin"),
        canStaffMutateTicket: true,
        isAssignedOperator: false,
        roleIsAdmin: true,
        roleIsCompanyAdmin: false,
      }),
    ).resolves.toBe(true);

    await expect(
      canSetRequestApprovalAssignees({
        session: session("Personnel"),
        canStaffMutateTicket: true,
        isAssignedOperator: false,
        roleIsAdmin: false,
        roleIsCompanyAdmin: true,
      }),
    ).resolves.toBe(true);
  });

  it("denies section-scoped Personnel without requests.assign", async () => {
    hasPermissionMock.mockResolvedValue(false);
    await expect(
      canSetRequestApprovalAssignees({
        session: session("Personnel"),
        canStaffMutateTicket: true,
        isAssignedOperator: false,
        roleIsAdmin: false,
        roleIsCompanyAdmin: false,
      }),
    ).resolves.toBe(false);
  });

  it("allows staff with requests.assign on an in-scope ticket", async () => {
    hasPermissionMock.mockResolvedValue(true);
    await expect(
      canSetRequestApprovalAssignees({
        session: session("Personnel"),
        canStaffMutateTicket: true,
        isAssignedOperator: false,
        roleIsAdmin: false,
        roleIsCompanyAdmin: false,
      }),
    ).resolves.toBe(true);
    expect(hasPermissionMock).toHaveBeenCalledWith(
      expect.objectContaining({ email: "personnel@ex.com" }),
      "requests.assign",
    );
  });
});

describe("forbiddenUnlessCanSetRequestApprovalAssignees", () => {
  beforeEach(() => {
    hasPermissionMock.mockReset();
    hasPermissionMock.mockResolvedValue(false);
  });

  it("returns 403 without granting access", async () => {
    const res = await forbiddenUnlessCanSetRequestApprovalAssignees({
      session: session("Personnel"),
      canStaffMutateTicket: false,
      isAssignedOperator: false,
      roleIsAdmin: false,
      roleIsCompanyAdmin: false,
    });
    expect(res).not.toBeNull();
    expect(res!.status).toBe(403);
    const body = await res!.json();
    expect(body.code).toBe("APPROVER_EDIT_DENIED");
  });

  it("returns null when authorized", async () => {
    const res = await forbiddenUnlessCanSetRequestApprovalAssignees({
      session: session("Admin"),
      canStaffMutateTicket: true,
      isAssignedOperator: false,
      roleIsAdmin: true,
      roleIsCompanyAdmin: false,
    });
    expect(res).toBeNull();
  });
});
