import { randomUUID } from "crypto";
import { mkdir, unlink, writeFile } from "fs/promises";
import path from "path";
import {
  isSafeStoredFileName,
  type ProjectItemAttachmentMeta,
} from "@/modules/projects/project-item-attachments-shared";

export {
  MAX_PROJECT_ATTACHMENT_BYTES,
  MAX_PROJECT_ATTACHMENTS_PER_ITEM,
  PROJECT_ATTACHMENT_ACCEPT,
  parseProjectItemAttachments,
  validateProjectAttachmentFile,
  type ProjectItemAttachmentMeta,
} from "@/modules/projects/project-item-attachments-shared";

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
