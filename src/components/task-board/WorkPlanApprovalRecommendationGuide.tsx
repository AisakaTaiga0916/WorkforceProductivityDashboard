"use client";

import { Lightbulb, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  CompanyUserSearchField,
  type CompanyUserOption,
} from "@/components/tickets/CompanyUserSearchField";
import { cn } from "@/lib/cn";
import { collapseDuplicateDesignation } from "@/modules/hierarchy/org-chart-executive-titles";
import type {
  TravelOrderApprovalLevelDraft,
  TravelOrderOrgChartPathSeat,
} from "@/modules/work-plans/travel-order";
import type { TravelOrderRecommendedConfirmer } from "@/modules/work-plans/travel-order-org-chart-path";

type Props = {
  seats: TravelOrderOrgChartPathSeat[];
  approvalLevels: Pick<TravelOrderApprovalLevelDraft, "level" | "agentId">[];
  users: CompanyUserOption[];
  confirmationAgentId: string;
  onApprovalChange: (level: number, agentId: string) => void;
  onConfirmationChange: (agentId: string) => void;
  requestorOrgLayer?: number | null;
  requestingPartyName?: string | null;
  confirmation?: TravelOrderRecommendedConfirmer | null;
  loading?: boolean;
  error?: string | null;
  disabled?: boolean;
  usedFallback?: boolean;
  onApply: () => void;
};

function rosterCardWidth(name: string | null | undefined): string {
  const characters = Array.from(name?.trim() ?? "").length;
  const width = Math.min(440, Math.max(272, characters * 8 + 112));
  return `${width}px`;
}

/** Work Plan approval cards combine org-chart recommendations with editable saved seats. */
export function WorkPlanApprovalRecommendationGuide({
  seats,
  approvalLevels,
  users,
  confirmationAgentId,
  onApprovalChange,
  onConfirmationChange,
  loading = false,
  error = null,
  disabled = false,
  usedFallback = false,
  confirmation = null,
  requestingPartyName = null,
  onApply,
}: Props) {
  const hasRecommendations = seats.some((seat) => seat.agentId?.trim());
  const canApply =
    (hasRecommendations || confirmation?.agentId?.trim()) && !loading;
  const recommendationByLevel = new Map(
    seats.map((seat) => [seat.sequenceLevel, seat]),
  );
  const selectedConfirmationName = users.find(
    (user) => user.id === confirmationAgentId,
  )?.name;

  const helpText = usedFallback
    ? "Suggested approvers from the org chart. Choose or change each saved seat in its card."
    : "Review the suggested approval path and edit any approver or confirmer directly in its card.";

  return (
    <div className="rounded-xl border border-orange-200/80 bg-orange-50/40 p-3 dark:border-orange-500/25 dark:bg-orange-950/15 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            <Lightbulb
              className="size-4 shrink-0 text-orange-600 dark:text-orange-400"
              aria-hidden
            />
            Approval recommendations
          </p>
          <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
            {helpText}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!canApply || disabled}
          onClick={onApply}
          className="shrink-0 border-orange-300 bg-white text-orange-900 hover:bg-orange-50 dark:border-orange-500/40 dark:bg-zinc-950 dark:text-orange-100 dark:hover:bg-orange-950/40"
        >
          {loading ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <Sparkles className="size-3.5" aria-hidden />
          )}
          Apply recommendations
        </Button>
      </div>

      {requestingPartyName ? (
        <p className="mt-3 text-xs font-medium text-zinc-700 dark:text-zinc-300">
          Path based on Requesting Party: {requestingPartyName}
        </p>
      ) : null}
      {loading ? (
        <p className="mt-3 flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          Loading suggested approvers...
        </p>
      ) : error ? (
        <p className="mt-3 text-xs text-amber-700 dark:text-amber-300">
          {error}
        </p>
      ) : null}

      <div
        aria-label="Approval sequence"
        className="mt-3 overflow-x-auto overflow-y-hidden pb-2"
      >
        <div className="flex w-max min-w-full items-stretch gap-3">
          {approvalLevels.map((level) => {
            const seat = recommendationByLevel.get(level.level);
            const recommendedId = seat?.agentId?.trim() ?? "";
            const recommendedName = seat?.agentName?.trim() ?? "";
            const selectedName = users.find(
              (user) => user.id === level.agentId,
            )?.name;
            const excludedIds = approvalLevels
              .filter(
                (other) => other.level !== level.level && other.agentId.trim(),
              )
              .map((other) => other.agentId.trim());
            const designation = collapseDuplicateDesignation(seat?.hint);

            return (
              <div
                key={`wp-approval-card-${level.level}`}
                className={cn(
                  "shrink-0 rounded-lg border bg-white p-3 dark:bg-zinc-950/60",
                  level.agentId
                    ? "border-emerald-200/80 dark:border-emerald-500/25"
                    : "border-zinc-200 dark:border-zinc-700",
                )}
                style={{
                  width: rosterCardWidth(selectedName || recommendedName),
                }}
              >
                <CompanyUserSearchField
                  label={`Approved by (level ${level.level})`}
                  users={users}
                  value={level.agentId}
                  disabled={disabled}
                  required
                  excludedIds={excludedIds}
                  selectedFooter="subtitle"
                  portalDropdown
                  onChange={(agentId) => onApprovalChange(level.level, agentId)}
                />
                {recommendedName && recommendedId !== level.agentId ? (
                  <p className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                    Suggested: {recommendedName}
                    {designation ? ` · ${designation}` : ""}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      <div
        className={cn(
          "mt-3 max-w-full rounded-lg border bg-white p-3 dark:bg-zinc-950/60",
          confirmationAgentId
            ? "border-emerald-200/80 dark:border-emerald-500/25"
            : "border-zinc-200 dark:border-zinc-700",
        )}
        style={{
          width: rosterCardWidth(
            selectedConfirmationName || confirmation?.agentName,
          ),
        }}
      >
        <CompanyUserSearchField
          label="To be Confirmed by"
          users={users}
          value={confirmationAgentId}
          disabled={disabled}
          required
          selectedFooter="subtitle"
          portalDropdown
          onChange={onConfirmationChange}
        />
        {confirmation?.agentName &&
        confirmation.agentId !== confirmationAgentId ? (
          <p className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-400">
            Suggested: {confirmation.agentName}
            {confirmation.hint ? ` · ${confirmation.hint}` : ""}
          </p>
        ) : null}
      </div>
    </div>
  );
}
