import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  workers: vi.fn(),
  meta: {
    proceduralStep: "APPROVED_BY_2",
    notedByAgentId: "first",
    approvedByAgentId: "lead",
    approvedBy2AgentId: "lead",
    preparedByAgentId: null,
    completed: { NOTED_BY: "2026-12-11", APPROVED_BY: "2026-12-11" },
    executionAssignedAt: null,
    workerAgentIds: [],
  },
}));
vi.mock("@/modules/platform/db/prisma", () => ({
  prisma: {
    agent: {
      findUnique: vi.fn(async () => ({ id: "one", name: "One" })),
      findMany: mocks.workers,
    },
    ticket: { update: mocks.update },
  },
}));
vi.mock("@/modules/requests/ticket-request-type", () => ({
  loadTicketRequestType: vi.fn(async () => "JOB_ORDER"),
}));
vi.mock("@/modules/requests/job-order-approval-db", () => ({
  initJobOrderApprovalMetaIfNeeded: vi.fn(async () => mocks.meta),
  saveJobOrderApprovalMeta: vi.fn(),
}));
vi.mock("@/modules/requests/ticket-actions", () => ({
  logActivity: vi.fn(),
  touchFirstResponse: vi.fn(),
}));
vi.mock("@/lib/email", () => ({ sendResolutionEmail: vi.fn() }));
import {
  handleSetJobOrderExecutionAssignee,
  type JobOrderExecutionTicket,
} from "@/modules/requests/job-order-execution-service";
function save(overrides = {}) {
  return handleSetJobOrderExecutionAssignee({
    ticketId: "ticket",
    ticket: {
      id: "ticket",
      status: "IN_PROGRESS",
      assignedAgentId: "lead",
    } as JobOrderExecutionTicket,
    body: {
      executionAssigneeAgentId: "one",
      workerAgentIds: ["two", "three", "two"],
    },
    operatorAgentId: "lead",
    canStaffMutateTicket: true,
    roleIsAdmin: false,
    roleIsCompanyAdmin: false,
    ...overrides,
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.workers.mockResolvedValue([{ id: "two" }, { id: "three" }]);
  mocks.update.mockResolvedValue({ id: "ticket" });
});
it("saves all personnel atomically while confirmation is pending and preserves execution identity", async () => {
  await save();
  expect(mocks.update).toHaveBeenCalledTimes(1);
  expect(mocks.update.mock.calls[0][0].data).toMatchObject({
    assignedAgent: { connect: { id: "one" } },
    jobOrderApprovalMeta: {
      proceduralStep: "APPROVED_BY_2",
      pendingExecutionAssigneeAgentId: "one",
      workerAgentIds: ["two", "three"],
      executionAssignedAt: expect.any(String),
    },
  });
});
it("rejects unknown personnel without partially assigning the team", async () => {
  mocks.workers.mockResolvedValue([{ id: "two" }]);
  const result = await save();
  expect(result).toHaveProperty("status", 400);
  expect(mocks.update).not.toHaveBeenCalled();
});
it("rejects callers who are not the receiving lead or an admin", async () => {
  const result = await save({ operatorAgentId: "unrelated" });
  expect(result).toHaveProperty("status", 403);
  expect(mocks.update).not.toHaveBeenCalled();
});
