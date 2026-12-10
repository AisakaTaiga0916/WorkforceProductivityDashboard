import { randomUUID } from "crypto";
import { mkdir, rm, writeFile } from "fs/promises";
import path from "path";
import sharp from "sharp";
import type { TaskScreenshotMetaItem } from "@/modules/tasks/task-screenshot-meta";
import {
  MAX_SCREENSHOT_BYTES,
  isAllowedIntakeAttachment,
} from "@/modules/requests/ticket-intake-screenshots-constants";
import type { TravelOrderFileAttachment } from "@/modules/work-plans/travel-order";
import { MAX_TRAVEL_ORDER_ATTACHMENTS } from "@/modules/work-plans/travel-order";

export { MAX_TRAVEL_ORDER_ATTACHMENTS };

export function travelOrderUploadDir(kpiId: string, travelOrderId: string): string {
  return path.join(process.cwd(), "uploads", "kpi-maintenance", kpiId, "travel-order", travelOrderId);
}

/** Best-effort cleanup when Field Assignment create rolls back after partial uploads. */
export async function removeTravelOrderUploadDir(
  kpiId: string,
  travelOrderId: string,
): Promise<void> {
  await rm(travelOrderUploadDir(kpiId, travelOrderId), { recursive: true, force: true });
}

export async function persistTravelOrderImage(
  kpiId: string,
  travelOrderId: string,
  file: File,
): Promise<TaskScreenshotMetaItem | { error: string }> {
  const type = (file.type || "").toLowerCase();
  const isHeif = /\.(heic|heif)$/i.test(file.name) || type === "image/heic" || type === "image/heif";
  const isJpeg = type === "image/jpeg" || /\.jpe?g$/i.test(file.name);
  const isPng = type === "image/png" || /\.png$/i.test(file.name);
  const isWebp = type === "image/webp" || /\.webp$/i.test(file.name);
  if (!isHeif && !isJpeg && !isPng && !isWebp) {
    return { error: "Location photos must be JPEG, PNG, WebP, HEIC, or HEIF images." };
  }
  if (file.size <= 0 || file.size > 40 * 1024 * 1024) {
    return { error: "Source images must not exceed 40MB before compression." };
  }
  const source = Buffer.from(await file.arrayBuffer());
  let output: Buffer;
  let mimeType: "image/jpeg" | "image/png" | "image/webp";
  try {
    const image = sharp(source, { limitInputPixels: 80_000_000 }).rotate().resize({
      width: 1920,
      height: 1920,
      fit: "inside",
      withoutEnlargement: true,
    });
    if (isHeif || isJpeg) {
      mimeType = "image/jpeg";
      output = await image.jpeg({ quality: 75, mozjpeg: true }).toBuffer();
      if (output.length > 2 * 1024 * 1024) output = await sharp(output).jpeg({ quality: 65, mozjpeg: true }).toBuffer();
    } else if (isWebp) {
      mimeType = "image/webp";
      output = await image.webp({ quality: 75 }).toBuffer();
      if (output.length > 2 * 1024 * 1024) output = await sharp(output).webp({ quality: 65 }).toBuffer();
    } else {
      mimeType = "image/png";
      output = await image.png({ compressionLevel: 9, palette: true }).toBuffer();
      if (output.length > 2 * 1024 * 1024) {
        mimeType = "image/webp";
        output = await sharp(output).webp({ quality: 75 }).toBuffer();
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "unsupported image";
    return { error: `Could not process image (${message}).` };
  }
  if (output.length > 2 * 1024 * 1024) return { error: "Image is still larger than 2MB after compression." };
  const ext = mimeType === "image/png" ? ".png" : mimeType === "image/webp" ? ".webp" : ".jpg";
  const storedFileName = `${randomUUID()}${ext}`;
  const dir = travelOrderUploadDir(kpiId, travelOrderId);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, storedFileName), output);
  return {
    storedFileName,
    originalName: file.name.slice(0, 200) || storedFileName,
    mimeType,
    size: output.length,
    uploadedAt: new Date().toISOString(),
  };
}

function guessAttachmentExt(mime: string, fallbackName: string): string {
  const fromName = path.extname(fallbackName);
  if (fromName && fromName.length <= 8) return fromName;
  const t = mime.toLowerCase();
  if (t.includes("png")) return ".png";
  if (t.includes("jpeg") || t.includes("jpg")) return ".jpg";
  if (t.includes("gif")) return ".gif";
  if (t.includes("webp")) return ".webp";
  if (t.includes("pdf")) return ".pdf";
  if (t.includes("wordprocessingml") || t.includes("msword")) return ".docx";
  if (t.includes("spreadsheetml") || t.includes("ms-excel")) return ".xlsx";
  if (t.includes("presentationml") || t.includes("ms-powerpoint")) return ".pptx";
  if (t.includes("csv")) return ".csv";
  if (t.includes("text/plain")) return ".txt";
  if (t.includes("rtf")) return ".rtf";
  return ".bin";
}

function resolveAttachmentMime(file: File): string {
  const t = (file.type || "").trim();
  if (t) return t;
  const name = file.name.toLowerCase();
  if (/\.pdf$/i.test(name)) return "application/pdf";
  if (/\.docx$/i.test(name))
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (/\.doc$/i.test(name)) return "application/msword";
  if (/\.xlsx$/i.test(name))
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (/\.xls$/i.test(name)) return "application/vnd.ms-excel";
  if (/\.pptx$/i.test(name))
    return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  if (/\.ppt$/i.test(name)) return "application/vnd.ms-powerpoint";
  if (/\.csv$/i.test(name)) return "text/csv";
  if (/\.txt$/i.test(name)) return "text/plain";
  if (/\.png$/i.test(name)) return "image/png";
  if (/\.jpe?g$/i.test(name)) return "image/jpeg";
  if (/\.gif$/i.test(name)) return "image/gif";
  if (/\.webp$/i.test(name)) return "image/webp";
  if (/\.(heic|heif)$/i.test(name)) return "image/heic";
  return "application/octet-stream";
}

/** Order-level supporting file (image or document). */
export async function persistTravelOrderAttachment(
  kpiId: string,
  travelOrderId: string,
  file: File,
): Promise<TravelOrderFileAttachment | { error: string }> {
  if (file.size <= 0) {
    return { error: "Empty files cannot be attached." };
  }
  if (file.size > MAX_SCREENSHOT_BYTES) {
    return { error: "Each attachment must be at most 5MB." };
  }
  const mimeType = resolveAttachmentMime(file);
  if (!isAllowedIntakeAttachment(mimeType, file.name)) {
    return {
      error: "Attachments must be images or documents (PDF, Word, Excel, PowerPoint, CSV, TXT).",
    };
  }
  const ext = guessAttachmentExt(mimeType, file.name);
  const storedFileName = `${randomUUID()}${ext}`;
  const dir = travelOrderUploadDir(kpiId, travelOrderId);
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
