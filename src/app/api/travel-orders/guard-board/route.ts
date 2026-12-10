import { NextResponse } from "next/server";
import { requirePermission } from "@/modules/platform/rbac/permissions";
import { resolveOpsPermissions } from "@/lib/ops-permissions";
import { ensureEmployeeGuardSeeded } from "@/modules/work-plans/work-plan-gate-pass-access";
import {
  findTravelOrdersVisibleToAgent,
  serializeTravelOrder,
} from "@/modules/work-plans/travel-order-db";
import { TRAVEL_ORDER_STATUS } from "@/modules/work-plans/travel-order";
import { isPersonnelGuardPortalRole } from "@/lib/staff-role";

/**
 * GET /api/travel-orders/guard-board
 *
 * Guard-only board of Work Plans / Travel Orders eligible for Gate Pass IN/OUT capture.
 *
 * Eligibility (Phase 1.1):
 *   - gatePassIncluded === true (gate pass is in use)
 *   - status === APPROVED (trip is running; excludes SUBMITTED pending-approval and
 *     drafts / CANCELLED / REJECTED / CONFIRMED)
 *
 * Permission (Phase 1.2):
 *   - Requires `work_plans.gate_pass`. Anyone else (requestors, travelers, Personnel
 *     without guard grant) gets 403.
 *
 * Payload (Phase 1.3): card fields via serializeTravelOrder — orderRequest (activity),
 * createdBy / createdByAgent (requestor), travelers (personnel), locations, vehicle /
 * driver, estDepartureAt / estArrivalAt, status, actualDepartureStartedAt / END (IN/OUT).
 *
 * Phase 1.4: no link is added to requestor/traveler chrome; endpoint itself is
 * permission-gated so non-guards receive 403.
 *
 * Board state: no actual start = OUT / waiting START; start without end = IN / waiting END.
 * Completed trips are omitted from the board.
 */
export async function GET() {
  await ensureEmployeeGuardSeeded();
  const { session, unauthorized } = await requirePermission("work_plans.read", "work_plans.gate_pass");
  if (!session) {
    // `unauthorized` is null only for a valid session; keep the narrow return type.
    return unauthorized ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isPersonnelGuardPortalRole(session.user.role)) {
    return NextResponse.json({ error: "Employee Guard access is required." }, { status: 403 });
  }

  try {
    const perms = await resolveOpsPermissions(session);
    const operatorId = perms.operator?.id ?? null;

    // Guard board is site-wide: guards may not have a merged company match.
    const rows = await findTravelOrdersVisibleToAgent({
      companyTeamId: null,
      agentId: operatorId,
      gatePassOnly: true,
      allVisible: false,
    });

    // Eligibility: gate pass opted in AND running (APPROVED). SUBMITTED plans are
    // awaiting approval — guards do not capture IN/OUT until fully approved.
    const eligible = rows.filter(
      (row) =>
        row.gatePassIncluded === true && row.status === TRAVEL_ORDER_STATUS.APPROVED,
    );

    return NextResponse.json({
      travelOrders: eligible.map((row) => serializeTravelOrder(row)),
    });
  } catch (err) {
    console.error("[api/travel-orders/guard-board] list failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not load guard board." },
      { status: 500 },
    );
  }
}
