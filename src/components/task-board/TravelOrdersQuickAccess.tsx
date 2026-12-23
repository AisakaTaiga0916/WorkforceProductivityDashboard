"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { LogOut, Search, X } from "lucide-react";
import { signOut } from "next-auth/react";
import { TravelOrderSummaryPanel } from "@/components/task-board/TravelOrderSummaryPanel";
import { TravelOrdersHub } from "@/components/task-board/TravelOrdersHub";
import { WorkPlanDraftsPanel } from "@/components/task-board/WorkPlanDraftsPanel";
import { GuardGatePassBoard } from "@/components/task-board/GuardGatePassBoard";
import { BRAND_TITLE } from "@/lib/brand";

type TravelOrdersQuickAccessProps = {
  operatorAgentId: string | null;
  canAssignWork?: boolean;
  /** Gate-pass kiosk: capture Start/End only; no task-board link. */
  personnelGuard?: boolean;
};

/** Work → Work Plans tab: every visible plan with approvals and check-ins (no kiosk chrome). */
export function WorkPlansWorkspace({
  operatorAgentId,
  canAssignWork = false,
  focusTravelOrderId = null,
}: {
  operatorAgentId: string | null;
  canAssignWork?: boolean;
  focusTravelOrderId?: string | null;
}) {
  const [listVersion, setListVersion] = useState(0);
  const refreshList = useCallback(() => setListVersion((v) => v + 1), []);
  const [search, setSearch] = useState("");

  return (
    <section className="min-w-0 space-y-3">
      <TravelOrdersHub
        operatorAgentId={operatorAgentId}
        canAssignWork={canAssignWork}
        onChanged={refreshList}
      />
      <WorkPlanDraftsPanel refreshKey={listVersion} />
      {focusTravelOrderId ? (
        <Link
          href="/work/work-plans"
          className="inline-block text-xs font-semibold text-orange-700 underline-offset-2 hover:underline dark:text-orange-300"
        >
          Show all work plans
        </Link>
      ) : (
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400"
            aria-hidden
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by Trip Ticket / Work Plan ID, purpose, team, person, or place"
            aria-label="Search work plans"
            className="h-10 w-full rounded-xl border border-zinc-300 bg-white pl-9 pr-9 text-sm text-zinc-900 shadow-sm outline-none transition placeholder:text-zinc-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-500/20 max-sm:h-11 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear search"
              className="absolute right-1 top-1/2 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 max-sm:size-10 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              <X className="size-4" aria-hidden />
            </button>
          ) : null}
        </div>
      )}
      <TravelOrderSummaryPanel
        key={listVersion}
        source="visible"
        interactionMode="full"
        focusTravelOrderId={focusTravelOrderId}
        searchQuery={search}
        operatorAgentId={operatorAgentId}
        canAssignWork={canAssignWork}
        canCheckIn
      />
    </section>
  );
}

/** Staff quick-access Work Plans, including Gate Pass for trips that include travel. */
export function TravelOrdersQuickAccess({
  operatorAgentId,
  canAssignWork = false,
  personnelGuard = false,
}: TravelOrdersQuickAccessProps) {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-orange-700 dark:text-orange-400">
            {BRAND_TITLE}
          </p>
          <h1 className="mt-1 text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50 sm:text-2xl">
            {personnelGuard ? "Work Plans" : "Travel Orders"}
          </h1>
          <p className="mt-1.5 max-w-xl text-sm text-zinc-600 dark:text-zinc-400">
            {personnelGuard
              ? "Work Plan list for Employee Guard: pending approvals and approved plans. Open a row to view details; record Guard on Duty and Gate Pass Start / End when the trip is running."
              : "Quick access for Travel Orders. View details and approvals. Gate Pass is handled by Personnel-Guard while a trip is running."}
          </p>
        </div>
        {personnelGuard ? (
          <button
            type="button"
            onClick={() => void signOut({ callbackUrl: "/signin" })}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:hover:bg-zinc-900"
          >
            <LogOut className="size-3.5" aria-hidden />
            Sign out
          </button>
        ) : (
          <Link
            href="/work/tasks"
            className="inline-flex shrink-0 items-center rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:hover:bg-zinc-900"
          >
            Open Task Board
          </Link>
        )}
      </div>

      {personnelGuard ? (
        <GuardGatePassBoard onChanged={() => undefined} />
      ) : (
        <TravelOrderSummaryPanel
          source="visible"
          interactionMode="gatePassOnly"
          operatorAgentId={operatorAgentId}
          canAssignWork={canAssignWork}
          canCheckIn
          personnelGuard={personnelGuard}
        />
      )}
    </div>
  );
}
