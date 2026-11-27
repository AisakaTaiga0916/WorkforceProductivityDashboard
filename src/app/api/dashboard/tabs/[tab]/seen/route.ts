import { NextResponse } from "next/server";
import { requireRole } from "@/lib/access";
import { isDashboardTabId } from "@/modules/dashboard/dashboard-tabs";
import {
  markDashboardTabSeen,
  resolveDashboardViewer,
} from "@/modules/dashboard/dashboard-tabs-server";

export const dynamic = "force-dynamic";

/** Records that the viewer opened a tab (clears its "new" badge). */
export async function POST(_req: Request, ctx: { params: Promise<{ tab: string }> }) {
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

  await markDashboardTabSeen(viewer, tab);
  return NextResponse.json({ ok: true });
}
