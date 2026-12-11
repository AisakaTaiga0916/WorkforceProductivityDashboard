"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { COMPANY_CONTEXT_CHANGED_EVENT } from "@/components/CompanySwitcher";

type TeamOption = {
  id: string;
  name: string;
  companyId: string | null;
  companyName: string | null;
  reason: "head" | "parent" | "both" | "admin";
};

type ContextResponse = {
  teams?: TeamOption[];
  /** Memberships for display; these do not grant team-management access. */
  memberTeams?: Array<{ id: string; name: string }>;
  currentTeamId?: string | null;
  global?: boolean;
};

export const TEAM_CONTEXT_CHANGED_EVENT = "team-context-changed";
const ALL = "all";

function teamOptionLabel(team: TeamOption, teams: TeamOption[]) {
  const base =
    team.companyName && teams.some((other) => other.companyId !== team.companyId)
      ? `${team.name} · ${team.companyName}`
      : team.name;
  if (team.reason === "admin") return base;
  if (team.reason === "head") return `${base} (lead)`;
  if (team.reason === "parent") return `${base} (parent)`;
  return `${base} (lead/parent)`;
}

/**
 * Shell team switcher.
 * - Super Admin: all active org-chart teams + "All teams"
 * - Leads/parents: teams they own (shown when 2+)
 * Choice is remembered server-side (cookie) and scopes boards / org-chart lens.
 */
export function TeamSwitcher({
  fallbackLabel,
  className,
}: {
  fallbackLabel: string | null;
  className?: string;
}) {
  const router = useRouter();
  const [context, setContext] = useState<ContextResponse | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    const load = () =>
      void fetch("/api/me/team-context", { cache: "no-store" })
        .then((res) => (res.ok ? (res.json() as Promise<ContextResponse>) : null))
        .then((data) => {
          if (!stopped && data) setContext(data);
        })
        .catch(() => undefined);
    load();
    window.addEventListener(TEAM_CONTEXT_CHANGED_EVENT, load);
    window.addEventListener(COMPANY_CONTEXT_CHANGED_EVENT, load);
    return () => {
      stopped = true;
      window.removeEventListener(TEAM_CONTEXT_CHANGED_EVENT, load);
      window.removeEventListener(COMPANY_CONTEXT_CHANGED_EVENT, load);
    };
  }, []);

  const teams = context?.teams ?? [];
  const global = context?.global === true;
  // Super Admin always gets the switcher (All teams + catalog). Others need 2+ owned teams.
  const canSwitch = global || teams.length > 1;
  const value = context?.currentTeamId ?? ALL;

  async function switchTo(next: string) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/me/team-context", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId: next }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        currentTeamId?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "Could not switch team.");
        return;
      }
      window.dispatchEvent(new Event(TEAM_CONTEXT_CHANGED_EVENT));
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  if (!context || !canSwitch) {
    const label =
      teams.find((t) => t.id === context?.currentTeamId)?.name ??
      (context?.memberTeams?.map((team) => team.name).join(", ") || null) ??
      teams[0]?.name ??
      fallbackLabel ??
      "Not set";
    return (
      <p
        className={cn("mt-0.5 truncate text-[11px] font-semibold text-zinc-800 dark:text-zinc-100", className)}
        title={label}
      >
        {label}
      </p>
    );
  }

  // Managers are scoped to every team that reports to them, so show that list
  // directly instead of making them pick one in a dropdown.
  if (!global) {
    return (
      <ul
        className={cn("mt-1 flex flex-wrap gap-1", className)}
        aria-label="Teams reporting to you"
      >
        {teams.map((team) => (
          <li
            key={team.id}
            className="max-w-full truncate rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
            title={teamOptionLabel(team, teams)}
          >
            {teamOptionLabel(team, teams)}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className={className}>
      <label className="sr-only" htmlFor="team-switcher">
        Current team
      </label>
      <select
        id="team-switcher"
        value={value}
        disabled={saving}
        onChange={(e) => void switchTo(e.target.value)}
        className="mt-0.5 w-full min-w-0 truncate rounded-md border border-zinc-200 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-zinc-800 outline-none focus:border-orange-500/60 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
      >
        <option value={ALL}>All teams</option>
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            {teamOptionLabel(t, teams)}
          </option>
        ))}
      </select>
      {error ? <p className="mt-0.5 text-[10px] text-rose-600 dark:text-rose-300">{error}</p> : null}
    </div>
  );
}
