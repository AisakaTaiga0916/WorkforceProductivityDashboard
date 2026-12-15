import { requireRole } from "@/lib/access";
import { resolveOpsPermissions } from "@/lib/ops-permissions";
import { isPersonnelGuardPortalRole } from "@/lib/staff-role";
import { isElevatedUserRole } from "@/modules/platform/auth";
import { prisma } from "@/modules/platform/db/prisma";
import { hasPermission, permissionDenied, permissionSubjectFromSession } from "@/modules/platform/rbac/permissions";
import { resolveViewerCompanyId } from "@/modules/platform/scope/company-access";
import { resolveListScopeWhere } from "@/modules/platform/scope/list-scope";
import { resolveAgentDesignatedCompanyId } from "@/modules/platform/scope/staff-company-scope";
import {
  findTravelOrdersVisibleToAgent,
  serializeTravelOrder,
} from "@/modules/work-plans/travel-order-db";
import { ensureEmployeeGuardSeeded } from "@/modules/work-plans/work-plan-gate-pass-access";
import { NextResponse } from "next/server";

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
export async function GET(req: Request) {
  const { session, unauthorized } = await requireRole([
    "SuperAdmin",
    "HighAdmin",
    "Admin",
    "Personnel",
    "Personnel-Guard",
  ]);
  if (unauthorized || !session) return unauthorized;
  await ensureEmployeeGuardSeeded();
  const readDenied = await permissionDenied(session, "work_plans.read");
  if (readDenied) return readDenied;

  try {
    await ensureWorkPlanMetaColumn();
    const perms = await resolveOpsPermissions(session);
    // Kiosk list only for Employee Guard / Personnel-Guard (not every gate_pass grant).
    const gatePassOnly = isPersonnelGuardPortalRole(session.user.role);
    if (gatePassOnly && !(await hasPermission(permissionSubjectFromSession(session), "work_plans.gate_pass"))) {
      return NextResponse.json({ error: "Missing work_plans.gate_pass permission." }, { status: 403 });
    }

    const operatorId = perms.operator?.id ?? null;
    const elevated = isElevatedUserRole(session.user.role);
    // SuperAdmin / HighAdmin get company/platform visibility — never an empty
    // personal-involvement list. Skip the id prefilter so company/allVisible
    // paths can apply.
    if (!operatorId && !elevated && gatePassOnly) {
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
    const visiblePlans =
      gatePassOnly || elevated
        ? undefined
        : await prisma.travelOrder.findMany({
            where: await resolveListScopeWhere({
              session,
              module: "work_plans",
              preference:
                new URL(req.url).searchParams.get("scope") ?? undefined,
            }),
            select: { id: true },
          });
    const rows = await findTravelOrdersVisibleToAgent({
      visibleIds: visiblePlans?.map((plan) => plan.id),
      // Elevated viewers: honor company switcher when set; otherwise platform-wide.
      companyTeamId,
      agentId: elevated ? null : operatorId,
      managerAgentIds: elevated ? undefined : perms.managerScope?.agentIds,
      gatePassOnly,
      allVisible: elevated && !companyTeamId,
    });
    return NextResponse.json(
      {
        companyTeamId,
        travelOrders: rows.map((order) => {
          const isPhotoViewer = session.user.role === "SuperAdmin" || Boolean(operatorId && (
            order.createdByAgentId === operatorId ||
            order.confirmationByAgentId === operatorId ||
            order.approvedByAgentIds.includes(operatorId) ||
            order.approvalLevels.some((seat) => seat.agentId === operatorId || seat.approvedByAgentId === operatorId || seat.alternateAgentIds?.includes(operatorId))
          ));
          return serializeTravelOrder(order, { includePhotoEvents: isPhotoViewer });
        }),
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
