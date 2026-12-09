"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  loadClientPermissions,
  permissionAllows,
  usePermissions,
} from "@/modules/platform/rbac/permissions-client";
import { useSystemModules } from "@/modules/platform/settings/system-modules-client";
import type { CasesFeatureFlags } from "@/modules/platform/settings/cases-feature-flags";
import type { WorkforceCaseDto, WorkforceCaseType } from "@/modules/workforce/cases/types";

type Props = {
  recipientAgentId: string | null;
  recipientName: string;
};

const CASES_ACCESS_KEYS = [
  "cases.create",
  "cases.read",
  "cases.update",
  "cases.delete",
  "cases.respond",
  "cases.submit",
  "cases.review",
  "cases.approve",
  "cases.close",
  "cases.manage",
  "cases.assign",
] as const;

function clientCanAccessCases(state: ReturnType<typeof usePermissions>): boolean {
  return CASES_ACCESS_KEYS.some((key) => permissionAllows(state, key));
}

export function PersonnelCasesPanel({ recipientAgentId, recipientName }: Props) {
  const router = useRouter();
  const modules = useSystemModules();
  const permissions = usePermissions();
  const [canAccess, setCanAccess] = useState(() => clientCanAccessCases(permissions));
  const [canCreate, setCanCreate] = useState(() =>
    permissionAllows(permissions, "cases.create"),
  );

  useEffect(() => {
    // Refresh permissions so newly seeded cases.* keys appear after IAM updates.
    void loadClientPermissions(true).then((next) => {
      setCanAccess(clientCanAccessCases(next));
      setCanCreate(permissionAllows(next, "cases.create"));
    });
  }, []);

  useEffect(() => {
    setCanAccess(clientCanAccessCases(permissions));
    setCanCreate(permissionAllows(permissions, "cases.create"));
  }, [permissions]);

  const [flags, setFlags] = useState<CasesFeatureFlags | null>(null);
  const [cases, setCases] = useState<WorkforceCaseDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyType, setBusyType] = useState<WorkforceCaseType | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!recipientAgentId || !canAccess || !modules.cases) {
      setCases([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [flagsRes, casesRes] = await Promise.all([
        fetch("/api/system-settings/cases", { cache: "no-store" }),
        fetch(
          `/api/workforce/cases?scope=scoped&recipientAgentId=${encodeURIComponent(recipientAgentId)}`,
          { cache: "no-store" },
        ),
      ]);
      if (flagsRes.ok) {
        const body = (await flagsRes.json()) as { flags?: CasesFeatureFlags };
        setFlags(body.flags ?? null);
      }
      if (!casesRes.ok) {
        // Fall back to issued-by-me filtered client-side if scoped is forbidden.
        const issuedRes = await fetch(`/api/workforce/cases?scope=issued`, { cache: "no-store" });
        const issuedBody = (await issuedRes.json().catch(() => ({}))) as {
          cases?: WorkforceCaseDto[];
          error?: string;
        };
        if (!issuedRes.ok) throw new Error(issuedBody.error || "Could not load cases.");
        setCases(
          (issuedBody.cases ?? []).filter((c) => c.recipientAgentId === recipientAgentId),
        );
      } else {
        const body = (await casesRes.json()) as { cases?: WorkforceCaseDto[] };
        setCases(body.cases ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load cases.");
      setCases([]);
    } finally {
      setLoading(false);
    }
  }, [recipientAgentId, canAccess, modules.cases]);

  useEffect(() => {
    void load();
  }, [load]);

  async function issue(type: WorkforceCaseType) {
    if (!recipientAgentId || busyType) return;
    setBusyType(type);
    setError(null);
    try {
      const label = type === "IR" ? "Incident Report" : "Notice to Explain";
      const caseBody =
        type === "IR"
          ? { whoInvolved: recipientName }
          : { subject: `${label} — ${recipientName}` };
      const res = await fetch("/api/workforce/cases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          title: `${label} — ${recipientName}`,
          recipientAgentId,
          caseBody,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        case?: { id: string };
        error?: string;
      };
      if (!res.ok || !body.case?.id) throw new Error(body.error || "Could not create case.");
      router.push(`/cases/${body.case.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create case.");
      setBusyType(null);
    }
  }

  if (!modules.cases) {
    return (
      <p className="rounded-lg border border-dashed border-zinc-300 p-4 text-sm text-zinc-500 dark:border-zinc-700">
        Cases module is turned off in System Settings.
      </p>
    );
  }

  if (!canAccess) {
    return (
      <p className="rounded-lg border border-dashed border-zinc-300 p-4 text-sm text-zinc-500 dark:border-zinc-700">
        You do not have permission to view Cases.
      </p>
    );
  }

  if (!recipientAgentId) {
    return (
      <p className="rounded-lg border border-dashed border-zinc-300 p-4 text-sm text-zinc-500 dark:border-zinc-700">
        This person is not linked to a staff agent profile, so Cases cannot be issued here.
      </p>
    );
  }

  const irOn = flags?.irEnabled === true;
  const nteOn = flags?.nteEnabled === true;

  return (
    <div className="space-y-4">
      {canCreate ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busyType !== null || !irOn}
            title={irOn ? "Issue Incident Report" : "IR is disabled in Cases settings"}
            onClick={() => void issue("IR")}
            className="rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyType === "IR" ? (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="size-3.5 animate-spin" /> Creating…
              </span>
            ) : (
              "Issue IR"
            )}
          </button>
          <button
            type="button"
            disabled={busyType !== null || !nteOn}
            title={nteOn ? "Issue Notice to Explain" : "NTE is disabled in Cases settings"}
            onClick={() => void issue("NTE")}
            className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-semibold text-zinc-800 dark:border-zinc-700 dark:text-zinc-200 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyType === "NTE" ? (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="size-3.5 animate-spin" /> Creating…
              </span>
            ) : (
              "Issue NTE"
            )}
          </button>
          <p className="w-full text-[11px] text-zinc-500">
            Recipient is locked to {recipientName}.
          </p>
        </div>
      ) : null}

      {error ? <p className="text-sm text-rose-600">{error}</p> : null}

      {loading ? (
        <div className="flex items-center gap-2 py-8 text-sm text-zinc-500">
          <Loader2 className="size-4 animate-spin" /> Loading cases…
        </div>
      ) : cases.length === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-300 p-4 text-sm text-zinc-500 dark:border-zinc-700">
          No cases for this person yet.
        </p>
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
