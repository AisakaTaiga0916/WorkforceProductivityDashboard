import { NextResponse } from "next/server";
import { requireRole } from "@/lib/access";
import { isElevatedUserRole } from "@/modules/platform/auth";
import { resolveOpsPermissions } from "@/lib/ops-permissions";
import { prisma } from "@/modules/platform/db/prisma";
import { resolveAgentDesignatedCompanyId } from "@/modules/platform/scope/staff-company-scope";
import { resolveViewerCompanyId } from "@/modules/platform/scope/company-access";
import { isPersonnelGuardPortalRole } from "@/lib/staff-role";
import {
  findTravelOrdersVisibleToAgent,
  serializeTravelOrder,
} from "@/modules/work-plans/travel-order-db";
import { ensureEmployeeGuardSeeded } from "@/modules/work-plans/work-plan-gate-pass-access";

/** Dev/Windows: add work_plan_meta if migrations have not run yet. */
let workPlanMetaColumnReady = false;
async function ensureWorkPlanMetaColumn(): Promise<void> {
  if (workPlanMetaColumnReady) return;
  try {
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "travel_orders" ADD COLUMN IF NOT EXISTS "work_plan_meta" JSONB;
    `);
  } catch {
    /* ignore — list still runs; missing column is handled by query fallback */
  } finally {
    workPlanMetaColumnReady = true;
  }
}

/**
 * GET /api/travel-orders
 * Lists travel orders where the caller is requestor, traveler/driver,
 * designated approver, or confirmer (not company-wide).
 * Personnel-Guard sees SUBMITTED (pending approval) and APPROVED Work Plans.
 * Elevated admins without an agent row get the platform-wide list.
 */
export async function GET() {
  const { session, unauthorized } = await requireRole([
    "SuperAdmin",
    "HighAdmin",
    "Admin",
    "Personnel",
    "Personnel-Guard",
  ]);
  if (unauthorized || !session) return unauthorized;

  try {
    await ensureEmployeeGuardSeeded();
    await ensureWorkPlanMetaColumn();
    const perms = await resolveOpsPermissions(session);
    // Kiosk list only for Employee Guard / Personnel-Guard (not every gate_pass grant).
    const gatePassOnly = isPersonnelGuardPortalRole(session.user.role);

    const operatorId = perms.operator?.id ?? null;
    // SuperAdmin / HighAdmin have no agent row and no company scope — give them the
    // full platform list instead of an empty one.
    const allVisible = !operatorId && isElevatedUserRole(session.user.role);
    if (!operatorId && !allVisible) {
      return NextResponse.json({ travelOrders: [], companyTeamId: null });
    }

    // Work plans are created in the viewer's current company (switcher).
    const companyTeamId = gatePassOnly
      ? null
      : ((await resolveViewerCompanyId(session)) ??
        (operatorId
          ? await resolveAgentDesignatedCompanyId(operatorId).catch(async (err) => {
              console.warn("[api/travel-orders] default company lookup failed:", err);
              const agent = await prisma.agent.findUnique({
                where: { id: operatorId },
                select: { teamId: true },
              });
              return agent?.teamId ?? null;
            })
          : null));
    const rows = await findTravelOrdersVisibleToAgent({
      companyTeamId,
      agentId: operatorId,
      managerAgentIds: perms.managerScope?.agentIds,
      gatePassOnly,
      allVisible,
    });
    return NextResponse.json(
      {
        companyTeamId,
        travelOrders: rows.map(serializeTravelOrder),
      },
      {
        headers: {
          // Role-scoped payload — never let browsers/SW reuse another role's list.
          "Cache-Control": "private, no-store",
        },
      },
    );
  } catch (err) {
    console.error("[api/travel-orders] list failed:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Could not load travel orders.",
      },
      { status: 500 },
    );
  }
}
