import { describe, expect, it } from "vitest";
import {
  canCompleteItemRequisitionApprovalStep,
  completeItemRequisitionApprovalStep,
  currentItemRequisitionStepBoardAssigneeId,
  defaultItemRequisitionApprovalMeta,
  isItemRequisitionAwaitingCanvass,
  itemRequisitionProceduralStatusLabel,
} from "@/modules/requests/item-requisition-approval";
import { formatItemRequisitionDescription, parseItemRequisitionDescription } from "@/modules/requests/item-requisition";

function afterFirstApproval() {
  return completeItemRequisitionApprovalStep({
    ...defaultItemRequisitionApprovalMeta(),
    approvedBy: [{ level: 1, agentId: "lead" }, { level: 2, agentId: "buyer-lead" }, { level: 3, agentId: "manager" }],
  });
}

describe("IRS first approval → canvass → remaining approvals", () => {
  it("returns the approved request to the unassigned receiving-team pool for canvass", () => {
    const meta = afterFirstApproval();
    expect(isItemRequisitionAwaitingCanvass(meta)).toBe(true);
    expect(currentItemRequisitionStepBoardAssigneeId(meta)).toBeNull();
    expect(itemRequisitionProceduralStatusLabel(meta.proceduralStep, meta)).toBe("TO BE CANVASSED BY");
  });

  it("blocks the second approver until canvass work has been recorded", () => {
    expect(canCompleteItemRequisitionApprovalStep({ meta: afterFirstApproval(), actorAgentId: "buyer-lead" }).ok).toBe(false);
  });

  it("routes to the canvasser then resumes at the saved second approver", () => {
    const meta = { ...afterFirstApproval(), canvassedByAgentId: "purchaser" };
    expect(currentItemRequisitionStepBoardAssigneeId(meta)).toBe("purchaser");
    const saved = { ...meta, canvassedAt: "2026-12-11T00:00:00Z" };
    expect(currentItemRequisitionStepBoardAssigneeId(saved)).toBe("buyer-lead");
    expect(canCompleteItemRequisitionApprovalStep({ meta: saved, actorAgentId: "buyer-lead" }).ok).toBe(true);
  });

  it("still requires canvass when duplicate approval seats collapse to one", () => {
    const meta = completeItemRequisitionApprovalStep({ ...defaultItemRequisitionApprovalMeta(), approvedBy: [{ level: 1, agentId: "lead" }] });
    expect(meta.proceduralStep).not.toBe("DONE");
    expect(isItemRequisitionAwaitingCanvass(meta)).toBe(true);
  });

  it("parses empty pricing fields without consuming the following field labels", () => {
    const description = formatItemRequisitionDescription({ purposeOfRequest: "Supplies", items: [{ itemNumber: "1", quantity: "10", unit: "pcs", particular: "Item", unitPrice: "", priceQuotation: "", total: "", nameOfSupplier: "", terms: "" }] });
    const withEmptyPricing = description.replace("\n\nPURPOSE", "\n  UNIT PRICE: \n  NAME OF SUPPLIER: \n  TERMS: \n\nPURPOSE");
    const parsed = parseItemRequisitionDescription(withEmptyPricing);
    expect(parsed?.items[0].unitPrice).toBe("");
    expect(parsed?.items[0].nameOfSupplier).toBe("");
    expect(parsed?.items[0].terms).toBe("");
  });
});
