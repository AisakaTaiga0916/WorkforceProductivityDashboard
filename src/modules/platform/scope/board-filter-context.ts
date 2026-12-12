import type { Session } from "next-auth";
import { listOrgChartSectionOptions, resolveOrgChartSectionIdsForMergedUser } from "@/modules/hierarchy/org-chart-section-roster";
import { filterOrgChartSectionsByCompanyTeam } from "@/modules/hierarchy/org-chart-section-display";
import { resolveMergedSourceUserIdForSessionEmail } from "@/modules/platform/approvals/approval-position-resolver";
import { prisma } from "@/modules/platform/db/prisma";
import { getCompanyAccess } from "./company-access";

/** Filter choices narrow the shared list scope; they never grant visibility. */
export async function resolveBoardFilterContext(session: Session) {
  const [access, sections] = await Promise.all([
    getCompanyAccess(session),
    listOrgChartSectionOptions(),
  ]);
  const companies = access.companies.filter(
    (company) => !access.currentCompanyId || company.id === access.currentCompanyId,
  );
  const allowedIds = new Set(companies.map((company) => company.id));
  // Walk inherited company links before removing ancestors.
  const companySections = companies.flatMap((company) =>
    filterOrgChartSectionsByCompanyTeam(sections, company.id),
  );
  const mergedId = await resolveMergedSourceUserIdForSessionEmail(session.user?.email);
  const [primary, memberships] = mergedId ? await Promise.all([
    prisma.orgChartNode.findFirst({
      where: { mergedSourceUserId: mergedId, sectionId: { not: null } },
      select: { sectionId: true },
    }),
    resolveOrgChartSectionIdsForMergedUser(mergedId),
  ]) : [null, []];
  const designated = companySections.find((section) => section.id === primary?.sectionId)
    ?? companySections.filter((section) => memberships.includes(section.id))
      .sort((a, b) => b.depth - a.depth || a.id.localeCompare(b.id))[0];
  return {
    currentCompanyId: access.currentCompanyId,
    companies,
    sections: allowedIds.size ? companySections : [],
    canFilterCompany: access.global && !access.currentCompanyId && companies.length > 1,
    defaultSectionId: designated?.id ?? null,
  };
}
