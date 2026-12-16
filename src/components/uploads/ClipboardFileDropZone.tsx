"use client";

import { useCallback, useRef, useState, type DragEvent, type ReactNode } from "react";
import { cn } from "@/lib/cn";

type ClipboardFileDropZoneProps = {
  disabled?: boolean;
  accept?: string;
  multiple?: boolean;
  busy?: boolean;
  browseLabel?: string;
  hint?: string;
  className?: string;
  children?: ReactNode;
  onFiles: (files: File[]) => void;
  /** Called when the user provided files but none matched `accept`. */
  onRejected?: () => void;
  /** Opens the hidden file input (optional external trigger). */
  inputId?: string;
  /** Mobile/camera capture hint for the hidden file input. */
  capture?: boolean | "user" | "environment";
};

function filesFromClipboard(data: DataTransfer | null): File[] {
  if (!data) return [];
  const out: File[] = [];
  if (data.files?.length) {
    for (const file of Array.from(data.files)) out.push(file);
  }
  if (out.length === 0 && data.items?.length) {
    for (const item of Array.from(data.items)) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file) out.push(file);
    }
  }
  return out;
}

function filterAccepted(files: File[], accept?: string): File[] {
  if (!accept?.trim()) return files;
  const tokens = accept.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (tokens.length === 0) return files;
  return files.filter((file) => {
    const type = (file.type || "").toLowerCase();
    const name = file.name.toLowerCase();
    return tokens.some((token) => {
      if (token.endsWith("/*")) return type.startsWith(token.slice(0, -1));
      if (token.startsWith(".")) return name.endsWith(token);
      return type === token;
    });
  });
}

/** Paste / drag-drop primary; Browse stays as a secondary file-picker control. */
export function ClipboardFileDropZone({
  disabled = false,
  accept,
  multiple = true,
  busy = false,
  browseLabel = "Browse",
  hint = "Paste (Ctrl+V), drop files here, or browse",
  className,
  children,
  onFiles,
  onRejected,
  inputId,
  capture,
}: ClipboardFileDropZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const locked = disabled || busy;

  const emit = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      const next = filterAccepted(files, accept);
      if (next.length === 0) {
        onRejected?.();
        return;
      }
      onFiles(multiple ? next : next.slice(0, 1));
    },
    [accept, multiple, onFiles, onRejected],
  );

  function onPaste(e: React.ClipboardEvent) {
    if (locked) return;
    const files = filesFromClipboard(e.clipboardData);
    if (files.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    emit(files);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    if (locked) return;
    emit(Array.from(e.dataTransfer.files ?? []));
  }

  return (
    <div
      tabIndex={locked ? -1 : 0}
      onPaste={onPaste}
      onDragEnter={(e) => {
        e.preventDefault();
        if (!locked) setDragOver(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!locked) setDragOver(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setDragOver(false);
      }}
      onDrop={onDrop}
      className={cn(
        "rounded-lg border border-dashed px-2 py-2 outline-none transition focus-visible:border-orange-400 focus-visible:ring-2 focus-visible:ring-orange-500/20",
        dragOver
          ? "border-orange-400 bg-orange-50/80 dark:border-orange-500 dark:bg-orange-950/40"
          : "border-zinc-300 bg-white/60 dark:border-zinc-700 dark:bg-zinc-950/40",
        locked && "cursor-not-allowed opacity-60",
        className,
      )}
    >
      {children}
      <p className="text-[10px] text-zinc-500 dark:text-zinc-400">{busy ? "Uploading…" : hint}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={locked}
          onClick={(e) => {
            e.stopPropagation();
            inputRef.current?.click();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          className={cn(
            "inline-flex rounded-full bg-orange-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-orange-500",
            locked && "cursor-not-allowed opacity-60 hover:bg-orange-600",
          )}
        >
          {browseLabel}
        </button>
      </div>
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        multiple={multiple}
        accept={accept}
        capture={capture === undefined ? undefined : capture}
        disabled={locked}
        onChange={(e) => {
          e.stopPropagation();
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          emit(files);
        }}
        className="sr-only"
        aria-label={browseLabel}
      />
    </div>
  );
}
