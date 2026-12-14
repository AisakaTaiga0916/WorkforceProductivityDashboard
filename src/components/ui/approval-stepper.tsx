"use client";

import { useId, useState } from "react";
import { Check, Loader2, Undo2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

/** Shared approval-step contract (Option D). Domain modules map their seats/levels into this. */
export type ApprovalStepState = "done" | "current" | "upcoming" | "returned";

export type ApprovalStep = {
  id: string;
  label: string;
  state: ApprovalStepState;
  /** Display name of the person who owns (current) or decided (done/returned) this step. */
  actorName?: string | null;
  /** ISO timestamp when the step was decided. */
  decidedAt?: string | null;
};

/** Server-computed payload for the shared approval chrome. */
export type ApprovalUi = {
  steps: ApprovalStep[];
  canAct: boolean;
};

export type ApprovalStepperProps = {
  steps: ApprovalStep[];
  /** Permission ∧ eligibility — computed by the server, never in the chrome. */
  canAct: boolean;
  busy?: boolean;
  /** Compact layout for narrow panels: hides sublabels, smaller comment box. */
  compact?: boolean;
  approveLabel?: string;
  rejectLabel?: string;
  /** Extra disable for Approve only (Reject still available). */
  approveDisabled?: boolean;
  /** @deprecated Prefer `rejectLabel`. */
  returnLabel?: string;
  /**
   * When true (default whenever a reject handler is provided), Reject stays
   * blocked until Remarks are entered. Approve never requires remarks.
   */
  requireRemarksOnReject?: boolean;
  /** @deprecated Prefer `requireRemarksOnReject`. */
  requireCommentOnReturn?: boolean;
  /** Shown instead of the "Waiting on …" hint when !canAct (e.g. blocked prerequisites). */
  blockedHint?: string | null;
  showAbsentNext?: boolean;
  onApprove?: (
    remarks?: string,
    options?: ApprovalApproveOptions,
  ) => void | Promise<void>;
  /** When omitted, the Reject button is hidden. */
  onReject?: (remarks?: string) => void | Promise<void>;
  /** @deprecated Prefer `onReject`. */
  onReturn?: (remarks?: string) => void | Promise<void>;
  className?: string;
};

export type ApprovalApproveOptions = {
  absentNext?: boolean;
};

export type ApprovalDecisionControlsProps = {
  busy?: boolean;
  compact?: boolean;
  approveLabel?: string;
  rejectLabel?: string;
  /** Extra disable for Approve (e.g. confirm not ready). */
  approveDisabled?: boolean;
  showReject?: boolean;
  requireRemarksOnReject?: boolean;
  remarksPlaceholder?: string;
  /**
   * Level 1–2 Work Plan: allow tagging that the next approver is not present
   * (routes to their org-chart reports-to). Remarks become required when checked.
   */
  showAbsentNext?: boolean;
  onApprove?: (
    remarks?: string,
    options?: ApprovalApproveOptions,
  ) => void | Promise<void>;
  onReject?: (remarks: string) => void | Promise<void>;
  className?: string;
};

export function findCurrentApprovalStep(steps: ApprovalStep[]): ApprovalStep | undefined {
  return steps.find((step) => step.state === "current");
}

function formatDecidedAt(iso: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function StepBadge({ index, state }: { index: number; state: ApprovalStepState }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold",
        state === "done" && "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
        state === "current" && "bg-orange-600 text-white",
        state === "upcoming" && "border border-border bg-surface-muted text-muted",
        state === "returned" && "bg-rose-500/15 text-rose-700 dark:text-rose-300",
      )}
    >
      {state === "done" ? (
        <Check className="size-3" strokeWidth={3} />
      ) : state === "returned" ? (
        <Undo2 className="size-3" strokeWidth={3} />
      ) : (
        index + 1
      )}
    </span>
  );
}

function stepSublabel(step: ApprovalStep): string | null {
  if (step.state === "done" || step.state === "returned") {
    const decided = step.decidedAt ? formatDecidedAt(step.decidedAt) : null;
    return [step.actorName, decided].filter(Boolean).join(" · ") || null;
  }
  if (step.state === "current") return step.actorName ?? null;
  return null;
}

/**
 * Remarks (optional) under the actor, then Approve / Reject.
 * Reject requires remarks when `requireRemarksOnReject` is true (default).
 */
export function ApprovalDecisionControls({
  busy = false,
  compact = false,
  approveLabel = "Approve",
  rejectLabel = "Reject",
  approveDisabled = false,
  showReject = true,
  requireRemarksOnReject = true,
  remarksPlaceholder,
  showAbsentNext = false,
  onApprove,
  onReject,
  className,
}: ApprovalDecisionControlsProps) {
  const [remarks, setRemarks] = useState("");
  const [absentNext, setAbsentNext] = useState(false);
  const [rejectAttempted, setRejectAttempted] = useState(false);
  const [absentAttempted, setAbsentAttempted] = useState(false);
  const remarksId = useId();
  const absentId = useId();
  const trimmed = remarks.trim();
  const rejectBlocked = Boolean(showReject && requireRemarksOnReject && !trimmed);
  const absentBlocked = Boolean(showAbsentNext && absentNext && !trimmed);
  const showRejectHint = rejectAttempted && rejectBlocked;
  const showAbsentHint = absentAttempted && absentBlocked;

  const clear = () => {
    setRemarks("");
    setAbsentNext(false);
    setRejectAttempted(false);
    setAbsentAttempted(false);
  };

  return (
    <div className={cn("space-y-2", className)}>
      <label className="block space-y-1" htmlFor={remarksId}>
        <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-zinc-500">
          Remarks{" "}
          <span className="font-semibold normal-case tracking-normal text-zinc-400">
            {showRejectHint || showAbsentHint
              ? "(required)"
              : absentNext
                ? "(required when next is absent)"
                : "(optional)"}
          </span>
        </span>
        <Textarea
          id={remarksId}
          value={remarks}
          onChange={(event) => {
            setRemarks(event.target.value);
            if (event.target.value.trim()) {
              setRejectAttempted(false);
              setAbsentAttempted(false);
            }
          }}
          rows={compact ? 2 : 3}
          maxLength={2000}
          disabled={busy}
          placeholder={
            remarksPlaceholder ??
            (absentNext
              ? "Required — why the next approver is not present"
              : requireRemarksOnReject
                ? "Optional for approve — required if you reject"
                : "Optional remarks")
          }
          className={cn(
            "min-h-0",
            compact && "text-xs",
            (showRejectHint || showAbsentHint) &&
              "border-rose-400 focus-visible:ring-rose-500/40",
          )}
        />
      </label>
      {showAbsentNext ? (
        <label
          htmlFor={absentId}
          className="flex cursor-pointer items-start gap-2 rounded-md border border-zinc-200 bg-zinc-50/80 px-2.5 py-2 text-xs text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900/50 dark:text-zinc-300"
        >
          <input
            id={absentId}
            type="checkbox"
            className="mt-0.5 size-3.5 shrink-0 accent-orange-600"
            checked={absentNext}
            disabled={busy}
            onChange={(event) => {
              setAbsentNext(event.target.checked);
              if (!event.target.checked) setAbsentAttempted(false);
            }}
          />
          <span>
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">
              Next approver is not present
            </span>
            <span className="mt-0.5 block text-[11px] text-zinc-500 dark:text-zinc-400">
              Skips the next seat. If their reports-to is already later on this
              path, advances there; otherwise approvals stop here. Remarks
              required.
            </span>
          </span>
        </label>
      ) : null}
      {showRejectHint ? (
        <p className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
          Add remarks before rejecting.
        </p>
      ) : null}
      {showAbsentHint ? (
        <p className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
          Add remarks before tagging the next approver as not present.
        </p>
      ) : null}
      <div className="flex flex-col gap-1.5">
        {onApprove ? (
          <button
            type="button"
            disabled={busy || approveDisabled}
            onClick={() => {
              if (absentBlocked) {
                setAbsentAttempted(true);
                return;
              }
              void (async () => {
                await onApprove(
                  trimmed ? trimmed : undefined,
                  showAbsentNext && absentNext ? { absentNext: true } : undefined,
                );
                clear();
              })();
            }}
            // Avoid bg-emerald-* — globals.css remaps those to near-black / dark ink.
            className={cn(
              "inline-flex w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold shadow-sm transition-colors",
              "border-[#059669] bg-[#059669] text-white hover:bg-[#047857] hover:border-[#047857]",
              "dark:border-[#34d399] dark:bg-[#10b981] dark:text-[#022c22] dark:hover:bg-[#34d399] dark:hover:border-[#6ee7b7]",
              "disabled:cursor-not-allowed disabled:opacity-50",
            )}
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            {busy ? "Working…" : approveLabel}
          </button>
        ) : null}
        {showReject && onReject ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (rejectBlocked) {
                setRejectAttempted(true);
                return;
              }
              void (async () => {
                await onReject(trimmed);
                clear();
              })();
            }}
            className="w-full border-rose-500/50 bg-rose-500/10 text-rose-800 hover:bg-rose-500/20 dark:text-rose-200"
          >
            {busy && <Loader2 className="mr-1 size-3 animate-spin" />}
            {rejectLabel}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Shared approval chrome: a step rail plus Remarks → Approve / Reject.
 * Display + callbacks only — no workflow rules live here.
 */
export function ApprovalStepper({
  steps,
  canAct,
  busy = false,
  compact = false,
  approveLabel = "Approve",
  rejectLabel,
  approveDisabled = false,
  returnLabel,
  requireRemarksOnReject,
  requireCommentOnReturn,
  blockedHint = null,
  showAbsentNext = false,
  onApprove,
  onReject,
  onReturn,
  className,
}: ApprovalStepperProps) {
  if (steps.length === 0) return null;

  const current = findCurrentApprovalStep(steps);
  const rejectHandler = onReject ?? onReturn;
  const showActions =
    canAct && Boolean(current) && (Boolean(onApprove) || Boolean(rejectHandler));
  const resolvedRejectLabel = rejectLabel ?? returnLabel ?? "Reject";
  const resolvedRequireRemarks =
    requireRemarksOnReject ?? requireCommentOnReturn ?? Boolean(rejectHandler);

  return (
    <section
      className={cn("space-y-3", className)}
      aria-label="Approval progress"
    >
      <ol className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {steps.map((step, index) => {
          const sublabel = stepSublabel(step);
          return (
            <li
              key={step.id}
              className="flex items-center gap-2"
              aria-current={step.state === "current" ? "step" : undefined}
            >
              <StepBadge index={index} state={step.state} />
              <span className="flex flex-col">
                <span
                  className={cn(
                    "text-xs font-semibold",
                    step.state === "upcoming" ? "text-muted" : "text-foreground",
                    step.state === "current" && "text-orange-700 dark:text-orange-300",
                  )}
                >
                  {step.label}
                  {step.state === "current" && <span className="sr-only"> (current step)</span>}
                  {step.state === "returned" && <span className="sr-only"> (returned)</span>}
                </span>
                {!compact && sublabel && (
                  <span className="text-[10px] text-muted">
                    <time dateTime={step.decidedAt ?? undefined} suppressHydrationWarning>
                      {sublabel}
                    </time>
                  </span>
                )}
              </span>
              {index < steps.length - 1 && (
                <span aria-hidden className="hidden h-px w-4 bg-border sm:block" />
              )}
            </li>
          );
        })}
      </ol>

      {!canAct && (blockedHint || (current && current.actorName)) && (
        <p className="text-[11px] text-muted">
          {blockedHint ? (
            <span className="font-medium text-amber-700 dark:text-amber-300">{blockedHint}</span>
          ) : (
            <>
              Waiting on{" "}
              <span className="font-semibold text-foreground">{current?.actorName}</span>.
            </>
          )}
        </p>
      )}

      {showActions && current && (
        <div className="space-y-2 border-t border-border pt-3">
          {current.actorName ? (
            <p className="text-sm font-medium text-foreground">{current.actorName}</p>
          ) : null}
          <ApprovalDecisionControls
            busy={busy}
            compact={compact}
            approveLabel={approveLabel}
            rejectLabel={resolvedRejectLabel}
            approveDisabled={approveDisabled}
            showReject={Boolean(rejectHandler)}
            requireRemarksOnReject={resolvedRequireRemarks}
            showAbsentNext={showAbsentNext}
            onApprove={onApprove}
            onReject={
              rejectHandler
                ? async (remarks) => {
                    await rejectHandler(remarks);
                  }
                : undefined
            }
          />
        </div>
      )}
    </section>
  );
}
