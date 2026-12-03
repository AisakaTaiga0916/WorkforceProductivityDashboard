import { NextResponse } from "next/server";
import { requireRole } from "@/lib/access";
import { moduleDisabledResponse } from "@/modules/platform/settings/system-modules-db";
import { resolveOpsPermissions } from "@/lib/ops-permissions";
import {
  deleteWorkPlanDraftForAgent,
  getWorkPlanDraftForAgent,
} from "@/modules/work-plans/work-plan-drafts-db";

type RouteContext = { params: Promise<{ id: string }> };

/** GET — load one saved Work Plan draft owned by the caller (used when resuming). */
export async function GET(_req: Request, ctx: RouteContext) {
  const { session, unauthorized } = await requireRole(["Admin", "Personnel"]);
  if (unauthorized || !session) return unauthorized;
  const moduleOff = await moduleDisabledResponse("work_plans");
  if (moduleOff) return moduleOff;

  const perms = await resolveOpsPermissions(session);
  const agentId = perms.operator?.id ?? null;
  if (!agentId) {
    return NextResponse.json({ error: "Draft not found." }, { status: 404 });
  }

  const { id } = await ctx.params;
  const draft = await getWorkPlanDraftForAgent(agentId, id);
  if (!draft) {
    return NextResponse.json({ error: "Draft not found." }, { status: 404 });
  }
  return NextResponse.json(
    { draft },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/** DELETE — remove one saved Work Plan draft owned by the caller. */
export async function DELETE(_req: Request, ctx: RouteContext) {
  const { session, unauthorized } = await requireRole(["Admin", "Personnel"]);
  if (unauthorized || !session) return unauthorized;
  const moduleOff = await moduleDisabledResponse("work_plans");
  if (moduleOff) return moduleOff;

  const perms = await resolveOpsPermissions(session);
  const agentId = perms.operator?.id ?? null;
  if (!agentId) {
    return NextResponse.json({ error: "Draft not found." }, { status: 404 });
  }

  const { id } = await ctx.params;
  await deleteWorkPlanDraftForAgent(agentId, id);
  return NextResponse.json({ ok: true });
}
