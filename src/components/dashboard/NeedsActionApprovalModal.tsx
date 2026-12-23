"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ApprovalDecisionControls,
  type ApprovalApproveOptions,
} from "@/components/ui/approval-stepper";
import { cn } from "@/lib/cn";
import { canTagAbsentNextOnLevel } from "@/modules/work-plans/work-plan-absent-next-core";
import { workPlanPartyAllowsAbsentNext } from "@/modules/platform/settings/work-plan-approval-settings";
import {
  hasHierarchicalApprovals,
  isApprovalHierarchySatisfied,
  TRAVEL_ORDER_STATUS,
  travelOrderApprovedByLabel,
  type TravelOrderDto,
} from "@/modules/work-plans/travel-order";
import {
  deriveWorkPlanOrderRequest,
  isWorkPlanOrder,
  isWorkPlanTripTicketLayout,
  workPlanReferenceId,
  parseWorkPlanMeta,
} from "@/modules/work-plans/work-plan";
import type { DashboardTabRow } from "@/modules/dashboard/dashboard-tabs";

export function isNeedsActionApprovalPreviewItem(
  item: Pick<DashboardTabRow, "kind" | "status">,
): boolean {
  if (item.kind === "approval") return true;
  if (item.kind !== "travel_order") return false;
  const status = (item.status ?? "").trim().toLowerCase();
  return (
    status === "awaiting approval" || status === "awaiting confirmation"
  );
}

export function travelOrderIdFromNeedsActionHref(href: string): string | null {
  try {
    const url = new URL(href, "http://local.invalid");
    const plan = url.searchParams.get("plan")?.trim();
    return plan || null;
  } catch {
    return null;
  }
}

type ViewerActionState = {
  agentId: string | null;
  canApprove: boolean;
  canConfirm: boolean;
  actionableLevel: number | null;
};

type NeedsActionApprovalModalProps = {
  item: DashboardTabRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful approve / reject / confirm so the queue can refresh. */
  onActed?: () => void;
};

export function NeedsActionApprovalModal({
  item,
  open,
  onOpenChange,
  onActed,
}: NeedsActionApprovalModalProps) {
  const [order, setOrder] = useState<TravelOrderDto | null>(null);
  const [viewer, setViewer] = useState<ViewerActionState | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [absentNextEligibleTeamIds, setAbsentNextEligibleTeamIds] = useState<
    string[] | null
  >(null);

  const loadOrder = useCallback(async (planId: string) => {
    setLoading(true);
    setError(null);
    setActionError(null);
    try {
      const res = await fetch(
        `/api/travel-orders/${encodeURIComponent(planId)}`,
        { cache: "no-store" },
      );
      const body = (await res.json().catch(() => ({}))) as {
        travelOrder?: TravelOrderDto;
        viewer?: ViewerActionState;
        error?: string;
      };
      if (!res.ok || !body.travelOrder) {
        setOrder(null);
        setViewer(null);
        setError(body.error ?? "Could not load work plan summary.");
        return null;
      }
      const nextViewer =
        body.viewer ?? {
          agentId: null,
          canApprove: false,
          canConfirm: false,
          actionableLevel: null,
        };
      setOrder(body.travelOrder);
      setViewer(nextViewer);
      return { travelOrder: body.travelOrder, viewer: nextViewer };
    } catch {
      setOrder(null);
      setViewer(null);
      setError("Could not load work plan summary.");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !item || item.kind !== "travel_order") {
      setOrder(null);
      setViewer(null);
      setError(null);
      setActionError(null);
      setLoading(false);
      return;
    }
    const planId = travelOrderIdFromNeedsActionHref(item.href);
    if (!planId) {
      setOrder(null);
      setError("Could not resolve this work plan.");
      return;
    }
    void loadOrder(planId);
  }, [open, item, loadOrder]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/system-settings/work-plan-approvals", {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json().catch(() => ({}))) as {
          absentNextEligibleTeamIds?: string[] | null;
        };
        if (cancelled || data.absentNextEligibleTeamIds === undefined) return;
        if (data.absentNextEligibleTeamIds === null) {
          setAbsentNextEligibleTeamIds(null);
          return;
        }
        if (Array.isArray(data.absentNextEligibleTeamIds)) {
          setAbsentNextEligibleTeamIds([
            ...new Set(
              data.absentNextEligibleTeamIds
                .map((id) => (typeof id === "string" ? id.trim() : ""))
                .filter(Boolean),
            ),
          ]);
        }
      } catch {
        /* keep default (all Parties) */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!item) return null;

  const levels = order?.approvalLevels ?? [];
  const hierarchical = hasHierarchicalApprovals(levels);
  const approvalsDone = hierarchical
    ? isApprovalHierarchySatisfied(levels)
    : Boolean(order && order.status !== TRAVEL_ORDER_STATUS.SUBMITTED);
  const meta =
    order && isWorkPlanOrder(order)
      ? parseWorkPlanMeta(order.workPlanMeta)
      : null;
  const tripTicket = meta ? isWorkPlanTripTicketLayout(meta) : false;
  const displayTitle =
    (meta ? deriveWorkPlanOrderRequest(meta).trim() : "") || item.title;
  const subtitle =
    item.subtitle?.trim() &&
    item.subtitle.trim().localeCompare(displayTitle, undefined, {
      sensitivity: "accent",
    }) !== 0
      ? item.subtitle.trim()
      : null;
  const canApproveHere = Boolean(viewer?.canApprove);
  const canConfirmHere = Boolean(viewer?.canConfirm);
  const actionableLevel = viewer?.actionableLevel ?? null;
  const allowAbsentNext =
    Boolean(order && isWorkPlanOrder(order)) &&
    workPlanPartyAllowsAbsentNext(
      order?.workPlanMeta?.requestingPartySectionId,
      absentNextEligibleTeamIds,
    );

  async function patchOrder(body: Record<string, unknown>) {
    if (!order) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch(
        `/api/kpi-maintenance/${encodeURIComponent(order.kpiMaintenanceId)}/travel-orders/${encodeURIComponent(order.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const payload = (await res.json().catch(() => ({}))) as {
        travelOrder?: TravelOrderDto;
        error?: string;
      };
      if (!res.ok || !payload.travelOrder) {
        throw new Error(payload.error ?? "Could not update this work plan.");
      }
      setOrder(payload.travelOrder);
      const refreshed = await loadOrder(payload.travelOrder.id);
      onActed?.();
      const closedStatuses = new Set<string>([
        TRAVEL_ORDER_STATUS.REJECTED,
        TRAVEL_ORDER_STATUS.CONFIRMED,
        TRAVEL_ORDER_STATUS.CANCELLED,
      ]);
      const status = refreshed?.travelOrder.status ?? payload.travelOrder.status;
      const stillCanAct =
        refreshed?.viewer.canApprove === true ||
        refreshed?.viewer.canConfirm === true;
      if (closedStatuses.has(status) || !stillCanAct) {
        onOpenChange(false);
      }
    } catch (err: unknown) {
      setActionError(
        err instanceof Error ? err.message : "Could not update this work plan.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function onApprove(
    remarks?: string,
    options?: ApprovalApproveOptions,
  ) {
    await patchOrder({
      action: "approve-level",
      remarks,
      ...(options?.absentNext === true ? { absentNext: true } : {}),
    });
  }

  async function onReject(remarks: string) {
    await patchOrder({
      action: "reject",
      rejectionReason: remarks,
    });
  }

  async function onConfirm() {
    await patchOrder({ status: TRAVEL_ORDER_STATUS.CONFIRMED });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <DialogHeader className="min-w-0 space-y-1.5">
          <DialogTitle
            className="min-w-0 truncate whitespace-nowrap pr-8 text-left text-base font-bold leading-snug text-zinc-900 dark:text-zinc-50"
            title={displayTitle}
          >
            {displayTitle}
          </DialogTitle>
          <DialogDescription className="text-left text-sm text-zinc-600 dark:text-zinc-400">
            {canApproveHere || canConfirmHere
              ? "Review the approval path and act here, or open the full item."
              : "Approval preview — open the item for full details."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap gap-1.5">
            {item.status ? (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                {item.status}
              </span>
            ) : null}
            {item.kind === "travel_order" && order ? (
              <span className="rounded-full border border-orange-300/60 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-orange-700 dark:border-orange-500/40 dark:text-orange-300">
                {tripTicket ? "Trip ticket" : "Work plan"}
              </span>
            ) : null}
            {item.kind === "travel_order" && order ? (
              <span className="rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                {workPlanReferenceId(order)}
              </span>
            ) : null}
          </div>

          {subtitle ? (
            <p className="text-zinc-600 dark:text-zinc-400">{subtitle}</p>
          ) : null}

          {item.at ? (
            <p className="text-xs text-zinc-500">
              <time dateTime={item.at} suppressHydrationWarning>
                {new Date(item.at).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </time>
            </p>
          ) : null}

          {item.kind === "approval" ? (
            <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2.5 dark:border-zinc-700 dark:bg-zinc-900/50">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-500">
                Account request
              </p>
              <p className="mt-1 text-zinc-800 dark:text-zinc-200">
                Review this request in Workforce admin.
              </p>
            </div>
          ) : null}

          {item.kind === "travel_order" ? (
            <div className="space-y-2">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-orange-700 dark:text-orange-300">
                Approvals
              </p>
              {loading ? (
                <p className="flex items-center gap-2 text-xs text-zinc-500">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  Loading approval seats…
                </p>
              ) : error ? (
                <p className="text-xs text-rose-700 dark:text-rose-300">{error}</p>
              ) : hierarchical ? (
                <ol className="space-y-2">
                  {levels.map((lvl) => {
                    const done = Boolean(lvl.approvedAt);
                    const name = lvl.agent?.name?.trim() || "Unassigned";
                    const isActionable =
                      canApproveHere && actionableLevel === lvl.level;
                    return (
                      <li
                        key={`${lvl.level}-${lvl.agentId ?? "x"}`}
                        className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900/50"
                      >
                        <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-zinc-500">
                          {travelOrderApprovedByLabel(
                            false,
                            lvl.level,
                            levels.length,
                          )}
                        </p>
                        <p className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100">
                          {name}
                        </p>
                        <p
                          className={cn(
                            "mt-0.5 text-[11px]",
                            done
                              ? "text-emerald-700 dark:text-emerald-300"
                              : isActionable
                                ? "text-orange-700 dark:text-orange-300"
                                : "text-amber-800 dark:text-amber-300",
                          )}
                        >
                          {done
                            ? `Approved${lvl.approvedAt ? ` · ${new Date(lvl.approvedAt).toLocaleString()}` : ""}`
                            : isActionable
                              ? "Pending — your turn"
                              : "Pending"}
                        </p>
                        {lvl.absentNext ? (
                          <p className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">
                            {lvl.taggedByRequestor
                              ? "First approver marked not present by requestor"
                              : "Next marked not present"}
                            {lvl.skippedAgent?.name
                              ? ` (${lvl.skippedAgent.name})`
                              : ""}
                            {lvl.routedToAgent?.name
                              ? ` → ${lvl.routedToAgent.name}`
                              : " · skipped"}
                          </p>
                        ) : null}
                        {lvl.remarks?.trim() ? (
                          <p className="mt-1 text-[11px] text-zinc-600 dark:text-zinc-400">
                            Remarks: {lvl.remarks.trim()}
                          </p>
                        ) : null}
                        {isActionable ? (
                          <ApprovalDecisionControls
                            className="mt-3"
                            compact
                            busy={busy}
                            approveLabel="Approve"
                            rejectLabel="Reject"
                            remarksPlaceholder="Optional for approve — required if you reject"
                            showAbsentNext={
                              allowAbsentNext &&
                              canTagAbsentNextOnLevel(lvl.level, levels.length)
                            }
                            onApprove={(remarks, options) =>
                              void onApprove(remarks, options)
                            }
                            onReject={(remarks) => void onReject(remarks)}
                          />
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
              ) : order ? (
                <div className="space-y-2 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900/50">
                  <p className="font-medium text-zinc-900 dark:text-zinc-100">
                    {order.approvedByAgents?.map((a) => a.name).filter(Boolean).join(", ") ||
                      order.approvedByAgent?.name ||
                      "Designated approver"}
                  </p>
                  <p className="mt-0.5 text-[11px] text-amber-800 dark:text-amber-300">
                    {approvalsDone ? "Approved" : "Awaiting approval"}
                  </p>
                  {canApproveHere ? (
                    <ApprovalDecisionControls
                      className="mt-2"
                      compact
                      busy={busy}
                      approveLabel="Approve"
                      rejectLabel="Reject"
                      remarksPlaceholder="Optional for approve — required if you reject"
                      onApprove={(remarks) => void onApprove(remarks)}
                      onReject={(remarks) => void onReject(remarks)}
                    />
                  ) : null}
                </div>
              ) : null}

              {order?.confirmationByAgent ? (
                <div className="space-y-2 rounded-lg border border-orange-300/40 bg-orange-500/[0.06] px-3 py-2 dark:border-orange-500/25">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-orange-700 dark:text-orange-300">
                    To be confirmed by
                  </p>
                  <p className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100">
                    {order.confirmationByAgent.name}
                  </p>
                  {canConfirmHere ? (
                    <ApprovalDecisionControls
                      className="mt-2"
                      compact
                      busy={busy}
                      approveLabel="Confirm"
                      rejectLabel="Reject"
                      remarksPlaceholder="Optional for confirm — required if you reject"
                      onApprove={() => void onConfirm()}
                      onReject={(remarks) => void onReject(remarks)}
                    />
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {actionError ? (
            <p className="text-sm text-rose-700 dark:text-rose-300">{actionError}</p>
          ) : null}
        </div>

        <DialogFooter className="gap-2 sm:justify-end">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>
          <Link
            href={item.href}
            onClick={() => onOpenChange(false)}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-md bg-black px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-orange-600 dark:bg-zinc-950 dark:hover:bg-orange-600"
          >
            Open item
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
