import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  applyPositionBudgetLines,
  budgetLinesFromPositionTemplate,
  findWorkPlanBudgetTemplateForPosition,
} from "../../src/modules/work-plans/work-plan-budget-from-position";
import { parseWorkPlanAmount, sumWorkPlanBudgetLines } from "../../src/modules/work-plans/work-plan";

describe("work plan budget from position", () => {
  it("maps executive titles to the executive template", () => {
    const template = findWorkPlanBudgetTemplateForPosition({
      code: "WPMA_CEO",
      name: "Chief Executive Officer",
    });
    assert.equal(template.id, "executive");
    const lines = budgetLinesFromPositionTemplate(template);
    assert.ok(lines.length >= 3);
    assert.ok(sumWorkPlanBudgetLines(lines) > 0);
  });

  it("maps manager titles and keeps totals consistent", () => {
    const template = findWorkPlanBudgetTemplateForPosition({
      code: "OPS_MANAGER",
      name: "Operations Manager",
    });
    assert.equal(template.id, "manager");
    const lines = budgetLinesFromPositionTemplate(template);
    const applied = applyPositionBudgetLines({ lines });
    assert.equal(applied.budgetLines.length, lines.length);
    assert.equal(
      parseWorkPlanAmount(applied.totalEstimatedBudget),
      sumWorkPlanBudgetLines(applied.budgetLines),
    );
  });

  it("falls back to default staff template", () => {
    const template = findWorkPlanBudgetTemplateForPosition({
      code: "STAFF_01",
      name: "Field Staff",
    });
    assert.equal(template.id, "default");
  });

  it("applies company amount multipliers when configured", () => {
    const template = findWorkPlanBudgetTemplateForPosition({
      code: "OPS_MANAGER",
      name: "Operations Manager",
    });
    const withMultiplier = {
      ...template,
      companyAmountMultiplier: { company_a: 2 },
    };
    const base = budgetLinesFromPositionTemplate(template);
    const scaled = budgetLinesFromPositionTemplate(withMultiplier, "company_a");
    assert.equal(sumWorkPlanBudgetLines(scaled), sumWorkPlanBudgetLines(base) * 2);
  });
});
