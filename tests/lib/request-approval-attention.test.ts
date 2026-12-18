import { describe, expect, it } from "vitest";
import {
  assignedWorkRoleForAgents,
  requestApprovalAttentionForAgents,
} from "@/modules/requests/request-approval-attention";

const agents = new Set(["approver-1"]);

describe("requestApprovalAttentionForAgents", () => {
  it("treats the current RFP seat as an approval, not a work assignment", () => {
    expect(
      requestApprovalAttentionForAgents({
        requestType: "REQUEST_FOR_PAYMENT",
        paymentApprovalMeta: {
          proceduralStep: "NOTED_BY",
          notedByAgentId: "approver-1",
          completed: {},
        },
        agentIds: agents,
      })?.badge,
    ).toBe("R.F.P.");
  });

  it("ignores an RFP whose current seat is someone else", () => {
    expect(
      requestApprovalAttentionForAgents({
        requestType: "REQUEST_FOR_PAYMENT",
        paymentApprovalMeta: {
          proceduralStep: "NOTED_BY",
          notedByAgentId: "other",
          completed: {},
        },
        agentIds: agents,
      }),
    ).toBeNull();
  });

  it("keeps a job order on the execution team until job output exists", () => {
    const meta = {
      proceduralStep: "APPROVED_BY_2",
      notedByAgentId: "noted",
      approvedByAgentId: "approver-1",
      completed: { NOTED_BY: "t", APPROVED_BY: "t" },
      executionAssignedAt: "2026-01-01T00:00:00.000Z",
    };
    expect(
      requestApprovalAttentionForAgents({
        requestType: "JOB_ORDER",
        jobOrderApprovalMeta: meta,
        intakeScreenshotMeta: [],
        agentIds: agents,
      }),
    ).toBeNull();
    expect(
      requestApprovalAttentionForAgents({
        requestType: "JOB_ORDER",
        jobOrderApprovalMeta: meta,
        intakeScreenshotMeta: [
          {
            storedFileName: "out.pdf",
            originalName: "out.pdf",
            mimeType: "application/pdf",
            size: 1,
            section: "job_output",
          },
        ],
        agentIds: agents,
      })?.badge,
    ).toBe("J.O.");
  });

  it("does not treat the canvasser as an approver", () => {
    const itemRequisitionApprovalMeta = {
      proceduralStep: "APPROVED_BY_2",
      canvassedByAgentId: "approver-1",
      completed: { APPROVED_BY_1: "t" },
      approvedBy: [{ level: 2, agentId: "other" }],
    };
    expect(
      requestApprovalAttentionForAgents({
        requestType: "ITEM_REQUISITION_SLIP",
        itemRequisitionApprovalMeta,
        agentIds: agents,
      }),
    ).toBeNull();
    expect(
      assignedWorkRoleForAgents({
        requestType: "ITEM_REQUISITION_SLIP",
        assignedAgentId: "approver-1",
        itemRequisitionApprovalMeta,
        agentIds: agents,
      }),
    ).toBe("canvasser");
  });
});

describe("assignedWorkRoleForAgents", () => {
  it("keeps a normal assignee and drops a pure approver", () => {
    expect(
      assignedWorkRoleForAgents({
        requestType: "ISSUE_CONCERN_TICKET",
        assignedAgentId: "approver-1",
        agentIds: agents,
      }),
    ).toBe("assignee");
    expect(
      assignedWorkRoleForAgents({
        requestType: "REQUEST_FOR_PAYMENT",
        assignedAgentId: "approver-1",
        paymentApprovalMeta: {
          proceduralStep: "NOTED_BY",
          notedByAgentId: "approver-1",
          completed: {},
        },
        agentIds: agents,
      }),
    ).toBeNull();
  });

  it("includes execution-team members who are not the approver", () => {
    expect(
      assignedWorkRoleForAgents({
        requestType: "JOB_ORDER",
        assignedAgentId: "lead",
        jobOrderApprovalMeta: {
          proceduralStep: "APPROVED_BY_2",
          approvedByAgentId: "lead",
          completed: { NOTED_BY: "t", APPROVED_BY: "t" },
          executionAssignedAt: "2026-01-01T00:00:00.000Z",
          workerAgentIds: ["approver-1"],
        },
        intakeScreenshotMeta: [],
        agentIds: agents,
      }),
    ).toBe("execution");
  });
});
