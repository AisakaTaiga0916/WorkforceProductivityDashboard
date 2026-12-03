"use client";

import { useEffect, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { AmountCalculatorButton } from "@/components/task-board/AmountCalculatorModal";
import { WorkPlanGeneralSection } from "@/components/task-board/WorkPlanGeneralSection";
import { WorkPlanPeopleSection } from "@/components/task-board/WorkPlanPeopleSection";
import { DatePickerField } from "@/components/ui/DatePickerField";
import { Input, Textarea } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import {
  WORK_PLAN_BUDGET_TEMPLATES,
  emptyBudgetLine,
  emptyExpectedResult,
  emptyVenue,
  formatWorkPlanAmount,
  formatWorkPlanImplementationPeriod,
  joinWorkPlanVenues,
  sumWorkPlanBudgetLines,
  type WorkPlanBudgetLine,
  type WorkPlanMeta,
  type WorkPlanRequestorDefaults,
  type WorkPlanSectionId,
  type WorkPlanVenue,
} from "@/modules/work-plans/work-plan";

type AgentOpt = {
  id: string;
  name: string;
  email?: string | null;
  /** Org-chart designated department (e.g. IT TEAM). */
  subtitle?: string | null;
};

type TeamOpt = { id: string; name: string };

function designatedDepartment(agent: AgentOpt | null | undefined): string {
  return (agent?.subtitle ?? "").trim();
}

type WorkPlanFormFieldsProps = {
  meta: WorkPlanMeta;
  onChange: (next: WorkPlanMeta) => void;
  /** Company roster for personnel / PIC pickers. */
  agents?: AgentOpt[];
  disabled?: boolean;
  /** Budget company scope for position-based default rates. */
  companyTeamId?: string | null;
  /** Current user / requestor for “Only me” people mode. */
  requestor?: AgentOpt | null;
  /** Org-chart / shell defaults to seed company + section selects. */
  requestorDefaults?: WorkPlanRequestorDefaults | null;
  /** Wizard step: only this I–VI section is shown. */
  sectionId: Extract<
    WorkPlanSectionId,
    "general" | "details" | "people" | "budget" | "justification" | "results"
  >;
};

export function WorkPlanFormFields({
  meta,
  onChange,
  agents = [],
  disabled = false,
  companyTeamId = null,
  requestor = null,
  requestorDefaults = null,
  sectionId,
}: WorkPlanFormFieldsProps) {
  function patch(partial: Partial<WorkPlanMeta>) {
    onChange({ ...meta, ...partial });
  }

  useEffect(() => {
    if (sectionId !== "people" || agents.length === 0) return;
    let changed = false;
    const personnel = meta.personnel.map((row) => {
      if (row.positionDepartment.trim() || !row.name.trim()) return row;
      const agent =
        agents.find((a) => a.id === (row.agentId ?? "").trim()) ||
        agents.find(
          (a) => a.name.trim().toLowerCase() === row.name.trim().toLowerCase(),
        );
      const dept = designatedDepartment(agent);
      if (!dept) return row;
      changed = true;
      return {
        ...row,
        agentId: row.agentId || agent?.id || null,
        positionDepartment: dept,
      };
    });
    if (changed) onChange({ ...meta, personnel });
  }, [agents, sectionId, meta, onChange]);

  const [budgetFromPositionBusy, setBudgetFromPositionBusy] = useState(false);
  const [budgetFromPositionHint, setBudgetFromPositionHint] = useState<string | null>(null);

  const budgetSkipped = meta.budgetNotRequired === true;
  const budgetTotal = budgetSkipped ? 0 : sumWorkPlanBudgetLines(meta.budgetLines);

  async function applyBudgetFromPosition() {
    if (meta.budgetNotRequired) return;
    const agentId = (meta.personInChargeAgentId ?? "").trim();
    if (!agentId) {
      setBudgetFromPositionHint("Select a Person-in-Charge first, then apply position defaults.");
      return;
    }
    setBudgetFromPositionBusy(true);
    setBudgetFromPositionHint(null);
    try {
      const params = new URLSearchParams({ agentId });
      const companyId =
        (meta.departmentCompanyTeamId ?? "").trim() || (companyTeamId ?? "").trim();
      if (companyId) params.set("companyTeamId", companyId);
      const res = await fetch(
        `/api/travel-orders/work-plan-budget-from-position?${params.toString()}`,
        { cache: "no-store" },
      );
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        budgetLines?: WorkPlanBudgetLine[];
        totalEstimatedBudget?: string;
        position?: { code?: string; name?: string } | null;
        templateLabel?: string | null;
      };
      if (!res.ok) {
        setBudgetFromPositionHint(body.error ?? "Could not load position budget defaults.");
        return;
      }
      const nextLines = Array.isArray(body.budgetLines) ? body.budgetLines : [];
      if (nextLines.length === 0) {
        setBudgetFromPositionHint("No budget defaults found for this position.");
        return;
      }
      patch({
        budgetLines: nextLines,
        totalEstimatedBudget:
          body.totalEstimatedBudget ??
          formatWorkPlanAmount(sumWorkPlanBudgetLines(nextLines)),
      });
      const positionLabel = body.position?.name || body.position?.code || "position";
      const template = body.templateLabel?.trim();
      setBudgetFromPositionHint(
        template
          ? `Applied ${template} defaults for ${positionLabel}. Edit or clear lines as needed.`
          : `Applied defaults for ${positionLabel}. Edit or clear lines as needed.`,
      );
    } catch {
      setBudgetFromPositionHint("Could not load position budget defaults.");
    } finally {
      setBudgetFromPositionBusy(false);
    }
  }

  if (sectionId === "general") {
    return (
      <WorkPlanGeneralSection
        meta={meta}
        agents={agents}
        disabled={disabled}
        requestorDefaults={requestorDefaults}
        onChange={onChange}
      />
    );
  }

  if (sectionId === "details") {
    const venues = meta.venues?.length ? meta.venues : [emptyVenue()];

    function patchImplementationDate(date: string) {
      const day = date.trim();
      patch({
        implementationStartAt: day,
        implementationEndAt: day,
        implementationPeriod: formatWorkPlanImplementationPeriod(day, day),
      });
    }

    function patchVenues(next: WorkPlanVenue[]) {
      patch({ venues: next, venueLocation: joinWorkPlanVenues(next) });
    }

    return (
      <div className="space-y-4">
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            Activity <span className="text-rose-600">*</span>
          </span>
          <Input
            value={meta.activityProposedWorkPlan}
            disabled={disabled}
            placeholder="Short title"
            maxLength={200}
            onChange={(e) => patch({ activityProposedWorkPlan: e.target.value })}
          />
        </label>

        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            Detail <span className="font-normal text-zinc-500">(optional)</span>
          </span>
          <Textarea
            rows={3}
            value={meta.activityDetail ?? ""}
            disabled={disabled}
            placeholder="Optional longer description of the activity"
            onChange={(e) => patch({ activityDetail: e.target.value })}
          />
        </label>

        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            Purpose / Objective <span className="text-rose-600">*</span>
          </span>
          <Textarea
            rows={3}
            value={meta.purposeObjective}
            disabled={disabled}
            placeholder="Why this trip / work is needed"
            onChange={(e) => patch({ purposeObjective: e.target.value })}
          />
        </label>

        <label className="block max-w-xs space-y-1.5">
          <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            Implementation <span className="text-rose-600">*</span>
          </span>
          <DatePickerField
            value={meta.implementationStartAt || meta.implementationEndAt}
            disabled={disabled}
            onChange={(e) => patchImplementationDate(e.target.value)}
          />
        </label>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Locations <span className="text-rose-600">*</span>
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || venues.length >= 10}
              onClick={() => {
                patchVenues([...venues, emptyVenue()]);
              }}
            >
              <Plus className="mr-1 h-3.5 w-3.5" />
              Add location
            </Button>
          </div>
          <div className="space-y-2">
            {venues.map((venue, index) => (
              <div
                key={`venue-${index}`}
                className="flex items-end gap-2 rounded-xl border border-zinc-200 p-2.5 dark:border-zinc-700"
              >
                <label className="min-w-0 flex-1 space-y-1">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-zinc-500">
                    Location {index + 1}
                  </span>
                  <Input
                    placeholder={`Location ${index + 1}`}
                    value={venue.label}
                    disabled={disabled}
                    onChange={(e) => {
                      patchVenues(
                        venues.map((row, i) =>
                          i === index
                            ? emptyVenue({ label: e.target.value })
                            : row,
                        ),
                      );
                    }}
                  />
                </label>
                <button
                  type="button"
                  disabled={disabled || venues.length <= 1}
                  className="mb-0.5 shrink-0 rounded-md p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-rose-950/40"
                  title="Remove location"
                  onClick={() => {
                    const next = venues.filter((_, i) => i !== index);
                    patchVenues(next.length > 0 ? next : [emptyVenue()]);
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (sectionId === "people") {
    return (
      <WorkPlanPeopleSection
        meta={meta}
        agents={agents}
        requestor={requestor}
        disabled={disabled}
        onChange={onChange}
      />
    );
  }

  if (sectionId === "budget") {
    const linesDisabled = disabled || budgetSkipped;
    return (
      <div className="space-y-3">
        <label className="inline-flex items-start gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-sm text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={budgetSkipped}
            disabled={disabled}
            onChange={(e) => {
              const checked = e.target.checked;
              if (checked) {
                patch({
                  budgetNotRequired: true,
                  budgetLines: [emptyBudgetLine()],
                  totalEstimatedBudget: formatWorkPlanAmount(0),
                });
                setBudgetFromPositionHint(null);
                return;
              }
              patch({ budgetNotRequired: false });
            }}
          />
          <span>
            <span className="font-semibold">No budget required for this work plan</span>
            <span className="mt-0.5 block text-xs text-zinc-500 dark:text-zinc-400">
              Skip budget lines and continue with ₱0. Does not create a Request for Payment.
            </span>
          </span>
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={linesDisabled || budgetFromPositionBusy}
            onClick={() => void applyBudgetFromPosition()}
            title="Fill budget lines from Person-in-Charge position defaults (editable afterward)"
          >
            {budgetFromPositionBusy ? (
              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : null}
            Apply from position
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={linesDisabled || meta.budgetLines.length >= 30}
            onClick={() => patch({ budgetLines: [...meta.budgetLines, emptyBudgetLine()] })}
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            Add line
          </Button>
        </div>
        {budgetFromPositionHint ? (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">{budgetFromPositionHint}</p>
        ) : (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {budgetSkipped
              ? "Budget skipped — total is ₱0. Uncheck above to enter lines."
              : "Position defaults use the Person-in-Charge assignment when available. Lines stay editable; totals recalculate automatically. This does not create a Request for Payment."}
          </p>
        )}
        <div className="flex flex-wrap gap-1.5">
          {WORK_PLAN_BUDGET_TEMPLATES.map((template) => (
            <button
              key={template}
              type="button"
              disabled={linesDisabled || meta.budgetLines.length >= 30}
              className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] font-semibold text-zinc-700 hover:border-orange-300 hover:bg-orange-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-orange-700 dark:hover:bg-orange-950/40"
              onClick={() => {
                if (meta.budgetLines.length >= 30) return;
                patch({
                  budgetLines: [...meta.budgetLines, emptyBudgetLine({ particulars: template })],
                });
              }}
            >
              {template}
            </button>
          ))}
        </div>
        {meta.budgetLines.map((line, index) => (
          <div
            key={`budget-${index}`}
            className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-700"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-500">Line {index + 1}</span>
              {meta.budgetLines.length > 1 ? (
                <button
                  type="button"
                  disabled={linesDisabled}
                  className="text-zinc-400 hover:text-red-600 disabled:opacity-40"
                  onClick={() =>
                    patch({ budgetLines: meta.budgetLines.filter((_, i) => i !== index) })
                  }
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              ) : null}
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <Input
                placeholder="Particulars / Expense"
                value={line.particulars}
                disabled={linesDisabled}
                onChange={(e) => {
                  const budgetLines = meta.budgetLines.map((l, i) =>
                    i === index ? { ...l, particulars: e.target.value } : l,
                  );
                  patch({ budgetLines });
                }}
              />
              <Input
                placeholder="Basis / Quantity"
                value={line.basisQuantity}
                disabled={linesDisabled}
                onChange={(e) => {
                  const budgetLines = meta.budgetLines.map((l, i) =>
                    i === index ? { ...l, basisQuantity: e.target.value } : l,
                  );
                  patch({ budgetLines });
                }}
              />
              <div className="flex items-center gap-1.5">
                <Input
                  placeholder="Amount (₱)"
                  value={line.amount}
                  disabled={linesDisabled}
                  className="min-w-0 flex-1"
                  onChange={(e) => {
                    const budgetLines = meta.budgetLines.map((l, i) =>
                      i === index ? { ...l, amount: e.target.value } : l,
                    );
                    patch({
                      budgetLines,
                      totalEstimatedBudget: formatWorkPlanAmount(
                        sumWorkPlanBudgetLines(budgetLines),
                      ),
                    });
                  }}
                />
                <AmountCalculatorButton
                  disabled={linesDisabled}
                  value={line.amount}
                  onApply={(amount) => {
                    const budgetLines = meta.budgetLines.map((l, i) =>
                      i === index ? { ...l, amount } : l,
                    );
                    patch({
                      budgetLines,
                      totalEstimatedBudget: formatWorkPlanAmount(
                        sumWorkPlanBudgetLines(budgetLines),
                      ),
                    });
                  }}
                />
              </div>
            </div>
          </div>
        ))}
        <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          TOTAL ESTIMATED BUDGET:{" "}
          {budgetSkipped
            ? "No budget"
            : `₱${formatWorkPlanAmount(budgetTotal) || "0.00"}`}
        </p>
      </div>
    );
  }

  if (sectionId === "justification") {
    return (
      <div className="space-y-2">
        <Textarea
          rows={6}
          value={meta.justification}
          disabled={disabled}
          placeholder="Explain the business necessity and expected benefit — why this work should proceed (not a repeat of Purpose from Details)."
          onChange={(e) => patch({ justification: e.target.value })}
        />
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Required. Focus on necessity and benefit for the organization.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Add at least one Expected Result / Deliverable with a Target Date. Both fields on a row
        are required.
      </p>
      <div className="flex justify-end">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || meta.expectedResults.length >= 20}
          onClick={() =>
            patch({ expectedResults: [...meta.expectedResults, emptyExpectedResult()] })
          }
        >
          <Plus className="mr-1 h-3.5 w-3.5" />
          Add result
        </Button>
      </div>
      {meta.expectedResults.map((row, index) => (
        <div
          key={`result-${index}`}
          className="grid gap-2 rounded-xl border border-zinc-200 p-3 sm:grid-cols-[1fr_auto_auto] dark:border-zinc-700"
        >
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-600 dark:text-zinc-500">
              Expected Result / Deliverable <span className="text-rose-600">*</span>
            </span>
            <Input
              placeholder="Expected Result / Deliverable"
              value={row.deliverable}
              disabled={disabled}
              onChange={(e) => {
                const expectedResults = meta.expectedResults.map((r, i) =>
                  i === index ? { ...r, deliverable: e.target.value } : r,
                );
                patch({ expectedResults });
              }}
              className="min-w-0 flex-1"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-600 dark:text-zinc-500">
              Target Date <span className="text-rose-600">*</span>
            </span>
            <Input
              type="date"
              placeholder="Target Date"
              value={row.targetDate}
              disabled={disabled}
              onChange={(e) => {
                const expectedResults = meta.expectedResults.map((r, i) =>
                  i === index ? { ...r, targetDate: e.target.value } : r,
                );
                patch({ expectedResults });
              }}
              className="min-w-0 flex-1"
            />
          </label>
          {meta.expectedResults.length > 1 ? (
            <button
              type="button"
              disabled={disabled}
              className="text-zinc-400 hover:text-red-600"
              onClick={() =>
                patch({
                  expectedResults: meta.expectedResults.filter((_, i) => i !== index),
                })
              }
            >
              <Trash2 className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
