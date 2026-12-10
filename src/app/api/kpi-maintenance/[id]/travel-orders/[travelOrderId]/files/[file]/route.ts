import { NextResponse } from "next/server";
import { createReadStream, existsSync } from "fs";
import path from "path";
import { Readable } from "stream";
import { requireRole } from "@/lib/access";
import { permissionDenied } from "@/modules/platform/rbac/permissions";
import { resolveOpsPermissions } from "@/lib/ops-permissions";
import { isIntakeAttachmentImage } from "@/modules/requests/ticket-intake-screenshots-meta";
import { findTravelOrderById, travelOrderExistsForKpi } from "@/modules/work-plans/travel-order-db";
import { travelOrderUploadDir } from "@/modules/work-plans/travel-order-uploads";

function guessMimeFromStoredName(storedFileName: string): string {
  const lower = storedFileName.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".docx"))
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (lower.endsWith(".doc")) return "application/msword";
  if (lower.endsWith(".xlsx"))
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (lower.endsWith(".xls")) return "application/vnd.ms-excel";
  if (lower.endsWith(".pptx"))
    return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  if (lower.endsWith(".ppt")) return "application/vnd.ms-powerpoint";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".txt")) return "text/plain";
  return "application/octet-stream";
}

/** GET attachment for a travel order (order-level or location visit image). */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string; travelOrderId: string; file: string }> },
) {
  const { session, unauthorized } = await requireRole(["SuperAdmin", "Admin", "Personnel"]);
  if (unauthorized || !session) return unauthorized;
  const denied = await permissionDenied(session, "work_plans.read");
  if (denied) return denied;
  const { id, travelOrderId, file } = await ctx.params;
  const storedFileName = path.basename(file);
  if (!storedFileName || storedFileName !== file) {
    return NextResponse.json({ error: "Invalid file name." }, { status: 400 });
  }

  const exists = await travelOrderExistsForKpi(travelOrderId, id);
  if (!exists) return NextResponse.json({ error: "Travel order not found." }, { status: 404 });

  const fullPath = path.join(travelOrderUploadDir(id, travelOrderId), storedFileName);
  if (!existsSync(fullPath)) {
    return NextResponse.json({ error: "File not found." }, { status: 404 });
  }

  const order = await findTravelOrderById(travelOrderId);
  const perms = await resolveOpsPermissions(session);
  const actorId = perms.operator?.id ?? null;
  const isSuperAdmin = session.user.role === "SuperAdmin";
  const isInvolved = Boolean(actorId) && (
    order?.createdByAgentId === actorId ||
    order?.confirmationByAgentId === actorId ||
    order?.approvedByAgentIds.includes(actorId!) ||
    order?.approvalLevels.some((seat) => seat.agentId === actorId || seat.approvedByAgentId === actorId || seat.alternateAgentIds?.includes(actorId!)) ||
    order?.travelerAgentIds.includes(actorId!)
  );
  const canViewLocationPhotos = isSuperAdmin || Boolean(actorId && (
    order?.createdByAgentId === actorId ||
    order?.confirmationByAgentId === actorId ||
    order?.approvedByAgentIds.includes(actorId) ||
    order?.approvalLevels.some((seat) => seat.agentId === actorId || seat.approvedByAgentId === actorId || seat.alternateAgentIds?.includes(actorId))
  ));
  if (!order || (!isSuperAdmin && !isInvolved)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const orderAtt = order?.attachments?.find((a) => a.storedFileName === storedFileName);
  const locationAtt = order?.locations
    .flatMap((loc) => loc.attachments)
    .find((a) => a.storedFileName === storedFileName);
  if (!orderAtt && !locationAtt) return NextResponse.json({ error: "File not found." }, { status: 404 });
  if (locationAtt && !canViewLocationPhotos) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const mimeType =
    orderAtt?.mimeType ||
    locationAtt?.mimeType ||
    guessMimeFromStoredName(storedFileName);
  const originalName =
    orderAtt?.originalName || locationAtt?.originalName || storedFileName;
  const isImage = isIntakeAttachmentImage({
    mimeType,
    originalName,
  });
  const safeDownloadName = originalName.replace(/"/g, "").slice(0, 180) || storedFileName;

  const stream = createReadStream(fullPath);
  const webStream = Readable.toWeb(stream) as unknown as ReadableStream;
  return new NextResponse(webStream, {
    headers: {
      "Content-Type": mimeType,
      "Content-Disposition": `${isImage ? "inline" : "attachment"}; filename="${safeDownloadName}"`,
      "Cache-Control": "private, max-age=3600",
    },
  });
}
