import { randomUUID } from "crypto";
import { mkdir, unlink, writeFile } from "fs/promises";
import path from "path";

export const MAX_PROJECT_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_PROJECT_ATTACHMENTS_PER_ITEM = 10;
export const PROJECT_ATTACHMENT_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";

export type ProjectItemAttachmentMeta = {
  storedFileName: string;
  originalName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
};

function isSafeStoredFileName(name: string): boolean {
  if (!name || name.includes("..")) return false;
  return !name.includes("/") && !name.includes("\\");
}

function allowedMime(file: File): string | null {
  const type = (file.type || "").toLowerCase();
  const name = file.name.toLowerCase();
  if (type === "image/jpeg" || /\.jpe?g$/i.test(name)) return "image/jpeg";
  if (type === "image/png" || /\.png$/i.test(name)) return "image/png";
  if (type === "image/webp" || /\.webp$/i.test(name)) return "image/webp";
  if (type === "application/pdf" || /\.pdf$/i.test(name)) return "application/pdf";
  return null;
}

export function parseProjectItemAttachments(raw: unknown): ProjectItemAttachmentMeta[] {
  if (!Array.isArray(raw)) return [];
  const out: ProjectItemAttachmentMeta[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const o = entry as Record<string, unknown>;
    const storedFileName = typeof o.storedFileName === "string" ? o.storedFileName : "";
    const mimeType = typeof o.mimeType === "string" ? o.mimeType : "";
    if (!isSafeStoredFileName(storedFileName) || !mimeType) continue;
    out.push({
      storedFileName,
      originalName: typeof o.originalName === "string" ? o.originalName : storedFileName,
      mimeType,
      size: typeof o.size === "number" ? o.size : 0,
      uploadedAt: typeof o.uploadedAt === "string" ? o.uploadedAt : "",
    });
  }
  return out;
}

export function validateProjectAttachmentFile(
  file: File,
): { ok: true; mimeType: string } | { ok: false; error: string } {
  if (file.size <= 0) return { ok: false, error: "Attachment file is required." };
  if (file.size > MAX_PROJECT_ATTACHMENT_BYTES) {
    return { ok: false, error: "Attachments must not exceed 10MB." };
  }
  const mimeType = allowedMime(file);
  if (!mimeType) {
    return { ok: false, error: "Attachments must be JPEG, PNG, WebP, or PDF." };
  }
  return { ok: true, mimeType };
}

export function projectItemAttachmentsUploadDir(projectId: string, itemId: string): string {
  return path.join(process.cwd(), "uploads", "projects", projectId, "items", itemId);
}

export async function persistProjectItemAttachment(
  projectId: string,
  itemId: string,
  file: File,
  mimeType: string,
): Promise<ProjectItemAttachmentMeta> {
  const ext =
    mimeType === "image/png"
      ? ".png"
      : mimeType === "image/webp"
        ? ".webp"
        : mimeType === "application/pdf"
          ? ".pdf"
          : ".jpg";
  const storedFileName = `${randomUUID()}${ext}`;
  const dir = projectItemAttachmentsUploadDir(projectId, itemId);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, storedFileName), Buffer.from(await file.arrayBuffer()));
  return {
    storedFileName,
    originalName: file.name.slice(0, 200) || storedFileName,
    mimeType,
    size: file.size,
    uploadedAt: new Date().toISOString(),
  };
}

export async function deleteProjectItemAttachmentFile(
  projectId: string,
  itemId: string,
  storedFileName: string,
): Promise<void> {
  if (!isSafeStoredFileName(storedFileName)) return;
  try {
    await unlink(path.join(projectItemAttachmentsUploadDir(projectId, itemId), storedFileName));
  } catch {
    /* file may already be gone */
  }
}
