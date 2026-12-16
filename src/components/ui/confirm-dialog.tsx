"use client";

import { useRef, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/**
 * In-app confirm for destructive actions. Focus is trapped while open, Cancel
 * receives initial focus, and Esc or an overlay click cancels unless `busy`.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  children,
  confirmLabel,
  cancelLabel = "Cancel",
  tone = "danger",
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "danger" | "default";
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
    >
      <DialogPrimitive.Portal>
        {/* Above AgentTicketModalShell (z-[100]) so confirms are not trapped behind the request. */}
        <DialogPrimitive.Overlay className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-[1px]" />
        <DialogPrimitive.Content
          onOpenAutoFocus={(event) => {
            // Job Output / constructive confirms focus the primary action;
            // destructive confirms keep Cancel focused for safer Esc/Enter.
            if (tone === "default") return;
            event.preventDefault();
            cancelRef.current?.focus();
          }}
          onEscapeKeyDown={(event) => {
            if (busy) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (busy) event.preventDefault();
          }}
          className="fixed left-1/2 top-1/2 z-[200] w-[calc(100%-2.5rem)] max-w-xs -translate-x-1/2 -translate-y-1/2 rounded-xl border border-zinc-200 bg-white p-3.5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900 sm:max-w-sm"
        >
          <DialogPrimitive.Title className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
            {title}
          </DialogPrimitive.Title>
          {description ? (
            <DialogPrimitive.Description className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
              {description}
            </DialogPrimitive.Description>
          ) : null}
          {children ? <div className="mt-2">{children}</div> : null}
          {error ? (
            <p
              role="alert"
              className="mt-2 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-700 dark:text-red-200"
            >
              {error}
            </p>
          ) : null}
          <div className="mt-3 flex flex-col-reverse gap-1.5 sm:flex-row sm:justify-end">
            <Button
              ref={cancelRef}
              type="button"
              variant="outline"
              size="sm"
              className="rounded-lg"
              disabled={busy}
              onClick={onCancel}
            >
              {cancelLabel}
            </Button>
            <Button
              type="button"
              size="sm"
              className={cn(
                "rounded-lg",
                tone === "danger" &&
                  "bg-rose-600 text-white hover:bg-rose-700 focus-visible:ring-rose-500 dark:bg-rose-600 dark:hover:bg-rose-500",
              )}
              disabled={busy}
              onClick={onConfirm}
            >
              {busy ? "Working…" : confirmLabel}
            </Button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
