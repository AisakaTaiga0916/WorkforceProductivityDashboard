"use client";

import { useState } from "react";
import { ClipboardFileDropZone } from "@/components/uploads/ClipboardFileDropZone";
import {
  MAX_PROJECT_ATTACHMENTS_PER_ITEM,
  PROJECT_ATTACHMENT_ACCEPT,
  type ProjectItemAttachmentMeta,
} from "@/modules/projects/project-item-attachments-shared";
import type { ProjectDto } from "@/modules/projects/project-service";

type ProjectItemAttachmentsProps = {
  projectId: string;
  itemId: string;
  attachments: ProjectItemAttachmentMeta[];
  disabled?: boolean;
  onProject: (project: ProjectDto) => void;
};

export function ProjectItemAttachments({
  projectId,
  itemId,
  attachments,
  disabled = false,
  onProject,
}: ProjectItemAttachmentsProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remaining = Math.max(0, MAX_PROJECT_ATTACHMENTS_PER_ITEM - attachments.length);
  const base = `/api/projects/${encodeURIComponent(projectId)}/items/${encodeURIComponent(itemId)}/attachments`;

  async function uploadFiles(files: File[]) {
    if (disabled || busy || files.length === 0 || remaining <= 0) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      for (const file of files.slice(0, remaining)) form.append("attachment", file);
      const res = await fetch(base, { method: "POST", body: form });
      const json = (await res.json().catch(() => null)) as
        | { project?: ProjectDto; error?: string }
        | null;
      if (!res.ok || !json?.project) {
        setError(json?.error ?? "Upload failed");
        return;
      }
      onProject(json.project);
    } finally {
      setBusy(false);
    }
  }

  async function removeAttachment(storedFileName: string) {
    if (disabled || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${base}/${encodeURIComponent(storedFileName)}`, {
        method: "DELETE",
      });
      const json = (await res.json().catch(() => null)) as
        | { project?: ProjectDto; error?: string }
        | null;
      if (!res.ok || !json?.project) {
        setError(json?.error ?? "Could not remove attachment");
        return;
      }
      onProject(json.project);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 rounded-lg border border-zinc-200 bg-zinc-50/70 p-2 dark:border-zinc-800 dark:bg-zinc-950/40">
      <p className="text-[10px] font-bold uppercase tracking-wide text-zinc-600 dark:text-zinc-400">
        Attachments
      </p>
      {attachments.length > 0 ? (
        <ul className="mt-1.5 space-y-1">
          {attachments.map((meta, index) => (
            <li
              key={meta.storedFileName}
              className="flex items-center justify-between gap-2 text-[11px]"
            >
              <a
                href={`${base}/${encodeURIComponent(meta.storedFileName)}`}
                target="_blank"
                rel="noreferrer"
                className="truncate font-semibold text-orange-700 hover:underline dark:text-orange-300"
              >
                {meta.originalName || `Attachment ${index + 1}`}
              </a>
              {!disabled ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void removeAttachment(meta.storedFileName)}
                  className="shrink-0 rounded-full border border-zinc-300 px-2 py-0.5 font-semibold text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
                >
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-[10px] text-zinc-500 dark:text-zinc-400">No attachments yet</p>
      )}
      {!disabled && remaining > 0 ? (
        <div className="mt-2">
          <ClipboardFileDropZone
            disabled={disabled}
            busy={busy}
            accept={PROJECT_ATTACHMENT_ACCEPT}
            browseLabel={busy ? "Uploading…" : "Browse"}
            hint="Paste (Ctrl+V), drop files, or browse"
            onFiles={(files) => void uploadFiles(files)}
          />
        </div>
      ) : null}
      {error ? <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">{error}</p> : null}
    </div>
  );
}
