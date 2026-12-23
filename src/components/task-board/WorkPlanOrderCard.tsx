"use client";

import { Button } from "@/components/ui/button";
import {
  canApproveTravelOrderNow,
  canCancelTravelOrderNow,
  canConfirmTravelOrderNow,
  getOperatorActionableApprovalLevel,
  hasHierarchicalApprovals,
  isApprovalHierarchySatisfied,
  isTravelOrderDesignatedConfirmer,
  TRAVEL_ORDER_STATUS,
  travelOrderConfirmBlockReason,
  travelOrderVehicleLabel,
  type TravelOrderDto,
} from "@/modules/work-plans/travel-order";
import { travelOrderApprovalGridClass } from "@/components/task-board/TravelOrderPageNav";
import {
  ApprovalDecisionControls,
  ApprovalStepper,
  type ApprovalApproveOptions,
} from "@/components/ui/approval-stepper";
import { travelOrderApprovalUiSteps } from "@/modules/work-plans/travel-order-ui";
import { cn } from "@/lib/cn";
import {
  displayWorkPlanImplementationPeriod,
  formatWorkPlanAmount,
  isWorkPlanOrder,
  isWorkPlanTripTicketLayout,
  workPlanReferenceId,
  workPlanVenueLabels,
  type WorkPlanMeta,
} from "@/modules/work-plans/work-plan";
import { canTagAbsentNextOnLevel } from "@/modules/work-plans/work-plan-absent-next-core";
import { WorkPlanPrintButton } from "@/components/task-board/WorkPlanPrintButton";

type WorkPlanOrderCardProps = {
  order: TravelOrderDto;
  operatorAgentId?: string | null;
  canAssignWork?: boolean;
  gatePassOnly?: boolean;
  /** `full` = document + approvals; page-nav can show one pane at a time. */
  view?: "full" | "details" | "approvals";
  busyKey: string | null;
  /** Superadmin allow-list: Party may use absent-next on levels 1–2. */
  allowAbsentNext?: boolean;
  onApprove: (
    order: TravelOrderDto,
    remarks?: string,
    options?: ApprovalApproveOptions,
  ) => void;
  onConfirm: (order: TravelOrderDto) => void;
  onDecline: (
    order: TravelOrderDto,
    reason: string,
    asConfirmer?: boolean,
  ) => void;
  onCancel: (order: TravelOrderDto) => void;
};

function Field({
  label,
  value,
}: {
  label: string;
  value: string | null | undefined;
}) {
  const text = (value ?? "").trim() || "—";
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-zinc-500">
        {label}
      </p>
      <p className="mt-0.5 whitespace-pre-wrap text-sm text-zinc-900 dark:text-zinc-100">
        {text}
      </p>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2 rounded-xl border border-zinc-200 bg-white/80 p-3 dark:border-zinc-700 dark:bg-zinc-950/40">
      <h4 className="text-[11px] font-bold uppercase tracking-[0.14em] text-orange-700 dark:text-orange-300">
        {title}
      </h4>
      {children}
    </section>
  );
}

export function WorkPlanOrderCard({
  order,
  operatorAgentId = null,
  canAssignWork = false,
  gatePassOnly = false,
  view = "full",
  busyKey,
  allowAbsentNext = false,
  onApprove,
  onConfirm,
  onDecline,
  onCancel,
}: WorkPlanOrderCardProps) {
  if (!isWorkPlanOrder(order) || !order.workPlanMeta) return null;
  const meta: WorkPlanMeta = order.workPlanMeta;
  const tripTicketLayout = isWorkPlanTripTicketLayout(meta);
  const showDetails = view !== "approvals";
  const showApprovals = view !== "details";
  const levels = order.approvalLevels ?? [];
  const hierarchical = hasHierarchicalApprovals(levels);
  const actionable = hierarchical
    ? getOperatorActionableApprovalLevel(levels, operatorAgentId, {
        canAssignWork,
      })
    : null;
  const approvedCount = levels.filter((l) => Boolean(l.approvedAt)).length;
  const personnelCount = meta.personnel.filter((p) => p.name.trim()).length;
  const canApprove =
    !gatePassOnly &&
    canApproveTravelOrderNow(
      operatorAgentId,
      { ...order, approvalLevels: levels },
      { canAssignWork },
    );
  const canConfirm =
    !gatePassOnly &&
    canConfirmTravelOrderNow(operatorAgentId, order, { canAssignWork });
  const isConfirmer =
    !gatePassOnly && isTravelOrderDesignatedConfirmer(operatorAgentId, order);
  const confirmBlockReason = travelOrderConfirmBlockReason(order);
  const confirmReady = confirmBlockReason === null;
  const canCancel =
    !gatePassOnly && canCancelTravelOrderNow(operatorAgentId, order);
  const rejected = order.status === TRAVEL_ORDER_STATUS.REJECTED;
  const cancelled = order.status === TRAVEL_ORDER_STATUS.CANCELLED;
  const confirmed = order.status === TRAVEL_ORDER_STATUS.CONFIRMED;
  const approved = order.status === TRAVEL_ORDER_STATUS.APPROVED || confirmed;
  const busy =
    busyKey === `approve-${order.id}` ||
    busyKey === `reject-${order.id}` ||
    busyKey === `cancel-${order.id}` ||
    busyKey === `confirm-${order.id}`;

  return (
    <article className="space-y-3 rounded-xl border border-orange-400/40 bg-white/90 p-3 dark:border-orange-500/30 dark:bg-zinc-950/60">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-bold uppercase tracking-[0.14em] text-orange-800 dark:text-orange-200">
            <span>
              {tripTicketLayout
                ? "Trip Ticket"
                : "Travel Order for Management Approval"}
            </span>
            <span
              className="rounded-md bg-orange-500/10 px-1.5 py-0.5 font-mono tracking-normal text-orange-900 normal-case select-all dark:bg-orange-500/15 dark:text-orange-100"
              title={tripTicketLayout ? "Trip Ticket ID" : "Work Plan ID"}
            >
              {workPlanReferenceId(order)}
            </span>
          </p>
          <p className="mt-1 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {order.orderRequest ||
              (tripTicketLayout ? "Trip Ticket" : "Travel Order")}
          </p>
          <p className="mt-0.5 text-xs text-zinc-500">
            Status: {order.status}
            {order.kpiTitle ? ` · ${order.kpiTitle}` : ""}
          </p>
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-zinc-500 dark:text-zinc-400">
            {!tripTicketLayout ? (
              <span>
                {displayWorkPlanImplementationPeriod(meta) || "Period —"}
              </span>
            ) : null}
            <span>{personnelCount} personnel</span>
            {!tripTicketLayout ? (
              <span>Budget ₱{meta.totalEstimatedBudget || "0.00"}</span>
            ) : null}
            <span>
              Approvals {approvedCount} of {Math.max(levels.length, 1)}
            </span>
            {meta.gatePassIncluded || meta.includesTravel ? (
              <span>Gate pass</span>
            ) : null}
          </p>
        </div>
        <WorkPlanPrintButton order={order} />
      </div>

      {rejected && order.rejectionReason ? (
        <p className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-700 dark:text-rose-200">
          Declined: {order.rejectionReason}
          {order.rejectedByAgent?.name || order.rejectedByAgentId
            ? ` — ${order.rejectedByAgent?.name || order.rejectedByAgentId}`
            : ""}
          {order.rejectedAtLevel != null
            ? ` at Level ${order.rejectedAtLevel}`
            : ""}
          {order.rejectedAt
            ? ` on ${new Date(order.rejectedAt).toLocaleString()}`
            : ""}
        </p>
      ) : null}

      {showDetails ? (
        <>
          {tripTicketLayout ? (
            <>
              <Section title="Purpose">
                <Field
                  label="Purpose / Objective"
                  value={meta.purposeObjective}
                />
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field
                    label="Requesting Party"
                    value={meta.requestingParty}
                  />
                  <Field
                    label="Person-in-Charge"
                    value={
                      meta.personInChargeName || meta.personInChargeAgentId
                    }
                  />
                </div>
              </Section>
              <Section title="Locations">
                {(order.locations?.length ?? 0) === 0 ? (
                  <ul className="space-y-1 text-sm text-zinc-900 dark:text-zinc-100">
                    {(meta.venues?.length ? meta.venues : [])
                      .filter((v) => v.label.trim())
                      .map((v, i) => (
                        <li key={`tt-loc-${i}`}>{v.label.trim()}</li>
                      ))}
                    {(meta.venues ?? []).filter((v) => v.label.trim())
                      .length === 0 ? (
                      <li>
                        {workPlanVenueLabels(meta).join(", ") ||
                          meta.venueLocation ||
                          "—"}
                      </li>
                    ) : null}
                  </ul>
                ) : (
                  <ul className="space-y-1 text-sm text-zinc-900 dark:text-zinc-100">
                    {order.locations!.map((loc, i) => (
                      <li key={`tt-order-loc-${loc.id || i}`}>
                        {loc.label?.trim() || `Location ${i + 1}`}
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </>
          ) : (
            <>
              <Section title="I. General Information">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field
                    label="Department / Business Unit"
                    value={meta.departmentBusinessUnit}
                  />
                  <Field
                    label="Requesting Party"
                    value={meta.requestingParty}
                  />
                  <Field
                    label="Person-in-Charge"
                    value={
                      meta.personInChargeName || meta.personInChargeAgentId
                    }
                  />
                  <Field label="Date Prepared" value={meta.datePrepared} />
                  {meta.budgetRequiredBy?.trim() ? (
                    <Field
                      label="Budget Required By"
                      value={meta.budgetRequiredBy}
                    />
                  ) : null}
                </div>
              </Section>

              <Section title="II. Travel Order Details">
                <Field
                  label="Activity"
                  value={meta.activityProposedWorkPlan}
                />
                {meta.activityDetail?.trim() ? (
                  <Field label="Detail" value={meta.activityDetail} />
                ) : null}
                <Field
                  label="Purpose / Objective"
                  value={meta.purposeObjective}
                />
                <Field
                  label="Implementation"
                  value={displayWorkPlanImplementationPeriod(meta)}
                />
                {(order.locations?.length ?? 0) === 0 ? (
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-zinc-500">
                      Locations
                    </p>
                    <ul className="mt-1 space-y-1 text-sm text-zinc-900 dark:text-zinc-100">
                      {(meta.venues?.length ? meta.venues : [])
                        .filter((v) => v.label.trim())
                        .map((v, i) => {
                          const when = [v.startAt, v.endAt]
                            .map((d) => d.trim())
                            .filter(Boolean)
                            .join(" – ");
                          return (
                            <li key={`loc-${i}`}>
                              {v.label.trim()}
                              {when ? ` · ${when}` : ""}
                            </li>
                          );
                        })}
                      {(meta.venues ?? []).filter((v) => v.label.trim())
                        .length === 0 ? (
                        <li>
                          {workPlanVenueLabels(meta).join(", ") ||
                            meta.venueLocation ||
                            "—"}
                        </li>
                      ) : null}
                    </ul>
                  </div>
                ) : null}
                {meta.expectedOutcome?.trim() ? (
                  <Field
                    label="Expected Outcome / Deliverable"
                    value={meta.expectedOutcome}
                  />
                ) : null}
              </Section>
            </>
          )}

          <Section
            title={
              tripTicketLayout ? "Personnel" : "III. Personnel Involved"
            }
          >
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-xs">
                <thead>
                  <tr className="text-zinc-500">
                    <th className="py-1 pr-2">No.</th>
                    <th className="py-1 pr-2">Name</th>
                    <th className="py-1 pr-2">Position / Department</th>
                    <th className="py-1 pr-2">Responsibility / Role</th>
                    {meta.driverPresent ? (
                      <th className="py-1">Driver</th>
                    ) : null}
                    {meta.driverPresent ? (
                      <th className="py-1">Vehicle</th>
                    ) : null}
                    {meta.driverPresent ? (
                      <th className="py-1">Plate #</th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {meta.personnel.map((row, i) => (
                    <tr
                      key={`p-${i}`}
                      className="border-t border-zinc-200 dark:border-zinc-700"
                    >
                      <td className="py-1.5 pr-2">{i + 1}</td>
                      <td className="py-1.5 pr-2">{row.name || "—"}</td>
                      <td className="py-1.5 pr-2">
                        {row.positionDepartment || "—"}
                      </td>
                      <td className="py-1.5 pr-2">
                        {row.responsibilityRole || "—"}
                      </td>
                      {meta.driverPresent ? (
                        <td className="py-1.5">{row.isDriver ? "Yes" : "—"}</td>
                      ) : null}
                      {meta.driverPresent ? (
                        <td className="py-1.5">
                          {row.isDriver
                            ? travelOrderVehicleLabel(
                                row.vehicle || meta.travel?.vehicle,
                              )
                            : "—"}
                        </td>
                      ) : null}
                      {meta.driverPresent ? (
                        <td className="py-1.5">
                          {row.isDriver
                            ? (
                                row.plateNumber ||
                                meta.travel?.plateNumber ||
                                ""
                              ).trim() || "—"
                            : "—"}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-zinc-500">
              Total Personnel: {meta.totalPersonnel}
              {meta.driverPresent
                ? ` · Driver${meta.personnel.filter((p) => p.isDriver).length === 1 ? "" : "s"}: ${
                    meta.personnel
                      .filter((p) => p.isDriver)
                      .map((p) => p.name.trim())
                      .filter(Boolean)
                      .join(", ") || "—"
                  }`
                : ""}
            </p>
          </Section>

          {!tripTicketLayout ? (
            <>
              <Section title="IV. Budget">
                <div className="overflow-x-auto">
                  <table className="min-w-full text-left text-xs">
                    <thead>
                      <tr className="text-zinc-500">
                        <th className="py-1 pr-2">Particulars / Expense</th>
                        <th className="py-1 pr-2">Basis / Quantity</th>
                        <th className="py-1">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {meta.budgetLines.map((line, i) => (
                        <tr
                          key={`b-${i}`}
                          className="border-t border-zinc-200 dark:border-zinc-700"
                        >
                          <td className="py-1.5 pr-2">
                            {line.particulars || "—"}
                          </td>
                          <td className="py-1.5 pr-2">
                            {line.basisQuantity || "—"}
                          </td>
                          <td className="py-1.5">₱{line.amount || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-sm font-semibold">
                  TOTAL ESTIMATED BUDGET: ₱
                  {meta.totalEstimatedBudget ||
                    formatWorkPlanAmount(0) ||
                    "0.00"}
                </p>
              </Section>

              <Section title="V. Justification">
                <Field label="Justification" value={meta.justification} />
              </Section>

              <Section title="VI. Expected Results / Key Deliverables">
                <div className="overflow-x-auto">
                  <table className="min-w-full text-left text-xs">
                    <thead>
                      <tr className="text-zinc-500">
                        <th className="py-1 pr-2">No.</th>
                        <th className="py-1 pr-2">
                          Expected Result / Deliverable
                        </th>
                        <th className="py-1">Target Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {meta.expectedResults.map((row, i) => (
                        <tr
                          key={`r-${i}`}
                          className="border-t border-zinc-200 dark:border-zinc-700"
                        >
                          <td className="py-1.5 pr-2">{i + 1}</td>
                          <td className="py-1.5 pr-2">
                            {row.deliverable || "—"}
                          </td>
                          <td className="py-1.5">{row.targetDate || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Section>
            </>
          ) : null}

          {meta.gatePassIncluded || meta.includesTravel ? (
            <Section title="Travel details">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="Locations"
                  value={
                    (meta.travel?.locations ?? [])
                      .map((l) => l.label)
                      .filter(Boolean)
                      .join("; ") ||
                    order.locations?.map((l) => l.label).join("; ")
                  }
                />
                <Field
                  label="Vehicle"
                  value={order.vehicle || meta.travel?.vehicle || "—"}
                />
                <Field
                  label="Plate #"
                  value={
                    meta.travel?.plateNumber?.trim() ||
                    meta.personnel
                      .find((p) => p.isDriver)
                      ?.plateNumber?.trim() ||
                    "—"
                  }
                />
                {meta.travel?.driverPresent || order.driverPresent ? (
                  <Field
                    label="Driver"
                    value={
                      order.driverAgent?.name ||
                      meta.travel?.driverAgentId ||
                      "—"
                    }
                  />
                ) : null}
                {meta.travel?.estDepartureAt || order.estDepartureAt ? (
                  <Field
                    label="Est. departure"
                    value={
                      meta.travel?.estDepartureAt ||
                      (order.estDepartureAt
                        ? new Date(order.estDepartureAt).toLocaleString()
                        : null)
                    }
                  />
                ) : null}
                {meta.travel?.estArrivalAt || order.estArrivalAt ? (
                  <Field
                    label="Est. arrival"
                    value={
                      meta.travel?.estArrivalAt ||
                      (order.estArrivalAt
                        ? new Date(order.estArrivalAt).toLocaleString()
                        : null)
                    }
                  />
                ) : null}
              </div>
            </Section>
          ) : null}
        </>
      ) : null}

      {showApprovals ? (
        <>
          <Section
            title={
              tripTicketLayout ? "Approvals" : "VII. Management Approval"
            }
          >
            <div
              className={cn(
                travelOrderApprovalGridClass(Math.max(levels.length, 1)),
                "rounded-lg border border-zinc-200 bg-zinc-50/60 p-2.5 dark:border-zinc-700 dark:bg-zinc-900/30",
              )}
            >
              {levels.map((lvl, index) => {
                const done = Boolean(lvl.approvedAt);
                const isCurrent = actionable?.level === lvl.level;
                const isRejectedSeat =
                  rejected && order.rejectedAtLevel === lvl.level;
                return (
                  <div
                    key={`lvl-${lvl.level}`}
                    className="min-w-0 self-stretch rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950/50"
                  >
                    {index > 0 ? (
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-400 sm:hidden">
                        then →
                      </p>
                    ) : null}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                        {lvl.agent?.name || lvl.agentId || "Unassigned"}
                      </span>
                      <span
                        className={
                          done
                            ? "text-xs font-semibold text-emerald-700 dark:text-emerald-300"
                            : isRejectedSeat
                              ? "text-xs font-semibold text-rose-700 dark:text-rose-300"
                              : isCurrent
                                ? "text-xs font-semibold text-orange-700 dark:text-orange-300"
                                : "text-xs text-zinc-500"
                        }
                      >
                        {done
                          ? "Approved"
                          : isRejectedSeat
                            ? "Declined"
                            : isCurrent
                              ? "Awaiting action"
                              : "Pending"}
                      </span>
                    </div>
                    {lvl.approvedAt ? (
                      <p className="mt-0.5 text-xs text-zinc-500">
                        {new Date(lvl.approvedAt).toLocaleString()}
                      </p>
                    ) : null}
                    {lvl.remarks?.trim() ? (
                      <p className="mt-2 whitespace-pre-wrap rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1.5 text-xs text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                        <span className="font-semibold">Remarks: </span>
                        {lvl.remarks.trim()}
                      </p>
                    ) : null}
                    {lvl.absentNext ? (
                      <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">
                        Next approver marked not present
                        {lvl.skippedAgent?.name
                          ? ` (${lvl.skippedAgent.name})`
                          : ""}
                        {lvl.routedToAgent?.name
                          ? ` → routed to ${lvl.routedToAgent.name}`
                          : " · skipped; approvals stop here"}
                        {lvl.absentRemarks?.trim()
                          ? ` · ${lvl.absentRemarks.trim()}`
                          : ""}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {approved &&
            isApprovalHierarchySatisfied(levels) &&
            !order.confirmationByAgentId ? (
              <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                Fully approved.
              </p>
            ) : null}
            {!gatePassOnly &&
            !rejected &&
            !cancelled &&
            !confirmed &&
            canApprove ? (
              <ApprovalStepper
                className="mt-1"
                steps={travelOrderApprovalUiSteps({
                  levels,
                  actionableLevel: actionable?.level ?? null,
                })}
                canAct
                busy={busy}
                compact
                approveLabel="Approve"
                rejectLabel="Reject"
                requireRemarksOnReject
                showAbsentNext={
                  allowAbsentNext &&
                  Boolean(actionable) &&
                  canTagAbsentNextOnLevel(actionable!.level, levels.length)
                }
                onApprove={(remarks, options) =>
                  onApprove(order, remarks, options)
                }
                onReject={(remarks) =>
                  onDecline(order, (remarks ?? "").trim(), false)
                }
              />
            ) : null}
          </Section>

          <Section title="To be Confirmed by">
            <div className="space-y-2 rounded-lg border border-orange-400/30 bg-orange-500/[0.05] px-2.5 py-2 dark:border-orange-500/25">
              <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {order.confirmationByAgent?.name ||
                  order.confirmationByAgentId ||
                  "Unassigned"}
              </p>
              {confirmed ? (
                <p className="mt-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  Confirmed
                </p>
              ) : rejected ? (
                <p className="mt-0.5 text-xs text-rose-700 dark:text-rose-300">
                  Declined — confirmation closed
                </p>
              ) : cancelled ? (
                <p className="mt-0.5 text-xs text-zinc-500">
                  Cancelled — confirmation closed
                </p>
              ) : approved && order.confirmationByAgentId ? (
                <p className="mt-0.5 text-xs text-orange-700 dark:text-orange-300">
                  {isConfirmer
                    ? confirmReady
                      ? "Awaiting your confirmation"
                      : (confirmBlockReason ?? "Waiting for confirmation")
                    : "Waiting for confirmation"}
                </p>
              ) : (
                <p className="mt-0.5 text-xs text-zinc-500">
                  After approvals, locations, and Gate Pass (when travel is
                  included)
                </p>
              )}
              {!gatePassOnly &&
              !rejected &&
              !cancelled &&
              !confirmed &&
              isConfirmer ? (
                <ApprovalDecisionControls
                  compact
                  busy={busy}
                  approveLabel="Confirm"
                  rejectLabel="Reject"
                  approveDisabled={!canConfirm || !confirmReady}
                  remarksPlaceholder="Optional for confirm — required if you reject"
                  onApprove={() => onConfirm(order)}
                  onReject={(remarks) => onDecline(order, remarks, true)}
                />
              ) : null}
              {!gatePassOnly &&
              isConfirmer &&
              !confirmReady &&
              !rejected &&
              !cancelled &&
              !confirmed ? (
                <p className="text-[11px] text-zinc-500">
                  {confirmBlockReason ??
                    "Complete the Gate Pass (IN/OUT) and every location visit before confirming."}
                </p>
              ) : null}
            </div>
          </Section>

          {!gatePassOnly &&
          !rejected &&
          !cancelled &&
          !confirmed &&
          canCancel ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => onCancel(order)}
            >
              Cancel travel order
            </Button>
          ) : null}
        </>
      ) : null}
    </article>
  );
}
