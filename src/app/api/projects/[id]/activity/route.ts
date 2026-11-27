import { NextResponse } from "next/server";
import { requireSession } from "@/lib/access";
import { permissionDenied } from "@/modules/platform/rbac/permissions";
import {
  listProjectActivitiesForViewer,
  resolveProjectViewer,
} from "@/modules/projects/project-service";

const BOARD_ROLES = ["SuperAdmin", "HighAdmin", "Admin", "Personnel"];

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!BOARD_ROLES.includes(session.user.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const denied = await permissionDenied(session, "projects.read");
  if (denied) return denied;

  const { id } = await ctx.params;
  const takeRaw = Number(new URL(req.url).searchParams.get("take") ?? "40");
  const take = Number.isFinite(takeRaw) ? takeRaw : 40;
  const viewer = await resolveProjectViewer(session);
  const activities = await listProjectActivitiesForViewer(viewer, id, take);
  if (!activities) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  return NextResponse.json({ activities });
}
