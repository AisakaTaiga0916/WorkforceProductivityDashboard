/**
 * Company window for org-chart mutations.
 *
 * Company is designation/storage only (which company a team or leader-chain
 * link is tagged with). The shell company switcher is a display lens and does
 * not gate edits. Workflow (requests, work plans, tasks) stays team-driven.
 * Callers still require `hierarchy.manage`; this only checks company access.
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
  return canAccessCompany(access, companyTeamId);
}

/** Chart-only people (no team yet) may be edited when the viewer has any company access. */
export function chartOnlyOrgMutationAllowed(
  access: Pick<CompanyAccess, "global" | "companies" | "currentCompanyId">,
): boolean {
  return access.global || access.companies.length > 0;
}
