import { NextResponse } from "next/server";
import { requireRole } from "@/lib/access";
import { moduleDisabledResponse } from "@/modules/platform/settings/system-modules-db";
import { resolveOpsPermissions } from "@/lib/ops-permissions";
import { resolveWorkPlanBudgetFromAgentPosition } from "@/modules/work-plans/work-plan-budget-from-position";

/**
 * GET /api/travel-orders/work-plan-budget-from-position?agentId=&companyTeamId=
 * Returns editable Work Plan budget line defaults from the agent's position.
 * Does not create or touch Request for Payment.
 */
export async function GET(req: Request) {
  const { session, unauthorized } = await requireRole(["Admin", "Personnel"]);
  if (unauthorized || !session) return unauthorized;
  const moduleOff = await moduleDisabledResponse("work_plans");
  if (moduleOff) return moduleOff;

  try {
    const perms = await resolveOpsPermissions(session);
    const searchParams = new URL(req.url).searchParams;
    const requestedAgentId = searchParams.get("agentId")?.trim() || "";
    const companyTeamId = searchParams.get("companyTeamId")?.trim() || null;
    const agentId = requestedAgentId || perms.operator?.id || "";
    if (!agentId) {
      return NextResponse.json(
        { error: "Select a person-in-charge (or sign in) to apply position budget defaults." },
        { status: 400 },
      );
    }

    if (!perms.canAssignWork && perms.operator?.id && agentId !== perms.operator.id) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const resolved = await resolveWorkPlanBudgetFromAgentPosition({
      agentId,
      companyTeamId,
    });
    return NextResponse.json(resolved);
  } catch (error) {
    console.error("[work-plan-budget-from-position]", error);
    return NextResponse.json(
      { error: "Could not resolve position budget defaults." },
      { status: 500 },
    );
  }
}
