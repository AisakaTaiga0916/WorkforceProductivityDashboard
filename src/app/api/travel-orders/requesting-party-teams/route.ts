import { NextResponse } from "next/server";
import { requireRole } from "@/lib/access";
import { resolveOpsPermissions } from "@/lib/ops-permissions";
import { listWorkPlanRequestingPartyTeams } from "@/modules/work-plans/work-plan-requesting-party";

/** Work Plan's Requesting Party options: own teams and teams reporting to the user. */
export async function GET() {
  const { session, unauthorized } = await requireRole(["Admin", "Personnel"]);
  if (unauthorized || !session) return unauthorized;
  const permissions = await resolveOpsPermissions(session);
  const agentId = permissions.operator?.id?.trim() || "";
  if (!agentId) return NextResponse.json({ teams: [] });

  const teams = await listWorkPlanRequestingPartyTeams(agentId);
  return NextResponse.json(
    { teams },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
