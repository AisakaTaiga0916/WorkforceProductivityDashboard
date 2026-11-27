/** Browser-safe project attachment helpers (no Node fs). */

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

export function isSafeStoredFileName(name: string): boolean {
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
