import { NextResponse } from "next/server";
import { requireSession } from "@/lib/access";
import { requirePermission } from "@/modules/platform/rbac/permissions";
import { getWorkPlanApprovalSettings, setWorkPlanApprovalSettings } from "@/modules/platform/settings/work-plan-approval-settings-db";
import { parseWorkPlanApprovalSettings } from "@/modules/platform/settings/work-plan-approval-settings";

export async function GET() {
  const session = await requireSession();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(await getWorkPlanApprovalSettings(), {
    headers: { "Cache-Control": "private, max-age=15, stale-while-revalidate=30" },
  });
}

export async function PUT(req: Request) {
  const { unauthorized } = await requirePermission("settings.update");
  if (unauthorized) return unauthorized;

  const body = (await req.json().catch(() => ({}))) as unknown;
  const settings = parseWorkPlanApprovalSettings(body);
  const incoming =
    body && typeof body === "object"
      ? (body as { parentBudgetThreshold?: unknown }).parentBudgetThreshold
      : undefined;
  if (
    typeof incoming !== "number" ||
    !Number.isFinite(incoming) ||
    incoming < 0
  ) {
    return NextResponse.json(
      { error: "Budget threshold must be a non-negative number." },
      { status: 400 },
    );
  }

  return NextResponse.json(await setWorkPlanApprovalSettings(settings));
}
