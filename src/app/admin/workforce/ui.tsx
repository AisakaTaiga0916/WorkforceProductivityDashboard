"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Activity, FolderKanban, Search } from "lucide-react";
import { cn } from "@/lib/cn";
import { BRAND_TITLE } from "@/lib/brand";
import { ActivitiesClient } from "../activities/ui";
import { WorkforceSectioningClient } from "./sectioning-panel";
import { PendingAccountRequestsPanel } from "@/components/admin/PendingAccountRequestsPanel";
import type { OrgChartSectionRow } from "../superadmin-settings/OrgChartSectionsPanel";
import type { OrgChartNodeRow } from "../superadmin-settings/OrgChartWorkspace";
import type { OrgChartLabelRow } from "@/modules/hierarchy/org-chart-label";
import type { OrgChartPersonParentRow } from "@/modules/hierarchy/org-chart-person-parent";
import type { OnDutyAgentSnapshot } from "@/lib/load-on-duty-snapshot";
import type { PersonnelRosterRow } from "@/lib/personnel-accounts-data";
import { portalRegistryRoleLabel } from "@/lib/portal-account-registry";
import { PORTAL_ROLES } from "@/lib/staff-role";
import { Button } from "@/components/ui/button";
import Filters, {
  type Filter,
  type FilterOption,
  FilterOperator,
  FiltersTrigger,
  type SavedFilter,
  loadSavedFilters,
  persistSavedFilters,
} from "@/components/ui/filters";
import type { WorkforceViewId } from "@/modules/platform/settings/workforce-view-visibility";
import type {
  PersonnelKpiOverview,
  PersonnelKpiRange,
} from "@/modules/workforce/personnel-kpi";

type WorkforceView = WorkforceViewId;
type OrgChartTab = "view" | "manage";

type WorkforceUrlState = {
  view: WorkforceView;
  orgTab: OrgChartTab;
  search: string;
  role: string;
  onDutyCompany: string;
};

export type WorkforceVisibleViews = Record<WorkforceView, boolean>;

function firstAllowedView(
  allowed: WorkforceVisibleViews,
  preferred?: string | null,
): WorkforceView {
  if (preferred === "activity" && allowed.activity) return "activity";
  if (preferred === "sections" && allowed.sections) return "sections";
  if (allowed.activity) return "activity";
  if (allowed.sections) return "sections";
  return "activity";
}

function parseWorkforceView(
  raw: string | null,
  allowed: WorkforceVisibleViews,
): WorkforceView {
  return firstAllowedView(allowed, raw === "org-chart" ? "sections" : raw);
}

function parseOrgTab(raw: string | null, canManage: boolean): OrgChartTab {
  return raw === "manage" && canManage ? "manage" : "view";
}

function readWorkforceUrlState(
  allowed: WorkforceVisibleViews,
  canManage: boolean,
): WorkforceUrlState {
  const params = new URLSearchParams(window.location.search);
  const fullChart = params.get("full") === "1";
  return {
    view:
      fullChart && allowed.sections
        ? "sections"
        : parseWorkforceView(params.get("view"), allowed),
    orgTab: fullChart ? "view" : parseOrgTab(params.get("tab"), canManage),
    search: params.get("q") ?? "",
    role: params.get("role") ?? "",
    onDutyCompany: params.get("onDutyCompany") ?? "",
  };
}

type Props = {
  initialView: WorkforceView;
  /** Initial search + filter values from the server-rendered URL (?q=, ?role=,
   *  ?onDutyCompany=) so SSR and the first paint match the URL. */
  initialSearchQuery?: string;
  initialRoleFilter?: string;
  initialOnDutyCompanyFilter?: string;
  /** Roster backing the org chart's Add/Remove picker and assignment colors. */
  initialPersonnel: PersonnelRosterRow[];
  initialOnDutyAgents: OnDutyAgentSnapshot[];
  initialOnDutyPage: number;
  onDutyTotalPages: number;
  onDutyTotal: number;
  onDutyActiveCount: number;
  initialOnDutyCompanies: string[];
  onDutyPageSize: number;
  lockedCompanyFilter?: string | null;
  /** Session user email — scopes the saved-filters localStorage key per user. */
  userEmail?: string | null;
  /** Which Workforce toggles are enabled (stored `workforce_view_visibility` setting). */
  visibleViews: WorkforceVisibleViews;
  /** `hierarchy.manage`: show Manage Chart and call mutate APIs. */
  canManageChart?: boolean;
  initialOrgTab?: OrgChartTab;
  /** Current company context (sidebar) — not used to filter Org Chart. */
  currentCompanyName?: string | null;
  currentCompanyId?: string | null;
  /** Team switcher lens label for Org Chart (null = All teams). */
  focusedTeamName?: string | null;
  /** When present, roster/KPI scope is this manager's reporting teams, not the company. */
  managerTeamNames?: string[];
  initialOrgSections?: OrgChartSectionRow[];
  initialOrgNodes?: OrgChartNodeRow[];
  initialOrgLabels?: OrgChartLabelRow[];
  initialOrgPersonParents?: OrgChartPersonParentRow[];
  sectionCompanyOptions?: { id: string; name: string }[];
  canMultiTeamScope?: boolean;
  workforceTeamFolders?: { id: string; name: string }[];
  workforceOwnTeams?: { id: string; name: string }[];
  workforceOwnTeamId?: string | null;
  workforceOwnTeamName?: string | null;
  initialKpiOverview?: PersonnelKpiOverview | null;
  initialKpiError?: string | null;
  initialKpiRange: PersonnelKpiRange;
};

/**
 * Workforce = live On Duty Activity and the company Org. Chart (structure only).
 * Roles and company access live in Settings → User Management.
 * Toggle visibility comes from the stored `workforce_view_visibility` setting.
 * Activity / Org. Chart mount lazily and stay mounted after first open.
 */
export function WorkforceClient(props: Props) {
  const allowed = props.visibleViews;
  const showActivity = allowed.activity;
  const showSections = allowed.sections;
  const canManageChart = Boolean(props.canManageChart) && showSections;
  /** Search + filter chips persist in the URL (?q=, ?role=, ?onDutyCompany=,
   *  ?view=) so refresh and back/forward restore them. The server passes the
   *  URL-derived values for a hydration-safe first paint; the URL is the
   *  source of truth after mount (replaceState sync + popstate restore below). */
  const [view, setView] = useState<WorkforceView>(() =>
    firstAllowedView(allowed, props.initialView),
  );
  const [orgTab, setOrgTab] = useState<OrgChartTab>(() =>
    parseOrgTab(props.initialOrgTab ?? "view", canManageChart),
  );
  const [fullChart, setFullChart] = useState(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("full") === "1";
  });
  /** Activity search + filter state, mirrored to the URL. */
  const [searchQuery, setSearchQuery] = useState(
    props.initialSearchQuery ?? "",
  );
  const [roleFilter, setRoleFilter] = useState(props.initialRoleFilter ?? "");
  const [onDutyCompanyFilter, setOnDutyCompanyFilter] = useState(
    props.initialOnDutyCompanyFilter ?? "",
  );
  const [workforceTeamMode, setWorkforceTeamMode] = useState<"my" | "other">(
    "my",
  );
  const [selectedWorkforceTeamId, setSelectedWorkforceTeamId] = useState<
    string | null
  >(props.workforceOwnTeamId ?? null);
  /** Mount the Activity cards lazily on first open so the on-duty poller
   *  only runs once the user actually visits that view. Stays mounted after. */
  const [activityOpened, setActivityOpened] = useState(
    showActivity && firstAllowedView(allowed, props.initialView) === "activity",
  );
  const [sectionsOpened, setSectionsOpened] = useState(
    showSections &&
      (fullChart ||
        firstAllowedView(allowed, props.initialView) === "sections"),
  );

  const savedFilterStorageKey = `workforce-filters:${props.userEmail ?? "anon"}:v2`;
  const [savedFilters, setSavedFilters] = useState<SavedFilter[]>(() =>
    loadSavedFilters(savedFilterStorageKey),
  );

  function updateSavedFilters(
    next: SavedFilter[] | ((prev: SavedFilter[]) => SavedFilter[]),
  ) {
    setSavedFilters((prev) => {
      const updated = typeof next === "function" ? next(prev) : next;
      persistSavedFilters(savedFilterStorageKey, updated);
      return updated;
    });
  }

  const roleOptions: FilterOption[] = useMemo(
    () =>
      PORTAL_ROLES.map((r) => ({
        name: portalRegistryRoleLabel(r),
        icon: undefined,
      })),
    [],
  );
  const filterOptions: Partial<Record<string, FilterOption[]>> = {
    Role: roleOptions,
  };

  /** Role chips display the friendly label but state keeps the raw role value
   *  so the Activity view's role filter (which compares normalized raw roles)
   *  actually matches. The reverse map handles the label->raw direction when
   *  the chip value is edited via the combobox. */
  const roleLabelToValue = useMemo(() => {
    const map = new Map<string, string>();
    for (const role of PORTAL_ROLES) {
      map.set(portalRegistryRoleLabel(role), role);
    }
    return map;
  }, []);

  const filters: Filter[] = useMemo(() => {
    const list: Filter[] = [];
    if (roleFilter) {
      list.push({
        id: "Role",
        type: "Role",
        operator: FilterOperator.IS,
        value: [
          portalRegistryRoleLabel(
            roleFilter as (typeof PORTAL_ROLES)[number],
          ) ?? roleFilter,
        ],
      });
    }
    if (onDutyCompanyFilter) {
      list.push({
        id: "On-duty company",
        type: "On-duty company",
        operator: FilterOperator.IS,
        value: [onDutyCompanyFilter],
      });
    }
    return list;
  }, [roleFilter, onDutyCompanyFilter]);

  function setFilters(next: Filter[] | ((prev: Filter[]) => Filter[])) {
    const updated = typeof next === "function" ? next(filters) : next;
    let nextRole = "";
    let nextOnDuty = "";
    for (const f of updated) {
      const value = f.value[f.value.length - 1] ?? "";
      if (f.type === "Role") nextRole = roleLabelToValue.get(value) ?? value;
      else if (f.type === "On-duty company") nextOnDuty = value;
    }
    setRoleFilter(nextRole);
    setOnDutyCompanyFilter(nextOnDuty);
  }

  function addFilter(type: string, value: string) {
    setFilters((prev) => [
      ...prev.filter((f) => f.type !== type),
      { id: type, type, operator: FilterOperator.IS, value: [value] },
    ]);
  }

  function clearAllFilters() {
    setRoleFilter("");
    setOnDutyCompanyFilter("");
  }

  function saveCurrentFilter(name: string) {
    const captured: Record<string, string> = {};
    if (searchQuery.trim()) captured.q = searchQuery.trim();
    if (roleFilter) captured.role = roleFilter;
    if (onDutyCompanyFilter) captured.onDutyCompany = onDutyCompanyFilter;
    if (Object.keys(captured).length === 0) return;
    updateSavedFilters((prev) => [
      ...prev,
      {
        id:
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        name,
        params: captured,
        createdAt: Date.now(),
      },
    ]);
  }

  function deleteSavedFilter(id: string) {
    updateSavedFilters((prev) => prev.filter((f) => f.id !== id));
  }

  const canSaveCurrent = filters.length > 0 || searchQuery.trim().length > 0;
  const ownWorkforceTeams = props.workforceOwnTeams ?? [];
  const otherWorkforceTeams = (props.workforceTeamFolders ?? []).filter(
    (team) => !ownWorkforceTeams.some((ownTeam) => ownTeam.id === team.id),
  );

  const kpiByMergedId = useMemo(() => {
    const map: Record<
      string,
      { overallPercent: number | null; rangeLabel: string }
    > = {};
    const label = props.initialKpiOverview?.range.label ?? "";
    for (const person of props.initialKpiOverview?.people ?? []) {
      map[person.sourceUserId] = {
        overallPercent: person.overallPercent,
        rangeLabel: label,
      };
    }
    return map;
  }, [props.initialKpiOverview]);

  /** Build the full URL query string from the current search + filter + view
   *  state. Shared by the replaceState sync effect and the pushState actions
   *  (view toggle / saved-filter apply) so both write the same canonical URL. */
  function urlForState(
    state: Pick<
      WorkforceUrlState,
      "search" | "role" | "onDutyCompany" | "view" | "orgTab"
    >,
  ) {
    const params = new URLSearchParams();
    if (state.search.trim()) params.set("q", state.search.trim());
    if (state.role) params.set("role", state.role);
    if (state.onDutyCompany) params.set("onDutyCompany", state.onDutyCompany);
    if (state.view === "sections") {
      params.set("view", "org-chart");
      params.set("tab", state.orgTab === "manage" ? "manage" : "view");
    }
    const current = new URLSearchParams(window.location.search);
    const team = current.get("team");
    if (team && state.view === "sections" && state.orgTab !== "manage")
      params.set("team", team);
    if (
      current.get("full") === "1" &&
      state.view === "sections" &&
      state.orgTab === "view"
    ) {
      params.set("full", "1");
    }
    const range = current.get("range");
    const from = current.get("from");
    const to = current.get("to");
    if (range) params.set("range", range);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    const qs = params.toString();
    return qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
  }

  /** Set right after a deliberate history.pushState so the replaceState sync
   *  effect below skips its write and leaves the pushed entry intact. */
  const pushPendingRef = useRef(false);

  /** Applying a saved filter is a deliberate action: push a history entry so
   *  Back/Forward can restore the pre-apply state. */
  function applySavedFilter(filter: SavedFilter) {
    setSearchQuery(filter.params.q ?? "");
    setRoleFilter(filter.params.role ?? "");
    setOnDutyCompanyFilter(filter.params.onDutyCompany ?? "");
    const nextView = firstAllowedView(allowed, view);
    pushPendingRef.current = true;
    window.history.pushState(
      {},
      "",
      urlForState({
        search: filter.params.q ?? "",
        role: filter.params.role ?? "",
        onDutyCompany: filter.params.onDutyCompany ?? "",
        view: nextView,
        orgTab,
      }),
    );
  }

  /** Keep search + filters + ?view= in the URL via history.replaceState (no
   *  reload, no history spam on every keystroke) so refresh and browser
   *  back/forward restore them. Raw history API is used instead of
   *  router.replace so toggling never re-runs the page's server loaders. */
  useEffect(() => {
    if (pushPendingRef.current) {
      pushPendingRef.current = false;
      return;
    }
    window.history.replaceState(
      {},
      "",
      urlForState({
        search: searchQuery,
        role: roleFilter,
        onDutyCompany: onDutyCompanyFilter,
        view,
        orgTab,
      }),
    );
  }, [searchQuery, roleFilter, onDutyCompanyFilter, view, orgTab]);

  /** Restore search + filters + view when the user navigates back/forward.
   *  If the restored view is Activity, mount the cards so they render. */
  useEffect(() => {
    function syncFromUrl() {
      const next = readWorkforceUrlState(allowed, canManageChart);
      if (next.view === "activity") setActivityOpened(true);
      if (next.view === "sections") setSectionsOpened(true);
      setFullChart(
        new URLSearchParams(window.location.search).get("full") === "1",
      );
      setView(next.view);
      setOrgTab(next.orgTab);
      setSearchQuery(next.search);
      setRoleFilter(next.role);
      setOnDutyCompanyFilter(next.onDutyCompany);
    }
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, [allowed, canManageChart]);

  /** The Activity / Org. Chart toggle is a deliberate action: push a history
   *  entry (with the current filters preserved) so Back/Forward can navigate
   *  it. Re-clicking the active toggle is a no-op. */
  function selectView(next: WorkforceView) {
    if (next === view) return;
    if (next === "activity" && !showActivity) return;
    if (next === "sections" && !showSections) return;
    if (next === "activity") setActivityOpened(true);
    if (next === "sections") setSectionsOpened(true);
    setView(next);
    pushPendingRef.current = true;
    window.history.pushState(
      {},
      "",
      urlForState({
        search: searchQuery,
        role: roleFilter,
        onDutyCompany: onDutyCompanyFilter,
        view: next,
        orgTab,
      }),
    );
  }

  function handleWorkforceTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const tabs = [
      ...(showActivity ? (["activity"] as const) : []),
      ...(showSections ? (["sections"] as const) : []),
    ];
    const nextIndex =
      (tabs.indexOf(view) +
        (event.key === "ArrowRight" ? 1 : -1) +
        tabs.length) %
      tabs.length;
    const next = tabs[nextIndex];
    if (!next) return;
    selectView(next);
    window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLButtonElement>(`[data-workforce-tab="${next}"]`)
        ?.focus();
    });
  }

  function selectOrgTab(next: OrgChartTab) {
    if (view !== "sections" || next === orgTab) return;
    if (next === "manage" && !canManageChart) return;
    setOrgTab(next);
    pushPendingRef.current = true;
    window.history.pushState(
      {},
      "",
      urlForState({
        search: searchQuery,
        role: roleFilter,
        onDutyCompany: onDutyCompanyFilter,
        view,
        orgTab: next,
      }),
    );
  }

  if (fullChart && showSections) {
    return (
      <main className="min-h-dvh bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
        <div className="mx-auto w-full max-w-none p-2 sm:p-3">
          {sectionsOpened || view === "sections" ? (
            <WorkforceSectioningClient
              key={props.focusedTeamName ?? "all-teams"}
              initialSections={props.initialOrgSections ?? []}
              initialNodes={props.initialOrgNodes ?? []}
              initialLabels={props.initialOrgLabels ?? []}
              initialPersonParents={props.initialOrgPersonParents ?? []}
              roster={props.initialPersonnel}
              companyOptions={props.sectionCompanyOptions ?? []}
              chartMode="view"
              focusedTeamName={props.focusedTeamName ?? null}
              currentCompanyId={props.currentCompanyId ?? null}
              kpiByMergedId={kpiByMergedId}
            />
          ) : null}
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-[calc(100vh-56px)] bg-zinc-50 px-3 py-4 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100 sm:px-4 md:py-5">
      <div className="mx-auto max-w-[min(100%,1920px)] space-y-4">
        <header className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900 md:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-orange-400/95">
                {BRAND_TITLE} · Admin console
              </p>
              <h1 className="mt-1 text-2xl font-bold tracking-tight text-zinc-900 dark:text-white md:text-3xl">
                Workforce
              </h1>
              <p className="mt-2 max-w-2xl text-sm text-zinc-600 dark:text-zinc-400">
                {[
                  showActivity
                    ? "live On Duty / Offline activities with each person's KPI"
                    : null,
                  showSections ? "org chart" : null,
                ]
                  .filter(Boolean)
                  .join(", ") || "Workforce"}{" "}
                {props.managerTeamNames?.length
                  ? "for your reporting teams"
                  : "for your current company"}
                . Activity uses today&apos;s HRIS clock-ins; roles and company
                access are managed in Settings → User Management.
              </p>
              {props.managerTeamNames?.length ? (
                <div className="mt-2 flex flex-wrap items-center gap-1 text-[11px]">
                  <span className="font-semibold text-zinc-500 dark:text-zinc-400">
                    Teams:
                  </span>
                  {props.managerTeamNames.map((name) => (
                    <span
                      key={name}
                      className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-semibold text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                    >
                      {name}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
          <div
            className="mt-4 flex items-center gap-5 border-b border-zinc-200 text-sm font-semibold dark:border-zinc-700"
            role="tablist"
            aria-label="Workforce views"
          >
            {showActivity ? (
              <button
                type="button"
                onClick={() => selectView("activity")}
                onKeyDown={handleWorkforceTabKeyDown}
                role="tab"
                aria-selected={view === "activity"}
                aria-controls="workforce-activities-panel"
                id="workforce-tab-activities"
                tabIndex={view === "activity" ? 0 : -1}
                data-workforce-tab="activity"
                className={cn(
                  "-mb-px flex items-center gap-1.5 border-b-2 px-1 pb-3 pt-2 text-center transition",
                  view === "activity"
                    ? "border-orange-500 text-orange-600 dark:text-orange-400"
                    : "border-transparent text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-600 dark:hover:text-zinc-100",
                )}
              >
                <Activity className="size-3.5" aria-hidden />
                Activities
              </button>
            ) : null}
            {showSections ? (
              <button
                type="button"
                onClick={() => selectView("sections")}
                onKeyDown={handleWorkforceTabKeyDown}
                role="tab"
                aria-selected={view === "sections"}
                aria-controls="workforce-org-chart-panel"
                id="workforce-tab-org-chart"
                tabIndex={view === "sections" ? 0 : -1}
                data-workforce-tab="sections"
                className={cn(
                  "-mb-px flex items-center gap-1.5 border-b-2 px-1 pb-3 pt-2 text-center transition",
                  view === "sections"
                    ? "border-orange-500 text-orange-600 dark:text-orange-400"
                    : "border-transparent text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-600 dark:hover:text-zinc-100",
                )}
              >
                <FolderKanban className="size-3.5" aria-hidden />
                Org Chart
              </button>
            ) : null}
          </div>
          {view === "sections" && showSections ? (
            <div className="mt-4 inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 text-xs font-semibold dark:border-zinc-700 dark:bg-zinc-950">
              <button
                type="button"
                onClick={() => selectOrgTab("view")}
                aria-pressed={orgTab === "view"}
                className={cn(
                  "rounded-md px-3 py-1.5 transition",
                  orgTab === "view"
                    ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-zinc-100"
                    : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
                )}
              >
                View Chart
              </button>
              {canManageChart ? (
                <button
                  type="button"
                  onClick={() => selectOrgTab("manage")}
                  aria-pressed={orgTab === "manage"}
                  className={cn(
                    "rounded-md px-3 py-1.5 transition",
                    orgTab === "manage"
                      ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-zinc-100"
                      : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
                  )}
                >
                  Manage Chart
                </button>
              ) : null}
            </div>
          ) : null}
        </header>

        {view === "activity" && props.canMultiTeamScope ? (
          <section
            className="rounded-xl border border-zinc-200 bg-white p-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
            aria-label="Workforce Teams"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Workforce Teams
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Choose your teams or browse other teams you can access.
                </p>
              </div>
              <div
                className="inline-flex rounded-lg border border-zinc-200 p-1 dark:border-zinc-700"
                role="group"
                aria-label="Workforce Teams scope"
              >
                <button
                  type="button"
                  onClick={() => {
                    setWorkforceTeamMode("my");
                    setSelectedWorkforceTeamId((current) =>
                      ownWorkforceTeams.some((team) => team.id === current)
                        ? current
                        : (ownWorkforceTeams[0]?.id ?? null),
                    );
                  }}
                  aria-pressed={workforceTeamMode === "my"}
                  className={cn(
                    "rounded-md px-3 py-2 text-sm font-medium transition",
                    workforceTeamMode === "my"
                      ? "bg-orange-500 text-white"
                      : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800",
                  )}
                >
                  My Teams
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWorkforceTeamMode("other");
                    setSelectedWorkforceTeamId((current) =>
                      otherWorkforceTeams.some((team) => team.id === current)
                        ? current
                        : (otherWorkforceTeams[0]?.id ?? null),
                    );
                  }}
                  aria-pressed={workforceTeamMode === "other"}
                  className={cn(
                    "rounded-md px-3 py-2 text-sm font-medium transition",
                    workforceTeamMode === "other"
                      ? "bg-orange-500 text-white"
                      : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800",
                  )}
                >
                  Other Teams
                </button>
              </div>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {(workforceTeamMode === "my"
                ? ownWorkforceTeams
                : otherWorkforceTeams
              ).map((team) => {
                const open = selectedWorkforceTeamId === team.id;
                return (
                  <button
                    key={team.id}
                    type="button"
                    onClick={() => setSelectedWorkforceTeamId(team.id)}
                    aria-expanded={open}
                    className={cn(
                      "flex min-h-14 items-center gap-3 rounded-xl border px-4 py-3 text-left transition",
                      open
                        ? "border-orange-500 bg-orange-50 text-orange-900 dark:bg-orange-950/30 dark:text-orange-200"
                        : "border-zinc-200 bg-zinc-50 text-zinc-800 hover:border-orange-300 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100",
                    )}
                  >
                    <FolderKanban
                      className={cn("size-5 shrink-0", !open && "opacity-70")}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate font-semibold">
                      {team.name}
                    </span>
                  </button>
                );
              })}
            </div>
            {(workforceTeamMode === "my"
              ? ownWorkforceTeams
              : otherWorkforceTeams
            ).length === 0 ? (
              <p className="mt-3 rounded-lg border border-dashed border-zinc-300 p-3 text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
                {workforceTeamMode === "my"
                  ? "No Org Chart teams are linked to your account."
                  : "No other teams are available in your access scope."}
              </p>
            ) : null}
          </section>
        ) : null}

        <PendingAccountRequestsPanel />

        {view === "activity" ? (
          <div className="flex w-full flex-col gap-1.5 rounded-xl border border-zinc-300 bg-white p-2 shadow-sm sm:flex-row sm:items-center sm:gap-2 sm:p-2.5 dark:border-zinc-700 dark:bg-zinc-900">
            <label className="flex min-w-0 flex-1 items-center px-1.5 py-1 text-sm text-zinc-600 sm:px-2 dark:text-zinc-400">
              <Search className="mr-2 size-4 shrink-0 opacity-60" aria-hidden />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by name or email…"
                className="w-full min-w-0 bg-transparent text-zinc-900 outline-none placeholder:text-zinc-500 dark:text-zinc-200"
                aria-label="Search personnel by name or email"
                autoComplete="off"
              />
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              <Filters
                filters={filters}
                setFilters={setFilters}
                filterOptions={filterOptions}
                showOperators={false}
              />
              <FiltersTrigger
                viewOptions={[[{ name: "Role", icon: undefined }]]}
                filterOptions={filterOptions}
                onSelect={addFilter}
                savedFilters={savedFilters}
                onSaveFilter={saveCurrentFilter}
                onApplySavedFilter={applySavedFilter}
                onDeleteSavedFilter={deleteSavedFilter}
                canSaveCurrent={canSaveCurrent}
              />
              {filters.length > 0 ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="transition group h-6 text-xs items-center rounded-sm"
                  onClick={clearAllFilters}
                >
                  Clear
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        <div
          id="workforce-activities-panel"
          role="tabpanel"
          aria-labelledby="workforce-tab-activities"
          className={cn(
            view === "activity" && activityOpened ? "block" : "hidden",
          )}
        >
          {activityOpened ? (
            <ActivitiesClient
              key={props.currentCompanyId ?? "all"}
              embedded
              workforceTeamMode={workforceTeamMode}
              selectedWorkforceTeamId={selectedWorkforceTeamId}
              externalSearchQuery={searchQuery}
              externalRoleFilter={roleFilter}
              initialOnDutyAgents={props.initialOnDutyAgents}
              initialOnDutyPage={props.initialOnDutyPage}
              onDutyTotalPages={props.onDutyTotalPages}
              onDutyTotal={props.onDutyTotal}
              onDutyActiveCount={props.onDutyActiveCount}
              initialOnDutyCompanies={props.initialOnDutyCompanies}
              onDutyPageSize={props.onDutyPageSize}
              lockedCompanyFilter={props.lockedCompanyFilter}
              initialKpiOverview={props.initialKpiOverview ?? null}
              initialKpiError={props.initialKpiError ?? null}
              initialKpiRange={props.initialKpiRange}
              teamFolders={props.workforceTeamFolders ?? []}
              ownTeams={props.workforceOwnTeams ?? []}
              ownTeamId={props.workforceOwnTeamId ?? null}
              ownTeamName={props.workforceOwnTeamName ?? null}
            />
          ) : null}
        </div>
        {showSections ? (
          <div
            id="workforce-org-chart-panel"
            role="tabpanel"
            aria-labelledby="workforce-tab-org-chart"
            className={cn(
              view === "sections" && sectionsOpened ? "block" : "hidden",
            )}
          >
            {sectionsOpened &&
            props.initialOrgSections &&
            props.initialOrgNodes ? (
              <WorkforceSectioningClient
                key={props.focusedTeamName ?? "all-teams"}
                initialSections={props.initialOrgSections}
                initialNodes={props.initialOrgNodes}
                roster={props.initialPersonnel}
                companyOptions={props.sectionCompanyOptions ?? []}
                initialLabels={props.initialOrgLabels ?? []}
                initialPersonParents={props.initialOrgPersonParents ?? []}
                chartMode={
                  canManageChart && orgTab === "manage" ? "manage" : "view"
                }
                kpiByMergedId={kpiByMergedId}
                focusedTeamName={props.focusedTeamName ?? null}
                currentCompanyId={props.currentCompanyId ?? null}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    </main>
  );
}
