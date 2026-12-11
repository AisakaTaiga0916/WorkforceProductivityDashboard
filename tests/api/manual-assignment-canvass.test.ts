import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  meta: {
    proceduralStep: "APPROVED_BY_2",
    completed: { APPROVED_BY_1: "2026-12-11T00:00:00Z" } as Record<string, string>,
    approvedBy: [{ level: 1, agentId: "lead" }, { level: 2, agentId: "approver" }],
    approvedByAgentId: "lead",
    canvassedByAgentId: null as string | null,
    canvassedAt: null as string | null,
  },
  update: vi.fn(),
  sectionScope: { sectionIds: ["purchasing"], agentIds: ["buyer"] },
}));

vi.mock("@/lib/access", () => ({ requireSession: vi.fn(async () => ({ user: { id: "manager", role: "Admin", email: "manager@example.com" } })) }));
vi.mock("@/modules/platform/auth", () => ({ isElevatedUserRole: (role: string) => role === "SuperAdmin" }));
vi.mock("@/modules/platform/rbac/permissions", () => ({ permissionDenied: vi.fn(async () => null) }));
vi.mock("@/modules/platform/db/prisma", () => ({ prisma: {
  ticket: {
    findUnique: vi.fn(async () => ({ id: "request", assignedAgentId: null, status: "IN_PROGRESS", orgChartSectionId: "purchasing", teamId: "requestor-company" })),
    update: mocks.update,
  },
  agent: { findUnique: vi.fn(async () => ({ id: "buyer", name: "Buyer", email: "buyer@example.com", teamId: "different-home-company" })) },
  portalAccount: { findFirst: vi.fn(async () => ({ role: "Personnel" })) },
  $queryRaw: vi.fn(async () => [{ request_type: "ITEM_REQUISITION_SLIP" }]),
} }));
vi.mock("@/modules/requests/item-requisition-approval-db", () => ({ initItemRequisitionApprovalMetaIfNeeded: vi.fn(async () => mocks.meta) }));
vi.mock("@/modules/requests/ticket-actions", () => ({ logActivity: vi.fn(async () => undefined), touchFirstResponse: vi.fn(async () => undefined) }));
vi.mock("@/modules/platform/scope/company-access", () => ({ resolveViewerCompanyId: vi.fn(async () => "receiving-company") }));
vi.mock("@/modules/platform/scope/staff-company-scope", () => ({ resolveAgentCompanyIds: vi.fn(async () => []), resolveStaffCompanyTeamId: vi.fn(async () => null) }));
vi.mock("@/modules/platform/scope/org-chart-section-scope", () => ({
  resolveViewerRequestSectionScope: vi.fn(async () => mocks.sectionScope),
  roleUsesCompanyDepartmentTaskAssignScope: () => true,
}));

import { POST } from "@/app/api/admin/manual-assignment/route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.meta.completed = { APPROVED_BY_1: "2026-12-11T00:00:00Z" };
  mocks.meta.canvassedAt = null;
  mocks.meta.canvassedByAgentId = null;
  mocks.sectionScope.sectionIds = ["purchasing"];
  mocks.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...data, id: "request", assignedAgent: { name: "Buyer" } }));
});

function assign() {
  return POST(new Request("http://localhost/api/admin/manual-assignment", { method: "POST", body: JSON.stringify({ ticketId: "request", agentId: "buyer" }), headers: { "Content-Type": "application/json" } }));
}

describe("assigning IRS canvass work", () => {
  it("allows a receiving-team Admin to assign a team member on a cross-company request", async () => {
    const result = await assign();
    expect(result.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0][0].data).toMatchObject({ assignedAgentId: "buyer", itemRequisitionApprovalMeta: { canvassedByAgentId: "buyer", proceduralStep: "APPROVED_BY_2" } });
    expect(mocks.update.mock.calls[0][0].data.itemRequisitionApprovalMeta.approvedBy[1].agentId).toBe("approver");
  });

  it("updates the existing canvasser on reassignment instead of keeping a stale identity", async () => {
    mocks.meta.canvassedByAgentId = "previous-buyer";
    expect((await assign()).status).toBe(200);
    expect(mocks.update.mock.calls[0][0].data.itemRequisitionApprovalMeta.canvassedByAgentId).toBe("buyer");
  });

  it("rejects assignment before the first approval without writing an assignee", async () => {
    mocks.meta.completed = {};
    expect((await assign()).status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("rejects assignment after canvass has finished", async () => {
    mocks.meta.canvassedAt = "2026-12-11T01:00:00Z";
    expect((await assign()).status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("rejects an unrelated team even if a company happens to match", async () => {
    mocks.sectionScope.sectionIds = ["other-team"];
    expect((await assign()).status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
