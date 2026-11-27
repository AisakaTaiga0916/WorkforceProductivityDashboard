import { NextResponse } from "next/server";
import { requireRole } from "@/lib/access";
import {
  loadDashboardTabSummaries,
  resolveDashboardViewer,
} from "@/modules/dashboard/dashboard-tabs-server";

export const dynamic = "force-dynamic";

/** Visible dashboard tabs for the viewer with total + "new" counts. */
export async function GET() {
  const { session, unauthorized } = await requireRole(["SuperAdmin", "HighAdmin", "Admin", "Personnel"]);
  if (unauthorized || !session?.user) return unauthorized!;

  const viewer = await resolveDashboardViewer(session);
  const tabs = await loadDashboardTabSummaries(viewer);
  return NextResponse.json({ tabs }, { headers: { "cache-control": "private, no-store" } });
}
