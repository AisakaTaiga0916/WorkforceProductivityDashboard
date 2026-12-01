"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Crown,
  ExternalLink,
  Search,
  StickyNote,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type { PersonnelRosterRow } from "@/lib/personnel-accounts-data";
import type { OrgChartSectionRow } from "../superadmin-settings/OrgChartSectionsPanel";
import type { OrgChartNodeRow } from "../superadmin-settings/OrgChartWorkspace";
import type { OrgChartLabelRow } from "@/modules/hierarchy/org-chart-label";
import type { OrgChartPersonParentRow } from "@/modules/hierarchy/org-chart-person-parent";
import {
  allOrgTreeTeamIds,
  buildOrgTreeViewModel,
  defaultExpandedTeamIds,
  filterOrgTree,
  orgTreeAncestors,
  type OrgTreePerson,
  type OrgTreeTeam,
} from "@/modules/hierarchy/org-tree-view-model";

function fullChartHref() {
  const url = new URL(window.location.href);
  url.searchParams.set("view", "org-chart");
  url.searchParams.set("tab", "view");
  url.searchParams.set("full", "1");
  return url.toString();
}

type CompanyOption = { id: string; name: string };
type KpiByMergedId = Record<string, { overallPercent: number | null; rangeLabel: string }>;

const DEFAULT_EXPAND_DEPTH = 2;
const MEMBER_PREVIEW = 6;
const UNASSIGNED_PREVIEW = 60;

/**
 * Workforce → Org Chart → View Chart. Read-only top-down team tree for the
 * selected company lens (or all accessible companies), plus Unassigned people
 * and label cards. Edits live on Manage Chart.
 */
export function ViewChart({
  sections,
  nodes,
  roster,
  labels,
  personParents = [],
  companyOptions,
  kpiByMergedId = {},
}: {
  sections: OrgChartSectionRow[];
  nodes: OrgChartNodeRow[];
  roster: PersonnelRosterRow[];
  labels: OrgChartLabelRow[];
  personParents?: OrgChartPersonParentRow[];
  companyOptions: CompanyOption[];
  kpiByMergedId?: KpiByMergedId;
}) {
  const model = useMemo(
    () =>
      buildOrgTreeViewModel({
        companyIds: companyOptions.map((company) => company.id),
        sections,
        nodes,
        roster,
        labels,
        personParents,
      }),
    [companyOptions, sections, nodes, roster, labels, personParents],
  );
  const ancestors = useMemo(() => orgTreeAncestors(model.roots), [model.roots]);

  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(() => defaultExpandedTeamIds(model.roots, DEFAULT_EXPAND_DEPTH));
  const [searchCollapsed, setSearchCollapsed] = useState<Set<string>>(new Set());
  const [showAllMembers, setShowAllMembers] = useState<Set<string>>(new Set());
  const [showAllUnassigned, setShowAllUnassigned] = useState(false);
  const [selected, setSelected] = useState<OrgTreePerson | null>(null);
  const [focusTeamId, setFocusTeamId] = useState<string | null>(null);
  const [fullPage, setFullPage] = useState(false);
  const treeRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => filterOrgTree(model, query), [model, query]);
  const searching = query.trim().length > 0;
  const openIds = useMemo(() => {
    if (!searching) return expanded;
    return new Set([...filtered.expandIds].filter((id) => !searchCollapsed.has(id)));
  }, [searching, expanded, filtered.expandIds, searchCollapsed]);

  useEffect(() => {
    setSearchCollapsed(new Set());
  }, [query]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setFullPage(params.get("full") === "1");
    const teamId = params.get("team");
    const path = teamId ? ancestors.get(teamId) : undefined;
    if (!teamId || !path) return;
    setExpanded((prev) => new Set([...prev, ...path]));
    setFocusTeamId(teamId);
    requestAnimationFrame(() => {
      const matches = treeRef.current?.querySelectorAll<HTMLElement>(
        `[data-team-id="${CSS.escape(teamId)}"]`,
      );
      const visible = [...(matches ?? [])].find((el) => el.offsetParent !== null);
      visible?.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
    });
    // Deep link / full=1 are read once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openFullChartInNewTab() {
    window.open(fullChartHref(), "_blank", "noopener,noreferrer");
  }

  function toggle(id: string) {
    if (searching) {
      setSearchCollapsed((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      return;
    }
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleMembers(id: string) {
    setShowAllMembers((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const teamNamesByPerson = useMemo(() => {
    const map = new Map<string, string[]>();
    function walk(team: OrgTreeTeam, parentPerson?: OrgTreeTeam) {
      if (team.kind === "person" && team.mergedSourceUserId) {
        const list = map.get(team.mergedSourceUserId) ?? [];
        if (parentPerson) list.push(`Reports to ${parentPerson.name}`);
        if (team.children.length > 0) {
          list.push(`Reports-to for ${team.children.map((child) => child.name).join(", ")}`);
        }
        map.set(team.mergedSourceUserId, list);
        team.children.forEach((child) => walk(child, team));
        return;
      }
      for (const member of team.members) {
        const list = map.get(member.mergedSourceUserId) ?? [];
        list.push(team.name);
        map.set(member.mergedSourceUserId, list);
      }
      team.children.forEach((child) => walk(child));
    }
    model.roots.forEach((root) => walk(root));
    return map;
  }, [model.roots]);

  const tree = {
    openIds,
    focusTeamId,
    selectedId: selected?.mergedSourceUserId ?? null,
    showAllMembers,
    onToggle: toggle,
    onToggleMembers: toggleMembers,
    onSelectPerson: setSelected,
  };

  const noCompanies = companyOptions.length === 0;
  const unassignedShown = showAllUnassigned
    ? filtered.unassigned
    : filtered.unassigned.slice(0, UNASSIGNED_PREVIEW);
  const selectedKpi = selected ? kpiByMergedId[selected.mergedSourceUserId] ?? null : null;

  return (
    <section
      className={cn(
        "space-y-4 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900 sm:p-5",
        fullPage && "min-h-dvh rounded-none border-0 shadow-none",
      )}
    >
      <div
        className={cn(
          "sticky top-0 z-10 -mx-4 -mt-4 flex flex-wrap items-center gap-2 rounded-t-2xl border-b border-zinc-200 bg-white/95 px-4 py-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/95 sm:-mx-5 sm:-mt-5 sm:px-5",
          fullPage && "rounded-none",
        )}
      >
        {fullPage ? (
          <div className="mr-1 flex min-w-0 flex-col">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-orange-400/95">
              Org Chart · Full view
            </p>
            <p className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Group org chart
            </p>
          </div>
        ) : null}
        <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-xl border border-zinc-300 bg-zinc-50 px-3 text-sm sm:max-w-md dark:border-zinc-700 dark:bg-zinc-950">
          <Search className="h-4 w-4 shrink-0 text-zinc-400" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search people, teams, labels…"
            aria-label="Search people, teams, or labels"
            className="h-full w-full bg-transparent text-zinc-900 outline-none placeholder:text-zinc-500 dark:text-zinc-100"
          />
        </label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 rounded-lg"
          disabled={searching}
          onClick={() => setExpanded(new Set(allOrgTreeTeamIds(model.roots)))}
        >
          Expand all
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 rounded-lg"
          disabled={searching}
          onClick={() => setExpanded(new Set())}
        >
          Collapse all
        </Button>
        {!fullPage ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 gap-1.5 rounded-lg"
            onClick={openFullChartInNewTab}
          >
            <ExternalLink className="size-3.5" aria-hidden />
            Full chart
          </Button>
        ) : null}
        <span className="text-xs text-zinc-500">
          {searching
            ? `${filtered.matchCount} match${filtered.matchCount === 1 ? "" : "es"}`
            : `${model.teamCount} team${model.teamCount === 1 ? "" : "s"} · ${model.unassigned.length} unassigned`}
        </span>
      </div>

      {selected ? (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-orange-500/40 bg-orange-500/5 px-3 py-2 text-sm">
          <div className="min-w-0">
            <p className="font-semibold text-zinc-900 dark:text-zinc-100">{selected.name}</p>
            <p className="text-xs text-zinc-500">
              {[selected.role, (teamNamesByPerson.get(selected.mergedSourceUserId) ?? ["Unassigned"]).join(", ")]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {selectedKpi ? (
              <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-300">
                Overall KPI {selectedKpi.rangeLabel}:{" "}
                {selectedKpi.overallPercent == null ? "—" : `${selectedKpi.overallPercent}%`}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => setSelected(null)}
            aria-label="Close person details"
            className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {filtered.labels.length > 0 ? (
        <div className="flex flex-wrap justify-center gap-3">
          {filtered.labels.map((label) => (
            <article
              key={label.id}
              className="w-60 rounded-xl border border-dashed border-amber-400/80 bg-amber-50 px-3 py-2 dark:border-amber-700/70 dark:bg-amber-950/40"
            >
              <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                <StickyNote className="size-3" aria-hidden />
                Label
              </p>
              <p className="mt-0.5 text-sm font-semibold text-zinc-900 dark:text-amber-50">{label.title}</p>
              {label.body ? (
                <p className="mt-0.5 text-xs leading-snug text-zinc-600 dark:text-amber-100/80">{label.body}</p>
              ) : null}
            </article>
          ))}
        </div>
      ) : null}

      <div ref={treeRef} className={cn(fullPage && "min-h-[70dvh]")}>
        {noCompanies ? (
          <EmptyState text="No companies are available for your account, so the org chart cannot be shown." />
        ) : filtered.roots.length === 0 ? (
          <EmptyState
            text={
              searching
                ? "No teams or team members match that search."
                : "No teams in this view yet."
            }
          />
        ) : (
          <>
            <div
              className={cn(
                "hidden overflow-x-auto pb-2 md:block",
                fullPage && "min-h-[60dvh]",
              )}
            >
              <div className="org-tree inline-block min-w-full px-2 py-1">
                <ul>
                  {filtered.roots.map((team) => (
                    <TreeBranch key={team.id} team={team} {...tree} />
                  ))}
                </ul>
              </div>
            </div>
            <ul className="space-y-1 md:hidden">
              {filtered.roots.map((team) => (
                <AccordionBranch key={team.id} team={team} {...tree} />
              ))}
            </ul>
          </>
        )}
      </div>

      {noCompanies ? null : (
        <section className="rounded-xl border border-zinc-200 bg-zinc-50/80 p-3 dark:border-zinc-800 dark:bg-zinc-950/40">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Unassigned
            <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-[11px] font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              {filtered.unassigned.length}
            </span>
          </h3>
          <p className="mt-1 text-xs text-zinc-500">People in this company with no team.</p>
          {filtered.unassigned.length === 0 ? (
            <p className="mt-2 text-xs text-zinc-500">
              {searching ? "No unassigned people match that search." : "Everyone in this company is on a team."}
            </p>
          ) : (
            <>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {unassignedShown.map((person) => (
                  <PersonChip
                    key={person.key}
                    person={person}
                    selected={selected?.mergedSourceUserId === person.mergedSourceUserId}
                    onSelect={setSelected}
                  />
                ))}
              </div>
              {filtered.unassigned.length > UNASSIGNED_PREVIEW ? (
                <button
                  type="button"
                  onClick={() => setShowAllUnassigned((value) => !value)}
                  className="mt-2 text-xs font-semibold text-orange-700 hover:underline dark:text-orange-300"
                >
                  {showAllUnassigned
                    ? "Show fewer"
                    : `Show all ${filtered.unassigned.length}`}
                </button>
              ) : null}
            </>
          )}
        </section>
      )}
    </section>
  );
}

type TreeProps = {
  openIds: Set<string>;
  focusTeamId: string | null;
  selectedId: string | null;
  showAllMembers: Set<string>;
  onToggle: (id: string) => void;
  onToggleMembers: (id: string) => void;
  onSelectPerson: (person: OrgTreePerson) => void;
};

function reportsSummary(node: OrgTreeTeam) {
  const people = node.children.filter((child) => child.kind === "person").length;
  const teams = node.children.length - people;
  const parts = [
    people > 0 ? `${people} ${people === 1 ? "person" : "people"}` : null,
    teams > 0 ? `${teams} team${teams === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? `${parts.join(", ")} report here` : null;
}

function asPerson(node: OrgTreeTeam): OrgTreePerson {
  return {
    key: node.id,
    mergedSourceUserId: node.mergedSourceUserId ?? node.id,
    name: node.name,
    role: node.role ?? null,
    isLead: false,
    isOic: false,
  };
}

function TreeBranch({ team, ...tree }: TreeProps & { team: OrgTreeTeam }) {
  const open = tree.openIds.has(team.id);
  return (
    <li>
      {team.kind === "person" ? (
        <PersonParentCard node={team} open={open} {...tree} />
      ) : (
        <TeamCard team={team} open={open} {...tree} />
      )}
      {open && team.children.length > 0 ? (
        <ul>
          {team.children.map((child) => (
            <TreeBranch key={child.id} team={child} {...tree} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function TeamCard({
  team,
  open,
  focusTeamId,
  selectedId,
  showAllMembers,
  onToggle,
  onToggleMembers,
  onSelectPerson,
}: TreeProps & { team: OrgTreeTeam; open: boolean }) {
  const expandable = team.children.length > 0 || team.members.length > 0;
  const showAll = showAllMembers.has(team.id);
  const members = showAll ? team.members : team.members.slice(0, MEMBER_PREVIEW);
  return (
    <article
      data-team-id={team.id}
      className={cn(
        "w-60 rounded-xl border bg-white text-left shadow-sm dark:bg-zinc-900",
        focusTeamId === team.id
          ? "border-orange-500 ring-2 ring-orange-500/40"
          : "border-zinc-200 dark:border-zinc-700",
      )}
    >
      <button
        type="button"
        onClick={() => onToggle(team.id)}
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
        className="flex w-full items-start gap-2 rounded-t-xl px-3 py-2.5 text-left hover:bg-zinc-50 disabled:cursor-default disabled:hover:bg-transparent dark:hover:bg-zinc-800/60"
      >
        <span className="mt-0.5 text-zinc-400">
          {expandable ? (
            open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />
          ) : (
            <Users className="h-4 w-4" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-zinc-900 dark:text-zinc-50">
            {team.name}
          </span>
          <span className="mt-0.5 flex flex-col gap-0.5 text-[11px] text-zinc-500">
            {team.leadName ? (
              <span className="flex items-center gap-1 truncate">
                <Crown className="size-3 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
                <span className="truncate">Lead: {team.leadName}</span>
              </span>
            ) : null}
            {team.oicNames.length > 0 ? (
              <span className="truncate">OIC: {team.oicNames.join(", ")}</span>
            ) : null}
            <span>
              {team.totalPeople} {team.totalPeople === 1 ? "person" : "people"}
              {!open && team.children.length > 0 ? ` · ${team.children.length} sub` : ""}
            </span>
          </span>
        </span>
      </button>
      {open && team.members.length > 0 ? (
        <div className="border-t border-zinc-100 px-3 py-2 dark:border-zinc-800">
          <div className="flex flex-wrap gap-1">
            {members.map((member) => (
              <PersonChip
                key={member.key}
                person={member}
                selected={selectedId === member.mergedSourceUserId}
                onSelect={onSelectPerson}
              />
            ))}
          </div>
          {team.members.length > MEMBER_PREVIEW ? (
            <button
              type="button"
              onClick={() => onToggleMembers(team.id)}
              className="mt-1.5 text-[11px] font-semibold text-orange-700 hover:underline dark:text-orange-300"
            >
              {showAll ? "Show fewer" : `+${team.members.length - MEMBER_PREVIEW} more`}
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function PersonParentCard({
  node,
  open,
  selectedId,
  onToggle,
  onSelectPerson,
}: TreeProps & { node: OrgTreeTeam; open: boolean }) {
  const selected = selectedId === node.mergedSourceUserId;
  return (
    <article
      data-team-id={node.id}
      className={cn(
        "flex w-60 items-stretch rounded-xl border bg-orange-50/60 text-left shadow-sm dark:bg-orange-950/20",
        selected ? "border-orange-500 ring-2 ring-orange-500/40" : "border-orange-300/70 dark:border-orange-800/70",
      )}
    >
      <button
        type="button"
        onClick={() => onToggle(node.id)}
        aria-expanded={open}
        aria-label={open ? `Collapse teams under ${node.name}` : `Expand teams under ${node.name}`}
        className="rounded-l-xl px-2 text-orange-700 hover:bg-orange-100 dark:text-orange-300 dark:hover:bg-orange-900/30"
      >
        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
      </button>
      <button
        type="button"
        onClick={() => onSelectPerson(asPerson(node))}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-r-xl px-2 py-2.5 text-left hover:bg-orange-100/60 dark:hover:bg-orange-900/20"
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-orange-600 text-white">
          <UserRound className="size-4" aria-hidden />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-zinc-900 dark:text-zinc-50">{node.name}</span>
          <span className="block truncate text-[11px] text-zinc-500">
            {[node.role, reportsSummary(node)].filter(Boolean).join(" · ")}
          </span>
        </span>
      </button>
    </article>
  );
}

function AccordionBranch({ team, ...tree }: TreeProps & { team: OrgTreeTeam }) {
  const open = tree.openIds.has(team.id);
  const expandable = team.children.length > 0 || team.members.length > 0;
  return (
    <li>
      <div
        data-team-id={team.id}
        className={cn(
          "rounded-lg border",
          team.kind === "person"
            ? "border-orange-300/70 bg-orange-50/60 dark:border-orange-800/70 dark:bg-orange-950/20"
            : "bg-white dark:bg-zinc-900",
          tree.focusTeamId === team.id
            ? "border-orange-500 ring-2 ring-orange-500/40"
            : team.kind === "person"
              ? null
              : "border-zinc-200 dark:border-zinc-700",
        )}
      >
        <button
          type="button"
          onClick={() => tree.onToggle(team.id)}
          disabled={!expandable}
          aria-expanded={expandable ? open : undefined}
          className="flex w-full items-center gap-2 px-3 py-2 text-left"
        >
          <span className="text-zinc-400">
            {expandable ? (
              open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />
            ) : (
              <Users className="h-4 w-4" />
            )}
          </span>
          {team.kind === "person" ? (
            <UserRound className="h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" aria-hidden />
          ) : null}
          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-zinc-900 dark:text-zinc-50">
            {team.name}
          </span>
          <span className="shrink-0 text-[11px] text-zinc-500">{team.totalPeople}</span>
        </button>
        {open && team.members.length > 0 ? (
          <div className="flex flex-wrap gap-1 border-t border-zinc-100 px-3 py-2 dark:border-zinc-800">
            {team.leadName ? (
              <p className="w-full text-[11px] text-zinc-500">Lead: {team.leadName}</p>
            ) : null}
            {team.oicNames.length > 0 ? (
              <p className="w-full text-[11px] text-zinc-500">OIC: {team.oicNames.join(", ")}</p>
            ) : null}
            {team.members.map((member) => (
              <PersonChip
                key={member.key}
                person={member}
                selected={tree.selectedId === member.mergedSourceUserId}
                onSelect={tree.onSelectPerson}
              />
            ))}
          </div>
        ) : null}
      </div>
      {open && team.children.length > 0 ? (
        <ul className="mt-1 space-y-1 border-l-2 border-zinc-200 pl-3 dark:border-zinc-700">
          {team.children.map((child) => (
            <AccordionBranch key={child.id} team={child} {...tree} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function PersonChip({
  person,
  selected,
  onSelect,
}: {
  person: OrgTreePerson;
  selected: boolean;
  onSelect: (person: OrgTreePerson) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(person)}
      title={[person.name, person.role].filter(Boolean).join(" · ")}
      aria-pressed={selected}
      className={cn(
        "inline-flex max-w-full items-center gap-1 truncate rounded-full border px-2 py-0.5 text-[11px] font-medium transition",
        selected
          ? "border-orange-500 bg-orange-500/15 text-orange-800 dark:text-orange-100"
          : "border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-orange-400/60 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200",
      )}
    >
      {person.isLead ? <Crown className="size-3 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden /> : null}
      {person.isOic ? (
        <span className="shrink-0 rounded bg-sky-100 px-1 text-[9px] font-semibold uppercase tracking-wide text-sky-800 dark:bg-sky-950/50 dark:text-sky-200">
          OIC
        </span>
      ) : null}
      <span className="truncate">{person.name}</span>
    </button>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <p className="rounded-xl border border-dashed border-zinc-300 px-4 py-10 text-center text-sm text-zinc-500 dark:border-zinc-700">
      {text}
    </p>
  );
}
