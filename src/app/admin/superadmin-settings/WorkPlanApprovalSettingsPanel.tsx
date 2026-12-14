"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DEFAULT_WORK_PLAN_APPROVAL_SETTINGS } from "@/modules/platform/settings/work-plan-approval-settings";

type OrgChartSectionOption = {
  id: string;
  name: string;
};

function normalizeTeamIds(raw: unknown): string[] | null {
  if (raw === undefined) return null;
  if (raw === null) return null;
  if (!Array.isArray(raw)) return [];
  return [
    ...new Set(
      raw
        .map((id) => (typeof id === "string" ? id.trim() : ""))
        .filter(Boolean),
    ),
  ];
}

function teamIdsDirty(
  current: string[] | null,
  saved: string[] | null,
): boolean {
  if (current == null && saved == null) return false;
  if (current == null || saved == null) return true;
  if (current.length !== saved.length) return true;
  const savedSet = new Set(saved);
  return current.some((id) => !savedSet.has(id));
}

function TeamAllowListEditor({
  title,
  description,
  emptyHint,
  value,
  sections,
  disabled,
  onChange,
}: {
  title: string;
  description: string;
  emptyHint: string;
  value: string[] | null;
  sections: OrgChartSectionOption[];
  disabled?: boolean;
  onChange: (next: string[] | null) => void;
}) {
  const [query, setQuery] = useState("");
  const modeAll = value == null;
  const selectedCount = value?.length ?? 0;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sections;
    return sections.filter((section) => section.name.toLowerCase().includes(q));
  }, [query, sections]);

  function toggleTeam(id: string) {
    const current = value ?? [];
    onChange(
      current.includes(id)
        ? current.filter((row) => row !== id)
        : [...current, id],
    );
  }

  return (
    <div className="mt-6 space-y-3 border-t border-zinc-200 pt-5 dark:border-zinc-800">
      <div>
        <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          {title}
        </h3>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          {description}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant={modeAll ? "default" : "outline"}
          disabled={disabled}
          onClick={() => onChange(null)}
        >
          All Requesting Parties
        </Button>
        <Button
          type="button"
          size="sm"
          variant={!modeAll ? "default" : "outline"}
          disabled={disabled}
          onClick={() => onChange(value == null ? [] : value)}
        >
          Selected teams only
          {!modeAll ? ` (${selectedCount})` : ""}
        </Button>
      </div>
      {!modeAll ? (
        <div className="space-y-2">
          <input
            type="search"
            value={query}
            disabled={disabled}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter teams…"
            className="h-9 w-full max-w-md rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-900 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
          />
          <div className="max-h-56 overflow-y-auto rounded-lg border border-zinc-200 dark:border-zinc-700">
            {filtered.length === 0 ? (
              <p className="px-3 py-4 text-sm text-zinc-500">No teams found.</p>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {filtered.map((section) => {
                  const checked = (value ?? []).includes(section.id);
                  return (
                    <li key={section.id}>
                      <label className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm text-zinc-800 hover:bg-zinc-50 dark:text-zinc-200 dark:hover:bg-zinc-900/60">
                        <input
                          type="checkbox"
                          className="size-3.5 accent-orange-600"
                          checked={checked}
                          disabled={disabled}
                          onChange={() => toggleTeam(section.id)}
                        />
                        <span>{section.name}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">{emptyHint}</p>
        </div>
      ) : null}
    </div>
  );
}

export function WorkPlanApprovalSettingsPanel() {
  const [threshold, setThreshold] = useState(
    String(DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.parentBudgetThreshold),
  );
  const [savedThreshold, setSavedThreshold] = useState(
    DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.parentBudgetThreshold,
  );
  const [hrEligibleTeamIds, setHrEligibleTeamIds] = useState<string[] | null>(
    DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.hrEligibleTeamIds,
  );
  const [savedHrEligibleTeamIds, setSavedHrEligibleTeamIds] = useState<
    string[] | null
  >(DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.hrEligibleTeamIds);
  const [absentNextEligibleTeamIds, setAbsentNextEligibleTeamIds] = useState<
    string[] | null
  >(DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.absentNextEligibleTeamIds);
  const [savedAbsentNextEligibleTeamIds, setSavedAbsentNextEligibleTeamIds] =
    useState<string[] | null>(
      DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.absentNextEligibleTeamIds,
    );
  const [absentNextAllowRequestor, setAbsentNextAllowRequestor] = useState(
    DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.absentNextAllowRequestor,
  );
  const [savedAbsentNextAllowRequestor, setSavedAbsentNextAllowRequestor] =
    useState(DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.absentNextAllowRequestor);
  const [sections, setSections] = useState<OrgChartSectionOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [settingsRes, sectionsRes] = await Promise.all([
        fetch("/api/system-settings/work-plan-approvals", { cache: "no-store" }),
        fetch("/api/admin/org-chart-sections", { cache: "no-store" }),
      ]);
      const data = (await settingsRes.json().catch(() => ({}))) as {
        parentBudgetThreshold?: number;
        hrEligibleTeamIds?: string[] | null;
        absentNextEligibleTeamIds?: string[] | null;
        absentNextAllowRequestor?: boolean;
        error?: string;
      };
      if (!settingsRes.ok || typeof data.parentBudgetThreshold !== "number") {
        setError(data.error ?? "Could not load Work Plan approval settings.");
        return;
      }
      setThreshold(String(data.parentBudgetThreshold));
      setSavedThreshold(data.parentBudgetThreshold);
      const hrIds = normalizeTeamIds(data.hrEligibleTeamIds);
      setHrEligibleTeamIds(hrIds);
      setSavedHrEligibleTeamIds(hrIds);
      const absentIds = normalizeTeamIds(data.absentNextEligibleTeamIds);
      setAbsentNextEligibleTeamIds(absentIds);
      setSavedAbsentNextEligibleTeamIds(absentIds);
      const allowRequestor = data.absentNextAllowRequestor === true;
      setAbsentNextAllowRequestor(allowRequestor);
      setSavedAbsentNextAllowRequestor(allowRequestor);

      if (sectionsRes.ok) {
        const sectionRows = (await sectionsRes.json().catch(() => [])) as Array<{
          id?: string;
          name?: string;
        }>;
        setSections(
          sectionRows
            .map((row) => ({
              id: typeof row.id === "string" ? row.id.trim() : "",
              name: typeof row.name === "string" ? row.name.trim() : "",
            }))
            .filter((row) => row.id && row.name)
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
      }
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
        body: JSON.stringify({
          parentBudgetThreshold: value,
          hrEligibleTeamIds,
          absentNextEligibleTeamIds,
          absentNextAllowRequestor,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        parentBudgetThreshold?: number;
        hrEligibleTeamIds?: string[] | null;
        absentNextEligibleTeamIds?: string[] | null;
        absentNextAllowRequestor?: boolean;
        error?: string;
      };
      if (!response.ok || typeof data.parentBudgetThreshold !== "number") {
        setError(data.error ?? "Could not save Work Plan approval settings.");
        return;
      }
      setThreshold(String(data.parentBudgetThreshold));
      setSavedThreshold(data.parentBudgetThreshold);
      const nextHr = normalizeTeamIds(
        data.hrEligibleTeamIds === undefined
          ? hrEligibleTeamIds
          : data.hrEligibleTeamIds,
      );
      setHrEligibleTeamIds(nextHr);
      setSavedHrEligibleTeamIds(nextHr);
      const nextAbsent = normalizeTeamIds(
        data.absentNextEligibleTeamIds === undefined
          ? absentNextEligibleTeamIds
          : data.absentNextEligibleTeamIds,
      );
      setAbsentNextEligibleTeamIds(nextAbsent);
      setSavedAbsentNextEligibleTeamIds(nextAbsent);
      const nextAllowRequestor =
        data.absentNextAllowRequestor === undefined
          ? absentNextAllowRequestor
          : data.absentNextAllowRequestor === true;
      setAbsentNextAllowRequestor(nextAllowRequestor);
      setSavedAbsentNextAllowRequestor(nextAllowRequestor);
      setMessage("Work Plan approval settings saved for everyone.");
    } catch {
      setError("Could not save Work Plan approval settings.");
    } finally {
      setBusy(false);
    }
  }

  const numericThreshold = Number(threshold);
  const dirty =
    !Number.isFinite(numericThreshold) ||
    numericThreshold !== savedThreshold ||
    teamIdsDirty(hrEligibleTeamIds, savedHrEligibleTeamIds) ||
    teamIdsDirty(absentNextEligibleTeamIds, savedAbsentNextEligibleTeamIds) ||
    absentNextAllowRequestor !== savedAbsentNextAllowRequestor;

  return (
    <section className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-950 sm:p-6">
      <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-orange-600 dark:text-orange-300">
        System Settings
      </p>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            Work Plan approval routing
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-zinc-600 dark:text-zinc-400">
            Parent budget threshold, HR recommendation allow-list, and which
            Requesting Party teams may use absent-next routing. Seat snapshots
            stay frozen after submit.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          disabled={loading || busy || !dirty}
          onClick={() => void save()}
        >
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
        Default: ₱3,001. The parent is added only when the total is greater than
        the threshold.
      </p>

      <TeamAllowListEditor
        title="HR on recommendation path"
        description="HR is appended only when the Requesting Party team is allowed here and an HR team lead resolves. Unset (all Parties) preserves the prior default."
        emptyHint="Empty selection means HR never appears on recommendations."
        value={hrEligibleTeamIds}
        sections={sections}
        disabled={loading || busy}
        onChange={(next) => {
          setHrEligibleTeamIds(next);
          setMessage(null);
        }}
      />

      <TeamAllowListEditor
        title="Absent-next (levels 1–2)"
        description="On levels 1–2, the current seat holder can tag the next approver as not present (remarks required). If that person’s reports-to is already later on the submitted path, the seat advances there; otherwise the next seat is dropped and approvals stop (no new approver is added). Only teams listed here may use this; unset keeps it available for all Parties."
        emptyHint="Empty selection turns absent-next off for every Requesting Party."
        value={absentNextEligibleTeamIds}
        sections={sections}
        disabled={loading || busy}
        onChange={(next) => {
          setAbsentNextEligibleTeamIds(next);
          setMessage(null);
        }}
      />

      <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-3 dark:border-zinc-800 dark:bg-zinc-900/40">
        <input
          type="checkbox"
          className="mt-0.5 size-4 rounded border-zinc-300 text-orange-600 focus:ring-orange-500"
          checked={absentNextAllowRequestor}
          disabled={loading || busy}
          onChange={(event) => {
            setAbsentNextAllowRequestor(event.target.checked);
            setMessage(null);
          }}
        />
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Allow requestor to mark the first approver not present
          </span>
          <span className="mt-1 block text-xs text-zinc-500 dark:text-zinc-400">
            When enabled, the requestor can mark the first approval seat not
            present (remarks required) on the Approvals step at intake, or after
            submit before anyone has approved — same on-path / drop rules as
            absent-next. Still limited to Parties on the absent-next allow-list
            above.
          </span>
        </span>
      </label>

      {error ? (
        <p className="mt-3 text-sm text-rose-700 dark:text-rose-300">{error}</p>
      ) : null}
      {message ? (
        <p className="mt-3 text-sm text-emerald-700 dark:text-emerald-300">
          {message}
        </p>
      ) : null}
    </section>
  );
}
