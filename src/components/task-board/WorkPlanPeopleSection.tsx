"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Car,
  ContactRound,
  Loader2,
  Trash2,
  User,
  UserPlus,
  Users,
  UsersRound,
} from "lucide-react";
import { CompanyUserSearchField } from "@/components/tickets/CompanyUserSearchField";
import { Input } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import {
  emptyPersonnelRow,
  emptyWorkPlanTravelBlock,
  isSameWorkPlanPerson,
  type WorkPlanMeta,
  type WorkPlanPersonnelMode,
  type WorkPlanPersonnelRow,
} from "@/modules/work-plans/work-plan";
type AgentOpt = {
  id: string;
  name: string;
  email?: string | null;
  subtitle?: string | null;
};

type TeamOpt = { id: string; name: string };

function designatedDepartment(agent: AgentOpt | null | undefined): string {
  return (agent?.subtitle ?? "").trim();
}

function requestorRow(
  requestor: AgentOpt | null | undefined,
  fallbackDept = "",
): WorkPlanPersonnelRow {
  return emptyPersonnelRow({
    agentId: requestor?.id ?? null,
    name: requestor?.name?.trim() || "",
    positionDepartment: designatedDepartment(requestor) || fallbackDept,
    responsibilityRole: "Requestor",
  });
}

function countNamed(rows: WorkPlanPersonnelRow[]): number {
  return rows.filter((p) => p.name.trim()).length;
}

type Props = {
  meta: WorkPlanMeta;
  agents: AgentOpt[];
  requestor?: AgentOpt | null;
  disabled?: boolean;
  refreshRoster?: () => Promise<boolean>;
  onChange: (next: WorkPlanMeta) => void;
};

/** III. Personnel — Only Me / With team, PIC strip, Add People + Add Team. */
export function WorkPlanPeopleSection({
  meta,
  agents,
  requestor = null,
  disabled = false,
  refreshRoster,
  onChange,
}: Props) {
  const [teams, setTeams] = useState<TeamOpt[]>([]);
  const [teamId, setTeamId] = useState("");
  const [teamBusy, setTeamBusy] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [addPickerOpen, setAddPickerOpen] = useState(false);
  const [rosterRefreshing, setRosterRefreshing] = useState(false);
  const [teamPickerOpen, setTeamPickerOpen] = useState(false);

  async function openRosterPicker() {
    if (addPickerOpen) {
      setAddPickerOpen(false);
      return;
    }
    setAddPickerOpen(true);
    setTeamPickerOpen(false);
    if (!refreshRoster) return;
    setRosterRefreshing(true);
    const refreshed = await refreshRoster().catch(() => false);
    setRosterRefreshing(false);
    setHint(
      refreshed
        ? null
        : "Could not refresh the roster. Showing the previously loaded users.",
    );
  }

  const mode: WorkPlanPersonnelMode =
    meta.personnelMode === "me_and_others" ? "me_and_others" : "only_me";
  const namedPersonnel = countNamed(meta.personnel);

  const picRow: WorkPlanPersonnelRow | null = useMemo(() => {
    const name = (meta.personInChargeName ?? "").trim();
    const agentId = (meta.personInChargeAgentId ?? "").trim();
    if (!name && !agentId) return null;
    const fromRoster =
      (agentId ? agents.find((a) => a.id === agentId) : null) ||
      (name
        ? agents.find((a) => a.name.trim().toLowerCase() === name.toLowerCase())
        : null);
    return emptyPersonnelRow({
      agentId: agentId || fromRoster?.id || null,
      name: name || fromRoster?.name || "",
      positionDepartment:
        designatedDepartment(fromRoster) || meta.requestingParty,
      responsibilityRole: "Person-in-Charge",
    });
  }, [
    agents,
    meta.personInChargeAgentId,
    meta.personInChargeName,
    meta.requestingParty,
  ]);

  const picAlreadyListed = Boolean(
    picRow && meta.personnel.some((p) => isSameWorkPlanPerson(p, picRow)),
  );

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/me/org-chart-sections", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (body: { sections?: Array<{ id?: string; name?: string }> } | null) => {
          if (cancelled || !body?.sections) return;
          setTeams(
            body.sections
              .map((s) => ({
                id: (s.id ?? "").trim(),
                name: (s.name ?? "").trim(),
              }))
              .filter((s) => s.id && s.name),
          );
        },
      )
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  function patchPersonnel(
    personnel: WorkPlanPersonnelRow[],
    extra?: Partial<WorkPlanMeta>,
  ) {
    onChange({
      ...meta,
      ...extra,
      personnel,
      totalPersonnel: countNamed(personnel),
    });
  }

  function setDriverPresent(checked: boolean) {
    onChange({
      ...meta,
      driverPresent: checked,
      personnel: checked
        ? meta.personnel
        : meta.personnel.map((person) => ({ ...person, isDriver: false })),
      travel: meta.travel
        ? { ...meta.travel, driverPresent: checked }
        : meta.includesTravel
          ? emptyWorkPlanTravelBlock({ driverPresent: checked })
          : meta.travel,
    });
  }

  function setMode(next: WorkPlanPersonnelMode) {
    if (next === mode) return;
    if (next === "only_me") {
      const extras = meta.personnel.filter((p) => {
        if (!p.name.trim()) return false;
        if (!requestor) return true;
        return !isSameWorkPlanPerson(p, {
          agentId: requestor.id,
          name: requestor.name,
        });
      });
      if (extras.length > 0) {
        const ok = window.confirm(
          `Switch to “Only Me”? This removes ${extras.length} other ${
            extras.length === 1 ? "person" : "people"
          } from the list.`,
        );
        if (!ok) return;
      }
      const self = requestorRow(requestor, meta.requestingParty);
      if (!self.name.trim()) {
        setHint("Could not resolve the current requestor for Only Me mode.");
        return;
      }
      patchPersonnel([self], { personnelMode: "only_me" });
      setHint(null);
      setAddPickerOpen(false);
      setTeamPickerOpen(false);
      return;
    }
    patchPersonnel(
      meta.personnel.length > 0
        ? meta.personnel
        : [requestorRow(requestor, meta.requestingParty)],
      { personnelMode: "me_and_others" },
    );
    setHint(null);
  }

  function addPicToPersonnel() {
    if (!picRow || picAlreadyListed) return;
    patchPersonnel([...meta.personnel, picRow], {
      personnelMode: "me_and_others",
    });
    setHint(`Added ${picRow.name} as Person-in-Charge.`);
  }

  function addFromRoster(agentId: string) {
    const agent = agents.find((a) => a.id === agentId);
    if (!agent) return;
    const nextRow = emptyPersonnelRow({
      agentId: agent.id,
      name: agent.name,
      positionDepartment: designatedDepartment(agent) || meta.requestingParty,
      responsibilityRole: "Personnel",
    });
    if (meta.personnel.some((p) => isSameWorkPlanPerson(p, nextRow))) {
      setHint(`${agent.name} is already on the list.`);
      setAddPickerOpen(false);
      return;
    }
    if (meta.personnel.length >= 20) {
      setHint("Personnel list is full (20).");
      return;
    }
    const base =
      meta.personnel.length === 1 && !meta.personnel[0]?.name.trim()
        ? []
        : meta.personnel;
    patchPersonnel([...base, nextRow], { personnelMode: "me_and_others" });
    setHint(`Added ${agent.name}.`);
    setAddPickerOpen(false);
  }

  async function addTeamMembers() {
    const id = teamId.trim();
    if (!id) {
      setHint("Select a team first.");
      return;
    }
    setTeamBusy(true);
    setHint(null);
    try {
      const res = await fetch(
        `/api/agents?section=${encodeURIComponent(id)}&lite=1&anyCompany=1`,
        { cache: "no-store" },
      );
      const raw = (await res.json().catch(() => null)) as unknown;
      const list = Array.isArray(raw)
        ? raw
        : Array.isArray((raw as { agents?: unknown })?.agents)
          ? ((raw as { agents: unknown[] }).agents as unknown[])
          : [];
      const members: AgentOpt[] = list
        .map((row) => {
          const r = row as Record<string, unknown>;
          const agentId = typeof r.id === "string" ? r.id : "";
          const name = typeof r.name === "string" ? r.name : "";
          if (!agentId || !name) return null;
          return {
            id: agentId,
            name,
            email: typeof r.email === "string" ? r.email : null,
            subtitle:
              typeof r.departmentDesignation === "string"
                ? r.departmentDesignation
                : typeof r.subtitle === "string"
                  ? r.subtitle
                  : null,
          };
        })
        .filter(Boolean) as AgentOpt[];

      let added = 0;
      let next = [...meta.personnel].filter((p) => p.name.trim());
      for (const member of members) {
        if (next.length >= 20) break;
        const row = emptyPersonnelRow({
          agentId: member.id,
          name: member.name,
          positionDepartment:
            designatedDepartment(member) ||
            teams.find((t) => t.id === id)?.name ||
            meta.requestingParty,
          responsibilityRole: "Personnel",
        });
        if (next.some((p) => isSameWorkPlanPerson(p, row))) continue;
        next.push(row);
        added += 1;
      }
      patchPersonnel(next, { personnelMode: "me_and_others" });
      const teamName = teams.find((t) => t.id === id)?.name || "team";
      setHint(
        added > 0
          ? `Added ${added} from ${teamName}. Edit roles as needed.`
          : `No new members to add from ${teamName}.`,
      );
      setTeamPickerOpen(false);
    } catch {
      setHint("Could not load team members.");
    } finally {
      setTeamBusy(false);
    }
  }

  const excludedIds = meta.personnel
    .map((p) => (p.agentId ?? "").trim())
    .filter(Boolean);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div
          className="inline-flex h-9 items-center rounded-lg border border-zinc-300 bg-zinc-100 p-0.5 dark:border-zinc-600 dark:bg-zinc-950"
          role="radiogroup"
          aria-label="Personnel mode"
        >
          {(
            [
              { id: "only_me", label: "Only Me", Icon: User },
              { id: "me_and_others", label: "With team", Icon: Users },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={mode === opt.id}
              disabled={disabled}
              onClick={() => setMode(opt.id)}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold transition-colors",
                mode === opt.id
                  ? "bg-orange-600 text-white shadow-sm dark:bg-orange-500"
                  : "text-zinc-700 hover:bg-white hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white",
              )}
            >
              <opt.Icon className="size-3.5 shrink-0" aria-hidden />
              {opt.label}
            </button>
          ))}
        </div>
        {mode === "me_and_others" ? (
          <>
            <Button
              type="button"
              variant={addPickerOpen ? "default" : "outline"}
              disabled={disabled || meta.personnel.length >= 20}
              aria-expanded={addPickerOpen}
              onClick={() => void openRosterPicker()}
              className="h-9 gap-1.5 px-2.5 text-xs"
            >
              {rosterRefreshing ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <ContactRound className="size-3.5" aria-hidden />
              )}
              {rosterRefreshing ? "Loading people…" : "Add People"}
            </Button>
            <Button
              type="button"
              variant={teamPickerOpen ? "default" : "outline"}
              disabled={disabled}
              aria-expanded={teamPickerOpen}
              onClick={() => {
                setTeamPickerOpen((open) => !open);
                setAddPickerOpen(false);
              }}
              className="h-9 gap-1.5 px-2.5 text-xs"
            >
              <UsersRound className="size-3.5" aria-hidden />
              Add Team
            </Button>
            <button
              type="button"
              role="switch"
              aria-checked={meta.driverPresent}
              aria-label="Driver Present"
              disabled={disabled}
              onClick={() => setDriverPresent(!meta.driverPresent)}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-zinc-300 bg-white px-2.5 text-xs font-semibold text-zinc-800 transition hover:border-zinc-400 disabled:cursor-not-allowed disabled:opacity-60 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:border-zinc-500"
            >
              <Car className="size-3.5 shrink-0" aria-hidden />
              Driver Present
              <span
                aria-hidden="true"
                className={cn(
                  "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors",
                  meta.driverPresent
                    ? "bg-orange-600 dark:bg-orange-500"
                    : "bg-zinc-400 dark:bg-zinc-600",
                )}
              >
                <span
                  className={cn(
                    "inline-block size-4 rounded-full bg-white shadow transition-transform",
                    meta.driverPresent ? "translate-x-4" : "translate-x-0.5",
                  )}
                />
              </span>
            </button>
          </>
        ) : null}
      </div>

      {picRow ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-orange-300/80 bg-orange-50 px-3 py-2 dark:border-orange-500/35 dark:bg-orange-950/25">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              <span className="mr-2 text-[10px] font-bold uppercase tracking-wide text-orange-800/80 dark:text-orange-200/80">
                PIC
              </span>
              {picRow.name || "—"}
              {picRow.positionDepartment ? (
                <span className="ml-2 text-xs font-normal text-zinc-600 dark:text-zinc-400">
                  {picRow.positionDepartment}
                </span>
              ) : null}
            </p>
          </div>
          {!picAlreadyListed && mode === "me_and_others" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={addPicToPersonnel}
            >
              <UserPlus className="mr-1 h-3.5 w-3.5" />
              Add PIC to personnel
            </Button>
          ) : picAlreadyListed ? (
            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              On list
            </span>
          ) : null}
        </div>
      ) : null}

      {mode === "me_and_others" && addPickerOpen ? (
        <CompanyUserSearchField
          label="Add People"
          users={agents}
          value=""
          disabled={disabled || rosterRefreshing}
          excludedIds={excludedIds}
          maxResults={null}
          placeholder="Search company users…"
          onChange={addFromRoster}
        />
      ) : null}

      {mode === "me_and_others" && teamPickerOpen ? (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-zinc-200 bg-white p-3 dark:border-zinc-700 dark:bg-zinc-900/40">
          <label className="min-w-[12rem] flex-1 space-y-1">
            <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-zinc-500">
              Add Team members
            </span>
            <select
              className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-2 text-sm text-zinc-900 dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100"
              value={teamId}
              disabled={disabled || teamBusy || teams.length === 0}
              onChange={(e) => setTeamId(e.target.value)}
            >
              <option value="">
                {teams.length === 0 ? "No teams available" : "Select team…"}
              </option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || teamBusy || !teamId}
            onClick={() => void addTeamMembers()}
          >
            {teamBusy ? (
              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <UserPlus className="mr-1 h-3.5 w-3.5" aria-hidden />
            )}
            Add members
          </Button>
        </div>
      ) : null}

      {hint ? (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">{hint}</p>
      ) : null}

      <div className="space-y-2">
        {meta.personnel.map((row, index) => {
          const lockedRequestor =
            mode === "only_me" ||
            (requestor != null &&
              index === 0 &&
              isSameWorkPlanPerson(row, {
                agentId: requestor.id,
                name: requestor.name,
              }));
          return (
            <div
              key={`personnel-${row.agentId || row.name || index}-${index}`}
              className="rounded-xl border border-zinc-200 bg-white px-3 py-3 shadow-sm dark:border-zinc-700 dark:bg-zinc-900/40 dark:shadow-none"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-2">
                  <div>
                    <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      {row.name.trim() || "Unnamed"}
                    </p>
                    {lockedRequestor ? (
                      <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-zinc-500">
                        Requestor
                      </p>
                    ) : null}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Input
                      placeholder="Position / Department"
                      value={row.positionDepartment}
                      disabled={disabled}
                      onChange={(e) => {
                        patchPersonnel(
                          meta.personnel.map((p, i) =>
                            i === index
                              ? { ...p, positionDepartment: e.target.value }
                              : p,
                          ),
                        );
                      }}
                    />
                    <Input
                      placeholder="Role"
                      value={row.responsibilityRole}
                      disabled={disabled}
                      onChange={(e) => {
                        patchPersonnel(
                          meta.personnel.map((p, i) =>
                            i === index
                              ? { ...p, responsibilityRole: e.target.value }
                              : p,
                          ),
                        );
                      }}
                    />
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  {meta.driverPresent ? (
                    <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      <input
                        type="checkbox"
                        checked={row.isDriver === true}
                        disabled={disabled}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          patchPersonnel(
                            meta.personnel.map((p, i) =>
                              i === index
                                ? {
                                    ...p,
                                    isDriver: checked,
                                    vehicle: checked ? (p.vehicle ?? "") : "",
                                    plateNumber: checked
                                      ? (p.plateNumber ?? "")
                                      : "",
                                  }
                                : p,
                            ),
                          );
                        }}
                      />
                      Driver
                    </label>
                  ) : null}
                  {meta.driverPresent && row.isDriver ? (
                    <div className="flex w-44 flex-col gap-2">
                      <label className="flex flex-col gap-1 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300">
                        Vehicle <span className="text-rose-600">*</span>
                        <Input
                          value={row.vehicle ?? ""}
                          disabled={disabled}
                          placeholder="e.g. Service vehicle"
                          onChange={(e) => {
                            const vehicle = e.target.value;
                            patchPersonnel(
                              meta.personnel.map((p, i) =>
                                i === index ? { ...p, vehicle } : p,
                              ),
                              {
                                travel: emptyWorkPlanTravelBlock({
                                  ...(meta.travel ?? undefined),
                                  driverPresent: true,
                                  driverAgentId:
                                    row.agentId?.trim() ||
                                    meta.travel?.driverAgentId ||
                                    "",
                                  vehicle,
                                  plateNumber:
                                    row.plateNumber ??
                                    meta.travel?.plateNumber ??
                                    "",
                                }),
                              },
                            );
                          }}
                          className="h-8 px-2 text-xs"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300">
                        Plate # <span className="text-rose-600">*</span>
                        <Input
                          value={row.plateNumber ?? ""}
                          disabled={disabled}
                          placeholder="e.g. ABC-1234"
                          onChange={(e) => {
                            const plateNumber = e.target.value;
                            patchPersonnel(
                              meta.personnel.map((p, i) =>
                                i === index ? { ...p, plateNumber } : p,
                              ),
                              {
                                travel: emptyWorkPlanTravelBlock({
                                  ...(meta.travel ?? undefined),
                                  driverPresent: true,
                                  driverAgentId:
                                    row.agentId?.trim() ||
                                    meta.travel?.driverAgentId ||
                                    "",
                                  vehicle:
                                    row.vehicle ?? meta.travel?.vehicle ?? "",
                                  plateNumber,
                                }),
                              },
                            );
                          }}
                          className="h-8 px-2 text-xs"
                        />
                      </label>
                    </div>
                  ) : null}
                  {mode === "me_and_others" && !lockedRequestor ? (
                    <button
                      type="button"
                      disabled={disabled}
                      className="rounded-md p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                      title="Remove"
                      onClick={() =>
                        patchPersonnel(
                          meta.personnel.filter((_, i) => i !== index),
                        )
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-xs text-zinc-500">Total personnel: {namedPersonnel}</p>
    </div>
  );
}
