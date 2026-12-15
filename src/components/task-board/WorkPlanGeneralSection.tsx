"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CompanyUserSearchField } from "@/components/tickets/CompanyUserSearchField";
import { DatePickerField } from "@/components/ui/DatePickerField";
import type {
  WorkPlanMeta,
  WorkPlanRequestorDefaults,
} from "@/modules/work-plans/work-plan";

type CompanyOpt = { id: string; name: string };
type SectionOpt = { id: string; name: string; companyTeamId?: string | null };
type AgentOpt = {
  id: string;
  name: string;
  email?: string | null;
  subtitle?: string | null;
};

type Props = {
  meta: WorkPlanMeta;
  agents: AgentOpt[];
  disabled?: boolean;
  /**
   * `simple` — Requesting Party + PIC only (department/dates stay in the model).
   * `full` — existing General chrome.
   */
  variant?: "full" | "simple";
  /** Soft seed from org-chart path / shell (never overwrites non-empty fields). */
  requestorDefaults?: WorkPlanRequestorDefaults | null;
  onChange: (next: WorkPlanMeta) => void;
};

function mergeCompanies(...lists: CompanyOpt[][]): CompanyOpt[] {
  const byId = new Map<string, CompanyOpt>();
  for (const list of lists) {
    for (const row of list) {
      const id = row.id.trim();
      const name = row.name.trim();
      if (!id || !name) continue;
      if (!byId.has(id)) byId.set(id, { id, name });
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function mergeSections(...lists: SectionOpt[][]): SectionOpt[] {
  const byId = new Map<string, SectionOpt>();
  for (const list of lists) {
    for (const row of list) {
      const id = row.id.trim();
      const name = row.name.trim();
      if (!id || !name) continue;
      const prev = byId.get(id);
      byId.set(id, {
        id,
        name,
        companyTeamId: row.companyTeamId ?? prev?.companyTeamId ?? null,
      });
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * I. General Information — company / section selects, roster PIC, date pickers.
 * Defaults come from org-chart helpers; empty when org data is missing.
 */
export function WorkPlanGeneralSection({
  meta,
  agents,
  disabled = false,
  variant = "full",
  requestorDefaults = null,
  onChange,
}: Props) {
  const simple = variant === "simple";
  const [companies, setCompanies] = useState<CompanyOpt[]>([]);
  const [sections, setSections] = useState<SectionOpt[]>([]);
  const [loadHint, setLoadHint] = useState<string | null>(null);
  const [loadingLists, setLoadingLists] = useState(true);
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Keep selects populated when org-path defaults arrive after mount.
  useEffect(() => {
    const companyId = requestorDefaults?.designatedCompanyTeamId?.trim() || "";
    const companyName = requestorDefaults?.designatedCompanyName?.trim() || "";
    if (companyId && companyName) {
      setCompanies((prev) =>
        mergeCompanies(prev, [{ id: companyId, name: companyName }]),
      );
    }
    const sectionId = requestorDefaults?.sectionId?.trim() || "";
    const sectionName = requestorDefaults?.sectionName?.trim() || "";
    if (sectionId && sectionName) {
      setSections((prev) =>
        mergeSections(prev, [
          {
            id: sectionId,
            name: sectionName,
            companyTeamId: companyId || null,
          },
        ]),
      );
    }
  }, [requestorDefaults]);

  useEffect(() => {
    let cancelled = false;
    setLoadingLists(true);

    async function loadJson<T>(url: string): Promise<T | null> {
      try {
        const res = await fetch(url, {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!res.ok) return null;
        return (await res.json().catch(() => null)) as T | null;
      } catch {
        return null;
      }
    }

    void (async () => {
      const [companyBody, staffCompanyBody, partyTeamsBody] = await Promise.all(
        [
          loadJson<{
            companies?: Array<{ id?: string; name?: string }>;
            currentCompanyId?: string | null;
            defaultCompanyId?: string | null;
          }>("/api/me/company-context"),
          loadJson<{
            designatedCompanyTeamId?: string | null;
            designatedCompanyName?: string | null;
          }>("/api/me/staff-designated-company"),
          loadJson<{
            teams?: Array<{
              id?: string;
              name?: string;
              companyTeamId?: string | null;
            }>;
          }>("/api/travel-orders/requesting-party-teams"),
        ],
      );

      if (cancelled) return;

      const fromContext = (companyBody?.companies ?? [])
        .map((c) => ({ id: (c.id ?? "").trim(), name: (c.name ?? "").trim() }))
        .filter((c) => c.id && c.name);

      const staffId = staffCompanyBody?.designatedCompanyTeamId?.trim() || "";
      const staffName = staffCompanyBody?.designatedCompanyName?.trim() || "";
      const fromStaff =
        staffId && staffName ? [{ id: staffId, name: staffName }] : [];

      // Prefer current/default company even when memberships list is oddly empty.
      const preferredId =
        (companyBody?.currentCompanyId ?? "").trim() ||
        (companyBody?.defaultCompanyId ?? "").trim() ||
        staffId;
      const preferredName =
        fromContext.find((c) => c.id === preferredId)?.name || staffName || "";
      const preferredSingleton =
        preferredId && preferredName
          ? [{ id: preferredId, name: preferredName }]
          : [];

      const companyOpts = mergeCompanies(
        fromContext,
        fromStaff,
        preferredSingleton,
      );
      setCompanies(companyOpts);

      const fromMine = (partyTeamsBody?.teams ?? []).map((s) => ({
        id: (s.id ?? "").trim(),
        name: (s.name ?? "").trim(),
        companyTeamId: s.companyTeamId ?? null,
      }));
      // Requesting Party is constrained to the requestor's own memberships.
      const sectionOpts = mergeSections(fromMine);
      setSections(sectionOpts);

      if (companyOpts.length === 0 && sectionOpts.length === 0) {
        setLoadHint(
          "Could not load company/section lists. Check your company membership, or ask an admin to assign your company and team.",
        );
      } else if (companyOpts.length === 0) {
        setLoadHint(
          "No companies in your membership — ask an admin to assign your company.",
        );
      } else if (sectionOpts.length === 0) {
        setLoadHint(
          "No teams/sections found for your account yet — pick one when available.",
        );
      } else {
        setLoadHint(null);
      }

      // Soft-fill empties using latest meta (org-path defaults may have landed meanwhile).
      const latest = metaRef.current;
      const patch: Partial<WorkPlanMeta> = {};

      if (
        !latest.departmentCompanyTeamId?.trim() ||
        !latest.departmentBusinessUnit.trim()
      ) {
        const byName = latest.departmentBusinessUnit.trim()
          ? companyOpts.find(
              (c) =>
                c.name.toLowerCase() ===
                latest.departmentBusinessUnit.trim().toLowerCase(),
            )
          : null;
        const preferred =
          byName ||
          companyOpts.find((c) => c.id === preferredId) ||
          companyOpts[0] ||
          null;
        if (preferred) {
          if (!latest.departmentCompanyTeamId?.trim()) {
            patch.departmentCompanyTeamId = preferred.id;
          }
          if (!latest.departmentBusinessUnit.trim()) {
            patch.departmentBusinessUnit = preferred.name;
          }
        }
      }

      if (
        latest.sharedParentIndividualPath !== true &&
        (!latest.requestingPartySectionId?.trim() ||
          !latest.requestingParty.trim())
      ) {
        const byName = latest.requestingParty.trim()
          ? sectionOpts.find(
              (s) =>
                s.name.toLowerCase() ===
                latest.requestingParty.trim().toLowerCase(),
            )
          : null;
        const preferred =
          byName || (sectionOpts.length === 1 ? sectionOpts[0] : null);
        if (preferred) {
          if (!latest.requestingPartySectionId?.trim()) {
            patch.requestingPartySectionId = preferred.id;
          }
          if (!latest.requestingParty.trim()) {
            patch.requestingParty = preferred.name;
          }
        }
      }

      if (Object.keys(patch).length > 0) {
        onChangeRef.current({ ...latest, ...patch });
      }
      setLoadingLists(false);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const companyId = (meta.departmentCompanyTeamId ?? "").trim();
  const sectionId = (meta.requestingPartySectionId ?? "").trim();

  const companyOptions = useMemo(() => {
    const opts = [...companies];
    if (
      companyId &&
      meta.departmentBusinessUnit.trim() &&
      !opts.some((c) => c.id === companyId)
    ) {
      opts.unshift({ id: companyId, name: meta.departmentBusinessUnit.trim() });
    }
    return opts;
  }, [companies, companyId, meta.departmentBusinessUnit]);

  const sectionOptions = useMemo(() => {
    const opts = [...sections];
    if (
      sectionId &&
      meta.requestingParty.trim() &&
      !opts.some((s) => s.id === sectionId)
    ) {
      opts.unshift({ id: sectionId, name: meta.requestingParty.trim() });
    }
    return opts;
  }, [sections, sectionId, meta.requestingParty]);

  function patch(partial: Partial<WorkPlanMeta>) {
    onChange({ ...meta, ...partial });
  }

  const companyPlaceholder = loadingLists
    ? "Loading companies…"
    : companyOptions.length === 0
      ? "No companies available"
      : "Select company…";
  const sectionPlaceholder = loadingLists
    ? "Loading sections…"
    : sectionOptions.length === 0
      ? "No sections available"
      : "Select section / team…";

  return (
    <div className="space-y-3">
      {loadHint ? (
        <p className="text-xs text-amber-700 dark:text-amber-300">{loadHint}</p>
      ) : null}

      {!simple ? (
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            Department / Business Unit <span className="text-rose-600">*</span>
          </span>
          <select
            className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-2 text-sm text-zinc-900 dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100"
            value={companyId}
            disabled={disabled || loadingLists}
            onChange={(e) => {
              const id = e.target.value;
              const company = companyOptions.find((c) => c.id === id);
              const nextSectionStillValid =
                !id ||
                !sectionId ||
                sections.some(
                  (s) =>
                    s.id === sectionId &&
                    (!s.companyTeamId || s.companyTeamId === id),
                );
              patch({
                departmentCompanyTeamId: id || null,
                departmentBusinessUnit: company?.name ?? "",
                ...(nextSectionStillValid
                  ? {}
                  : { requestingPartySectionId: null, requestingParty: "" }),
              });
            }}
          >
            <option value="">{companyPlaceholder}</option>
            {companyOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {meta.sharedParentIndividualPath === true ? (
        <div className="space-y-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2.5 dark:border-zinc-700 dark:bg-zinc-900/50">
          <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            Requesting Party
          </p>
          <p className="text-sm text-zinc-900 dark:text-zinc-100">
            {meta.requestingParty.trim() || "Not required (shared parent path)"}
          </p>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
            You report directly to a shared parent who also leads multiple teams.
            Requesting Party is not required — approval seats follow that shared
            people-chart path (same for other individual reports under the same
            parent).
          </p>
        </div>
      ) : (
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            Requesting Party <span className="text-rose-600">*</span>
          </span>
          <select
            className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-2 text-sm text-zinc-900 dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100"
            value={sectionId}
            disabled={disabled || loadingLists}
            onChange={(e) => {
              const id = e.target.value;
              const section = sectionOptions.find((s) => s.id === id);
              patch({
                requestingPartySectionId: id || null,
                requestingParty: section?.name ?? "",
                sharedParentIndividualPath: false,
              });
            }}
          >
            <option value="">{sectionPlaceholder}</option>
            {sectionOptions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
            {simple
              ? sectionOptions.length <= 1
                ? "Your team is used as Requesting Party when only one applies."
                : "Pick a team you belong to. Path recommendations follow this party."
              : "Choose a team you belong to or a team that reports to you."}
          </span>
        </label>
      )}

      <div className="space-y-1.5">
        <CompanyUserSearchField
          label="Person-in-Charge"
          users={agents}
          value={(meta.personInChargeAgentId ?? "").trim()}
          disabled={disabled}
          required
          placeholder="Search roster for Person-in-Charge…"
          selectedFooter="subtitle"
          onChange={(agentId) => {
            const agent = agents.find((a) => a.id === agentId);
            patch({
              personInChargeAgentId: agentId || null,
              personInChargeName: agent?.name?.trim() || null,
              personInChargeAutoAssigned: false,
              personInChargeAutoPartySectionId: null,
            });
          }}
        />
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {simple
            ? "Defaults from the Requesting Party when available; you can change it."
            : "Used for personnel and position budget defaults."}
        </p>
      </div>

      {!simple ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Date Prepared <span className="text-rose-600">*</span>
            </span>
            <DatePickerField
              value={meta.datePrepared}
              disabled={disabled}
              onChange={(e) => patch({ datePrepared: e.target.value })}
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Budget Required By{" "}
              <span className="font-normal text-zinc-500">(optional)</span>
            </span>
            <DatePickerField
              value={meta.budgetRequiredBy}
              disabled={disabled}
              onChange={(e) => patch({ budgetRequiredBy: e.target.value })}
            />
            <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
              Not required when the Budget step is skipped.
            </span>
          </label>
        </div>
      ) : null}
    </div>
  );
}
