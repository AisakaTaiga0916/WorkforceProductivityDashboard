/**
 * Per-record Work Plan visibility — same company + involvement rules as the
 * Work Plan list (`resolveListScopeWhere` for `work_plans`).
 *
 * Out-of-scope IDs return null so routes can respond with 404 (no enumeration).
 */

import type { Session } from "next-auth";
import { prisma } from "@/modules/platform/db/prisma";
import { resolveListScopeWhere } from "@/modules/platform/scope/list-scope";
import {
  findTravelOrderById,
  type TravelOrderRow,
} from "@/modules/work-plans/travel-order-db";

export async function isTravelOrderIdVisibleToSession(
  session: Session,
  travelOrderId: string,
  opts?: {
    preference?: unknown;
    kpiMaintenanceId?: string | null;
  },
): Promise<boolean> {
  const id = travelOrderId.trim();
  if (!id) return false;
  const scopeWhere = await resolveListScopeWhere({
    session,
    module: "work_plans",
    preference: opts?.preference,
  });
  const kpiId = opts?.kpiMaintenanceId?.trim();
  const row = await prisma.travelOrder.findFirst({
    where: {
      AND: [
        { id },
        scopeWhere,
        ...(kpiId ? [{ kpiMaintenanceId: kpiId }] : []),
      ],
    },
    select: { id: true },
  });
  return row != null;
}

/**
 * Load a travel order only when it falls inside the viewer's list scope.
 * Returns null when missing or outside scope (callers → 404).
 */
export async function findTravelOrderVisibleToSession(
  session: Session,
  travelOrderId: string,
  opts?: {
    preference?: unknown;
    kpiMaintenanceId?: string | null;
  },
): Promise<TravelOrderRow | null> {
  const id = travelOrderId.trim();
  if (!id) return null;
  if (!(await isTravelOrderIdVisibleToSession(session, id, opts))) {
    return null;
  }
  const order = await findTravelOrderById(id);
  if (!order) return null;
  const kpiId = opts?.kpiMaintenanceId?.trim();
  if (kpiId && order.kpiMaintenanceId !== kpiId) return null;
  return order;
}
