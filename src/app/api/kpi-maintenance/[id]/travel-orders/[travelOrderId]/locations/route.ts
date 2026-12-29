import { NextResponse } from "next/server";
import { requireRole } from "@/lib/access";
import { moduleDisabledResponse } from "@/modules/platform/settings/system-modules-db";
import { resolveOpsPermissions } from "@/lib/ops-permissions";
import { prisma } from "@/modules/platform/db/prisma";
import {
  isTravelOrderTraveler,
  travelOrderAddLocationDecision,
} from "@/modules/work-plans/travel-order";
import {
  addTravelOrderLocation,
  findTravelOrderById,
  serializeTravelOrder,
} from "@/modules/work-plans/travel-order-db";
import { isWorkPlanOrder } from "@/modules/work-plans/work-plan";
import { logWorkPlanActivity } from "@/modules/work-plans/work-plan-activity";
import {
  hasPermission,
  permissionSubjectFromSession,
} from "@/modules/platform/rbac/permissions";

/**
 * POST /api/kpi-maintenance/:id/travel-orders/:travelOrderId/locations
 * Personnel on a running trip may append a location before the trip is confirmed.
 */
export async function POST(
  req: Request,
  ctx: {
    params: Promise<{ id: string; travelOrderId: string }>;
  },
) {
  const { session, unauthorized } = await requireRole(["Admin", "Personnel"]);
  if (unauthorized || !session) return unauthorized;
  const moduleOff = await moduleDisabledResponse("work_plans");
  if (moduleOff) return moduleOff;
  const permissionSubject = permissionSubjectFromSession(session);
  if (
    !(await hasPermission(permissionSubject, "work_plans.submit")) &&
    !(await hasPermission(permissionSubject, "work_plans.update"))
  ) {
    return NextResponse.json(
      { error: "Missing work_plans.submit or work_plans.update permission." },
      { status: 403 },
    );
  }
  const perms = await resolveOpsPermissions(session);
  const { id, travelOrderId } = await ctx.params;

  const kpi = await prisma.kpiMaintenance.findUnique({
    where: { id },
    select: { id: true, assignedAgentId: true },
  });
  if (!kpi) {
    return NextResponse.json({ error: "Task not found." }, { status: 404 });
  }

  const order = await findTravelOrderById(travelOrderId);
  if (!order || order.kpiMaintenanceId !== id) {
    return NextResponse.json({ error: "Travel order not found." }, { status: 404 });
  }

  const operatorId = perms.operator?.id ?? null;
  const workPlan = isWorkPlanOrder(order);
  const canAccess =
    perms.canAssignWork ||
    kpi.assignedAgentId === operatorId ||
    isTravelOrderTraveler(operatorId, order);
  if (!canAccess) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const decision = travelOrderAddLocationDecision({
    status: order.status,
    kpiSubmittedAt: order.kpiSubmittedAt,
    operatorAgentId: operatorId,
    travelerAgentIds: order.travelerAgentIds,
    createdByAgentId: order.createdByAgentId,
    canAssignWork: perms.canAssignWork,
    workPlan,
    locationCount: order.locations.length,
  });
  if (!decision.ok) {
    const status = decision.error.startsWith("Only ") ? 403 : 400;
    return NextResponse.json({ error: decision.error }, { status });
  }

  const body = (await req.json().catch(() => ({}))) as { label?: unknown };
  const label = typeof body.label === "string" ? body.label.trim() : "";
  if (!label) {
    return NextResponse.json({ error: "Enter a location name." }, { status: 400 });
  }

  try {
    const updated = await addTravelOrderLocation({ travelOrderId, label });
    if (workPlan) {
      await logWorkPlanActivity({
        orderId: travelOrderId,
        kind: "location_added",
        summary: `Added location ${label.slice(0, 300)}`,
        actorAgentId: operatorId,
        actorLabel: session.user.name,
        detail: { label: label.slice(0, 300) },
      });
    }
    const fresh = workPlan ? await findTravelOrderById(travelOrderId) : updated;
    return NextResponse.json({
      travelOrder: serializeTravelOrder(fresh ?? updated),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Could not add location.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
