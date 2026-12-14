"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { DashboardActionRow } from "@/components/dashboard/DashboardHomeSections";
import {
  isNeedsActionApprovalPreviewItem,
  NeedsActionApprovalModal,
} from "@/components/dashboard/NeedsActionApprovalModal";
import {
  DASHBOARD_TABS,
  dashboardPageCount,
  formatDashboardBadge,
  type DashboardTabId,
  type DashboardTabPage,
  type DashboardTabRow,
  type DashboardTabSummary,
} from "@/modules/dashboard/dashboard-tabs";

const REFRESH_MS = 120_000;

const VIEW_ALL_HREF: Partial<Record<DashboardTabId, string>> = {
  assigned_to_me: "/agent",
  my_tasks: "/work/tasks",
  team_queue: "/agent",
};

function syncUrl(tab: DashboardTabId, page: number) {
  const url = new URL(window.location.href);
  url.searchParams.set("tab", tab);
  if (page > 1) url.searchParams.set("page", String(page));
  else url.searchParams.delete("page");
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

export function DashboardTabs({
  initialTabs,
  initialPage,
}: {
  initialTabs: DashboardTabSummary[];
  initialPage: DashboardTabPage;
}) {
  const [tabs, setTabs] = useState(() =>
    initialTabs.map((row) => (row.id === initialPage.tab ? { ...row, newCount: 0 } : row)),
  );
  const [active, setActive] = useState<DashboardTabId>(initialPage.tab);
  const [pageData, setPageData] = useState<DashboardTabPage>(initialPage);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<DashboardTabRow | null>(null);
  const requestSeq = useRef(0);
  const activeRef = useRef(active);
  const pageRef = useRef(pageData.page);

  useEffect(() => {
    activeRef.current = active;
    pageRef.current = pageData.page;
  }, [active, pageData.page]);

  const dropTab = useCallback((tab: DashboardTabId) => {
    setTabs((current) => current.filter((row) => row.id !== tab));
  }, []);

  const postSeen = useCallback(
    (tab: DashboardTabId) => {
      void fetch(`/api/dashboard/tabs/${tab}/seen`, { method: "POST" })
        .then((res) => {
          if (res.status === 403) dropTab(tab);
        })
        .catch(() => undefined);
    },
    [dropTab],
  );

  const markSeen = useCallback(
    (tab: DashboardTabId) => {
      setTabs((current) => current.map((row) => (row.id === tab ? { ...row, newCount: 0 } : row)));
      postSeen(tab);
    },
    [postSeen],
  );

  const loadPage = useCallback(
    async (tab: DashboardTabId, page: number, opts?: { quiet?: boolean }) => {
      const seq = ++requestSeq.current;
      if (!opts?.quiet) setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/dashboard/tabs/${tab}?page=${page}`, { cache: "no-store" });
        if (seq !== requestSeq.current) return;
        if (res.status === 403 || res.status === 404) {
          dropTab(tab);
          setError("You no longer have access to this tab.");
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as DashboardTabPage;
        if (seq !== requestSeq.current) return;
        setPageData(data);
        setTabs((current) =>
          current.map((row) => (row.id === tab ? { ...row, total: data.total } : row)),
        );
        syncUrl(tab, data.page);
      } catch {
        if (seq === requestSeq.current) setError("Couldn't load this list. Try again.");
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [dropTab],
  );

  const refreshSummaries = useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard/tabs", { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as { tabs: DashboardTabSummary[] };
      setTabs(body.tabs);
      const current = body.tabs.find((row) => row.id === activeRef.current);
      if (current && current.newCount > 0) {
        await loadPage(activeRef.current, pageRef.current, { quiet: true });
        markSeen(activeRef.current);
      }
    } catch {
      /* keep the last known badges */
    }
  }, [loadPage, markSeen]);

  useEffect(() => {
    syncUrl(initialPage.tab, initialPage.page);
    postSeen(initialPage.tab);
  }, [initialPage.tab, initialPage.page, postSeen]);

  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState === "visible") void refreshSummaries();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const timer = window.setInterval(onFocus, REFRESH_MS);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      window.clearInterval(timer);
    };
  }, [refreshSummaries]);

  const selectTab = (tab: DashboardTabId) => {
    if (tab === active) return;
    setActive(tab);
    void loadPage(tab, 1).then(() => markSeen(tab));
  };

  const pageCount = dashboardPageCount(pageData.total, pageData.pageSize);
  const def = DASHBOARD_TABS[active];
  const viewAll = VIEW_ALL_HREF[active];
  const showingActive = pageData.tab === active;

  return (
    <section className="rounded-xl border border-zinc-200 bg-white shadow-sm sm:rounded-2xl dark:border-zinc-800 dark:bg-zinc-900">
      <div className="-mb-px overflow-x-auto overscroll-x-contain border-b border-zinc-200 px-2 dark:border-zinc-800">
        <div role="tablist" aria-label="Dashboard queues" className="flex w-max gap-1 sm:w-auto">
          {tabs.map((tab) => {
            const selected = tab.id === active;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`dashboard-tab-${tab.id}`}
                aria-selected={selected}
                aria-controls="dashboard-tab-panel"
                onClick={() => selectTab(tab.id)}
                className={cn(
                  "relative inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-3 text-xs font-semibold transition sm:text-sm",
                  selected
                    ? "border-orange-500 text-orange-700 dark:text-orange-300"
                    : "border-transparent text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
                )}
              >
                {tab.label}
                <span
                  className={cn(
                    "min-w-5 rounded-full px-1.5 py-0.5 text-center text-[10px] font-bold tabular-nums",
                    tab.total > 0
                      ? selected
                        ? "bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-200"
                        : "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                      : "bg-zinc-100 text-zinc-400 dark:bg-zinc-800/60 dark:text-zinc-500",
                  )}
                >
                  {formatDashboardBadge(tab.total)}
                </span>
                {tab.newCount > 0 ? (
                  <span
                    className="size-2 rounded-full bg-orange-500"
                    title={`${tab.newCount} new since you last looked`}
                    aria-label={`${tab.newCount} new`}
                  />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <div
        id="dashboard-tab-panel"
        role="tabpanel"
        aria-labelledby={`dashboard-tab-${active}`}
        className="p-3.5 sm:p-5"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <p className="text-xs text-zinc-500">
            {showingActive && pageData.total > 0
              ? `${pageData.total} item${pageData.total === 1 ? "" : "s"}`
              : "\u00a0"}
          </p>
          <div className="flex items-center gap-3">
            {loading ? <Loader2 className="size-4 animate-spin text-zinc-400" aria-label="Loading" /> : null}
            {viewAll ? (
              <Link href={viewAll} className="text-xs font-semibold text-orange-700 hover:underline dark:text-orange-300">
                View all
              </Link>
            ) : null}
          </div>
        </div>

        {error ? (
          <p className="text-sm text-rose-700 dark:text-rose-300">{error}</p>
        ) : !showingActive ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : pageData.items.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-500">{def.emptyMessage}</p>
        ) : (
          <div className={cn("space-y-2", loading && "opacity-60")}>
            {pageData.items.map((item) => (
              <DashboardActionRow
                key={item.id}
                item={item}
                onSelect={
                  active === "needs_action" &&
                  isNeedsActionApprovalPreviewItem(item)
                    ? () => setPreviewItem(item)
                    : undefined
                }
              />
            ))}
          </div>
        )}

        <NeedsActionApprovalModal
          item={previewItem}
          open={Boolean(previewItem)}
          onOpenChange={(next) => {
            if (!next) setPreviewItem(null);
          }}
          onActed={() => {
            void loadPage(active, pageData.page, { quiet: true });
            void refreshSummaries();
          }}
        />

        {showingActive && pageCount > 1 ? (
          <nav className="mt-4 flex items-center justify-between gap-2" aria-label="Pagination">
            <button
              type="button"
              disabled={loading || pageData.page <= 1}
              onClick={() => void loadPage(active, pageData.page - 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 px-2.5 py-1.5 text-xs font-semibold text-zinc-700 transition hover:border-orange-400 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300"
            >
              <ChevronLeft className="size-3.5" aria-hidden />
              Prev
            </button>
            <span className="text-xs tabular-nums text-zinc-500">
              Page {pageData.page} of {pageCount}
            </span>
            <button
              type="button"
              disabled={loading || pageData.page >= pageCount}
              onClick={() => void loadPage(active, pageData.page + 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 px-2.5 py-1.5 text-xs font-semibold text-zinc-700 transition hover:border-orange-400 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300"
            >
              Next
              <ChevronRight className="size-3.5" aria-hidden />
            </button>
          </nav>
        ) : null}
      </div>
    </section>
  );
}
