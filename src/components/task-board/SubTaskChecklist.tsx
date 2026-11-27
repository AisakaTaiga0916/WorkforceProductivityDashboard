"use client";

import { useEffect, useId, useState } from "react";
import { ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/cn";
import {
  normalizeSubTaskChecklist,
  subTaskChecklistProgress,
  type SubTaskChecklistItem,
} from "@/modules/tasks/subtask-checklist-model";

type SubTaskChecklistProps = {
  taskId: string;
  subtaskId: string;
  items: SubTaskChecklistItem[] | undefined;
  canToggle: boolean;
  canManage: boolean;
  busy?: boolean;
  tz?: string;
  /** Called after a successful checklist mutation so the parent can reload task state. */
  onChanged: () => void | Promise<void>;
  /** Optional: when the last unchecked step is checked, ask to mark the subtask complete. */
  onRequestMarkSubtaskComplete?: () => void | Promise<void>;
  subtaskAlreadyComplete?: boolean;
};

function storageKey(taskId: string, subtaskId: string) {
  return `wpd.subtask-checklist.open:${taskId}:${subtaskId}`;
}

export function SubTaskChecklist({
  taskId,
  subtaskId,
  items,
  canToggle,
  canManage,
  busy = false,
  tz,
  onChanged,
  onRequestMarkSubtaskComplete,
  subtaskAlreadyComplete = false,
}: SubTaskChecklistProps) {
  const checklist = normalizeSubTaskChecklist(items);
  const progress = subTaskChecklistProgress(checklist);
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<SubTaskChecklistItem | null>(null);
  const [markCompletePrompt, setMarkCompletePrompt] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey(taskId, subtaskId));
      if (raw === "1") setOpen(true);
      if (raw === "0") setOpen(false);
    } catch {
      /* ignore */
    }
  }, [taskId, subtaskId]);

  function setOpenPersist(next: boolean) {
    setOpen(next);
    try {
      window.localStorage.setItem(storageKey(taskId, subtaskId), next ? "1" : "0");
    } catch {
      /* ignore */
    }
  }

  const qs = tz ? `?tz=${encodeURIComponent(tz)}` : "";
  const base = `/api/kpi-maintenance/${encodeURIComponent(taskId)}/subtasks/${encodeURIComponent(subtaskId)}/checklist`;

  async function runMutation(
    fn: () => Promise<Response>,
    opts?: { checkCompletePrompt?: boolean; onSuccess?: () => void },
  ) {
    setPending(true);
    setError(null);
    try {
      const res = await fn();
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        checklist?: SubTaskChecklistItem[];
      };
      if (!res.ok) {
        setError(body.error ?? "Could not update checklist.");
        return;
      }
      opts?.onSuccess?.();
      await onChanged();
      if (opts?.checkCompletePrompt && onRequestMarkSubtaskComplete && !subtaskAlreadyComplete) {
        const nextProgress = subTaskChecklistProgress(normalizeSubTaskChecklist(body.checklist));
        if (nextProgress && nextProgress.done === nextProgress.total && nextProgress.total > 0) {
          setMarkCompletePrompt(true);
        }
      }
    } finally {
      setPending(false);
    }
  }

  if (!canManage && checklist.length === 0) return null;

  const disabled = busy || pending;

  return (
    <div className="mt-2 rounded-lg border border-zinc-200/80 bg-white/70 dark:border-zinc-700 dark:bg-zinc-950/50">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-2.5 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-zinc-600 dark:text-zinc-400"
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
          <span className="h-1.5 w-16 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800" aria-hidden>
            <span
              className="block h-full rounded-full bg-orange-500 transition-[width]"
              style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
            />
          </span>
        ) : null}
      </button>

      {open ? (
        <div id={panelId} className="space-y-2 border-t border-zinc-200/80 px-2.5 py-2 dark:border-zinc-700">
          {checklist.map((item, index) => (
            <div
              key={item.id}
              className="space-y-1 rounded-md border border-zinc-200/70 px-2 py-1.5 dark:border-zinc-700/70"
            >
              <div className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={item.done}
                  disabled={disabled || !canToggle}
                  onChange={(e) => {
                    const done = e.target.checked;
                    void runMutation(
                      () =>
                        fetch(`${base}/${encodeURIComponent(item.id)}${qs}`, {
                          method: "PATCH",
                          headers: { "content-type": "application/json" },
                          body: JSON.stringify({ done }),
                        }),
                      { checkCompletePrompt: done },
                    );
                  }}
                  className="mt-0.5 size-3.5 rounded border-zinc-300 text-orange-600 focus:ring-orange-500"
                  aria-label={`Mark checklist step ${item.title}`}
                />
                <span
                  className={cn(
                    "min-w-0 flex-1 text-xs text-zinc-800 dark:text-zinc-200",
                    item.done && "line-through opacity-70",
                  )}
                >
                  {item.title}
                </span>
                {canManage ? (
                  <span className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      disabled={disabled || index === 0}
                      aria-label="Move step up"
                      title="Move up"
                      onClick={() => {
                        const ids = checklist.map((it) => it.id);
                        const swap = index - 1;
                        [ids[swap], ids[index]] = [ids[index]!, ids[swap]!];
                        void runMutation(() =>
                          fetch(`${base}${qs}`, {
                            method: "PATCH",
                            headers: { "content-type": "application/json" },
                            body: JSON.stringify({ orderedIds: ids }),
                          }),
                        );
                      }}
                      className="rounded px-1 text-[10px] font-bold text-zinc-500 hover:bg-zinc-100 disabled:opacity-30 dark:hover:bg-zinc-800"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={disabled || index >= checklist.length - 1}
                      aria-label="Move step down"
                      title="Move down"
                      onClick={() => {
                        const ids = checklist.map((it) => it.id);
                        const swap = index + 1;
                        [ids[swap], ids[index]] = [ids[index]!, ids[swap]!];
                        void runMutation(() =>
                          fetch(`${base}${qs}`, {
                            method: "PATCH",
                            headers: { "content-type": "application/json" },
                            body: JSON.stringify({ orderedIds: ids }),
                          }),
                        );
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
              {canManage || canToggle ? (
                <textarea
                  key={`${item.id}-${item.remarks ?? ""}`}
                  defaultValue={item.remarks ?? ""}
                  disabled={disabled || !(canManage || canToggle)}
                  rows={2}
                  placeholder="Remarks…"
                  aria-label={`Remarks for ${item.title}`}
                  onBlur={(e) => {
                    const next = e.target.value.trim();
                    const prev = (item.remarks ?? "").trim();
                    if (next === prev) return;
                    void runMutation(() =>
                      fetch(`${base}/${encodeURIComponent(item.id)}${qs}`, {
                        method: "PATCH",
                        headers: { "content-type": "application/json" },
                        body: JSON.stringify({ remarks: next }),
                      }),
                    );
                  }}
                  className="w-full resize-y rounded-md border border-dashed border-zinc-300 bg-transparent px-2 py-1 text-[11px] text-zinc-700 outline-none focus:border-orange-400 dark:border-zinc-700 dark:text-zinc-300"
                />
              ) : item.remarks ? (
                <p className="pl-5 text-[11px] text-zinc-500 dark:text-zinc-400">{item.remarks}</p>
              ) : null}
            </div>
          ))}

          {canManage ? (
            <div className="flex items-center gap-2 pt-1">
              <input
                value={draft}
                disabled={disabled}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  const title = draft.trim();
                  if (!title) return;
                  void runMutation(
                    () =>
                      fetch(`${base}${qs}`, {
                        method: "POST",
                        headers: { "content-type": "application/json" },
                        body: JSON.stringify({ title }),
                      }),
                    {
                      onSuccess: () => {
                        setDraft("");
                        setOpenPersist(true);
                      },
                    },
                  );
                }}
                placeholder="Add step"
                className="min-w-0 flex-1 rounded-lg border border-dashed border-zinc-300 bg-transparent px-2 py-1.5 text-xs text-zinc-800 outline-none focus:border-orange-400 dark:border-zinc-700 dark:text-zinc-200"
              />
              <button
                type="button"
                disabled={disabled || !draft.trim()}
                aria-label="Add checklist step"
                onClick={() => {
                  const title = draft.trim();
                  if (!title) return;
                  void runMutation(
                    () =>
                      fetch(`${base}${qs}`, {
                        method: "POST",
                        headers: { "content-type": "application/json" },
                        body: JSON.stringify({ title }),
                      }),
                    {
                      onSuccess: () => {
                        setDraft("");
                        setOpenPersist(true);
                      },
                    },
                  );
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 px-2 py-1.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                <Plus className="size-3.5" aria-hidden />
                Add step
              </button>
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="text-[11px] font-medium text-rose-700 dark:text-rose-400">
              {error}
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
          void runMutation(() =>
            fetch(`${base}/${encodeURIComponent(target.id)}${qs}`, { method: "DELETE" }),
          );
        }}
      />

      <ConfirmDialog
        open={markCompletePrompt}
        title="All steps done — mark subtask complete?"
        description="Checklist progress is display-only until you confirm. Marking complete uses the normal subtask completion path."
        confirmLabel="Mark complete"
        tone="default"
        busy={pending}
        onCancel={() => setMarkCompletePrompt(false)}
        onConfirm={() => {
          setMarkCompletePrompt(false);
          void onRequestMarkSubtaskComplete?.();
        }}
      />
    </div>
  );
}
