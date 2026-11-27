"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/cn";
import {
  normalizeSubTaskChecklist,
  subTaskChecklistProgress,
  type SubTaskChecklistItem,
} from "@/modules/tasks/subtask-checklist-model";

type ProjectItemChecklistProps = {
  itemId: string;
  items: SubTaskChecklistItem[] | undefined;
  canEdit: boolean;
  /** When false, step checkboxes stay locked until Start is pressed. */
  started?: boolean;
  busy?: boolean;
  onPatch: (body: Record<string, unknown>) => Promise<boolean>;
  /** User accepted “mark complete” after all checklist steps are done. */
  onRequestMarkItemDone?: () => void | Promise<void>;
  /** User declined mark-complete → item should move to Finalizing. */
  onRefuseMarkItemDone?: () => void | Promise<void>;
  itemAlreadyDone?: boolean;
};

function storageKey(itemId: string) {
  return `wpd.project-item-checklist.open:${itemId}`;
}

export function ProjectItemChecklist({
  itemId,
  items,
  canEdit,
  started = false,
  busy = false,
  onPatch,
  onRequestMarkItemDone,
  onRefuseMarkItemDone,
  itemAlreadyDone = false,
}: ProjectItemChecklistProps) {
  const checklist = normalizeSubTaskChecklist(items);
  const progress = subTaskChecklistProgress(checklist);
  const panelId = useId();
  const [open, setOpen] = useState(true);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<SubTaskChecklistItem | null>(null);
  const [markDonePrompt, setMarkDonePrompt] = useState(false);
  const markDoneClosingRef = useRef<"confirm" | "refuse" | null>(null);

  function closeMarkDonePrompt(mode: "confirm" | "refuse") {
    if (!markDonePrompt) return;
    markDoneClosingRef.current = mode;
    setMarkDonePrompt(false);
    if (mode === "confirm") void onRequestMarkItemDone?.();
    else void onRefuseMarkItemDone?.();
  }

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey(itemId));
      if (raw === "1") setOpen(true);
      if (raw === "0") setOpen(false);
    } catch {
      /* ignore */
    }
  }, [itemId]);

  function setOpenPersist(next: boolean) {
    setOpen(next);
    try {
      window.localStorage.setItem(storageKey(itemId), next ? "1" : "0");
    } catch {
      /* ignore */
    }
  }

  async function run(
    body: Record<string, unknown>,
    opts?: { checkCompletePrompt?: boolean },
  ): Promise<boolean> {
    setPending(true);
    setLocalError(null);
    try {
      const ok = await onPatch(body);
      if (!ok) {
        setLocalError("Could not update checklist. Try again.");
        return false;
      }
      if (
        opts?.checkCompletePrompt &&
        onRequestMarkItemDone &&
        !itemAlreadyDone &&
        body.action === "toggleItemChecklistStep" &&
        body.done === true
      ) {
        const next = checklist.map((it) =>
          it.id === body.checklistItemId ? { ...it, done: true } : it,
        );
        const nextProgress = subTaskChecklistProgress(next);
        if (nextProgress && nextProgress.done === nextProgress.total) {
          setMarkDonePrompt(true);
        }
      }
      return true;
    } finally {
      setPending(false);
    }
  }

  async function addStep() {
    const title = draft.trim();
    if (!title || busy || pending) return;
    const ok = await run({ action: "addItemChecklistStep", itemId, title });
    if (!ok) return;
    setDraft("");
    setOpenPersist(true);
  }

  if (!canEdit && checklist.length === 0) return null;

  const disabled = busy || pending;
  const canCheckSteps = canEdit && started;

  return (
    <div className="mt-1.5 rounded-lg border border-zinc-200/80 bg-zinc-50/80 dark:border-zinc-700 dark:bg-zinc-950/40">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-[11px] font-bold uppercase tracking-wide text-zinc-600 dark:text-zinc-400"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpenPersist(!open)}
      >
        {open ? (
          <ChevronDown className="size-3.5 shrink-0" aria-hidden />
        ) : (
          <ChevronRight className="size-3.5 shrink-0" aria-hidden />
        )}
        <span className="min-w-0 flex-1">
          Checklist
          {progress ? ` (${progress.done}/${progress.total})` : ""}
        </span>
        {progress ? (
          <span className="h-1.5 w-14 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800" aria-hidden>
            <span
              className="block h-full rounded-full bg-orange-500 transition-[width]"
              style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
            />
          </span>
        ) : null}
      </button>

      {open ? (
        <div id={panelId} className="space-y-1.5 border-t border-zinc-200/80 px-2 py-2 dark:border-zinc-700">
          {canEdit && !started ? (
            <p className="text-[11px] text-amber-700 dark:text-amber-400">
              Press Start before checking off steps.
            </p>
          ) : null}
          {checklist.map((item, index) => (
            <div key={item.id} className="space-y-1 rounded-md border border-zinc-200/70 px-2 py-1.5 dark:border-zinc-700/70">
              <div className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={item.done}
                  disabled={disabled || !canCheckSteps}
                  title={!started ? "Press Start before checking off steps" : undefined}
                  onChange={(e) => {
                    if (!started) {
                      setLocalError("Press Start before checking off steps.");
                      return;
                    }
                    void run(
                      {
                        action: "toggleItemChecklistStep",
                        itemId,
                        checklistItemId: item.id,
                        done: e.target.checked,
                      },
                      { checkCompletePrompt: e.target.checked },
                    );
                  }}
                  className="mt-0.5 size-3.5 rounded border-zinc-300 text-orange-600"
                  aria-label={`Mark checklist step ${item.title}`}
                />
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      "block text-xs text-zinc-800 dark:text-zinc-200",
                      item.done && "line-through opacity-70",
                    )}
                  >
                    {item.title}
                  </span>
                  {item.done && item.updatedAt ? (
                    <span className="mt-0.5 block text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                      Done {new Date(item.updatedAt).toLocaleString()}
                    </span>
                  ) : null}
                </span>
                {canEdit ? (
                  <span className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      disabled={disabled || index === 0}
                      aria-label="Move step up"
                      onClick={() => {
                        const ids = checklist.map((it) => it.id);
                        [ids[index - 1], ids[index]] = [ids[index]!, ids[index - 1]!];
                        void run({ action: "reorderItemChecklist", itemId, orderedIds: ids });
                      }}
                      className="rounded px-1 text-[10px] font-bold text-zinc-500 hover:bg-zinc-100 disabled:opacity-30 dark:hover:bg-zinc-800"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={disabled || index >= checklist.length - 1}
                      aria-label="Move step down"
                      onClick={() => {
                        const ids = checklist.map((it) => it.id);
                        [ids[index + 1], ids[index]] = [ids[index]!, ids[index + 1]!];
                        void run({ action: "reorderItemChecklist", itemId, orderedIds: ids });
                      }}
                      className="rounded px-1 text-[10px] font-bold text-zinc-500 hover:bg-zinc-100 disabled:opacity-30 dark:hover:bg-zinc-800"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={`Remove ${item.title}`}
                      onClick={() => setRemoveTarget(item)}
                      className="rounded p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950"
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </button>
                  </span>
                ) : null}
              </div>
              {canEdit ? (
                <textarea
                  key={`${item.id}-${item.remarks ?? ""}`}
                  defaultValue={item.remarks ?? ""}
                  disabled={disabled}
                  rows={2}
                  placeholder="Remarks…"
                  aria-label={`Remarks for ${item.title}`}
                  onBlur={(e) => {
                    const next = e.target.value.trim();
                    const prev = (item.remarks ?? "").trim();
                    if (next === prev) return;
                    void run({
                      action: "setItemChecklistRemarks",
                      itemId,
                      checklistItemId: item.id,
                      remarks: next,
                    });
                  }}
                  className="w-full resize-y rounded-md border border-dashed border-zinc-300 bg-transparent px-2 py-1 text-[11px] text-zinc-700 outline-none focus:border-orange-400 dark:border-zinc-700 dark:text-zinc-300"
                />
              ) : item.remarks ? (
                <p className="pl-5 text-[11px] text-zinc-500 dark:text-zinc-400">{item.remarks}</p>
              ) : null}
            </div>
          ))}

          {canEdit ? (
            <div className="flex items-center gap-2 pt-0.5">
              <input
                value={draft}
                disabled={disabled}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (localError) setLocalError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  e.stopPropagation();
                  void addStep();
                }}
                placeholder="Add step"
                className="min-w-0 flex-1 rounded-lg border border-dashed border-zinc-300 bg-white px-2 py-1.5 text-xs text-zinc-800 outline-none focus:border-orange-400 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
              />
              <button
                type="button"
                disabled={disabled || !draft.trim()}
                aria-label="Add checklist step"
                onClick={() => void addStep()}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wide shadow-sm transition",
                  draft.trim() && !disabled
                    ? "bg-orange-600 text-white hover:bg-orange-500"
                    : "cursor-not-allowed border border-orange-500/50 bg-orange-950/40 text-orange-300/80",
                )}
              >
                <Plus className="size-3.5" aria-hidden />
                Add
              </button>
            </div>
          ) : null}
          {localError ? (
            <p role="alert" className="text-[11px] font-medium text-rose-700 dark:text-rose-400">
              {localError}
            </p>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        open={removeTarget != null}
        title="Remove checklist step?"
        description={
          removeTarget?.done
            ? `"${removeTarget.title}" is marked done. Remove it anyway?`
            : removeTarget
              ? `Remove "${removeTarget.title}"?`
              : undefined
        }
        confirmLabel="Remove"
        tone="danger"
        busy={pending}
        onCancel={() => setRemoveTarget(null)}
        onConfirm={() => {
          if (!removeTarget) return;
          const target = removeTarget;
          setRemoveTarget(null);
          void run({
            action: "removeItemChecklistStep",
            itemId,
            checklistItemId: target.id,
          });
        }}
      />

      <ConfirmDialog
        open={markDonePrompt}
        title="All steps done — mark item complete?"
        description="Confirm to mark this item Done. Keep finalizing if you are not ready — Done stays available on the item."
        confirmLabel="Done"
        cancelLabel="Keep finalizing"
        tone="default"
        busy={pending}
        onCancel={() => {
          if (markDoneClosingRef.current) {
            markDoneClosingRef.current = null;
            return;
          }
          closeMarkDonePrompt("refuse");
        }}
        onConfirm={() => closeMarkDonePrompt("confirm")}
      />
    </div>
  );
}
