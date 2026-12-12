import { ModuleDisabledNotice } from "@/components/ModuleDisabledNotice";
import { requireSession } from "@/lib/access";
import { buildOrgChartDepartmentFilterOptions } from "@/modules/hierarchy/org-chart-section-display";
import { isElevatedUserRole } from "@/modules/platform/auth";
import { resolveDepartmentFilter } from "@/modules/platform/scope/board-filter-navigation";
import { resolveBoardFilterContext } from "@/modules/platform/scope/board-filter-context";
import { isSystemModuleEnabled } from "@/modules/platform/settings/system-modules-db";
import { TASK_FREQUENCY_DONUT_KEYS } from "@/modules/tasks/task-metrics-task-type";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AgentKpiKanbanFlow, type TaskBoardLane } from "../../agent/kpi-kanban-flow";
import { TaskBoardFilterBar } from "./task-board-filter-bar";

export const dynamic = "force-dynamic";

const LANE_LABELS: Record<TaskBoardLane, string> = {
  CURRENT: "Current",
  DONE: "Done",
  DELAYED: "Delayed",
};

function firstQuery(v: string | string[] | undefined) {
  return Array.isArray(v) ? v[0] : v;
}

function frequencyOptionLabel(key: string) {
  if (key === "ONE-OFF") return "One-off";
  if (key === "SEMI_ANNUAL") return "Semi Annual";
  if (key === "YEARLY") return "Annualy";
  return key.charAt(0) + key.slice(1).toLowerCase();
}

export default async function WorkTasksPage({
  searchParams,
}: {
  searchParams: Promise<{
    task?: string | string[];
    q?: string | string[];
    category?: string | string[];
    frequency?: string | string[];
    company?: string | string[];
    department?: string | string[];
    lane?: string | string[];
  }>;
}) {
  const session = await requireSession();
  if (!session?.user) redirect("/signin");
  if (!["SuperAdmin", "HighAdmin", "Personnel", "Admin"].includes(session.user.role)) redirect("/");
  if (!(await isSystemModuleEnabled("tasks"))) return <ModuleDisabledNotice module="tasks" />;

  const params = await searchParams;
  const focusTaskId = firstQuery(params.task)?.trim() || null;
  const searchQuery = (firstQuery(params.q) ?? "").replace(/^#/, "").trim();
  const laneFilter = (() => {
    const v = (firstQuery(params.lane) ?? "").trim().toUpperCase();
    return v === "CURRENT" || v === "DONE" || v === "DELAYED" ? (v as TaskBoardLane) : null;
  })();
  const allLanesHref = (() => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      const v = firstQuery(value);
      if (key !== "lane" && v) qs.set(key, v);
    }
    const s = qs.toString();
    return s ? `/work/tasks?${s}` : "/work/tasks";
  })();
  const categoryFilter = (() => {
    const v = firstQuery(params.category) ?? "all";
    return v === "task" || v === "project" || v === "field" ? v : "all";
  })();

  const frequencyFilter = (() => {
    const v = (firstQuery(params.frequency) ?? "all").trim();
    return TASK_FREQUENCY_DONUT_KEYS.includes(v as (typeof TASK_FREQUENCY_DONUT_KEYS)[number])
      ? v
      : "all";
  })();

  const isElevated = isElevatedUserRole(session.user.role);
  const isAdminRole = isElevated || session.user.role === "Admin";
  const filterContext = await resolveBoardFilterContext(session);
  const companies = filterContext.companies;
  const orgChartSections = filterContext.sections;
  const showCompanyFilter = filterContext.canFilterCompany;
  const companyFromUrl = (firstQuery(params.company) ?? "").trim();
  const companyFilterTeamId = filterContext.currentCompanyId ?? (
    companies.some((company) => company.id === companyFromUrl) ? companyFromUrl : null
  );
  const departmentOptions = buildOrgChartDepartmentFilterOptions(orgChartSections, companyFilterTeamId);
  const departmentFilterSectionId = resolveDepartmentFilter(
    firstQuery(params.department), filterContext.defaultSectionId,
    departmentOptions.map((option) => option.value),
  );

  const categoryOptions = [
    { value: "all", label: "All categories" },
    { value: "task", label: "Task" },
    { value: "field", label: "Field Assignment" },
    // Pre-migration project rows still live in kpi_maintenance; viewable here, created under Projects.
    { value: "project", label: "Legacy project" },
  ];

  const frequencyOptions = [
    { value: "all", label: "All frequencies" },
    ...TASK_FREQUENCY_DONUT_KEYS.map((key) => ({
      value: key,
      label: frequencyOptionLabel(key),
    })),
  ];

  const companyOptions = companies.map((c) => ({ value: c.id, label: c.name }));

  return (
    <section className="min-w-0">
      <div className="mb-3 sm:mb-4">
        <TaskBoardFilterBar
          key={searchQuery}
          initialQuery={searchQuery}
          placeholder="Search tasks by title"
          savedFilterStorageKey={`saved-task-filters:${session.user.email}:v2`}
          company={
            showCompanyFilter
              ? {
                  visible: true,
                  value: companyFilterTeamId || "ALL",
                  emptyValue: "ALL",
                  options: companyOptions,
                }
              : { visible: false, value: "ALL", options: [] }
          }
          department={{
            visible: departmentOptions.length > 0,
            value: departmentFilterSectionId || "ALL",
            emptyValue: "ALL",
            options: departmentOptions,
          }}
          category={{
            visible: true,
            value: categoryFilter,
            options: categoryOptions,
          }}
          frequency={{
            visible: true,
            value: frequencyFilter,
            options: frequencyOptions,
          }}
        />
      </div>
      {laneFilter ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-orange-300/60 bg-orange-50 px-3 py-2 text-xs text-orange-900 dark:border-orange-500/30 dark:bg-orange-950/20 dark:text-orange-200">
          <span>
            Showing <strong>{LANE_LABELS[laneFilter]}</strong> tasks only.
          </span>
          <Link href={allLanesHref} className="font-semibold underline-offset-2 hover:underline">
            Show all lanes
          </Link>
        </div>
      ) : null}
      <AgentKpiKanbanFlow
        key={laneFilter ?? "all"}
        laneFilter={laneFilter}
        companyFilterTeamId={companyFilterTeamId}
        orgChartSectionFilterId={departmentFilterSectionId}
        sessionRole={session.user.role}
        showAdminTaskManagement={isAdminRole}
        focusTaskId={focusTaskId}
        searchQuery={searchQuery}
        categoryFilter={categoryFilter}
        frequencyFilter={frequencyFilter}
      />
    </section>
  );
}
