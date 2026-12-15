import { NextResponse } from "next/server";
import { requireSession } from "@/lib/access";
import { requirePermission } from "@/modules/platform/rbac/permissions";
import {
  getWorkPlanApprovalSettings,
  setWorkPlanApprovalSettings,
} from "@/modules/platform/settings/work-plan-approval-settings-db";
import { parseWorkPlanApprovalSettings } from "@/modules/platform/settings/work-plan-approval-settings";

export async function GET() {
  const session = await requireSession();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(await getWorkPlanApprovalSettings(), {
    headers: {
      "Cache-Control": "private, max-age=15, stale-while-revalidate=30",
    },
  });
}

export async function PUT(req: Request) {
  const { unauthorized } = await requirePermission("settings.update");
  if (unauthorized) return unauthorized;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const existing = await getWorkPlanApprovalSettings();
  const incomingThreshold = body.parentBudgetThreshold;
  if (
    typeof incomingThreshold !== "number" ||
    !Number.isFinite(incomingThreshold) ||
    incomingThreshold < 0
  ) {
    return NextResponse.json(
      { error: "Budget threshold must be a non-negative number." },
      { status: 400 },
    );
  }

  const settings = parseWorkPlanApprovalSettings({
    parentBudgetThreshold: incomingThreshold,
    hrEligibleTeamIds: Object.prototype.hasOwnProperty.call(
      body,
      "hrEligibleTeamIds",
    )
      ? body.hrEligibleTeamIds
      : existing.hrEligibleTeamIds,
    absentNextEligibleTeamIds: Object.prototype.hasOwnProperty.call(
      body,
      "absentNextEligibleTeamIds",
    )
      ? body.absentNextEligibleTeamIds
      : existing.absentNextEligibleTeamIds,
    absentNextAllowRequestor: Object.prototype.hasOwnProperty.call(
      body,
      "absentNextAllowRequestor",
    )
      ? body.absentNextAllowRequestor
      : existing.absentNextAllowRequestor,
    dropLastApproverWhenMultiple: Object.prototype.hasOwnProperty.call(
      body,
      "dropLastApproverWhenMultiple",
    )
      ? body.dropLastApproverWhenMultiple
      : existing.dropLastApproverWhenMultiple,
  });

  return NextResponse.json(await setWorkPlanApprovalSettings(settings));
}
