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
  it("lets a company admin change only the current company", () => {
    const access = { global: false, companies, currentCompanyId: "co-a" };
    expect(orgChartMutationCompanyAllowed(access, "co-a")).toBe(true);
    expect(orgChartMutationCompanyAllowed(access, "co-b")).toBe(false);
    expect(orgChartMutationCompanyAllowed(access, null)).toBe(false);
    expect(chartOnlyOrgMutationAllowed(access)).toBe(false);
  });

  it("lets Super Admin on all companies change any company, including chart-only people", () => {
    const access = { global: true, companies, currentCompanyId: null };
    expect(orgChartMutationCompanyAllowed(access, "co-b")).toBe(true);
    expect(chartOnlyOrgMutationAllowed(access)).toBe(true);
  });

  it("keeps Super Admin inside the selected company", () => {
    const access = { global: true, companies, currentCompanyId: "co-a" };
    expect(orgChartMutationCompanyAllowed(access, "co-a")).toBe(true);
    expect(orgChartMutationCompanyAllowed(access, "co-b")).toBe(false);
    expect(chartOnlyOrgMutationAllowed(access)).toBe(false);
  });
});
