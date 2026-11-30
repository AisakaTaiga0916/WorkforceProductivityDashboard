import { NextResponse } from "next/server";
import { requireRole } from "@/lib/access";
import { moduleDisabledResponse } from "@/modules/platform/settings/system-modules-db";
import { findTravelOrderById, serializeTravelOrder } from "@/modules/work-plans/travel-order-db";
import { isWorkPlanOrder } from "@/modules/work-plans/work-plan";
import {
  buildWorkPlanPrintModel,
  isWorkPlanFinalPrintReady,
  workPlanFinalPrintBlockedReason,
} from "@/modules/work-plans/work-plan-print";

/**
 * GET /api/kpi-maintenance/:id/travel-orders/:travelOrderId/print
 * Returns a final Work Plan print model once management approvals are complete (APPROVED+).
 * Confirmation-upon-return does not gate print.
 */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string; travelOrderId: string }> },
) {
  const { session, unauthorized } = await requireRole(["Admin", "Personnel"]);
  if (unauthorized || !session) return unauthorized;
  const moduleOff = await moduleDisabledResponse("work_plans");
  if (moduleOff) return moduleOff;

  const { id, travelOrderId } = await ctx.params;
  const orderRow = await findTravelOrderById(travelOrderId);
  if (!orderRow || orderRow.kpiMaintenanceId !== id) {
    return NextResponse.json({ error: "Travel order not found." }, { status: 404 });
  }
  if (!isWorkPlanOrder(orderRow)) {
    return NextResponse.json(
      { error: "Print export is only available for Work Plans." },
      { status: 400 },
    );
  }

  const order = serializeTravelOrder(orderRow);
  if (!isWorkPlanFinalPrintReady(order)) {
    return NextResponse.json(
      {
        error: workPlanFinalPrintBlockedReason(order) ?? "Work Plan is not fully approved for print.",
        printReady: false,
      },
      { status: 403 },
    );
  }

  const model = buildWorkPlanPrintModel(order);
  if (!model) {
    return NextResponse.json({ error: "Could not build Work Plan print model." }, { status: 500 });
  }

  return NextResponse.json({ printReady: true, model });
}
