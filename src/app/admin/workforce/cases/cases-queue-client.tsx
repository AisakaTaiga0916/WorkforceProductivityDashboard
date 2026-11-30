"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { WorkforceCaseDto } from "@/modules/workforce/cases/types";

type Props = { canCreate: boolean; canViewScoped?: boolean };

export function CasesQueueClient({ canCreate, canViewScoped = false }: Props) {
  const showScoped = canViewScoped || canCreate;
  const [scope, setScope] = useState<"mine" | "issued" | "scoped">(
    canCreate ? "issued" : "mine",
  );
  const [cases, setCases] = useState<WorkforceCaseDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/workforce/cases?scope=${scope}`, { cache: "no-store" });
      const body = (await res.json().catch(() => ({}))) as {
        cases?: WorkforceCaseDto[];
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || "Could not load cases.");
      setCases(body.cases ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Load failed.");
      setCases([]);
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {(["mine", "issued", ...(showScoped ? (["scoped"] as const) : [])] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setScope(s)}
            className={
              scope === s
                ? "rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white"
                : "rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-semibold text-zinc-700 dark:border-zinc-700 dark:text-zinc-200"
            }
          >
            {s === "mine" ? "Assigned to me" : s === "issued" ? "Issued by me" : "Scoped"}
          </button>
        ))}
      </div>

      {error ? <p className="text-sm text-rose-600">{error}</p> : null}
      {loading ? (
        <p className="text-sm text-zinc-500">Loading…</p>
      ) : cases.length === 0 ? (
        <p className="text-sm text-zinc-500">No cases in this view.</p>
      ) : (
        <ul className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {cases.map((c) => (
            <li key={c.id}>
              <Link
                href={`/cases/${c.id}`}
                className="flex items-center justify-between gap-3 px-3 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-900/60"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {c.title}
                  </p>
                  <p className="text-xs text-zinc-500">
                    {c.caseNumber} · {c.type} · {c.status}
                    {c.overdue ? " · OVERDUE" : ""}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-zinc-400">Open</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
