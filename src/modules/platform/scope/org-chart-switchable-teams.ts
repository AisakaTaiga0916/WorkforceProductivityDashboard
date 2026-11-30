/**
 * Org-chart teams a person can lead or parent — shared by company + team switchers.
 * Super Admin gets the full active team catalog via {@link loadAllActiveOrgChartTeams}.
 */

import { prisma } from "@/modules/platform/db/prisma";
import type { AccessibleTeam } from "@/modules/platform/scope/team-access-core";

const sectionSelect = {
  id: true,
  name: true,
  companyTeamId: true,
  companyTeam: { select: { name: true } },
  headNode: { select: { mergedSourceUserId: true } },
  reportsToUserId: true,
  reportsToNodeId: true,
} as const;

/** Every active org-chart team — Super Admin sidebar Team switcher. */
export async function loadAllActiveOrgChartTeams(
  currentCompanyId?: string | null,
): Promise<AccessibleTeam[]> {
  const sections = await prisma.orgChartSection.findMany({
    where: {
      isActive: true,
      ...(currentCompanyId ? { companyTeamId: currentCompanyId } : {}),
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: sectionSelect,
  });
  return sections.map((s) => ({
    id: s.id,
    name: s.name.trim() || s.id,
    companyId: s.companyTeamId,
    companyName: s.companyTeam?.name?.trim() || null,
    reason: "admin" as const,
  }));
}

/**
 * Teams the merged user leads (head) and/or parents (reports-to person / node).
 * Optionally limited to one company.
 */
export async function loadSwitchableOrgChartTeamsForMergedUser(
  mergedSourceUserId: string | null | undefined,
  currentCompanyId?: string | null,
): Promise<AccessibleTeam[]> {
  const key = (mergedSourceUserId ?? "").trim();
  if (!key) return [];

  const nodes = await prisma.orgChartNode.findMany({
    where: { mergedSourceUserId: key },
    select: { id: true },
  });
  const nodeIds = nodes.map((n) => n.id);

  const or: Array<Record<string, unknown>> = [
    { headNode: { mergedSourceUserId: key } },
    { reportsToUserId: key },
  ];
  if (nodeIds.length > 0) {
    or.push({ reportsToNodeId: { in: nodeIds } });
  }

  const sections = await prisma.orgChartSection.findMany({
    where: {
      isActive: true,
      OR: or,
      ...(currentCompanyId ? { companyTeamId: currentCompanyId } : {}),
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: sectionSelect,
  });

  const nodeIdSet = new Set(nodeIds);
  const out: AccessibleTeam[] = [];
  for (const s of sections) {
    const isHead = (s.headNode?.mergedSourceUserId ?? "").trim() === key;
    const isParent =
      (s.reportsToUserId ?? "").trim() === key ||
      (s.reportsToNodeId != null && nodeIdSet.has(s.reportsToNodeId));
    if (!isHead && !isParent) continue;
    out.push({
      id: s.id,
      name: s.name.trim() || s.id,
      companyId: s.companyTeamId,
      companyName: s.companyTeam?.name?.trim() || null,
      reason: isHead && isParent ? "both" : isHead ? "head" : "parent",
    });
  }
  return out;
}

/** Company ids of teams the user leads or parents (multi-company parent switcher). */
export async function loadOrgChartRoleCompanyIdsForMergedUser(
  mergedSourceUserId: string | null | undefined,
): Promise<string[]> {
  const teams = await loadSwitchableOrgChartTeamsForMergedUser(mergedSourceUserId, null);
  return [...new Set(teams.map((t) => t.companyId).filter((id): id is string => Boolean(id)))];
}
