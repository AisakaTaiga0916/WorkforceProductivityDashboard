import { NextResponse } from "next/server";
import { requireRole } from "@/lib/access";
import { isDashboardTabId, parseDashboardPage } from "@/modules/dashboard/dashboard-tabs";
import {
  loadDashboardTabPage,
  resolveDashboardViewer,
} from "@/modules/dashboard/dashboard-tabs-server";

export const dynamic = "force-dynamic";

/** One page of a dashboard tab: `?page=` (1-based). */
export async function GET(req: Request, ctx: { params: Promise<{ tab: string }> }) {
  const { session, unauthorized } = await requireRole(["SuperAdmin", "HighAdmin", "Admin", "Personnel"]);
  if (unauthorized || !session?.user) return unauthorized!;

  const { tab } = await ctx.params;
  if (!isDashboardTabId(tab)) {
    return NextResponse.json({ error: "Unknown dashboard tab" }, { status: 404 });
  }
  const viewer = await resolveDashboardViewer(session);
  if (!viewer.allowed.includes(tab)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const page = parseDashboardPage(new URL(req.url).searchParams.get("page"));
  const result = await loadDashboardTabPage(viewer, tab, page);
  return NextResponse.json(result, { headers: { "cache-control": "private, no-store" } });
}
