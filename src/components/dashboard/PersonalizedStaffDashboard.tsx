import {
  DashboardFilterPills,
  DashboardSummaryCards,
  type SummaryCard,
} from "@/components/dashboard/DashboardHomeSections";
import { DashboardTabs } from "@/components/dashboard/DashboardTabs";
import { BRAND_TITLE } from "@/lib/brand";
import type { StaffDashboardHome } from "@/lib/dashboard-home";
import type { DashboardTabPage, DashboardTabSummary } from "@/modules/dashboard/dashboard-tabs";
import { BarChart3, SlidersHorizontal } from "lucide-react";
import Link from "next/link";

type Props = {
  data: StaffDashboardHome;
  role: string;
  nowLabel: string;
  /** Null when the viewer holds no dashboard tab. */
  tabs: { summaries: DashboardTabSummary[]; page: DashboardTabPage } | null;
};

export function PersonalizedStaffDashboard({ data, nowLabel, tabs }: Props) {
  const { summary } = data;
  const needsActionTab = tabs?.summaries.find((tab) => tab.id === "needs_action") ?? null;

  const projectsAtRiskCard: SummaryCard[] =
    summary.projectsAtRisk > 0
      ? [
          {
            id: "projects-at-risk",
            label: "Projects at risk",
            value: summary.projectsAtRisk,
            href: "/work/projects",
            tone: "danger",
          },
        ]
      : [];

  const summaryCards: SummaryCard[] = data.isPersonnelView
    ? [
        { id: "open", label: "Open", value: summary.open, href: "/agent?status=OPEN" },
        {
          id: "in-progress",
          label: "In progress",
          value: summary.inProgress,
          href: "/agent?status=IN_PROGRESS",
        },
        {
          id: "for-confirmation",
          label: "For confirmation",
          value: summary.forConfirmation,
          href: "/agent?status=FOR_CONFIRMATION",
        },
        {
          id: "delayed-tasks",
          label: "Delayed tasks",
          value: summary.tasksDelayed,
          href: "/work/tasks",
          tone: summary.tasksDelayed > 0 ? "warning" : "default",
        },
        ...projectsAtRiskCard,
      ]
    : [];

  const adminSummaryCards: SummaryCard[] = data.isAdminView
    ? [
        ...(needsActionTab
          ? [
              {
                id: "needs-action",
                label: "NEEDS YOUR ACTION",
                value: needsActionTab.total,
                href: "/?tab=needs_action",
                tone: needsActionTab.total > 0 ? "warning" : "default",
              } satisfies SummaryCard,
            ]
          : []),
        {
          id: "open-unassigned",
          label: "Open / Unassigned",
          value: `${summary.open} / ${summary.unassigned}`,
          href: "/agent?status=OPEN",
          tone: summary.unassigned > 0 ? "warning" : "default",
        },
        {
          id: "overdue-requests",
          label: "Overdue requests",
          value: summary.slaBreached,
          href: "/agent",
          tone: summary.slaBreached > 0 ? "danger" : "default",
        },
        {
          id: "tasks-due",
          label: "Tasks due",
          value: summary.tasksCurrent,
          href: "/work/tasks",
          tone: summary.tasksDelayed > 0 ? "warning" : "default",
        },
        ...projectsAtRiskCard,
      ]
    : [];

  const filterPills: Array<{ id: string; label: string; href: string; only?: "mobile" | "desktop" }> = [
    { id: "recent", label: "Recently updated", href: "/agent?sort=updatedAt&dir=desc", only: "mobile" },
    { id: "today", label: "Today", href: "/agent?sort=updatedAt&dir=desc", only: "desktop" },
    { id: "week", label: "This week", href: "/agent?sort=updatedAt&dir=desc", only: "desktop" },
    { id: "high", label: "High priority", href: "/agent?priority=HIGH" },
    { id: "urgent", label: "Urgent", href: "/agent?priority=URGENT" },
    { id: "unassigned", label: "Unassigned", href: "/agent?assigned=UNASSIGNED" },
  ];

  const dashboardTitle = data.isPersonnelView ? "What do I need to do right now?" : "Operational dashboard";

  return (
    <main className="min-h-full bg-zinc-50 px-3 py-3 text-zinc-900 sm:px-5 sm:py-4 dark:bg-zinc-950 dark:text-zinc-100">
      <div className="mx-auto w-full max-w-7xl space-y-4 sm:space-y-5">
        <header className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-orange-700 sm:text-[11px] dark:text-orange-400/95">
            {BRAND_TITLE}
          </p>
          <h1 className="mt-1 text-xl font-bold tracking-tight text-zinc-900 sm:text-2xl dark:text-white">
            {dashboardTitle}
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-zinc-600 sm:text-sm dark:text-zinc-400">
            <span className="font-medium text-zinc-800 dark:text-zinc-200">
              <span className="sm:hidden">Welcome back, {data.givenName}.</span>
              <span className="hidden sm:inline">Welcome back, {data.greeting}.</span>
            </span>{" "}
            <span className="block text-zinc-500 sm:hidden dark:text-zinc-400">
              {data.scopeParts.scope} · {data.scopeParts.company}
            </span>
            <span className="hidden text-zinc-500 sm:inline dark:text-zinc-400">
              {nowLabel} · {data.scopeLabel}
            </span>
          </p>
        </header>

        {data.isPersonnelView ? <DashboardSummaryCards cards={summaryCards} /> : null}
        {adminSummaryCards.length > 0 ? <DashboardSummaryCards cards={adminSummaryCards} /> : null}

        <div className="space-y-3">
          <DashboardFilterPills pills={filterPills} />
          {data.isAdminView ? (
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-2">
              {[
                { href: "/agent/reports", label: "Request Reports" },
                { href: "/work/reports", label: "Work Reports" },
              ].map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-zinc-700 transition hover:border-orange-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 sm:rounded-full sm:py-1.5"
                >
                  <BarChart3 className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{link.label}</span>
                </Link>
              ))}
              <Link
                href="/process"
                className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-zinc-700 transition hover:border-orange-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 sm:rounded-full sm:py-1.5"
              >
                <SlidersHorizontal className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">Process Controls</span>
              </Link>
            </div>
          ) : null}
        </div>

        {tabs ? (
          <DashboardTabs
            key={`${tabs.page.tab}:${tabs.page.page}`}
            initialTabs={tabs.summaries}
            initialPage={tabs.page}
          />
        ) : (
          <DashboardNoTabs />
        )}
      </div>
    </main>
  );
}

function DashboardNoTabs() {
  return (
    <section className="rounded-xl border border-dashed border-zinc-300 bg-white p-6 text-center sm:rounded-2xl dark:border-zinc-700 dark:bg-zinc-900">
      <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">No dashboard queues for your role</h2>
      <p className="mx-auto mt-1 max-w-md text-xs text-zinc-600 dark:text-zinc-400">
        Your role doesn&apos;t include any Dashboard permissions. Ask an administrator to grant them in Roles &amp;
        permissions, or go straight to your work.
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {[
          { href: "/agent", label: "Requests" },
          { href: "/work/tasks", label: "Tasks" },
        ].map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="inline-flex items-center rounded-full border border-zinc-300 px-3 py-1.5 text-xs font-semibold text-zinc-700 transition hover:border-orange-400 dark:border-zinc-700 dark:text-zinc-300"
          >
            {link.label}
          </Link>
        ))}
      </div>
    </section>
  );
}
