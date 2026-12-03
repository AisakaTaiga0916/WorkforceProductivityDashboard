import { NextResponse } from "next/server";
import { requireRole } from "@/lib/access";
import { moduleDisabledResponse } from "@/modules/platform/settings/system-modules-db";
import { resolveOpsPermissions } from "@/lib/ops-permissions";
import { resolveAgentDesignatedCompanyId } from "@/modules/platform/scope/staff-company-scope";
import {
  listWorkPlanDraftsForAgent,
  parseWorkPlanDraftPayload,
  saveWorkPlanDraftForAgent,
} from "@/modules/work-plans/work-plan-drafts-db";

/**
 * GET /api/travel-orders/work-plan-drafts
 * Lists the caller's server-saved Work Plan drafts (newest first).
 */
export async function GET() {
  const { session, unauthorized } = await requireRole(["Admin", "Personnel"]);
  if (unauthorized || !session) return unauthorized;
  const moduleOff = await moduleDisabledResponse("work_plans");
  if (moduleOff) return moduleOff;

  const perms = await resolveOpsPermissions(session);
  const agentId = perms.operator?.id ?? null;
  if (!agentId) return NextResponse.json({ drafts: [] });

  const drafts = await listWorkPlanDraftsForAgent(agentId);
  return NextResponse.json(
    { drafts },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * POST /api/travel-orders/work-plan-drafts
 * Saves an incomplete Work Plan draft to the caller's account.
 * Body: { id?, workPlan, approvalLevels, confirmationByAgentId }
 */
export async function POST(req: Request) {
  const { session, unauthorized } = await requireRole(["Admin", "Personnel"]);
  if (unauthorized || !session) return unauthorized;
  const moduleOff = await moduleDisabledResponse("work_plans");
  if (moduleOff) return moduleOff;

  const perms = await resolveOpsPermissions(session);
  const agentId = perms.operator?.id ?? null;
  if (!agentId) {
    return NextResponse.json(
      {
        error:
          "Your account is not linked to a personnel record. Cannot save a Work Plan draft.",
      },
      { status: 400 },
    );
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid draft payload." }, { status: 400 });
  }

  const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : null;
  const draft = parseWorkPlanDraftPayload(body);
  const companyTeamId = await resolveAgentDesignatedCompanyId(agentId).catch(
    () => null,
  );

  const saved = await saveWorkPlanDraftForAgent({
    agentId,
    companyTeamId,
    id,
    draft,
  });
  if (!saved) {
    return NextResponse.json({ error: "Draft not found." }, { status: 404 });
  }
  return NextResponse.json({ draft: saved });
}
