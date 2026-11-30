"use client";

import { useEffect, useState } from "react";
import { Loader2, Save } from "lucide-react";
import {
  DEFAULT_CASES_FEATURE_FLAGS,
  type CasesFeatureFlags,
} from "@/modules/platform/settings/cases-feature-flags";

export function CasesFeatureFlagsPanel() {
  const [flags, setFlags] = useState<CasesFeatureFlags>(DEFAULT_CASES_FEATURE_FLAGS);
  const [saved, setSaved] = useState<CasesFeatureFlags>(DEFAULT_CASES_FEATURE_FLAGS);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/system-settings/cases", { cache: "no-store" });
        const body = (await res.json().catch(() => ({}))) as {
          flags?: CasesFeatureFlags;
          error?: string;
        };
        if (!res.ok) throw new Error(body.error || "Could not load Cases settings.");
        if (cancelled) return;
        const next = body.flags ?? DEFAULT_CASES_FEATURE_FLAGS;
        setFlags(next);
        setSaved(next);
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

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/system-settings/cases", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ flags }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        flags?: CasesFeatureFlags;
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || "Could not save.");
      const next = body.flags ?? flags;
      setFlags(next);
      setSaved(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  const dirty =
    flags.irEnabled !== saved.irEnabled ||
    flags.nteEnabled !== saved.nteEnabled ||
    flags.nteDefaultRespondDays !== saved.nteDefaultRespondDays;

  return (
    <section className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Cases (IR / NTE)
          </h2>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Separate from request-type toggles. Turn subtypes on only when ready to issue.
          </p>
        </div>
        <button
          type="button"
          disabled={busy || loading || !dirty}
          onClick={() => void save()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          Save
        </button>
      </div>

      {error ? <p className="text-xs text-rose-600">{error}</p> : null}

      <label className="flex items-center gap-2 text-sm text-zinc-800 dark:text-zinc-200">
        <input
          type="checkbox"
          checked={flags.irEnabled}
          disabled={loading || busy}
          onChange={(e) => setFlags((f) => ({ ...f, irEnabled: e.target.checked }))}
        />
        Enable Incident Report (IR)
      </label>
      <label className="flex items-center gap-2 text-sm text-zinc-800 dark:text-zinc-200">
        <input
          type="checkbox"
          checked={flags.nteEnabled}
          disabled={loading || busy}
          onChange={(e) => setFlags((f) => ({ ...f, nteEnabled: e.target.checked }))}
        />
        Enable Notice to Explain (NTE)
      </label>
      <label className="block space-y-1 text-sm text-zinc-800 dark:text-zinc-200">
        <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
          Default NTE respond-by days
        </span>
        <input
          type="number"
          min={0}
          max={60}
          value={flags.nteDefaultRespondDays}
          disabled={loading || busy}
          onChange={(e) =>
            setFlags((f) => ({
              ...f,
              nteDefaultRespondDays: Math.max(0, Math.min(60, Number(e.target.value) || 0)),
            }))
          }
          className="w-28 rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
        />
      </label>
    </section>
  );
}
