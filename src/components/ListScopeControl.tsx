"use client";
import {
  LIST_SCOPE_LABELS,
  type ListScope,
} from "@/modules/platform/scope/list-scope-core";
import { useEffect, useState } from "react";
import { resetBoardContextFilters } from "@/modules/platform/scope/board-filter-navigation";
type ScopeSettings = {
  allowedListScopes: ListScope[];
  preferredListScope: ListScope;
  companyName: string;
};
export function ListScopeControl({ label = "List scope" }: { label?: string }) {
  const [settings, setSettings] = useState<ScopeSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/me/list-scope", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (res.ok) {
          const data = await res.json();
          if (data.role) setSettings(data);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  async function change(scope: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/me/list-scope", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferredListScope: scope }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not save scope");
      const url = resetBoardContextFilters(new URL(window.location.href));
      window.location.assign(url.toString());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save scope");
      setBusy(false);
    }
  }
  if (!settings?.allowedListScopes?.length) return null;
  return (
    <div className="my-3 flex flex-wrap items-center gap-3 text-xs">
      <label className="flex items-center gap-2 font-semibold">
        {label}
        <select
          aria-label={label}
          value={settings.preferredListScope}
          disabled={busy}
          onChange={(event) => void change(event.target.value)}
          className="rounded-lg border border-zinc-500/30 bg-transparent px-3 py-2"
        >
          {settings.allowedListScopes.map((scope) => (
            <option key={scope} value={scope}>
              {LIST_SCOPE_LABELS[scope]}
            </option>
          ))}
        </select>
      </label>
      <span className="text-zinc-500">
        {settings.companyName} · Your assignments and seats are included within
        this company context.
      </span>
      {error ? (
        <span role="alert" className="text-rose-500">
          {error}
        </span>
      ) : null}
    </div>
  );
}
