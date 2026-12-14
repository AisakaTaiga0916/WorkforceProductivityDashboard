import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

const findFirstMock = vi.fn();
const findTravelOrderByIdMock = vi.fn();
const resolveListScopeWhereMock = vi.fn();

vi.mock("@/modules/platform/db/prisma", () => ({
  prisma: {
    travelOrder: {
      findFirst: (...args: unknown[]) => findFirstMock(...args),
    },
  },
}));

vi.mock("@/modules/platform/scope/list-scope", () => ({
  resolveListScopeWhere: (...args: unknown[]) =>
    resolveListScopeWhereMock(...args),
}));

vi.mock("@/modules/work-plans/travel-order-db", () => ({
  findTravelOrderById: (...args: unknown[]) => findTravelOrderByIdMock(...args),
}));

import {
  findTravelOrderVisibleToSession,
  isTravelOrderIdVisibleToSession,
} from "@/modules/work-plans/work-plan-record-access";

function session(): Session {
  return {
    user: {
      id: "u1",
      email: "me@ex.com",
      name: "Me",
      role: "Personnel",
    },
    expires: "2099-01-01T00:00:00.000Z",
  } as Session;
}

describe("work-plan-record-access", () => {
  beforeEach(() => {
    findFirstMock.mockReset();
    findTravelOrderByIdMock.mockReset();
    resolveListScopeWhereMock.mockReset();
    resolveListScopeWhereMock.mockResolvedValue({
      companyTeamId: { in: ["co-a"] },
    });
  });

  it("returns false when the id is outside list scope", async () => {
    findFirstMock.mockResolvedValue(null);
    await expect(
      isTravelOrderIdVisibleToSession(session(), "foreign-plan"),
    ).resolves.toBe(false);
    expect(findFirstMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            { id: "foreign-plan" },
            { companyTeamId: { in: ["co-a"] } },
          ]),
        }),
      }),
    );
  });

  it("loads the hydrated order only when visible", async () => {
    findFirstMock.mockResolvedValue({ id: "plan-1" });
    findTravelOrderByIdMock.mockResolvedValue({
      id: "plan-1",
      kpiMaintenanceId: "kpi-1",
    });
    const order = await findTravelOrderVisibleToSession(session(), "plan-1", {
      kpiMaintenanceId: "kpi-1",
    });
    expect(order?.id).toBe("plan-1");
  });

  it("returns null when kpi id does not match", async () => {
    findFirstMock.mockResolvedValue({ id: "plan-1" });
    findTravelOrderByIdMock.mockResolvedValue({
      id: "plan-1",
      kpiMaintenanceId: "other-kpi",
    });
    await expect(
      findTravelOrderVisibleToSession(session(), "plan-1", {
        kpiMaintenanceId: "kpi-1",
      }),
    ).resolves.toBeNull();
  });
});
