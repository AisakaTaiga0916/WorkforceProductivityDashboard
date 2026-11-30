"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, RotateCcw, Save } from "lucide-react";
import { REQUEST_TYPES, type RequestTypeId } from "@/modules/requests/request-types";

type VisibilityConfig = { hiddenTypeIds: RequestTypeId[] };

function sameHidden(a: RequestTypeId[], b: RequestTypeId[]) {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((id, i) => id === right[i]);
}

/**
 * SuperAdmin System Settings: enable/disable ticket request types on Create Request.
 * Does not control Cases IR/NTE (separate Cases flags). Existing open tickets stay actionable.
 */
export function IntakeRequestTypeVisibilityPanel() {
  const [hiddenTypeIds, setHiddenTypeIds] = useState<RequestTypeId[]>([]);
  const [savedHidden, setSavedHidden] = useState<RequestTypeId[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/intake-request-types", { cache: "no-store" });
        const body = (await res.json().catch(() => ({}))) as VisibilityConfig & {
          error?: string;
        };
        if (!res.ok) throw new Error(body.error || "Could not load request type settings.");
        if (cancelled) return;
        const next = Array.isArray(body.hiddenTypeIds) ? body.hiddenTypeIds : [];
        setHiddenTypeIds(next);
        setSavedHidden(next);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Load failed.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const hiddenSet = useMemo(() => new Set(hiddenTypeIds), [hiddenTypeIds]);
  const enabledCount = REQUEST_TYPES.length - hiddenTypeIds.length;
  const dirty = !sameHidden(hiddenTypeIds, savedHidden);

  function setEnabled(id: RequestTypeId, enabled: boolean) {
    setHiddenTypeIds((prev) => {
      const set = new Set(prev);
      if (enabled) set.delete(id);
      else set.add(id);
      return [...set];
    });
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/intake-request-types", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hiddenTypeIds }),
      });
      const body = (await res.json().catch(() => ({}))) as VisibilityConfig & {
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || "Could not save.");
      const next = Array.isArray(body.hiddenTypeIds) ? body.hiddenTypeIds : hiddenTypeIds;
      setHiddenTypeIds(next);
      setSavedHidden(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  async function resetAll() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/intake-request-types", { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as VisibilityConfig & {
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || "Could not reset.");
      const next = Array.isArray(body.hiddenTypeIds) ? body.hiddenTypeIds : [];
      setHiddenTypeIds(next);
      setSavedHidden(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reset failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Request types
          </h2>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Turn ticket types on or off for Create Request. Disabled types stay available for
            existing open tickets. Separate from Cases (IR / NTE).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || loading || savedHidden.length === 0}
            onClick={() => void resetAll()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-semibold text-zinc-700 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-200"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Enable all
          </button>
          <button
            type="button"
            disabled={busy || loading || !dirty || enabledCount < 1}
            onClick={() => void save()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Save
          </button>
        </div>
      </div>

      {error ? <p className="text-xs text-rose-600">{error}</p> : null}
      {enabledCount < 1 ? (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          Keep at least one request type enabled.
        </p>
      ) : null}

      <ul className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
        {REQUEST_TYPES.map((type) => {
          const enabled = !hiddenSet.has(type.id);
          return (
            <li
              key={type.id}
              className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  {type.label}
                  <span className="ml-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                    {type.acronym}
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-zinc-500">{type.description}</p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                <span className={enabled ? "text-emerald-700 dark:text-emerald-300" : "text-zinc-500"}>
                  {enabled ? "On" : "Off"}
                </span>
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={loading || busy}
                  onChange={(e) => setEnabled(type.id, e.target.checked)}
                  className="size-4 rounded border-zinc-300 text-orange-600 focus:ring-orange-500"
                />
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
