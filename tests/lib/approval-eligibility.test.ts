import { beforeEach, describe, expect, it, vi } from "vitest";

const HEAD_EMAIL = "head@example.com";
const ASSIGNEE_SECTION = "section-assignee";
const headSections = new Set<string>([ASSIGNEE_SECTION]);

vi.mock("@/modules/platform/db/prisma", () => ({ prisma: {} }));
vi.mock("@/modules/platform/approvals/approval-position-resolver", () => ({
  resolveMergedSourceUserIdForAgent: async (agentId: string) => `merged-${agentId}`,
  resolveMergedSourceUserIdForSessionEmail: async () => null,
}));
vi.mock("@/modules/hierarchy/org-chart-section-roster", () => ({
  resolveDeepestOrgChartSectionIdForMergedUser: async () => ASSIGNEE_SECTION,
}));
vi.mock("@/modules/platform/scope/org-chart-section-scope", () => ({
  isViewerOrgChartHeadForSection: async (email: string | null, sectionId: string | null) =>
    email === HEAD_EMAIL && sectionId != null && headSections.has(sectionId),
}));

const {
  canOverrideTaskVerification,
  canVerifyTaskCompletion,
} = await import("@/modules/tasks/task-completion-verification-access");
const { COMPLETION_VERIFICATION } = await import("@/modules/tasks/task-completion-verification");
const { isJobOrderApprovalSeatHolder } = await import("@/modules/requests/job-order-approval");

function pendingTask(overrides: { verifierAgentId?: string | null; status?: string | null } = {}) {
  return {
    assignedAgentId: "agent-assignee",
    verifierAgentId: overrides.verifierAgentId ?? null,
    subKpis: null,
    title: "DATA BACKUP",
    mainTask: "Nightly backup",
    completionVerificationStatus:
      overrides.status === undefined ? COMPLETION_VERIFICATION.PENDING : overrides.status,
    lastFullCompletionAt: null,
  };
}

function viewer(role: string, email: string, agentId = "agent-viewer") {
  return { operatorAgentId: agentId, operatorEmail: email, operatorName: null, role };
}

describe("task completion verification eligibility", () => {
  beforeEach(() => {
    headSections.clear();
    headSections.add(ASSIGNEE_SECTION);
  });

  it("allows the assignee's team head", async () => {
    expect(await canVerifyTaskCompletion(pendingTask(), viewer("Admin", HEAD_EMAIL))).toBe(true);
  });

  it("allows the designated verifier stored on the task", async () => {
    const task = pendingTask({ verifierAgentId: "agent-verifier" });
    expect(
      await canVerifyTaskCompletion(task, viewer("Personnel", "someone@example.com", "agent-verifier")),
    ).toBe(true);
  });

  it("does not let Super Admin or High Admin verify just because of their role", async () => {
    for (const role of ["SuperAdmin", "HighAdmin"]) {
      expect(await canVerifyTaskCompletion(pendingTask(), viewer(role, "boss@example.com"))).toBe(
        false,
      );
    }
  });

  it("denies a head once they no longer head the assignee's team", async () => {
    headSections.clear();
    expect(await canVerifyTaskCompletion(pendingTask(), viewer("Admin", HEAD_EMAIL))).toBe(false);
  });

  it("denies everyone when nothing is awaiting verification", async () => {
    const task = pendingTask({ status: null, verifierAgentId: "agent-verifier" });
    expect(await canVerifyTaskCompletion(task, viewer("Admin", HEAD_EMAIL, "agent-verifier"))).toBe(
      false,
    );
  });

  it("limits the explicit override to Super Admin", () => {
    expect(canOverrideTaskVerification("SuperAdmin")).toBe(true);
    expect(canOverrideTaskVerification("HighAdmin")).toBe(false);
    expect(canOverrideTaskVerification("Admin")).toBe(false);
    expect(canOverrideTaskVerification(null)).toBe(false);
  });
});

describe("Job Order approval seats", () => {
  const meta = {
    preparedByAgentId: "agent-prepared",
    notedByAgentId: "agent-noted",
    approvedByAgentId: "agent-approved",
    approvedBy2AgentId: null,
  };

  it("recognises Noted By / Approved By seat holders stored on the request", () => {
    expect(isJobOrderApprovalSeatHolder(meta, "agent-noted")).toBe(true);
    expect(isJobOrderApprovalSeatHolder(meta, "agent-approved")).toBe(true);
  });

  it("does not treat the preparer, other people, or no one as a seat holder", () => {
    expect(isJobOrderApprovalSeatHolder(meta, "agent-prepared")).toBe(false);
    expect(isJobOrderApprovalSeatHolder(meta, "agent-other")).toBe(false);
    expect(isJobOrderApprovalSeatHolder(meta, null)).toBe(false);
    expect(isJobOrderApprovalSeatHolder({ ...meta, approvedBy2AgentId: "" }, "")).toBe(false);
  });
});
