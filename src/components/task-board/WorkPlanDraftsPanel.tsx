"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FileText, Loader2, Trash2 } from "lucide-react";
import { deleteWorkPlanDraft, listWorkPlanDrafts } from "@/lib/work-plan-drafts";
import { NEW_WORK_PLAN_HREF } from "@/lib/work-deep-link-params";
import type { WorkPlanSavedDraftDto } from "@/modules/work-plans/work-plan";

function savedAtLabel(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Work Plan intake drafts saved to the account (resume from any device). */
export function WorkPlanDraftsPanel({ refreshKey = 0 }: { refreshKey?: number }) {
  const [drafts, setDrafts] = useState<WorkPlanSavedDraftDto[] | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setDrafts(await listWorkPlanDrafts());
    } catch {
      setDrafts([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function removeDraft(id: string) {
    if (confirmRemoveId !== id) {
      setConfirmRemoveId(id);
      window.setTimeout(() => {
        setConfirmRemoveId((prev) => (prev === id ? null : prev));
      }, 4000);
      return;
    }
    setConfirmRemoveId(null);
    setRemovingId(id);
    try {
      await deleteWorkPlanDraft(id);
      setDrafts((prev) => (prev ?? []).filter((d) => d.id !== id));
    } catch {
      // Keep the row visible; reloading shows the real server state.
      void load();
    } finally {
      setRemovingId(null);
    }
  }

  if (!drafts || drafts.length === 0) return null;

  return (
    <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Saved drafts</h2>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            Saved to your account — open one to continue where you left off.
          </p>
        </div>
        <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-bold text-orange-800 dark:bg-orange-500/15 dark:text-orange-200">
          {drafts.length} {drafts.length === 1 ? "draft" : "drafts"}
        </span>
      </div>
      <ul className="mt-3 space-y-2">
        {drafts.map((d) => (
          <li key={d.id} className="flex items-stretch gap-2">
            <Link
              href={`${NEW_WORK_PLAN_HREF}?draft=${encodeURIComponent(d.id)}`}
              className="flex min-w-0 flex-1 items-start gap-2 rounded-xl border border-zinc-200 bg-zinc-50/80 px-3 py-2.5 transition hover:border-orange-400/60 hover:bg-orange-50/50 dark:border-zinc-700 dark:bg-zinc-900/60 dark:hover:border-orange-500/40 dark:hover:bg-orange-950/20"
            >
              <FileText
                className="mt-0.5 size-4 shrink-0 text-orange-700 dark:text-orange-300"
                aria-hidden
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {d.title}
                </span>
                <span className="mt-0.5 block text-xs text-zinc-500 dark:text-zinc-400">
                  Draft
                  {savedAtLabel(d.updatedAt)
                    ? ` · Saved ${savedAtLabel(d.updatedAt)}`
                    : ""}
                </span>
              </span>
            </Link>
            <button
              type="button"
              disabled={removingId === d.id}
              onClick={() => void removeDraft(d.id)}
              title="Remove this saved draft"
              className={
                confirmRemoveId === d.id
                  ? "shrink-0 self-center rounded-xl border border-rose-400 bg-rose-600 px-2.5 py-3 text-[11px] font-bold text-white hover:bg-rose-500 disabled:opacity-60"
                  : "inline-flex shrink-0 items-center gap-1 self-center rounded-xl border border-rose-300 bg-white px-2.5 py-3 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-60 dark:border-rose-500/40 dark:bg-zinc-950 dark:text-rose-300 dark:hover:bg-rose-950/30"
              }
            >
              {removingId === d.id ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <Trash2 className="size-3.5" aria-hidden />
              )}
              {confirmRemoveId === d.id ? "Confirm remove" : "Remove"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
