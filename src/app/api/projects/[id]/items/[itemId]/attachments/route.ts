import { NextResponse } from "next/server";
import { requireSession } from "@/lib/access";
import { permissionDenied } from "@/modules/platform/rbac/permissions";
import {
  appendProjectItemAttachments,
  resolveProjectViewer,
} from "@/modules/projects/project-service";

const BOARD_ROLES = ["SuperAdmin", "HighAdmin", "Admin", "Personnel"];

type Ctx = { params: Promise<{ id: string; itemId: string }> };

/** POST multipart — paste/drop/browse attachments onto a project item. */
export async function POST(req: Request, ctx: Ctx) {
  const session = await requireSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!BOARD_ROLES.includes(session.user.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const denied = await permissionDenied(session, "projects.update");
  if (denied) return denied;

  const { id, itemId } = await ctx.params;
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Invalid multipart body" }, { status: 400 });

  const files = form
    .getAll("attachment")
    .concat(form.getAll("file"), form.getAll("screenshot"))
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);

  const viewer = await resolveProjectViewer(session);
  const author =
    session.user.name?.trim() || session.user.email?.trim() || session.user.role || "User";
  const result = await appendProjectItemAttachments(viewer, id, itemId, files, author);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ project: result.project, attachments: result.attachments });
}
