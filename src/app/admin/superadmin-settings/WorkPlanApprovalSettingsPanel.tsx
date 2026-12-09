"use client";

import { useCallback, useEffect, useState } from "react";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DEFAULT_WORK_PLAN_APPROVAL_SETTINGS } from "@/modules/platform/settings/work-plan-approval-settings";

export function WorkPlanApprovalSettingsPanel() {
  const [threshold, setThreshold] = useState(
    String(DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.parentBudgetThreshold),
  );
  const [savedThreshold, setSavedThreshold] = useState(
    DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.parentBudgetThreshold,
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/system-settings/work-plan-approvals", {
        cache: "no-store",
      });
      const data = (await response.json().catch(() => ({}))) as {
        parentBudgetThreshold?: number;
        error?: string;
      };
      if (!response.ok || typeof data.parentBudgetThreshold !== "number") {
        setError(data.error ?? "Could not load Work Plan approval settings.");
        return;
      }
      setThreshold(String(data.parentBudgetThreshold));
      setSavedThreshold(data.parentBudgetThreshold);
    } catch {
      setError("Could not load Work Plan approval settings.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function save() {
    const value = Number(threshold);
    if (!Number.isFinite(value) || value < 0) {
      setError("Enter a non-negative budget threshold.");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/system-settings/work-plan-approvals", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parentBudgetThreshold: value }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        parentBudgetThreshold?: number;
        error?: string;
      };
      if (!response.ok || typeof data.parentBudgetThreshold !== "number") {
        setError(data.error ?? "Could not save Work Plan approval settings.");
        return;
      }
      setThreshold(String(data.parentBudgetThreshold));
      setSavedThreshold(data.parentBudgetThreshold);
      setMessage("Work Plan approval threshold saved for everyone.");
    } catch {
      setError("Could not save Work Plan approval settings.");
    } finally {
      setBusy(false);
    }
  }

  const numericThreshold = Number(threshold);
  const dirty = !Number.isFinite(numericThreshold) || numericThreshold !== savedThreshold;

  return (
    <section className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-950 sm:p-6">
      <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-orange-600 dark:text-orange-300">
        System Settings
      </p>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            Work Plan parent approval threshold
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-zinc-600 dark:text-zinc-400">
            Add the eligible parent approver when a Work Plan budget exceeds this amount.
            This setting applies system-wide.
          </p>
        </div>
        <Button type="button" size="sm" disabled={loading || busy || !dirty} onClick={() => void save()}>
          <Save className="size-3.5" aria-hidden />
          Save
        </Button>
      </div>
      <label className="mt-4 flex max-w-sm items-center gap-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
        <span className="shrink-0">Budget threshold (₱)</span>
        <input
          type="number"
          min="0"
          step="0.01"
          value={threshold}
          disabled={loading || busy}
          onChange={(event) => {
            setThreshold(event.target.value);
            setMessage(null);
          }}
          className="h-10 min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-900 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
        />
      </label>
      <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
        Default: ₱3,001. The parent is added only when the total is greater than the threshold.
      </p>
      {error ? <p className="mt-3 text-sm text-rose-700 dark:text-rose-300">{error}</p> : null}
      {message ? <p className="mt-3 text-sm text-emerald-700 dark:text-emerald-300">{message}</p> : null}
    </section>
  );
}
