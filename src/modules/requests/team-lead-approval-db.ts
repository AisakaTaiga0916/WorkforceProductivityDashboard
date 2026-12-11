import { prisma } from "@/modules/platform/db/prisma";
import {
  parseTeamLeadApprovalMeta,
  type TeamLeadApprovalMeta,
} from "@/modules/requests/team-lead-approval";

export async function loadTeamLeadApprovalMeta(
  ticketId: string,
): Promise<TeamLeadApprovalMeta | null> {
  const rows = await prisma.$queryRaw<
    Array<{ team_lead_approval_meta: unknown }>
  >`
    SELECT team_lead_approval_meta FROM tickets WHERE id = ${ticketId} LIMIT 1
  `;
  return parseTeamLeadApprovalMeta(rows[0]?.team_lead_approval_meta);
}

export async function loadTeamLeadApprovalMetaMap(
  ticketIds: string[],
): Promise<Map<string, TeamLeadApprovalMeta>> {
  if (ticketIds.length === 0) return new Map();
  const rows = await prisma.$queryRawUnsafe<
    Array<{ id: string; team_lead_approval_meta: unknown }>
  >(
    "SELECT id, team_lead_approval_meta FROM tickets WHERE id = ANY($1::text[])",
    ticketIds,
  );
  const result = new Map<string, TeamLeadApprovalMeta>();
  for (const row of rows) {
    const meta = parseTeamLeadApprovalMeta(row.team_lead_approval_meta);
    if (meta) result.set(row.id, meta);
  }
  return result;
}

export async function saveTeamLeadApprovalMeta(
  ticketId: string,
  meta: TeamLeadApprovalMeta,
): Promise<void> {
  await prisma.$executeRaw`
    UPDATE tickets
    SET team_lead_approval_meta = ${JSON.stringify(meta)}::jsonb
    WHERE id = ${ticketId}
  `;
}
