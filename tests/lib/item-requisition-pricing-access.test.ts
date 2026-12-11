import { describe, expect, it } from "vitest";
import {
  canEditItemRequisitionPricing,
  type ItemRequisitionApprovalMeta,
} from "@/modules/requests/item-requisition-approval";

function meta(overrides: Partial<ItemRequisitionApprovalMeta> = {}): ItemRequisitionApprovalMeta {
  return {
    approvedBy: [{ level: 1, agentId: "lead" }, { level: 2, agentId: "approver" }],
    approvedByAgentId: "lead",
    canvassedByAgentId: null,
    canvassedAt: null,
    completed: { APPROVED_BY_1: "2026-12-11T00:00:00Z" },
    proceduralStep: "APPROVED_BY_2",
    ...overrides,
  };
}

function canEdit(actorAgentId: string, approvalMeta = meta(), ticketStatus = "IN_PROGRESS", assignedAgentId = actorAgentId) {
  return canEditItemRequisitionPricing({ meta: approvalMeta, actorAgentId, ticketStatus, assignedAgentId });
}

describe("Item Requisition item pricing access", () => {
  it("denies an approval-only user even when assigned on the board", () => {
    expect(canEdit("approver")).toBe(false);
    expect(canEdit("lead")).toBe(false);
  });

  it("allows assigned operational personnel who are not approvers", () => {
    expect(canEdit("purchaser")).toBe(true);
  });

  it("allows an approver who also explicitly holds the canvasser role", () => {
    expect(canEdit("approver", meta({ canvassedByAgentId: "approver" }))).toBe(true);
  });

  it("denies edits before the first approval", () => {
    expect(canEdit("purchaser", meta({ completed: {}, proceduralStep: "APPROVED_BY_1" }))).toBe(false);
  });

  it("does not grant editing to unassigned personnel or another person's canvasser role", () => {
    expect(canEdit("purchaser", meta(), "IN_PROGRESS", "other")).toBe(false);
    expect(canEdit("approver", meta({ canvassedByAgentId: "purchaser" }))).toBe(false);
  });

  it("denies edits after approval completion and in terminal statuses", () => {
    expect(canEdit("purchaser", meta({ proceduralStep: "DONE" }))).toBe(false);
    for (const status of ["FOR_CONFIRMATION", "RESOLVED", "CLOSED", "CANCELLED"]) {
      expect(canEdit("purchaser", meta(), status)).toBe(false);
    }
  });
});
