import { NextResponse } from "next/server";
import { requireRole } from "@/lib/access";
import { resolveOpsPermissions } from "@/lib/ops-permissions";
import {
  hasPermission,
  permissionDenied,
  permissionSubjectFromSession,
} from "@/modules/platform/rbac/permissions";
import {
  canApproveTravelOrderNow,
  canConfirmTravelOrderNow,
  getOperatorActionableApprovalLevel,
  hasHierarchicalApprovals,
  TRAVEL_ORDER_STATUS,
} from "@/modules/work-plans/travel-order";
import { serializeTravelOrder } from "@/modules/work-plans/travel-order-db";
import { findTravelOrderVisibleToSession } from "@/modules/work-plans/work-plan-record-access";

/**
 * GET /api/travel-orders/:id — single travel order / work plan for preview + act.
 */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { session, unauthorized } = await requireRole([
    "SuperAdmin",
    "HighAdmin",
    "Admin",
    "Personnel",
    "Personnel-Guard",
  ]);
  if (unauthorized || !session) return unauthorized;
  const denied = await permissionDenied(session, "work_plans.read");
  if (denied) return denied;

  const { id } = await ctx.params;
  const orderId = typeof id === "string" ? id.trim() : "";
  if (!orderId) {
    return NextResponse.json({ error: "Missing travel order id." }, { status: 400 });
  }

  const order = await findTravelOrderVisibleToSession(session, orderId);
  if (!order) {
    return NextResponse.json({ error: "Travel order not found." }, { status: 404 });
  }

  const perms = await resolveOpsPermissions(session);
  const operatorAgentId = perms.operator?.id ?? null;
  const canAssignWork = perms.canAssignWork === true;
  const approveAllowed = await hasPermission(
    permissionSubjectFromSession(session),
    "work_plans.approve",
  );
  const levels = order.approvalLevels ?? [];
  const actionable = hasHierarchicalApprovals(levels)
    ? getOperatorActionableApprovalLevel(levels, operatorAgentId, {
        canAssignWork,
      })
    : null;
  const canApprove =
    approveAllowed &&
    canApproveTravelOrderNow(operatorAgentId, order, { canAssignWork });
  const canConfirm =
    approveAllowed &&
    order.status === TRAVEL_ORDER_STATUS.APPROVED &&
    canConfirmTravelOrderNow(operatorAgentId, order, { canAssignWork });

  return NextResponse.json({
    travelOrder: serializeTravelOrder(order),
    viewer: {
      agentId: operatorAgentId,
      canApprove,
      canConfirm,
      actionableLevel: actionable?.level ?? null,
    },
  });
}
