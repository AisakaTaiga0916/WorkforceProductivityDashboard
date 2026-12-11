import { beforeEach, expect, it, vi } from "vitest";
import { defaultJobOrderApprovalMeta } from "@/modules/requests/job-order-approval";
const mocks = vi.hoisted(() => ({ rows: vi.fn(), visible: vi.fn() }));
vi.mock("@/modules/platform/db/prisma", () => ({ prisma: {
  agent: { findUnique: vi.fn(async () => ({ email: "worker@example.com" })), findMany: vi.fn(async () => [{ id: "worker" }, { id: "duplicate" }]) },
  ticket: { findMany: mocks.rows }, $queryRaw: mocks.visible,
} }));
import { jobOrderPersonalAssignmentWhere, loadJobOrderOutputActionsForAgent } from "@/modules/requests/job-order-workers-server";
const meta = { ...defaultJobOrderApprovalMeta(), proceduralStep: "APPROVED_BY_2", completed: { NOTED_BY: "2026-12-11", APPROVED_BY: "2026-12-11" }, pendingExecutionAssigneeAgentId: "primary", executionAssignedAt: "2026-12-11", workerAgentIds: ["duplicate"] };
beforeEach(() => { vi.clearAllMocks(); mocks.visible.mockResolvedValue([{ id: "job" }]); mocks.rows.mockResolvedValue([{ id: "job", title: "Job", ticketNumber: "REQ-1", updatedAt: new Date(), assignedAgentId: "primary", jobOrderApprovalMeta: meta, intakeScreenshotMeta: [] }]); });
it("includes team assignments and duplicate email identities in Assigned to me", async () => {
  expect(await jobOrderPersonalAssignmentWhere("worker")).toEqual({ OR: [{ assignedAgentId: { in: ["worker", "duplicate"] } }, { id: { in: ["job"] } }] });
});
it("adds pending Job Output for an additional execution member without approval permission", async () => {
  expect((await loadJobOrderOutputActionsForAgent("worker")).map(row => row.id)).toEqual(["job"]);
});
it("removes output actions after output submission", async () => {
  const row = (await mocks.rows())[0];
  mocks.rows.mockResolvedValue([{ ...row, intakeScreenshotMeta: [{ storedFileName: "output.pdf", originalName: "output.pdf", mimeType: "application/pdf", size: 100, section: "job_output" }] }]);
  expect(await loadJobOrderOutputActionsForAgent("worker")).toEqual([]);
});
it("does not offer upload work to an approver outside the execution team", async () => {
  const row = (await mocks.rows())[0];
  mocks.rows.mockResolvedValue([{ ...row, jobOrderApprovalMeta: { ...meta, workerAgentIds: [], approvedBy2AgentId: "worker" } }]);
  expect(await loadJobOrderOutputActionsForAgent("worker")).toEqual([]);
});
it("does not offer upload work for completed or unassigned execution teams", async () => {
  const row = (await mocks.rows())[0];
  for (const updated of [{ ...meta, proceduralStep: "DONE" }, { ...meta, executionAssignedAt: null }]) {
    mocks.rows.mockResolvedValue([{ ...row, jobOrderApprovalMeta: updated }]);
    expect(await loadJobOrderOutputActionsForAgent("worker")).toEqual([]);
  }
});
it("returns no personal work without a linked agent", async () => {
  expect(await jobOrderPersonalAssignmentWhere(null)).toEqual({ id: "__none__" });
  expect(await loadJobOrderOutputActionsForAgent(null)).toEqual([]);
  expect(mocks.rows).not.toHaveBeenCalled();
});
