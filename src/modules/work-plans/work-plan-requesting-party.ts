import { prisma } from "@/modules/platform/db/prisma";
import { resolveMergedSourceUserIdForAgent } from "@/modules/platform/approvals/approval-position-resolver";
import { resolveOrgChartSectionIdsForMergedUser } from "@/modules/hierarchy/org-chart-section-roster";

/**
 * Requesting Party choices are the requestor's own section memberships plus
 * teams whose explicit reports-to user/node points at the requestor.
 * Ancestor sections are deliberately excluded from the picker.
 */
export async function listWorkPlanRequestingPartyTeams(agentId: string) {
  const mergedId = await resolveMergedSourceUserIdForAgent(agentId);
  if (!mergedId) return [];

  const [memberships, nodes] = await Promise.all([
    resolveOrgChartSectionIdsForMergedUser(mergedId),
    prisma.orgChartNode.findMany({
      where: { mergedSourceUserId: mergedId },
      select: { id: true },
    }),
  ]);
  const nodeIds = nodes.map((node) => node.id);
  const reportingTeams = await prisma.orgChartSection.findMany({
    where: {
      OR: [
        { reportsToUserId: mergedId },
        ...(nodeIds.length ? [{ reportsToNodeId: { in: nodeIds } }] : []),
      ],
    },
    select: { id: true },
  });
  const teamIds = [
    ...new Set([...memberships, ...reportingTeams.map((team) => team.id)]),
  ];
  if (teamIds.length === 0) return [];

  const teams = await prisma.orgChartSection.findMany({
    where: { id: { in: teamIds } },
    select: { id: true, name: true, companyTeamId: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return teams;
}

export async function isValidWorkPlanRequestingParty(
  agentId: string,
  sectionId: string,
): Promise<boolean> {
  const id = sectionId.trim();
  if (!id) return false;
  const teams = await listWorkPlanRequestingPartyTeams(agentId);
  return teams.some((team) => team.id === id);
}
