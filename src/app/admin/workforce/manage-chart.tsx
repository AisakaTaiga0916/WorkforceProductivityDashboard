"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Plus, Search, UserMinus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/cn";
import type { PersonnelRosterRow } from "@/lib/personnel-accounts-data";
import type { OrgChartSectionRow } from "../superadmin-settings/OrgChartSectionsPanel";
import type { OrgChartNodeRow } from "../superadmin-settings/OrgChartWorkspace";
import type { OrgChartLabelRow } from "@/modules/hierarchy/org-chart-label";
import type { OrgChartPersonParentRow } from "@/modules/hierarchy/org-chart-person-parent";

type CompanyOption = { id: string; name: string };

type Props = {
  sections: OrgChartSectionRow[];
  nodes: OrgChartNodeRow[];
  roster: PersonnelRosterRow[];
  companyOptions: CompanyOption[];
  /** Shell company lens — preferred designation tag only; does not gate edits. */
  currentCompanyId?: string | null;
  labels: OrgChartLabelRow[];
  personParents: OrgChartPersonParentRow[];
  onSectionsChange: (sections: OrgChartSectionRow[]) => void;
  onNodesChange: (nodes: OrgChartNodeRow[]) => void;
  onLabelsChange: (labels: OrgChartLabelRow[]) => void;
  onPersonParentsChange: (links: OrgChartPersonParentRow[]) => void;
  onMessage: (message: string | null) => void;
  onError: (message: string | null) => void;
};

const LIST_CAP = 80;
const REMOVE_PREVIEW_COUNT = 5;

function personInCompany(person: PersonnelRosterRow, companyId: string) {
  if (person.companyIds.includes(companyId)) return true;
  return person.teamId === companyId;
}

/** Team reports-to picker for one team's home company. */
function reportsToCandidates(roster: PersonnelRosterRow[], companyId: string) {
  if (!companyId) return [];
  return roster
    .filter(
      (person) =>
        (person.membershipCompanyIds ?? []).includes(companyId) ||
        personInCompany(person, companyId),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** People eligible on the group chart (any accessible company home). */
function groupChartCandidates(roster: PersonnelRosterRow[], companyOptions: CompanyOption[]) {
  if (companyOptions.length === 0) return [];
  return roster
    .filter((person) =>
      companyOptions.some(
        (company) =>
          (person.membershipCompanyIds ?? []).includes(company.id) ||
          personInCompany(person, company.id),
      ),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Designation tag for a leader-chain link — not a chart/edit ACL. */
function resolvePersonHomeCompanyId(
  person: PersonnelRosterRow | undefined,
  companyOptions: CompanyOption[],
  existingLinkCompanyId?: string | null,
  preferredCompanyId?: string | null,
): string {
  const optionIds = new Set(companyOptions.map((company) => company.id));
  // Keep an existing link on its designation company.
  if (existingLinkCompanyId && optionIds.has(existingLinkCompanyId)) {
    return existingLinkCompanyId;
  }
  // Shell company lens is the designation when registering on that chart.
  const preferred = (preferredCompanyId ?? "").trim();
  if (preferred && optionIds.has(preferred)) return preferred;
  if (!person) return companyOptions[0]?.id ?? "";
  const memberships = person.membershipCompanyIds ?? [];
  const membership = memberships.find((id) => optionIds.has(id));
  if (membership) return membership;
  if (person.teamId && optionIds.has(person.teamId)) return person.teamId;
  const fromIds = person.companyIds.find((id) => optionIds.has(id));
  if (fromIds) return fromIds;
  return companyOptions[0]?.id ?? "";
}

/** Prefer the company designation of the person they report to (same chart). */
function resolveParentChainCompanyId(
  parentMergedSourceUserId: string | null,
  links: OrgChartPersonParentRow[],
  companyOptions: CompanyOption[],
): string | null {
  if (!parentMergedSourceUserId) return null;
  const optionIds = new Set(companyOptions.map((company) => company.id));
  const asChild = links.find((link) => link.mergedSourceUserId === parentMergedSourceUserId);
  if (asChild && optionIds.has(asChild.companyId)) return asChild.companyId;
  const asParent = links.find((link) => link.parentMergedSourceUserId === parentMergedSourceUserId);
  if (asParent && optionIds.has(asParent.companyId)) return asParent.companyId;
  return null;
}

/** Parent picker value: "" (none), "team:<id>", or "person:<mergedSourceUserId>". */
function encodeParent(team: Pick<OrgChartSectionRow, "parentId" | "reportsToUserId">) {
  if (team.reportsToUserId) return `person:${team.reportsToUserId}`;
  if (team.parentId) return `team:${team.parentId}`;
  return "";
}

function decodeParent(value: string): { parentId: string | null; reportsToUserId: string | null } {
  if (value.startsWith("team:")) return { parentId: value.slice(5), reportsToUserId: null };
  if (value.startsWith("person:")) return { parentId: null, reportsToUserId: value.slice(7) };
  return { parentId: null, reportsToUserId: null };
}

function descendantIds(
  rootId: string,
  childrenByParent: Map<string, OrgChartSectionRow[]>,
) {
  const out = new Set<string>();
  const stack = [...(childrenByParent.get(rootId) ?? [])];
  while (stack.length > 0) {
    const next = stack.pop()!;
    if (out.has(next.id)) continue;
    out.add(next.id);
    stack.push(...(childrenByParent.get(next.id) ?? []));
  }
  return out;
}

async function errorFrom(res: Response, fallback: string) {
  const body = (await res.json().catch(() => ({}))) as { error?: unknown };
  return typeof body.error === "string" ? body.error : fallback;
}

export function ManageChart({
  sections,
  nodes,
  roster,
  companyOptions,
  currentCompanyId = null,
  labels,
  onSectionsChange,
  onNodesChange,
  onLabelsChange,
  personParents,
  onPersonParentsChange,
  onMessage,
  onError,
}: Props) {
  const companyIds = useMemo(
    () => new Set(companyOptions.map((company) => company.id)),
    [companyOptions],
  );
  const teams = useMemo(
    () =>
      sections
        .filter((section) => section.companyTeamId && companyIds.has(section.companyTeamId))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [sections, companyIds],
  );
  const teamIds = useMemo(() => new Set(teams.map((team) => team.id)), [teams]);
  const childrenByParent = useMemo(() => {
    const map = new Map<string, OrgChartSectionRow[]>();
    for (const team of teams) {
      if (!team.parentId || !teamIds.has(team.parentId)) continue;
      const list = map.get(team.parentId) ?? [];
      list.push(team);
      map.set(team.parentId, list);
    }
    return map;
  }, [teams, teamIds]);
  const roots = useMemo(
    () => teams.filter((team) => !team.parentId || !teamIds.has(team.parentId)),
    [teams, teamIds],
  );

  const nodesByTeam = useMemo(() => {
    const map = new Map<string, OrgChartNodeRow[]>();
    for (const node of nodes) {
      const seen = new Set<string>();
      for (const membership of node.sectionMemberships ?? []) {
        if (!teamIds.has(membership.sectionId) || seen.has(membership.sectionId)) continue;
        seen.add(membership.sectionId);
        const list = map.get(membership.sectionId) ?? [];
        list.push(node);
        map.set(membership.sectionId, list);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.personName.localeCompare(b.personName));
    }
    return map;
  }, [nodes, teamIds]);

  const assignedInScope = useMemo(() => {
    const ids = new Set<string>();
    for (const node of nodes) {
      const onTeam = (node.sectionMemberships ?? []).some((membership) =>
        teamIds.has(membership.sectionId),
      );
      if (onTeam) ids.add(node.mergedSourceUserId);
    }
    return ids;
  }, [nodes, teamIds]);

  const personNameById = useMemo(
    () => new Map(roster.map((person) => [person.mergedSourceUserId, person.name])),
    [roster],
  );

  const chainCandidates = useMemo(
    () => groupChartCandidates(roster, companyOptions),
    [roster, companyOptions],
  );
  /** People on this company's leader chain: linked people and team reports-to people. */
  const chainPeople = useMemo(() => {
    const ids = new Set<string>();
    for (const link of personParents) {
      ids.add(link.mergedSourceUserId);
      if (link.parentMergedSourceUserId) ids.add(link.parentMergedSourceUserId);
    }
    for (const team of teams) if (team.reportsToUserId) ids.add(team.reportsToUserId);
    return [...ids]
      .map((id) => ({ id, name: personNameById.get(id) ?? "Unknown person" }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [personParents, teams, personNameById]);
  const parentOfPerson = useMemo(
    () =>
      new Map(
        personParents.map((link) => [
          link.mergedSourceUserId,
          link.parentMergedSourceUserId ?? "",
        ]),
      ),
    [personParents],
  );

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [labelId, setLabelId] = useState<string | null>(null);
  const [creatingLabel, setCreatingLabel] = useState(false);
  /** People section: a merged id, "" while choosing a new person, null when closed. */
  const [chainPersonId, setChainPersonId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [unassignedQuery, setUnassignedQuery] = useState("");
  const [removeTarget, setRemoveTarget] = useState<{
    team: OrgChartSectionRow;
    members: OrgChartNodeRow[];
  } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const selected = teams.find((team) => team.id === selectedId) ?? null;
  const selectedLabel = labels.find((label) => label.id === labelId) ?? null;

  async function reload() {
    const [sectionsRes, nodesRes, labelsRes, chainRes] = await Promise.all([
      fetch("/api/admin/org-chart-sections", { cache: "no-store" }),
      fetch("/api/admin/org-chart", { cache: "no-store" }),
      fetch("/api/admin/org-chart-labels", { cache: "no-store" }),
      fetch("/api/admin/org-chart-person-parents", { cache: "no-store" }),
    ]);
    if (!sectionsRes.ok || !nodesRes.ok || !labelsRes.ok || !chainRes.ok) {
      throw new Error("Could not refresh the chart.");
    }
    onSectionsChange((await sectionsRes.json()) as OrgChartSectionRow[]);
    onNodesChange((await nodesRes.json()) as OrgChartNodeRow[]);
    onLabelsChange((await labelsRes.json()) as OrgChartLabelRow[]);
    onPersonParentsChange((await chainRes.json()) as OrgChartPersonParentRow[]);
  }

  async function savePersonParent(child: string, parent: string | null) {
    await run(async () => {
      const person = roster.find((row) => row.mergedSourceUserId === child);
      const existing = personParents.find((link) => link.mergedSourceUserId === child);
      const parentChainCompanyId = resolveParentChainCompanyId(
        parent,
        personParents,
        companyOptions,
      );
      const companyId = resolvePersonHomeCompanyId(
        person,
        companyOptions,
        existing?.companyId ?? parentChainCompanyId,
        currentCompanyId,
      );
      if (!companyId) {
        throw new Error("Could not determine a home company for this person.");
      }
      const res = await fetch("/api/admin/org-chart-person-parents", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId,
          mergedSourceUserId: child,
          parentMergedSourceUserId: parent,
        }),
      });
      if (!res.ok) throw new Error(await errorFrom(res, "Could not save who this person reports to."));
      onPersonParentsChange((await res.json()) as OrgChartPersonParentRow[]);
      setChainPersonId(child);
      const childName = personNameById.get(child) ?? person?.name ?? "This person";
      onMessage(
        parent
          ? `${childName} now reports to ${personNameById.get(parent) ?? "the selected person"}.`
          : `${childName} is at the top of the chart.`,
      );
    });
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    onError(null);
    onMessage(null);
    try {
      await action();
    } catch (error) {
      onError(error instanceof Error ? error.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }

  async function addPerson(person: PersonnelRosterRow, team: OrgChartSectionRow) {
    await run(async () => {
      const res = await fetch("/api/admin/org-chart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mergedSourceUserId: person.mergedSourceUserId,
          sectionId: team.id,
        }),
      });
      if (!res.ok) throw new Error(await errorFrom(res, "Could not add that person."));
      await reload();
      onMessage(`Added ${person.name} to ${team.name}.`);
    });
  }

  function requestRemoveTeam(team: OrgChartSectionRow) {
    const childCount = sections.filter((section) => section.parentId === team.id).length;
    if (childCount > 0) {
      onMessage(null);
      onError(
        `“${team.name}” has ${childCount} child team${childCount === 1 ? "" : "s"}. Re-parent or remove them before removing this team.`,
      );
      return;
    }
    onError(null);
    setRemoveError(null);
    setRemoveTarget({ team, members: nodesByTeam.get(team.id) ?? [] });
  }

  async function confirmRemoveTeam() {
    if (!removeTarget) return;
    const { team } = removeTarget;
    setRemoving(true);
    setRemoveError(null);
    try {
      const res = await fetch(`/api/admin/org-chart-sections?id=${encodeURIComponent(team.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(await errorFrom(res, "Could not remove the team."));
      const body = (await res.json()) as { teamName?: string; movedCount?: number };
      const name = body.teamName ?? team.name;
      const moved = body.movedCount ?? 0;
      const parentInScope = team.parentId && teamIds.has(team.parentId) ? team.parentId : null;
      setRemoveTarget(null);
      setSelectedId(parentInScope);
      onMessage(
        `Removed “${name}”. ${moved} member${moved === 1 ? "" : "s"} moved to Unassigned.`,
      );
      try {
        await reload();
      } catch (error) {
        onError(error instanceof Error ? error.message : "Could not refresh the chart.");
      }
    } catch (error) {
      setRemoveError(error instanceof Error ? error.message : "Could not remove the team.");
    } finally {
      setRemoving(false);
    }
  }

  async function removeMember(team: OrgChartSectionRow, node: OrgChartNodeRow) {
    const ok = window.confirm(`Remove ${node.personName} from ${team.name}?`);
    if (!ok) return;
    await run(async () => {
      const res = await fetch("/api/admin/org-chart-sections", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: team.id, nodeIds: [node.id], remove: true }),
      });
      if (!res.ok) throw new Error(await errorFrom(res, "Could not remove that member."));
      await reload();
      onMessage(`Removed ${node.personName} from ${team.name}.`);
    });
  }

  function clearSelection() {
    setCreating(false);
    setCreatingLabel(false);
    setSelectedId(null);
    setLabelId(null);
    setChainPersonId(null);
    onError(null);
  }

  function startCreate() {
    clearSelection();
    setCreating(true);
    onMessage(null);
  }

  function startCreateLabel() {
    clearSelection();
    setCreatingLabel(true);
    onMessage(null);
  }

  function selectTeam(id: string) {
    clearSelection();
    setSelectedId(id);
  }

  function selectLabel(id: string) {
    clearSelection();
    setLabelId(id);
  }

  function selectChainPerson(id: string) {
    clearSelection();
    setChainPersonId(id);
  }

  /** Company people with no team membership (same pool as the Unassigned sidebar). */
  const unassignedPeople = useMemo(
    () =>
      roster
        .filter((person) => {
          const inScope = companyOptions.some((company) => personInCompany(person, company.id));
          return inScope && !assignedInScope.has(person.mergedSourceUserId);
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    [roster, companyOptions, assignedInScope],
  );
  const unassigned = useMemo(() => {
    const query = unassignedQuery.trim().toLowerCase();
    if (!query) return unassignedPeople;
    return unassignedPeople.filter(
      (person) =>
        person.name.toLowerCase().includes(query) ||
        person.email.toLowerCase().includes(query),
    );
  }, [unassignedPeople, unassignedQuery]);

  /** Reports-to targets: people already on this chart (teams or leader chain). */
  const onChartIds = useMemo(() => {
    const ids = new Set(assignedInScope);
    for (const person of chainPeople) ids.add(person.id);
    return ids;
  }, [assignedInScope, chainPeople]);
  const reportsToPeople = useMemo(
    () =>
      chainCandidates.filter((person) => onChartIds.has(person.mergedSourceUserId)),
    [chainCandidates, onChartIds],
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(16rem,2fr)_minmax(0,3fr)]">
      <aside className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Teams</h2>
            <Button type="button" size="sm" className="h-8 rounded-lg" disabled={busy} onClick={startCreate}>
              <Plus className="mr-1 h-3.5 w-3.5" />
              New team
            </Button>
          </div>
          {roots.length === 0 ? (
            <p className="mt-3 text-xs text-zinc-500">No teams in this company yet.</p>
          ) : (
            <ul className="mt-3 max-h-[min(40vh,22rem)] space-y-0.5 overflow-y-auto">
              {roots.map((team) => (
                <TeamBranch
                  key={team.id}
                  team={team}
                  depth={0}
                  selectedId={selectedId}
                  childrenByParent={childrenByParent}
                  personNameById={personNameById}
                  onSelect={selectTeam}
                />
              ))}
            </ul>
          )}
        </div>

        <div className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Unassigned people
          </h2>
          <p className="mt-1 text-[11px] leading-snug text-zinc-500">
            People in this company with no team membership.
          </p>
          <label className="mt-2 flex h-9 items-center gap-2 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 text-sm dark:border-zinc-700 dark:bg-zinc-950">
            <Search className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
            <input
              type="search"
              value={unassignedQuery}
              onChange={(event) => setUnassignedQuery(event.target.value)}
              placeholder="Search unassigned…"
              aria-label="Search unassigned people"
              className="h-full w-full bg-transparent text-zinc-900 outline-none placeholder:text-zinc-500 dark:text-zinc-100"
            />
          </label>
          {unassigned.length === 0 ? (
            <p className="mt-3 text-xs text-zinc-500">Everyone in this company is on a team.</p>
          ) : (
            <ul className="mt-2 max-h-64 divide-y divide-zinc-100 overflow-y-auto dark:divide-zinc-800">
              {unassigned.slice(0, LIST_CAP).map((person) => (
                <li key={person.mergedSourceUserId} className="flex items-center gap-2 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      {person.name}
                    </span>
                    <span className="block truncate text-[11px] text-zinc-500">
                      {[person.staffRole, person.teamName].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 shrink-0 rounded-lg px-2 text-[11px]"
                    disabled={busy || !selected}
                    title={selected ? `Add to ${selected.name}` : "Select a team first"}
                    onClick={() => {
                      if (!selected) {
                        onError("Select a team first.");
                        return;
                      }
                      void addPerson(person, selected);
                    }}
                  >
                    Add
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {unassigned.length > LIST_CAP ? (
            <p className="mt-2 text-[11px] text-zinc-500">
              Showing {LIST_CAP} of {unassigned.length}. Search to narrow the list.
            </p>
          ) : null}
        </div>

        <div className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">People</h2>
            <Button
              type="button"
              size="sm"
              className="h-8 rounded-lg"
              disabled={busy || unassignedPeople.length < 1}
              title={
                unassignedPeople.length < 1
                  ? "No unassigned people to add to the leader chain"
                  : "Set reports-to for an unassigned person"
              }
              onClick={() => selectChainPerson("")}
            >
              <Plus className="mr-1 h-3.5 w-3.5" />
              Set reports to
            </Button>
          </div>
          <p className="mt-1 text-[11px] leading-snug text-zinc-500">
            Leader chain above the teams, e.g. GM reports to COO. Display only.
          </p>
          {chainPeople.length === 0 ? (
            <p className="mt-3 text-xs text-zinc-500">No one on the leader chain yet.</p>
          ) : (
            <ul className="mt-2 max-h-48 space-y-0.5 overflow-y-auto">
              {chainPeople.map((person) => {
                const selectedRow = person.id === chainPersonId;
                const parent = parentOfPerson.get(person.id);
                return (
                  <li key={person.id}>
                    <button
                      type="button"
                      aria-pressed={selectedRow}
                      onClick={() => selectChainPerson(person.id)}
                      className={cn(
                        "w-full rounded-lg px-2 py-1.5 text-left text-sm",
                        selectedRow
                          ? "bg-orange-500/15 font-semibold text-orange-800 ring-1 ring-orange-500/50 dark:text-orange-100"
                          : "text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800",
                      )}
                    >
                      <span className="block truncate">{person.name}</span>
                      <span className="block truncate text-[11px] font-normal text-zinc-500">
                        {parent ? `Reports to ${personNameById.get(parent) ?? "someone"}` : "Top of chain"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Labels</h2>
            <Button type="button" size="sm" className="h-8 rounded-lg" disabled={busy} onClick={startCreateLabel}>
              <Plus className="mr-1 h-3.5 w-3.5" />
              New label
            </Button>
          </div>
          <p className="mt-1 text-[11px] leading-snug text-zinc-500">
            Notes on the chart. They are not teams and do not grant access.
          </p>
          {labels.length === 0 ? (
            <p className="mt-3 text-xs text-zinc-500">No labels yet.</p>
          ) : (
            <ul className="mt-2 max-h-48 space-y-0.5 overflow-y-auto">
              {labels.map((label) => {
                const selectedRow = label.id === labelId;
                return (
                  <li key={label.id}>
                    <button
                      type="button"
                      aria-pressed={selectedRow}
                      onClick={() => selectLabel(label.id)}
                      className={cn(
                        "w-full rounded-lg px-2 py-1.5 text-left text-sm",
                        selectedRow
                          ? "bg-amber-500/15 font-semibold text-amber-900 ring-1 ring-amber-500/50 dark:text-amber-100"
                          : "text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800",
                      )}
                    >
                      <span className="block truncate">{label.title}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>

      <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900 sm:p-5">
        {chainPersonId !== null ? (
          <PersonChainEditor
            key={chainPersonId || "new"}
            personId={chainPersonId || null}
            personCandidates={unassignedPeople}
            reportsToCandidates={reportsToPeople}
            links={personParents}
            teams={teams}
            personNameById={personNameById}
            busy={busy}
            onCancel={() => setChainPersonId(null)}
            onSave={(child, parent) => void savePersonParent(child, parent)}
          />
        ) : creatingLabel ? (
          <LabelForm
            companyOptions={companyOptions}
            busy={busy}
            onCancel={() => setCreatingLabel(false)}
            onSubmit={(draft) => {
              void run(async () => {
                const res = await fetch("/api/admin/org-chart-labels", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(draft),
                });
                if (!res.ok) throw new Error(await errorFrom(res, "Could not create the label."));
                const created = (await res.json()) as OrgChartLabelRow;
                await reload();
                setCreatingLabel(false);
                setLabelId(created.id);
                onMessage(`Created label “${created.title}”.`);
              });
            }}
          />
        ) : creating ? (
          <CreateTeamForm
            teams={teams}
            companyOptions={companyOptions}
            currentCompanyId={currentCompanyId}
            personParents={personParents}
            busy={busy}
            onCancel={() => setCreating(false)}
            roster={roster}
            onCreate={(companyTeamId, name, parent) => {
              void run(async () => {
                const res = await fetch("/api/admin/org-chart-sections", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    name,
                    companyTeamId,
                    ...decodeParent(parent),
                  }),
                });
                if (!res.ok) throw new Error(await errorFrom(res, "Could not create the team."));
                const created = (await res.json()) as OrgChartSectionRow;
                await reload();
                setCreating(false);
                setSelectedId(created.id);
                onMessage(`Created team “${created.name}”.`);
              });
            }}
          />
        ) : selected ? (
          <TeamEditor
            key={selected.id}
            team={selected}
            teams={teams}
            companyOptions={companyOptions}
            members={nodesByTeam.get(selected.id) ?? []}
            roster={roster}
            busy={busy}
            childrenByParent={childrenByParent}
            onSave={async (draft) => {
              const nameChanged = draft.name !== selected.name;
              const parentChanged = draft.parent !== encodeParent(selected);
              const leadChanged = (draft.leadId || null) !== (selected.displayLeadNodeId ?? null);
              const prevOics = [...(selected.oicNodeIds ?? [])].sort().join(",");
              const nextOics = [...draft.oicNodeIds].sort().join(",");
              const oicsChanged = prevOics !== nextOics;
              if (!nameChanged && !parentChanged && !leadChanged && !oicsChanged) return;
              await run(async () => {
                if (nameChanged || parentChanged) {
                  const res = await fetch("/api/admin/org-chart-sections", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      id: selected.id,
                      ...(nameChanged ? { name: draft.name } : {}),
                      ...(parentChanged ? decodeParent(draft.parent) : {}),
                    }),
                  });
                  if (!res.ok) throw new Error(await errorFrom(res, "Could not save the team."));
                }
                if (leadChanged) {
                  const res = await fetch("/api/admin/org-chart-sections", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      id: selected.id,
                      displayLeadNodeId: draft.leadId || null,
                    }),
                  });
                  if (!res.ok) throw new Error(await errorFrom(res, "Could not set the team lead."));
                }
                if (oicsChanged) {
                  const res = await fetch("/api/admin/org-chart-sections", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      id: selected.id,
                      oicNodeIds: draft.oicNodeIds,
                    }),
                  });
                  if (!res.ok) throw new Error(await errorFrom(res, "Could not set OICs."));
                }
                await reload();
                onMessage(`Saved “${draft.name}”.`);
              });
            }}
            onArchive={async () => {
              const members = nodesByTeam.get(selected.id) ?? [];
              if (members.length > 0) {
                onMessage(null);
                onError(
                  `Archive is for empty teams. Use Remove team to move ${members.length} member${members.length === 1 ? "" : "s"} to Unassigned.`,
                );
                return;
              }
              const ok = window.confirm(
                `Archive “${selected.name}”? It stays on record and drops out of active team lists.`,
              );
              if (!ok) return;
              await run(async () => {
                const res = await fetch("/api/admin/org-chart-sections", {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ id: selected.id, isActive: false }),
                });
                if (!res.ok) throw new Error(await errorFrom(res, "Could not archive the team."));
                await reload();
                onMessage(`Archived “${selected.name}”.`);
              });
            }}
            onRestore={() => {
              void run(async () => {
                const res = await fetch("/api/admin/org-chart-sections", {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ id: selected.id, isActive: true }),
                });
                if (!res.ok) throw new Error(await errorFrom(res, "Could not restore the team."));
                await reload();
                onMessage(`Restored “${selected.name}”.`);
              });
            }}
            onRemoveTeam={() => requestRemoveTeam(selected)}
            onAddPerson={(person) => addPerson(person, selected)}
            onRemoveMember={(node) => removeMember(selected, node)}
          />
        ) : selectedLabel ? (
          <LabelForm
            key={selectedLabel.id}
            label={selectedLabel}
            companyOptions={companyOptions}
            busy={busy}
            onCancel={() => setLabelId(null)}
            onSubmit={(draft) => {
              void run(async () => {
                const res = await fetch("/api/admin/org-chart-labels", {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ id: selectedLabel.id, ...draft }),
                });
                if (!res.ok) throw new Error(await errorFrom(res, "Could not save the label."));
                await reload();
                onMessage(`Saved label “${draft.title}”.`);
              });
            }}
            onDelete={() => {
              const ok = window.confirm(`Delete label “${selectedLabel.title}”? It will leave the chart.`);
              if (!ok) return;
              void run(async () => {
                const res = await fetch(
                  `/api/admin/org-chart-labels?id=${encodeURIComponent(selectedLabel.id)}`,
                  { method: "DELETE" },
                );
                if (!res.ok) throw new Error(await errorFrom(res, "Could not delete the label."));
                setLabelId(null);
                await reload();
                onMessage(`Deleted label “${selectedLabel.title}”.`);
              });
            }}
          />
        ) : (
          <div className="flex min-h-64 flex-col items-start justify-center gap-3">
            <Users className="h-5 w-5 text-orange-600 dark:text-orange-400" />
            <p className="text-sm text-zinc-600 dark:text-zinc-300">
              {teams.length === 0
                ? "Create the first team for this company."
                : "Select a team, a person, a label, or create one."}
            </p>
            <Button type="button" className="rounded-lg" onClick={startCreate}>
              <Plus className="mr-1.5 h-4 w-4" />
              {teams.length === 0 ? "Create first team" : "New team"}
            </Button>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={removeTarget != null}
        title="Remove team"
        confirmLabel="Remove team"
        busy={removing}
        error={removeError}
        onCancel={() => {
          setRemoveTarget(null);
          setRemoveError(null);
        }}
        onConfirm={() => void confirmRemoveTeam()}
        description={
          removeTarget ? (
            <>
              Remove <strong className="font-semibold text-zinc-900 dark:text-zinc-50">{removeTarget.team.name}</strong>
              ?{" "}
              {removeTarget.members.length === 0
                ? "It has no members. The team leaves the chart."
                : `${removeTarget.members.length} member${removeTarget.members.length === 1 ? "" : "s"} will move to Unassigned and stay in the company.`}{" "}
              Approvers on existing requests and work plans are unchanged.
            </>
          ) : null
        }
      >
        {removeTarget && removeTarget.members.length > 0 ? (
          <ul className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-200">
            {removeTarget.members.slice(0, REMOVE_PREVIEW_COUNT).map((member) => (
              <li key={member.id} className="truncate py-0.5">
                {member.personName}
              </li>
            ))}
            {removeTarget.members.length > REMOVE_PREVIEW_COUNT ? (
              <li className="py-0.5 text-xs text-zinc-500">
                +{removeTarget.members.length - REMOVE_PREVIEW_COUNT} more
              </li>
            ) : null}
          </ul>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}

function TeamBranch({
  team,
  depth,
  selectedId,
  childrenByParent,
  personNameById,
  onSelect,
}: {
  team: OrgChartSectionRow;
  depth: number;
  selectedId: string | null;
  childrenByParent: Map<string, OrgChartSectionRow[]>;
  personNameById: Map<string, string>;
  onSelect: (id: string) => void;
}) {
  const selected = team.id === selectedId;
  const children = childrenByParent.get(team.id) ?? [];
  const reportsTo = team.reportsToUserId ? personNameById.get(team.reportsToUserId) ?? "a person" : null;
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(team.id)}
        aria-pressed={selected}
        style={{ paddingLeft: 8 + depth * 14 }}
        className={cn(
          "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition",
          selected
            ? "bg-orange-500/15 font-semibold text-orange-800 ring-1 ring-orange-500/50 dark:text-orange-100"
            : "text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800",
        )}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate">{team.name}</span>
          {reportsTo ? (
            <span className="block truncate text-[11px] font-normal text-zinc-500">Reports to {reportsTo}</span>
          ) : null}
        </span>
        {team.isActive === false ? (
          <span className="shrink-0 rounded-full bg-zinc-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-600 dark:bg-zinc-700 dark:text-zinc-300">
            Archived
          </span>
        ) : null}
      </button>
      {children.length > 0 ? (
        <ul>
          {children.map((child) => (
            <TeamBranch
              key={child.id}
              team={child}
              depth={depth + 1}
              selectedId={selectedId}
              childrenByParent={childrenByParent}
              personNameById={personNameById}
              onSelect={onSelect}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function parentChoices(
  team: OrgChartSectionRow | null,
  companyId: string,
  teams: OrgChartSectionRow[],
  childrenByParent: Map<string, OrgChartSectionRow[]>,
) {
  const blocked = team ? descendantIds(team.id, childrenByParent) : new Set<string>();
  if (team) blocked.add(team.id);
  return teams.filter(
    (candidate) =>
      candidate.companyTeamId === companyId &&
      candidate.isActive !== false &&
      !blocked.has(candidate.id),
  );
}

type ParentSearchOption = {
  value: string;
  label: string;
  detail?: string;
  group: "Teams" | "People";
};

function ParentField({
  value,
  onChange,
  teams,
  people,
  extra,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  teams: OrgChartSectionRow[];
  people: PersonnelRosterRow[];
  /** Keeps a current parent that is no longer offered, so Save does not clear it. */
  extra?: { value: string; label: string } | null;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const options = useMemo(() => {
    const rows: ParentSearchOption[] = teams.map((team) => ({
      value: `team:${team.id}`,
      label: team.name,
      detail: "Team",
      group: "Teams",
    }));
    for (const person of people) {
      rows.push({
        value: `person:${person.mergedSourceUserId}`,
        label: person.name,
        detail: [person.staffRole, person.teamName].filter(Boolean).join(" · ") || "Person",
        group: "People",
      });
    }
    if (extra && !rows.some((row) => row.value === extra.value)) {
      rows.unshift({
        value: extra.value,
        label: extra.label,
        detail: "Current parent",
        group: extra.value.startsWith("team:") ? "Teams" : "People",
      });
    }
    return rows;
  }, [teams, people, extra]);

  const selected = useMemo(() => {
    if (!value) return null;
    return options.find((row) => row.value === value) ?? (extra?.value === value ? {
      value: extra.value,
      label: extra.label,
      detail: "Current parent",
      group: extra.value.startsWith("team:") ? "Teams" as const : "People" as const,
    } : null);
  }, [value, options, extra]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((row) =>
      [row.label, row.detail, row.group].filter(Boolean).join(" ").toLowerCase().includes(q),
    );
  }, [options, query]);

  const filteredTeams = filtered.filter((row) => row.group === "Teams").slice(0, LIST_CAP);
  const filteredPeople = filtered.filter((row) => row.group === "People").slice(0, LIST_CAP);

  return (
    <Field
      label="Parent"
      hint="Search the roster or an existing team. Leave as top level when this team has no parent."
    >
      {selected ? (
        <p className="mb-2 text-xs text-zinc-600 dark:text-zinc-300">
          Selected:{" "}
          <span className="font-medium text-zinc-900 dark:text-zinc-100">{selected.label}</span>
          {selected.detail ? (
            <span className="text-zinc-500"> · {selected.detail}</span>
          ) : null}
        </p>
      ) : (
        <p className="mb-2 text-xs text-zinc-500">Selected: None (top level)</p>
      )}
      <div className={cn(disabled && "pointer-events-none opacity-50")}>
        <label className="flex h-9 items-center gap-2 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 text-sm dark:border-zinc-700 dark:bg-zinc-950">
          <Search className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search teams or people…"
            aria-label="Search parent team or person"
            disabled={disabled}
            className="h-full w-full bg-transparent text-zinc-900 outline-none placeholder:text-zinc-500 dark:text-zinc-100"
          />
        </label>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange("")}
          className={cn(
            "mt-2 flex w-full items-center rounded-lg px-2.5 py-2 text-left text-sm",
            value === ""
              ? "bg-orange-500/15 font-medium text-orange-900 dark:text-orange-100"
              : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900",
          )}
        >
          None (top level)
        </button>
        <div className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
          {filteredTeams.length === 0 && filteredPeople.length === 0 ? (
            <p className="px-2.5 py-3 text-xs text-zinc-500">No matching teams or people.</p>
          ) : (
            <>
              {filteredTeams.length > 0 ? (
                <div>
                  <p className="sticky top-0 bg-zinc-50 px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-500 dark:bg-zinc-950">
                    Teams
                  </p>
                  <ul>
                    {filteredTeams.map((row) => (
                      <li key={row.value}>
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => {
                            onChange(row.value);
                            setQuery("");
                          }}
                          className={cn(
                            "flex w-full flex-col px-2.5 py-2 text-left text-sm",
                            value === row.value
                              ? "bg-orange-500/15 font-medium text-orange-900 dark:text-orange-100"
                              : "text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900",
                          )}
                        >
                          <span className="truncate">{row.label}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {filteredPeople.length > 0 ? (
                <div>
                  <p className="sticky top-0 bg-zinc-50 px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-500 dark:bg-zinc-950">
                    People
                  </p>
                  <ul>
                    {filteredPeople.map((row) => (
                      <li key={row.value}>
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => {
                            onChange(row.value);
                            setQuery("");
                          }}
                          className={cn(
                            "flex w-full flex-col px-2.5 py-2 text-left text-sm",
                            value === row.value
                              ? "bg-orange-500/15 font-medium text-orange-900 dark:text-orange-100"
                              : "text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900",
                          )}
                        >
                          <span className="truncate">{row.label}</span>
                          {row.detail ? (
                            <span className="truncate text-[11px] font-normal text-zinc-500">
                              {row.detail}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </Field>
  );
}

function resolveNewTeamCompanyId(
  parentValue: string,
  teams: OrgChartSectionRow[],
  personParents: OrgChartPersonParentRow[],
  companyOptions: CompanyOption[],
  roster: PersonnelRosterRow[],
  currentCompanyId?: string | null,
): string {
  const optionIds = new Set(companyOptions.map((company) => company.id));
  const { parentId, reportsToUserId } = decodeParent(parentValue);
  if (parentId) {
    const parentTeam = teams.find((team) => team.id === parentId);
    if (parentTeam?.companyTeamId) return parentTeam.companyTeamId;
  }
  if (reportsToUserId) {
    const fromParent = resolveParentChainCompanyId(
      reportsToUserId,
      personParents,
      companyOptions,
    );
    if (fromParent) return fromParent;
    const person = roster.find((row) => row.mergedSourceUserId === reportsToUserId);
    const membership = (person?.membershipCompanyIds ?? []).find((id) => optionIds.has(id));
    if (membership) return membership;
    if (person?.teamId && optionIds.has(person.teamId)) return person.teamId;
  }
  const preferred = (currentCompanyId ?? "").trim();
  if (preferred && optionIds.has(preferred)) return preferred;
  return companyOptions[0]?.id ?? "";
}

function CreateTeamForm({
  teams,
  companyOptions,
  currentCompanyId = null,
  personParents,
  roster,
  busy,
  onCancel,
  onCreate,
}: {
  teams: OrgChartSectionRow[];
  companyOptions: CompanyOption[];
  currentCompanyId?: string | null;
  personParents: OrgChartPersonParentRow[];
  roster: PersonnelRosterRow[];
  busy: boolean;
  onCancel: () => void;
  onCreate: (companyTeamId: string, name: string, parent: string) => void;
}) {
  const [name, setName] = useState("");
  const [parentId, setParentId] = useState("");
  // Group chart: any team can be a parent; designation is inferred (no company picker).
  const parents = useMemo(
    () =>
      teams
        .filter((team) => team.isActive !== false)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [teams],
  );
  const people = useMemo(
    () => groupChartCandidates(roster, companyOptions),
    [roster, companyOptions],
  );

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const trimmed = name.trim();
        const companyId = resolveNewTeamCompanyId(
          parentId,
          teams,
          personParents,
          companyOptions,
          roster,
          currentCompanyId,
        );
        if (!trimmed || !companyId) return;
        onCreate(companyId, trimmed, parentId);
      }}
    >
      <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">New team</h2>
      <Field label="Name">
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
          maxLength={120}
          className={fieldClass}
          placeholder="e.g. Operations"
        />
      </Field>
      <ParentField
        value={parentId}
        onChange={setParentId}
        teams={parents}
        people={people}
        disabled={busy}
      />
      <div className="flex gap-2">
        <Button
          type="submit"
          className="rounded-lg"
          disabled={busy || !name.trim() || companyOptions.length === 0}
        >
          Create team
        </Button>
        <Button type="button" variant="outline" className="rounded-lg" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function TeamEditor({
  team,
  teams,
  companyOptions,
  members,
  roster,
  busy,
  childrenByParent,
  onSave,
  onArchive,
  onRestore,
  onRemoveTeam,
  onAddPerson,
  onRemoveMember,
}: {
  team: OrgChartSectionRow;
  teams: OrgChartSectionRow[];
  companyOptions: CompanyOption[];
  members: OrgChartNodeRow[];
  roster: PersonnelRosterRow[];
  busy: boolean;
  childrenByParent: Map<string, OrgChartSectionRow[]>;
  onSave: (draft: {
    name: string;
    parent: string;
    leadId: string;
    oicNodeIds: string[];
  }) => Promise<void>;
  onArchive: () => Promise<void>;
  onRestore: () => void;
  onRemoveTeam: () => void;
  onAddPerson: (person: PersonnelRosterRow) => void;
  onRemoveMember: (node: OrgChartNodeRow) => void;
}) {
  const [name, setName] = useState(team.name);
  const [parent, setParent] = useState(encodeParent(team));
  const [leadId, setLeadId] = useState(team.displayLeadNodeId ?? "");
  const [oicNodeIds, setOicNodeIds] = useState<string[]>(() =>
    [...(team.oicNodeIds ?? [])].filter(Boolean),
  );
  const [memberQuery, setMemberQuery] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  useEffect(() => {
    if (leadId && !members.some((member) => member.id === leadId)) setLeadId("");
  }, [members, leadId]);
  useEffect(() => {
    const memberIdSet = new Set(members.map((member) => member.id));
    setOicNodeIds((prev) => prev.filter((id) => memberIdSet.has(id)));
  }, [members]);
  const memberIds = new Set(members.map((member) => member.mergedSourceUserId));
  const childCount = (childrenByParent.get(team.id) ?? []).length;
  const companyId = team.companyTeamId ?? "";
  const parents = useMemo(() => {
    const blocked = descendantIds(team.id, childrenByParent);
    blocked.add(team.id);
    return teams
      .filter((candidate) => candidate.isActive !== false && !blocked.has(candidate.id))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  }, [team.id, teams, childrenByParent]);
  const people = useMemo(
    () => groupChartCandidates(roster, companyOptions),
    [roster, companyOptions],
  );
  const currentParent = encodeParent(team);
  const extraParent = (() => {
    if (team.reportsToUserId && !people.some((p) => p.mergedSourceUserId === team.reportsToUserId)) {
      const name = roster.find((p) => p.mergedSourceUserId === team.reportsToUserId)?.name;
      return { value: currentParent, label: `${name ?? "Current person"} (kept)` };
    }
    if (!team.reportsToUserId && team.parentId && !parents.some((row) => row.id === team.parentId)) {
      const name = teams.find((row) => row.id === team.parentId)?.name;
      return { value: currentParent, label: `${name ?? "Current parent"} (kept)` };
    }
    return null;
  })();
  const query = memberQuery.trim().toLowerCase();
  const candidates = roster.filter((person) => {
    if (!companyId || !personInCompany(person, companyId) || memberIds.has(person.mergedSourceUserId)) {
      return false;
    }
    if (!query) return true;
    return person.name.toLowerCase().includes(query) || person.email.toLowerCase().includes(query);
  });

  return (
    <div className="space-y-5">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Team</p>
        <h2 className="mt-1 text-lg font-semibold text-zinc-900 dark:text-zinc-50">{team.name}</h2>
      </div>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = name.trim();
          if (!trimmed) return;
          void onSave({ name: trimmed, parent, leadId, oicNodeIds });
        }}
      >
        <Field label="Name">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
            maxLength={120}
            className={fieldClass}
          />
        </Field>
        <ParentField
          value={parent}
          onChange={setParent}
          teams={parents}
          people={people}
          extra={extraParent}
          disabled={busy}
        />
        <Field
          label="Lead"
          hint="Work Plan approvals use this Lead seat. OICs approve before Lead unless the requestor is an OIC."
        >
          <select value={leadId} onChange={(event) => setLeadId(event.target.value)} className={fieldClass}>
            <option value="">None</option>
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.personName}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="OICs"
          hint="One or more Officers-in-Charge. Toggle members below, then Save."
        >
          <p className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm text-zinc-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200">
            {oicNodeIds.length === 0
              ? "None selected"
              : members
                  .filter((member) => oicNodeIds.includes(member.id))
                  .map((member) => member.personName)
                  .join(", ")}
          </p>
        </Field>
        <div className="flex items-end">
          <Button type="submit" className="rounded-lg" disabled={busy || !name.trim()}>
            Save
          </Button>
        </div>
      </form>

      <div className="rounded-xl border border-zinc-200 px-3 py-3 dark:border-zinc-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 text-sm text-zinc-600 dark:text-zinc-300">
            <span className="font-semibold text-zinc-800 dark:text-zinc-100">Remove</span> deletes the
            team.{" "}
            {members.length === 0
              ? "It has no members."
              : `${members.length} member${members.length === 1 ? "" : "s"} move to Unassigned and stay in the company.`}
            {childCount > 0
              ? ` Re-parent or remove its ${childCount} child team${childCount === 1 ? "" : "s"} first.`
              : ""}
          </p>
          <Button
            type="button"
            variant="outline"
            className="rounded-lg border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/40"
            disabled={busy}
            onClick={onRemoveTeam}
          >
            Remove team
          </Button>
        </div>
        <div className="mt-3 border-t border-zinc-200 pt-3 dark:border-zinc-800">
        {team.isActive === false ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-zinc-600 dark:text-zinc-300">This team is archived.</p>
            <Button type="button" variant="outline" className="rounded-lg" disabled={busy} onClick={onRestore}>
              Restore team
            </Button>
          </div>
        ) : members.length > 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-300">
            <span className="font-semibold text-zinc-800 dark:text-zinc-100">Archive</span> hides an
            empty team and keeps its history. This team has members, so use Remove team instead.
          </p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 flex-1 text-sm text-zinc-600 dark:text-zinc-300">
              <span className="font-semibold text-zinc-800 dark:text-zinc-100">Archive</span> hides this
              empty team from active lists and keeps its history.
            </p>
            <Button
              type="button"
              variant="outline"
              className="rounded-lg border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/40"
              disabled={busy}
              onClick={() => void onArchive()}
            >
              Archive team
            </Button>
          </div>
        )}
        </div>
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Members
            <span className="ml-2 rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              {members.length}
            </span>
          </h3>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 rounded-lg"
            disabled={busy}
            onClick={() => setPickerOpen((open) => !open)}
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            Add member
          </Button>
        </div>
        {pickerOpen ? (
          <div className="mt-3 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
            <label className="flex h-9 items-center gap-2 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 text-sm dark:border-zinc-700 dark:bg-zinc-950">
              <Search className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
              <input
                type="search"
                value={memberQuery}
                onChange={(event) => setMemberQuery(event.target.value)}
                placeholder="Search this company…"
                aria-label="Search people to add"
                className="h-full w-full bg-transparent outline-none placeholder:text-zinc-500"
              />
            </label>
            {candidates.length === 0 ? (
              <p className="mt-2 text-xs text-zinc-500">No one else in this company to add.</p>
            ) : (
              <ul className="mt-2 max-h-48 divide-y divide-zinc-100 overflow-y-auto dark:divide-zinc-800">
                {candidates.slice(0, LIST_CAP).map((person) => (
                  <li key={person.mergedSourceUserId}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onAddPerson(person)}
                      className="flex w-full items-center justify-between gap-2 py-2 text-left text-sm hover:text-orange-700 disabled:opacity-50 dark:hover:text-orange-300"
                    >
                      <span className="min-w-0 truncate">{person.name}</span>
                      <span className="shrink-0 text-[11px] text-zinc-500">Add</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
        {members.length === 0 ? (
          <p className="mt-3 text-xs text-zinc-500">No members yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-zinc-100 dark:divide-zinc-800">
            {members.map((member) => {
              const isLead = leadId === member.id;
              const isOic = oicNodeIds.includes(member.id);
              return (
              <li key={member.id} className="flex items-center gap-2 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    {member.personName}
                    {isLead ? (
                      <span className="ml-2 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                        Lead
                      </span>
                    ) : null}
                    {isOic ? (
                      <span className="ml-2 rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-800 dark:bg-sky-950/50 dark:text-sky-200">
                        OIC
                      </span>
                    ) : null}
                  </span>
                  <span className="block truncate text-[11px] text-zinc-500">
                    {[member.personRole, member.companyName].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={isOic ? `Remove OIC from ${member.personName}` : `Make ${member.personName} OIC`}
                  onClick={() =>
                    setOicNodeIds((prev) =>
                      prev.includes(member.id)
                        ? prev.filter((id) => id !== member.id)
                        : [...prev, member.id],
                    )
                  }
                  className="inline-flex h-8 items-center rounded-lg border border-sky-300 px-2 text-[11px] font-semibold text-sky-800 hover:bg-sky-50 disabled:opacity-40 dark:border-sky-800 dark:text-sky-200 dark:hover:bg-sky-950/40"
                >
                  {isOic ? "Unmark OIC" : "Mark OIC"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Remove ${member.personName}`}
                  onClick={() => onRemoveMember(member)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-300 px-2 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-40 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/40"
                >
                  <UserMinus className="h-3.5 w-3.5" />
                  Remove
                </button>
              </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function personSearchHaystack(person: PersonnelRosterRow) {
  return [person.name, person.staffRole, person.email, person.teamName]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/** Search + scrollable pick list (same pattern as Unassigned people). */
function PersonSearchPicker({
  people,
  selectedId,
  query,
  onQueryChange,
  onSelect,
  placeholder,
  ariaLabel,
  emptyText,
  disabled = false,
  allowClear = false,
  clearLabel = "No one (top of chain)",
}: {
  people: PersonnelRosterRow[];
  selectedId: string;
  query: string;
  onQueryChange: (value: string) => void;
  onSelect: (id: string) => void;
  placeholder: string;
  ariaLabel: string;
  emptyText: string;
  disabled?: boolean;
  allowClear?: boolean;
  clearLabel?: string;
}) {
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return people;
    return people.filter((person) => personSearchHaystack(person).includes(q));
  }, [people, query]);

  return (
    <div className={cn(disabled && "pointer-events-none opacity-50")}>
      <label className="flex h-9 items-center gap-2 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 text-sm dark:border-zinc-700 dark:bg-zinc-950">
        <Search className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
        <input
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={placeholder}
          aria-label={ariaLabel}
          disabled={disabled}
          className="h-full w-full bg-transparent text-zinc-900 outline-none placeholder:text-zinc-500 dark:text-zinc-100"
        />
      </label>
      {allowClear ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onSelect("")}
          className={cn(
            "mt-2 flex w-full items-center rounded-lg px-2.5 py-2 text-left text-sm",
            selectedId === ""
              ? "bg-orange-500/15 font-medium text-orange-900 dark:text-orange-100"
              : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900",
          )}
        >
          {clearLabel}
        </button>
      ) : null}
      {filtered.length === 0 ? (
        <p className="mt-2 text-xs text-zinc-500">{emptyText}</p>
      ) : (
        <ul className="mt-2 max-h-64 divide-y divide-zinc-100 overflow-y-auto dark:divide-zinc-800">
          {filtered.slice(0, LIST_CAP).map((person) => {
            const selected = person.mergedSourceUserId === selectedId;
            return (
              <li key={person.mergedSourceUserId}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelect(person.mergedSourceUserId)}
                  className={cn(
                    "flex w-full items-center gap-2 py-2 text-left",
                    selected
                      ? "bg-orange-500/10"
                      : "hover:bg-zinc-50 dark:hover:bg-zinc-900/60",
                  )}
                >
                  <span className="min-w-0 flex-1 px-1">
                    <span
                      className={cn(
                        "block truncate text-sm",
                        selected
                          ? "font-semibold text-orange-900 dark:text-orange-100"
                          : "font-medium text-zinc-900 dark:text-zinc-100",
                      )}
                    >
                      {person.name}
                    </span>
                    <span className="block truncate text-[11px] text-zinc-500">
                      {[person.staffRole, person.teamName].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {filtered.length > LIST_CAP ? (
        <p className="mt-2 text-[11px] text-zinc-500">
          Showing {LIST_CAP} of {filtered.length}. Search to narrow the list.
        </p>
      ) : null}
    </div>
  );
}

function PersonChainEditor({
  personId,
  personCandidates,
  reportsToCandidates,
  links,
  teams,
  personNameById,
  busy,
  onCancel,
  onSave,
}: {
  /** null while choosing who to set. */
  personId: string | null;
  /** New Person picker: unassigned people only. */
  personCandidates: PersonnelRosterRow[];
  /** Reports-to picker: people already on the chart. */
  reportsToCandidates: PersonnelRosterRow[];
  links: OrgChartPersonParentRow[];
  teams: OrgChartSectionRow[];
  personNameById: Map<string, string>;
  busy: boolean;
  onCancel: () => void;
  onSave: (child: string, parent: string | null) => void;
}) {
  const currentParentOf = useMemo(
    () =>
      new Map(
        links.map((link) => [link.mergedSourceUserId, link.parentMergedSourceUserId ?? ""]),
      ),
    [links],
  );
  const [child, setChild] = useState(personId ?? "");
  const [parent, setParent] = useState(personId ? currentParentOf.get(personId) ?? "" : "");
  const [childQuery, setChildQuery] = useState("");
  const [parentQuery, setParentQuery] = useState("");

  const below = useMemo(() => {
    const out = new Set<string>();
    if (!child) return out;
    const stack = [child];
    while (stack.length > 0) {
      const id = stack.pop()!;
      for (const link of links) {
        if (link.parentMergedSourceUserId === id && !out.has(link.mergedSourceUserId)) {
          out.add(link.mergedSourceUserId);
          stack.push(link.mergedSourceUserId);
        }
      }
    }
    return out;
  }, [child, links]);

  // When editing someone already on the chain, keep them selectable as child context;
  // reports-to stays limited to people already on the chart (minus self/descendants).
  const parentOptions = reportsToCandidates.filter(
    (person) => person.mergedSourceUserId !== child && !below.has(person.mergedSourceUserId),
  );
  const hasChildLink = Boolean(child) && currentParentOf.has(child);
  const currentParent = hasChildLink ? (currentParentOf.get(child) ?? "") : "";
  // New people can be saved as roots even when reports-to is still "No one".
  const canSave = Boolean(child) && (!hasChildLink || parent !== currentParent);
  const reportsHere = links
    .filter((link) => link.parentMergedSourceUserId === child)
    .map((link) => personNameById.get(link.mergedSourceUserId) ?? "Unknown person");
  const teamsHere = teams.filter((team) => team.reportsToUserId === child).map((team) => team.name);
  const childName =
    child
      ? personNameById.get(child) ??
        personCandidates.find((person) => person.mergedSourceUserId === child)?.name ??
        reportsToCandidates.find((person) => person.mergedSourceUserId === child)?.name ??
        "Unknown person"
      : null;
  const parentName = parent
    ? personNameById.get(parent) ??
      reportsToCandidates.find((person) => person.mergedSourceUserId === parent)?.name ??
      "Unknown person"
    : null;

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSave) return;
        onSave(child, parent || null);
      }}
    >
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Person</p>
        <h2 className="mt-1 text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          {childName ?? "Set who someone reports to"}
        </h2>
        <p className="mt-1 text-xs text-zinc-500">
          Display only. Pick an unassigned person, then who they report to on this chart. This does not
          decide who approves requests or work plans.
        </p>
      </div>
      {personId ? null : (
        <Field label="Person">
          <PersonSearchPicker
            people={personCandidates}
            selectedId={child}
            query={childQuery}
            onQueryChange={setChildQuery}
            onSelect={(id) => {
              setChild(id);
              setParent(currentParentOf.get(id) ?? "");
              setParentQuery("");
            }}
            placeholder="Search unassigned…"
            ariaLabel="Search unassigned people"
            emptyText="No matching unassigned people."
            disabled={busy}
          />
        </Field>
      )}
      <Field label="Reports to">
        {parentName ? (
          <p className="mb-2 text-xs text-zinc-600 dark:text-zinc-300">
            Selected: <span className="font-medium text-zinc-900 dark:text-zinc-100">{parentName}</span>
          </p>
        ) : (
          <p className="mb-2 text-xs text-zinc-500">Selected: No one (top of chain)</p>
        )}
        <PersonSearchPicker
          people={parentOptions}
          selectedId={parent}
          query={parentQuery}
          onQueryChange={setParentQuery}
          onSelect={setParent}
          placeholder="Search people on this chart…"
          ariaLabel="Search reports-to person"
          emptyText={
            parentOptions.length === 0
              ? "No one else on this chart yet — keep “No one (top of chain)” selected."
              : "No matching people on this chart."
          }
          disabled={busy || !child}
          allowClear
          clearLabel="No one (top of chain)"
        />
      </Field>
      {child && (reportsHere.length > 0 || teamsHere.length > 0) ? (
        <div className="rounded-xl border border-zinc-200 px-3 py-2 text-xs text-zinc-600 dark:border-zinc-800 dark:text-zinc-300">
          {reportsHere.length > 0 ? <p>People reporting here: {reportsHere.join(", ")}</p> : null}
          {teamsHere.length > 0 ? <p>Teams reporting here: {teamsHere.join(", ")}</p> : null}
          <p className="mt-1 text-zinc-500">Change a team&apos;s reports-to from that team&apos;s Parent field.</p>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="rounded-lg" disabled={busy || !canSave}>
          Save
        </Button>
        <Button type="button" variant="outline" className="rounded-lg" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        {hasChildLink && currentParent ? (
          <Button
            type="button"
            variant="outline"
            className="rounded-lg"
            disabled={busy}
            onClick={() => onSave(child, null)}
          >
            Clear reports-to
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function LabelForm({
  label,
  companyOptions,
  busy,
  onCancel,
  onSubmit,
  onDelete,
}: {
  label?: OrgChartLabelRow;
  companyOptions: CompanyOption[];
  busy: boolean;
  onCancel: () => void;
  onSubmit: (draft: { companyId: string; title: string; body: string }) => void;
  onDelete?: () => void;
}) {
  const [title, setTitle] = useState(label?.title ?? "");
  const [body, setBody] = useState(label?.body ?? "");
  const [companyId, setCompanyId] = useState(label?.companyId ?? companyOptions[0]?.id ?? "");
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const trimmed = title.trim();
        if (!trimmed || !companyId) return;
        onSubmit({
          companyId,
          title: trimmed,
          body: body.trim(),
        });
      }}
    >
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Label</p>
        <h2 className="mt-1 text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          {label ? label.title : "New label"}
        </h2>
        <p className="mt-1 text-xs text-zinc-500">
          Shown on View Chart only. A label is not a team and does not decide approvers.
        </p>
      </div>
      <Field label="Title">
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          required
          maxLength={120}
          className={fieldClass}
          placeholder="e.g. Field offices"
        />
      </Field>
      <Field label="Body" hint="Optional subtitle.">
        <textarea
          value={body}
          onChange={(event) => setBody(event.target.value)}
          maxLength={500}
          rows={3}
          className={`${fieldClass} h-auto py-2`}
        />
      </Field>
      {label || companyOptions.length <= 1 ? null : (
        <Field label="Company">
          <select value={companyId} onChange={(event) => setCompanyId(event.target.value)} className={fieldClass}>
            {companyOptions.map((company) => (
              <option key={company.id} value={company.id}>
                {company.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="rounded-lg" disabled={busy || !title.trim() || !companyId}>
          {label ? "Save label" : "Create label"}
        </Button>
        <Button type="button" variant="outline" className="rounded-lg" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        {onDelete ? (
          <Button
            type="button"
            variant="outline"
            className="rounded-lg border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/40"
            disabled={busy}
            onClick={onDelete}
          >
            Delete label
          </Button>
        ) : null}
      </div>
    </form>
  );
}

const fieldClass =
  "h-10 w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 text-sm text-zinc-900 outline-none focus:border-orange-500/70 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100";

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block sm:col-span-1">
      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
        {label}
      </span>
      {children}
      {hint ? <span className="mt-1 block text-[11px] leading-snug text-zinc-500">{hint}</span> : null}
    </label>
  );
}
