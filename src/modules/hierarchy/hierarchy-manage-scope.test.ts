import { describe, expect, it } from "vitest";
import {
  chartOnlyOrgMutationAllowed,
  orgChartMutationCompanyAllowed,
} from "@/modules/hierarchy/hierarchy-manage-scope";

const companies = [
  { id: "co-a", name: "A", isDefault: true },
  { id: "co-b", name: "B", isDefault: false },
];

describe("org chart mutation company scope", () => {
  it("lets an editor change any accessible company (switcher is display only)", () => {
    const access = { global: false, companies, currentCompanyId: "co-a" };
    expect(orgChartMutationCompanyAllowed(access, "co-a")).toBe(true);
    expect(orgChartMutationCompanyAllowed(access, "co-b")).toBe(true);
    expect(orgChartMutationCompanyAllowed(access, null)).toBe(false);
    expect(orgChartMutationCompanyAllowed(access, "co-other")).toBe(false);
    expect(chartOnlyOrgMutationAllowed(access)).toBe(true);
  });

  it("lets Super Admin change any company, including chart-only people", () => {
    const access = { global: true, companies, currentCompanyId: null };
    expect(orgChartMutationCompanyAllowed(access, "co-b")).toBe(true);
    expect(chartOnlyOrgMutationAllowed(access)).toBe(true);
  });

  it("does not clip Super Admin edits to the selected company lens", () => {
    const access = { global: true, companies, currentCompanyId: "co-a" };
    expect(orgChartMutationCompanyAllowed(access, "co-a")).toBe(true);
    expect(orgChartMutationCompanyAllowed(access, "co-b")).toBe(true);
    expect(chartOnlyOrgMutationAllowed(access)).toBe(true);
  });

  it("blocks chart-only edits when the viewer has no company access", () => {
    const access = { global: false, companies: [], currentCompanyId: null };
    expect(chartOnlyOrgMutationAllowed(access)).toBe(false);
    expect(orgChartMutationCompanyAllowed(access, "co-a")).toBe(false);
  });
});
