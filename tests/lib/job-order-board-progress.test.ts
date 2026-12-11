import { describe, expect, it } from "vitest";
import { defaultJobOrderApprovalMeta, jobOrderProceduralStatusLabel, type JobOrderApprovalMeta } from "@/modules/requests/job-order-approval";
import { jobOrderKpiCreditAgentIds } from "@/modules/requests/job-order-workers";
import { jobOrderApprovalUiSteps } from "@/modules/requests/job-order-ui";
const meta: JobOrderApprovalMeta = { ...defaultJobOrderApprovalMeta(), proceduralStep: "APPROVED_BY_2", completed: { NOTED_BY: "2026-12-11", APPROVED_BY: "2026-12-11" } };
describe("Job Order execution progress", () => {
  it("shows assignment before confirmation", () => {
    expect(jobOrderProceduralStatusLabel(meta.proceduralStep, meta, false)).toBe("TO ASSIGN PERSONNEL");
    const steps = jobOrderApprovalUiSteps({ meta, hasJobOutput: false, agentNameById: () => null });
    expect(steps.find(step => step.state === "current")?.label).toBe("ASSIGN PERSONNEL");
    expect(steps.at(-1)?.state).toBe("upcoming");
  });
  it("shows pending output after personnel are saved", () => {
    const assigned = { ...meta, executionAssignedAt: "2026-12-11", pendingExecutionAssigneeAgentId: "one" };
    expect(jobOrderProceduralStatusLabel(meta.proceduralStep, assigned, false)).toBe("AWAITING JOB OUTPUT");
    expect(jobOrderApprovalUiSteps({ meta: assigned, hasJobOutput: false, agentNameById: () => null }).find(step => step.state === "current")?.label).toBe("JOB OUTPUT");
  });
  it("shows confirmation once output is submitted", () => {
    const assigned = { ...meta, executionAssignedAt: "2026-12-11" };
    expect(jobOrderProceduralStatusLabel(meta.proceduralStep, assigned, true)).toBe("TO BE CONFIRMED BY");
    expect(jobOrderApprovalUiSteps({ meta: assigned, hasJobOutput: true, agentNameById: () => null }).find(step => step.state === "current")?.label).toBe("CONFIRMED BY");
  });
  it("counts unique execution personnel including the primary assignee", () => {
    expect(jobOrderKpiCreditAgentIds({ meta: { ...meta, workerAgentIds: ["two", "one", "two"] }, ticketAssignedAgentId: "one" })).toHaveLength(2);
    expect(jobOrderKpiCreditAgentIds({ meta, ticketAssignedAgentId: "one" })).toHaveLength(1);
  });
  it("preserves early approvals and completed requests", () => {
    expect(jobOrderProceduralStatusLabel("NOTED_BY", defaultJobOrderApprovalMeta(), false)).toBe("TO BE APPROVED BY");
    expect(jobOrderProceduralStatusLabel("DONE", { ...meta, proceduralStep: "DONE" }, false)).toBeNull();
  });
});
