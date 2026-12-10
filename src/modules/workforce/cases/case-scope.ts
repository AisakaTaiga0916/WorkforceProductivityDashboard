/**
 * Team-primary access for Workforce Cases.
 *
 * Layering (do not collapse into one check):
 *   1. requirePermission("cases.*")  — role grant (what)
 *   2. assertCaseActor(...)          — issuer/recipient on this record (who)
 *   3. assertCaseScope / helpers here — shared roster team / manage (where)
 *   4. featureFlag(type)             — IR/NTE enabled
 *
 * Company may remain on the case record for print/entity, but is not the primary ACL.
 * In this schema Agent.teamId is the roster company/team id used as the shared team.
 */
import { prismaPrimary as prisma } from "@/modules/platform/db/prisma";
import { resolveMergedSourceUserIdForSessionEmail } from "@/modules/platform/approvals/approval-position-resolver";
import { CasePolicyError } from "@/modules/workforce/cases/case-policy";

export type CaseScopeRow = {
  issuerAgentId: string;
  recipientAgentId: string;
  companyTeamId?: string | null;
};

async function agentTeamId(agentId: string): Promise<string | null> {
  const row = await prisma.agent.findUnique({
    where: { id: agentId },
    select: { teamId: true },
  });
  return row?.teamId ?? null;
}

/** Same roster team (Agent.teamId), or either party is the viewer. */
export async function agentsShareTeam(
  agentIdA: string,
  agentIdB: string,
): Promise<boolean> {
  if (agentIdA === agentIdB) return true;
  const [a, b] = await Promise.all([
    agentTeamId(agentIdA),
    agentTeamId(agentIdB),
  ]);
  return Boolean(a && b && a === b);
}

/**
 * Viewer may access a case when they are issuer, recipient, share the issuer/recipient
 * roster team, or hold manage (caller passes canManage from cases.manage).
 */
export async function viewerCanAccessCase(
  viewerAgentId: string | null,
  caseRow: CaseScopeRow,
  opts?: { canManage?: boolean; canMultiTeamScope?: boolean },
): Promise<boolean> {
  if (!viewerAgentId) return false;
  if (caseRow.issuerAgentId === viewerAgentId) return true;
  if (caseRow.recipientAgentId === viewerAgentId) return true;
  if (opts?.canManage) return true;
  if (opts?.canMultiTeamScope) {
    const recipient = await prisma.agent.findUnique({
      where: { id: caseRow.recipientAgentId },
      select: { email: true },
    });
    const mergedId = await resolveMergedSourceUserIdForSessionEmail(
      recipient?.email ?? null,
    );
    if (mergedId) {
      const section = await prisma.orgChartSection.findFirst({
        where: {
          isActive: true,
          ...(caseRow.companyTeamId
            ? { companyTeamId: caseRow.companyTeamId }
            : {}),
          OR: [
            {
              memberships: { some: { node: { mergedSourceUserId: mergedId } } },
            },
            { nodes: { some: { mergedSourceUserId: mergedId } } },
            { headNode: { mergedSourceUserId: mergedId } },
          ],
        },
        select: { id: true },
      });
      if (section) return true;
    }
  }

  const [viewerTeam, issuerTeam, recipientTeam] = await Promise.all([
    agentTeamId(viewerAgentId),
    agentTeamId(caseRow.issuerAgentId),
    agentTeamId(caseRow.recipientAgentId),
  ]);
  if (!viewerTeam) return false;
  if (issuerTeam && viewerTeam === issuerTeam) return true;
  if (recipientTeam && viewerTeam === recipientTeam) return true;
  // Optional soft match on stored companyTeamId when present.
  if (caseRow.companyTeamId && caseRow.companyTeamId === viewerTeam)
    return true;
  return false;
}

/** Issuer may target recipient when same roster team or manage. */
export async function issuerMayTarget(
  issuerAgentId: string,
  recipientAgentId: string,
  opts?: { canManage?: boolean },
): Promise<boolean> {
  if (!issuerAgentId || !recipientAgentId) return false;
  if (opts?.canManage) return true;
  return agentsShareTeam(issuerAgentId, recipientAgentId);
}

export async function assertViewerCanAccessCase(
  viewerAgentId: string | null,
  caseRow: CaseScopeRow,
  opts?: { canManage?: boolean; canMultiTeamScope?: boolean },
): Promise<void> {
  const ok = await viewerCanAccessCase(viewerAgentId, caseRow, opts);
  if (!ok) {
    throw new CasePolicyError(403, "This case is outside your team scope.");
  }
}

export async function assertIssuerMayTarget(
  issuerAgentId: string,
  recipientAgentId: string,
  opts?: { canManage?: boolean },
): Promise<void> {
  const ok = await issuerMayTarget(issuerAgentId, recipientAgentId, opts);
  if (!ok) {
    throw new CasePolicyError(
      403,
      "Recipient is outside your team scope. Choose someone on your roster team.",
    );
  }
}
