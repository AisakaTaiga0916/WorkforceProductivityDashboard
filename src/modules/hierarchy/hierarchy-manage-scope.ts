/**
 * Company window for org-chart mutations.
 *
 * Shell company context applies: when a current company is selected, only that
 * company's teams may be changed. Super Admin on "All companies" may change any
 * company. A display lead is structure only and is not an approval seat.
 */

import {
  canAccessCompany,
  type CompanyAccess,
} from "@/modules/platform/scope/company-access-core";

export function orgChartMutationCompanyAllowed(
  access: Pick<CompanyAccess, "global" | "companies" | "currentCompanyId">,
  companyTeamId: string | null | undefined,
): boolean {
  if (!companyTeamId) return false;
  if (!canAccessCompany(access, companyTeamId)) return false;
  if (access.currentCompanyId) return companyTeamId === access.currentCompanyId;
  return access.global;
}

/** People with no team exist only on the unscoped chart (Super Admin, all companies). */
export function chartOnlyOrgMutationAllowed(
  access: Pick<CompanyAccess, "global" | "currentCompanyId">,
): boolean {
  return access.global && !access.currentCompanyId;
}
