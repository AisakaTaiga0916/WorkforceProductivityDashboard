"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Lightbulb, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CompanyUserSearchField, type CompanyUserOption } from "@/components/tickets/CompanyUserSearchField";
import type { IntakeApprovalRecommendationGuide } from "@/modules/requests/intake-approval-recommendations";
import type { RequestTypeId } from "@/modules/requests/request-types";

type Props = {
  fields: Array<{ key: string; label: string; value: string; disabled?: boolean }>;
  users: CompanyUserOption[];
  onChange: (key: string, agentId: string) => void;
  allowRepeatedApprovers?: boolean;
  requestType: RequestTypeId;
  requestorSectionId?: string;
  sendToSectionId?: string;
  requestingCompanyTeamId?: string;
  skipNotedBy?: boolean;
  skipApprovedBy?: boolean;
  deferBookkeeper?: boolean;
  onApply: (
    assignees: Record<string, string>,
    people: Array<{ key: string; id: string; name: string }>,
  ) => void;
  /** Locked / auto-prefilled seats (not shown in the recommendation list). */
  onLockedAssignees?: (
    assignees: Record<string, string>,
    people: Array<{ key: string; id: string; name: string }>,
  ) => void;
};

export function IntakeApprovalRecommendationGuide({
  fields,
  users,
  onChange,
  allowRepeatedApprovers = false,
  requestType,
  requestorSectionId = "",
  sendToSectionId = "",
  requestingCompanyTeamId = "",
  skipNotedBy = false,
  skipApprovedBy = false,
  deferBookkeeper = false,
  onApply,
  onLockedAssignees,
}: Props) {
  const [guide, setGuide] = useState<IntakeApprovalRecommendationGuide | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onLockedAssigneesRef = useRef(onLockedAssignees);
  const onApplyRef = useRef(onApply);
  const fieldsRef = useRef(fields);

  useEffect(() => {
    onLockedAssigneesRef.current = onLockedAssignees;
    onApplyRef.current = onApply;
    fieldsRef.current = fields;
  }, [fields, onApply, onLockedAssignees]);

  const queryKey = useMemo(
    () =>
      [
        requestType,
        requestorSectionId.trim(),
        sendToSectionId.trim(),
        requestingCompanyTeamId.trim(),
        skipNotedBy ? "1" : "0",
        skipApprovedBy ? "1" : "0",
        deferBookkeeper ? "1" : "0",
      ].join("|"),
    [
      requestType,
      requestorSectionId,
      sendToSectionId,
      requestingCompanyTeamId,
      skipNotedBy,
      skipApprovedBy,
      deferBookkeeper,
    ],
  );

  useEffect(() => {
    let cancelled = false;
    // Loading represents the start of this parameterized fetch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const params = new URLSearchParams({ requestType });
        const requestorId = requestorSectionId.trim();
        const sendToId = sendToSectionId.trim();
        if (requestorId) params.set("requestorSectionId", requestorId);
        if (sendToId) params.set("sendToSectionId", sendToId);
        const requestingCompanyId = requestingCompanyTeamId.trim();
        if (requestingCompanyId) params.set("requestingCompanyTeamId", requestingCompanyId);
        if (skipNotedBy) params.set("skipNotedBy", "1");
        if (skipApprovedBy) params.set("skipApprovedBy", "1");
        if (deferBookkeeper) params.set("deferBookkeeper", "1");

        const res = await fetch(`/api/intake/approval-recommendations?${params.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? "Could not load approval recommendations.");
        }
        const data = (await res.json()) as IntakeApprovalRecommendationGuide;
        if (!cancelled) {
          setGuide(data);
          const locked = (data.lockedAssignees ?? []).filter((seat) => seat.agentId);
          const assignees: Record<string, string> = {};
          const people: Array<{ key: string; id: string; name: string }> = [];
          for (const seat of locked) {
            if (!seat.agentId) continue;
            assignees[seat.key] = seat.agentId;
            people.push({
              key: seat.key,
              id: seat.agentId,
              name: seat.agentName?.trim() || seat.agentId,
            });
          }
          // Always notify (including empty) so the form can clear a stale lock.
          onLockedAssigneesRef.current?.(assignees, people);
          const recommended: Record<string, string> = {};
          const recommendedPeople: Array<{ key: string; id: string; name: string }> = [];
          for (const seat of data.seats) {
            const id = seat.agentId?.trim() ?? "";
            if (!id) continue;
            recommended[seat.key] = id;
            recommendedPeople.push({ key: seat.key, id, name: seat.agentName?.trim() || id });
          }
          // A delayed recommendation must not replace an approver the requestor chose.
          for (const field of fieldsRef.current) {
            if (field.value) recommended[field.key] = field.value;
          }
          onApplyRef.current(recommended, recommendedPeople);
        }
      } catch (err) {
        if (!cancelled) {
          setGuide(null);
          setError(err instanceof Error ? err.message : "Could not load approval recommendations.");
          onLockedAssigneesRef.current?.({}, []);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    queryKey,
    deferBookkeeper,
    requestType,
    requestorSectionId,
    requestingCompanyTeamId,
    sendToSectionId,
    skipApprovedBy,
    skipNotedBy,
  ]);

  const sectionSummary = useMemo(() => {
    if (!guide) return null;
    const requestorIsSubsection =
      guide.requestorMainSectionName &&
      guide.requestorSectionName &&
      guide.requestorMainSectionName !== guide.requestorSectionName;

    if (requestType === "REQUEST_FOR_PAYMENT") {
      const parts: string[] = [];
      if (guide.requestorSectionName) {
        parts.push(`requesting team ${guide.requestorSectionName}`);
      }
      if (guide.requestorMainSectionName) {
        parts.push(
          requestorIsSubsection
            ? `main section ${guide.requestorMainSectionName} (sub-team head first)`
            : `main section ${guide.requestorMainSectionName}`,
        );
      }
      if (guide.sendToSectionName) {
        parts.push(`bookkeeper from send-to section ${guide.sendToSectionName}`);
      }
      if (guide.requestingCompanyName) {
        parts.push(`requesting company ${guide.requestingCompanyName}`);
      } else if (guide.requestorCompanyName) {
        parts.push(`requestor company ${guide.requestorCompanyName}`);
      }
      return parts.length > 0 ? parts.join(" · ") : null;
    }
    if (requestType === "ITEM_REQUISITION_SLIP") {
      const parts = [
        guide.requestorSectionName ? `requestor head from ${guide.requestorSectionName}` : "requestor team head",
        guide.sendToSectionName ? `lead of ${guide.sendToSectionName}` : "Send request to team lead",
        guide.sendToMainSectionName ? `reports-to head under ${guide.sendToMainSectionName}` : "direct reports-to head",
      ];
      return parts.join(" → ");
    }
    if (requestType === "JOB_ORDER") {
      const parts: string[] = [];
      if (guide.requestorSectionName) {
        parts.push(`requestor head from ${guide.requestorSectionName}`);
      }
      if (guide.sendToSectionName) {
        parts.push(`send-to head from ${guide.sendToSectionName}`);
      }
      return parts.join(" · ");
    }
    if (guide.requestorMainSectionName) {
      return requestorIsSubsection
        ? `main section ${guide.requestorMainSectionName} (sub-team head first for ${guide.requestorSectionName})`
        : `main section ${guide.requestorMainSectionName}`;
    }
    return null;
  }, [guide, requestType]);

  const helpText = useMemo(() => {
    if (requestType === "ITEM_REQUISITION_SLIP") {
      return "Review and edit each approver directly in its card. Canvassed By is assigned operationally after the request is created.";
    }
    if (requestType === "REQUEST_FOR_PAYMENT") {
      return "Review and edit each approver directly in its card. Approved By Accounting is suggested from the Send Request To team lead and can be changed.";
    }
    if (requestType === "JOB_ORDER") {
      return "Suggested chain: requestor team lead → Send Request To team lead. That same lead handles the confirmation seat after execution.";
    }
    return "Review the suggested approvers and edit each saved seat directly in its card.";
  }, [requestType]);

  const emptyHint =
    requestType === "JOB_ORDER" || requestType === "ITEM_REQUISITION_SLIP"
      ? "Select your team and Send request to (team) to see recommended approvers."
      : "Select your team to see recommended approvers.";

  return (
    <div className="space-y-3 rounded-xl border border-orange-200/80 bg-orange-50/40 p-3 dark:border-orange-500/25 dark:bg-orange-950/15 sm:p-4">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300">
        <Lightbulb className="size-3.5 shrink-0 text-orange-600 dark:text-orange-400" aria-hidden />
        Approval recommendations
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={loading || !guide?.seats.some((seat) => seat.agentId)}
        onClick={() => {
          const seats = guide?.seats.filter((seat) => seat.agentId) ?? [];
          onApply(
            Object.fromEntries(seats.map((seat) => [seat.key, seat.agentId!])),
            seats.map((seat) => ({ key: seat.key, id: seat.agentId!, name: seat.agentName || seat.agentId! })),
          );
        }}
      >
        <Sparkles className="size-3.5" aria-hidden />
        Apply recommendations
      </Button>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        {helpText}
        {sectionSummary ? ` — ${sectionSummary}.` : ""}
      </p>
      {loading ? (
        <p className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          Loading suggested approvers…
        </p>
      ) : error ? (
        <p className="text-xs text-amber-700 dark:text-amber-300">{error}</p>
      ) : guide && guide.seats.length === 0 ? (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">{emptyHint}</p>
      ) : null}
      <div aria-label="Approval sequence" className="overflow-x-auto pb-2">
        <div className="flex w-max min-w-full items-stretch gap-3">
          {fields.map((field) => {
            const recommendation = [...(guide?.seats ?? []), ...(guide?.lockedAssignees ?? [])].find(
              (seat) => seat.key === field.key,
            );
            const name = users.find((user) => user.id === field.value)?.name || recommendation?.agentName || "";
            return (
              <div
                key={field.key}
                className="shrink-0 rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-700 dark:bg-zinc-950/60"
                style={{ width: `${Math.min(440, Math.max(272, Array.from(name).length * 8 + 112))}px` }}
              >
                <CompanyUserSearchField
                  label={field.label}
                  users={users}
                  value={field.value}
                  disabled={field.disabled}
                  required
                  portalDropdown
                  selectedFooter="subtitle"
                  excludedIds={allowRepeatedApprovers ? [] : fields.filter((other) => other.key !== field.key && !(requestType === "JOB_ORDER" && other.key === "approvedBy2AgentId")).map((other) => other.value).filter(Boolean)}
                  onChange={(agentId) => onChange(field.key, agentId)}
                />
                {recommendation?.agentName && recommendation.agentId !== field.value ? (
                  <p className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-400">Suggested: {recommendation.agentName}</p>
                ) : null}
                {recommendation?.hint ? (
                  <p className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-400">{recommendation.hint}</p>
                ) : null}
                {requestType === "JOB_ORDER" && field.key === "approvedBy2AgentId" ? (
                  <p className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-400">The Send Request To team lead confirms Job Done after Job Output is submitted.</p>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
