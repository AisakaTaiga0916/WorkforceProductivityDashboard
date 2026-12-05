import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  permissionUpsert: vi.fn(),
  grantsDelete: vi.fn(),
  grantsCreate: vi.fn(),
}));

vi.mock("@/modules/platform/db/prisma", () => ({
  prismaPrimary: {
    $transaction: mocks.transaction,
  },
}));

import { replaceRoleGrants } from "@/modules/platform/rbac/iam-admin";

beforeEach(() => {
  vi.clearAllMocks();
  const tx = {
    permission: { upsert: mocks.permissionUpsert },
    rolePermission: {
      deleteMany: mocks.grantsDelete,
      createMany: mocks.grantsCreate,
    },
  };
  mocks.permissionUpsert.mockImplementation(async ({ where }: { where: { key: string } }) => ({
    id: `permission-${where.key}`,
  }));
  mocks.transaction.mockImplementation(async (work: (transaction: typeof tx) => unknown) => work(tx));
});

describe("replaceRoleGrants", () => {
  it("creates missing catalog permissions before saving their role grants", async () => {
    await replaceRoleGrants("admin-role", ["cases.read", "cases.manage"]);

    expect(mocks.permissionUpsert).toHaveBeenCalledTimes(2);
    expect(mocks.permissionUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key: "cases.manage" },
        create: expect.objectContaining({
          key: "cases.manage",
          resource: "cases",
          action: "manage",
        }),
      }),
    );
    expect(mocks.grantsDelete).toHaveBeenCalledWith({ where: { roleId: "admin-role" } });
    expect(mocks.grantsCreate).toHaveBeenCalledWith({
      data: [
        { roleId: "admin-role", permissionId: "permission-cases.read" },
        { roleId: "admin-role", permissionId: "permission-cases.manage" },
      ],
    });
  });
});
