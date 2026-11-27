import { readFile } from "fs/promises";
import path from "path";
import { NextResponse } from "next/server";
import { requireSession } from "@/lib/access";
import { permissionDenied } from "@/modules/platform/rbac/permissions";
import {
  findProjectItemForViewer,
  removeProjectItemAttachment,
  resolveProjectViewer,
} from "@/modules/projects/project-service";
import {
  parseProjectItemAttachments,
  projectItemAttachmentsUploadDir,
} from "@/modules/projects/project-item-attachments";

const BOARD_ROLES = ["SuperAdmin", "HighAdmin", "Admin", "Personnel"];

type Ctx = { params: Promise<{ id: string; itemId: string; file: string }> };

function safeFileName(fileParam: string): string | null {
  try {
    const storedFileName = path.basename(decodeURIComponent(fileParam));
    if (!storedFileName || storedFileName.includes("..")) return null;
    return storedFileName;
  } catch {
    return null;
  }
}

/** GET — download / view a project item attachment. */
export async function GET(_req: Request, ctx: Ctx) {
  const session = await requireSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!BOARD_ROLES.includes(session.user.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const denied = await permissionDenied(session, "projects.read");
  if (denied) return denied;

  const { id, itemId, file: fileParam } = await ctx.params;
  const storedFileName = safeFileName(fileParam);
  if (!storedFileName) return NextResponse.json({ error: "Invalid file." }, { status: 400 });

  const viewer = await resolveProjectViewer(session);
  const item = await findProjectItemForViewer(viewer, id, itemId);
  if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const meta = parseProjectItemAttachments(item.attachments).find(
    (a) => a.storedFileName === storedFileName,
  );
  if (!meta) return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    const buf = await readFile(
      path.join(projectItemAttachmentsUploadDir(id, itemId), storedFileName),
    );
    return new NextResponse(buf, {
      headers: {
        "Content-Type": meta.mimeType,
        "Content-Disposition": `inline; filename="${meta.originalName.replace(/"/g, "")}"`,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}

/** DELETE — remove one attachment from a project item. */
export async function DELETE(_req: Request, ctx: Ctx) {
  const session = await requireSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!BOARD_ROLES.includes(session.user.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const denied = await permissionDenied(session, "projects.update");
  if (denied) return denied;

  const { id, itemId, file: fileParam } = await ctx.params;
  const storedFileName = safeFileName(fileParam);
  if (!storedFileName) return NextResponse.json({ error: "Invalid file." }, { status: 400 });

  const viewer = await resolveProjectViewer(session);
  const author =
    session.user.name?.trim() || session.user.email?.trim() || session.user.role || "User";
  const result = await removeProjectItemAttachment(viewer, id, itemId, storedFileName, author);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ project: result.project, attachments: result.attachments });
}
