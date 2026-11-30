"use client";

import { useState } from "react";
import { Loader2, Printer } from "lucide-react";
import type { TravelOrderDto } from "@/modules/work-plans/travel-order";
import {
  isWorkPlanFinalPrintReady,
  openWorkPlanPrint,
  workPlanFinalPrintBlockedReason,
  type WorkPlanPrintModel,
} from "@/modules/work-plans/work-plan-print";

type Props = {
  order: TravelOrderDto;
  className?: string;
};

/**
 * Final Work Plan print — enabled once the plan is APPROVED (confirmation-upon-return is later).
 */
export function WorkPlanPrintButton({ order, className }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = isWorkPlanFinalPrintReady(order);
  const blocked = workPlanFinalPrintBlockedReason(order);

  async function onPrint() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/kpi-maintenance/${order.kpiMaintenanceId}/travel-orders/${order.id}/print`,
        { cache: "no-store" },
      );
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        model?: WorkPlanPrintModel;
      };
      if (!res.ok || !body.model) {
        setError(body.error ?? "Could not print this Work Plan.");
        return;
      }
      openWorkPlanPrint(body.model);
    } catch {
      setError("Could not print this Work Plan.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={!ready || busy}
        onClick={() => void onPrint()}
        title={
          ready
            ? "Print final approved Work Plan"
            : blocked ?? "Final print unlocks after approval"
        }
        className={
          className ??
          "inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-700 transition hover:border-orange-400 hover:text-orange-700 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-orange-500/60 dark:hover:text-orange-300"
        }
      >
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
        ) : (
          <Printer className="h-3.5 w-3.5 shrink-0" aria-hidden />
        )}
        Print
      </button>
      {!ready && blocked ? (
        <p className="max-w-[16rem] text-right text-[10px] text-zinc-500 dark:text-zinc-400">
          {blocked}
        </p>
      ) : null}
      {error ? (
        <p className="max-w-[16rem] text-right text-[10px] text-rose-600 dark:text-rose-300">
          {error}
        </p>
      ) : null}
    </div>
  );
}
