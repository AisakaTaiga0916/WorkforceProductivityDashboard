import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  buildWorkPlanPrintHtml,
  buildWorkPlanPrintModel,
  isWorkPlanFinalPrintReady,
  workPlanFinalPrintBlockedReason,
} from "../../src/modules/work-plans/work-plan-print";
import { emptyWorkPlanMeta } from "../../src/modules/work-plans/work-plan";
import type { TravelOrderDto } from "../../src/modules/work-plans/travel-order";

function baseOrder(partial: Partial<TravelOrderDto> = {}): TravelOrderDto {
  return {
    id: "to1",
    kpiMaintenanceId: "kpi1",
    orderRequest: "Site visit Work Plan",
    workPlanMeta: emptyWorkPlanMeta({
      departmentBusinessUnit: "Ops",
      requestingParty: "Jane",
      personInChargeName: "Jane",
      activityProposedWorkPlan: "Visit",
      purposeObjective: "Inspect",
      implementationPeriod: "Nov 2026",
      justification: "Required inspection",
      budgetLines: [{ particulars: "Fuel", basisQuantity: "1", amount: "1,000.00" }],
      totalEstimatedBudget: "1,000.00",
      personnel: [
        {
          name: "Jane",
          positionDepartment: "Ops",
          responsibilityRole: "Lead",
          isDriver: false,
        },
      ],
      expectedResults: [{ deliverable: "Report", targetDate: "2026-11-30" }],
    }),
    status: "PENDING",
    locations: [],
    approvedByAgentId: null,
    approvedByAgent: null,
    approvedByAgentIds: [],
    approvedByAgents: [],
    approvalLevels: [
      {
        level: 1,
        agentId: "a1",
        agent: { id: "a1", name: "Approver One", email: "" },
        approvedAt: null,
        approvedByAgentId: null,
        approvedByAgent: null,
        optional: false,
      },
      {
        level: 2,
        agentId: "a2",
        agent: { id: "a2", name: "Approver Two", email: "" },
        approvedAt: null,
        approvedByAgentId: null,
        approvedByAgent: null,
        optional: false,
      },
    ],
    confirmationByAgentId: "c1",
    confirmationByAgent: { id: "c1", name: "Confirmer", email: "" },
    kpiPercent: null,
    kpiSubmittedAt: null,
    createdBy: "Jane",
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...partial,
  };
}

describe("work plan print gate", () => {
  it("blocks pending and incomplete approvals", () => {
    const order = baseOrder();
    assert.equal(isWorkPlanFinalPrintReady(order), false);
    assert.match(workPlanFinalPrintBlockedReason(order) ?? "", /approved/i);
  });

  it("allows APPROVED even when a confirmer is designated", () => {
    const order = baseOrder({
      status: "APPROVED",
      approvalLevels: [
        {
          level: 1,
          agentId: "a1",
          agent: { id: "a1", name: "Approver One", email: "" },
          approvedAt: "2026-11-02T00:00:00.000Z",
          approvedByAgentId: "a1",
          approvedByAgent: { id: "a1", name: "Approver One", email: "" },
          optional: false,
        },
        {
          level: 2,
          agentId: "a2",
          agent: { id: "a2", name: "Approver Two", email: "" },
          approvedAt: "2026-11-03T00:00:00.000Z",
          approvedByAgentId: "a2",
          approvedByAgent: { id: "a2", name: "Approver Two", email: "" },
          optional: false,
        },
      ],
      workPlanMeta: emptyWorkPlanMeta({
        departmentBusinessUnit: "Ops",
        requestingParty: "Jane",
        personInChargeName: "Jane",
        activityProposedWorkPlan: "Visit",
        purposeObjective: "Inspect",
        implementationPeriod: "Nov 2026",
        justification: "Required inspection",
        venues: [
          { label: "Location 1", startAt: "", endAt: "" },
          { label: "Location 2", startAt: "", endAt: "" },
        ],
        budgetLines: [{ particulars: "Fuel", basisQuantity: "1", amount: "1,000.00" }],
        totalEstimatedBudget: "1,000.00",
        personnel: [
          {
            name: "Jane",
            positionDepartment: "Ops",
            responsibilityRole: "Lead",
            isDriver: false,
          },
        ],
        expectedResults: [{ deliverable: "Report", targetDate: "2026-11-30" }],
      }),
    });
    assert.equal(isWorkPlanFinalPrintReady(order), true);
    assert.equal(workPlanFinalPrintBlockedReason(order), null);
    const model = buildWorkPlanPrintModel(order);
    assert.ok(model);
    assert.match(model!.title, /Site visit/);
    assert.equal(model!.details.find((d) => d.label === "Locations")?.value, "Location 1\nLocation 2");
    const confirmer = model!.approvals.find((a) =>
      a.label.toLowerCase().includes("confirmed upon return"),
    );
    assert.ok(confirmer);
    assert.equal(confirmer!.done, false);
    assert.equal(confirmer!.name, "Confirmer");
    const html = buildWorkPlanPrintHtml(model!);
    assert.match(html, /Work Plan for Management Approval/);
    assert.match(html, /Estimated Budget/);
    assert.match(html, /Location 1<br \/>Location 2/);
    assert.match(html, /wp-approvals/);
    assert.match(html, /TO BE CONFIRMED UPON RETURN BY:/);
    assert.doesNotMatch(html, /Request for Payment/);
  });

  it("allows CONFIRMED plans", () => {
    const order = baseOrder({
      status: "CONFIRMED",
      approvalLevels: [
        {
          level: 1,
          agentId: "a1",
          agent: { id: "a1", name: "Approver One", email: "" },
          approvedAt: "2026-11-02T00:00:00.000Z",
          approvedByAgentId: "a1",
          approvedByAgent: { id: "a1", name: "Approver One", email: "" },
          optional: false,
        },
        {
          level: 2,
          agentId: "a2",
          agent: { id: "a2", name: "Approver Two", email: "" },
          approvedAt: "2026-11-03T00:00:00.000Z",
          approvedByAgentId: "a2",
          approvedByAgent: { id: "a2", name: "Approver Two", email: "" },
          optional: false,
        },
      ],
    });
    assert.equal(isWorkPlanFinalPrintReady(order), true);
  });

  it("allows APPROVED when no confirmer is designated", () => {
    const order = baseOrder({
      status: "APPROVED",
      confirmationByAgentId: null,
      confirmationByAgent: null,
      approvalLevels: [
        {
          level: 1,
          agentId: "a1",
          agent: { id: "a1", name: "Approver One", email: "" },
          approvedAt: "2026-11-02T00:00:00.000Z",
          approvedByAgentId: "a1",
          approvedByAgent: { id: "a1", name: "Approver One", email: "" },
          optional: false,
        },
      ],
    });
    assert.equal(isWorkPlanFinalPrintReady(order), true);
  });
});
