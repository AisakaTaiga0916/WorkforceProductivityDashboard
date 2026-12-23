"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { TaskBoardPopup } from "@/components/task-board/TaskBoardPopup";
import { TravelOrderGatePassFields } from "@/components/task-board/TravelOrderGatePassFields";
import { WorkPlanApprovalRecommendationGuide } from "@/components/task-board/WorkPlanApprovalRecommendationGuide";
import { WorkPlanFormFields } from "@/components/task-board/WorkPlanFormFields";
import { WorkPlanSectionChecklist } from "@/components/task-board/WorkPlanSectionChecklist";
import { WorkPlanSimpleIntake } from "@/components/task-board/WorkPlanSimpleIntake";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { TravelOrderOfflineBanner } from "@/components/offline/TravelOrderOfflineBanner";
import {
  cacheAgents,
  deleteOfflineDraft,
  getOfflineDraft,
  listCachedAgents,
  newTravelOrderOfflineId,
  offlineDraftHasContent,
  saveOfflineDraft,
} from "@/lib/offline/travel-order-offline-db";
import {
  isBrowserOnline,
  queueFieldAssignmentCreate,
  fetchTravelOrderWithTimeout,
  isTravelOrderNetworkFailure,
} from "@/lib/offline/travel-order-sync";
import {
  deleteWorkPlanDraft,
  getWorkPlanDraft,
  saveWorkPlanDraft,
} from "@/lib/work-plan-drafts";
import {
  emptyGatePassDraft,
  type TravelOrderApprovalLevelDraft,
  type TravelOrderGatePassDraft,
} from "@/modules/work-plans/travel-order";
import {
  WORK_PLAN_APPROVAL_TOP_ORG_LAYER,
  WORK_PLAN_WIZARD_STEPS,
  applyWorkPlanSimpleSubmitDefaults,
  buildWorkPlanApprovalLevelsFromSeats,
  deriveWorkPlanOrderRequest,
  emptyWorkPlanDraft,
  emptyPersonnelRow,
  emptyWorkPlanTravelBlock,
  applyWorkPlanRequestorDefaults,
  formatWorkPlanAmount,
  isWorkPlanSectionComplete,
  sumWorkPlanBudgetLines,
  uniqueWorkPlanApprovalPathSeats,
  validateWorkPlanDraft,
  type WorkPlanDraft,
  type WorkPlanLayoutMode,
  type WorkPlanSectionId,
} from "@/modules/work-plans/work-plan";
import { collapseDuplicateDesignation } from "@/modules/hierarchy/org-chart-executive-titles";
import type { WorkPlanOrgChartApprovalPath } from "@/modules/work-plans/work-plan-org-chart-path";
import {
  DEFAULT_WORK_PLAN_APPROVAL_SETTINGS,
  workPlanPartyAllowsAbsentNext,
} from "@/modules/platform/settings/work-plan-approval-settings";

type AgentOption = {
  id: string;
  name: string;
  email?: string | null;
  orgChartLayer?: number | null;
  subtitle?: string | null;
};

type TravelOrderRequestModalProps = {
  open: boolean;
  taskGroupTitle?: string;
  mainTaskName?: string;
  scopedCompanyTeamId?: string | null;
  companyScopeAgentId?: string | null;
  allowEditDetails?: boolean;
  resumeLocalId?: string | null;
  /** `page` renders the wizard inline (Work → Work Plans → New) instead of in a popup. */
  variant?: "modal" | "page";
  onClose: () => void;
  onCreated: (payload: {
    kpiId: string;
    travelOrderId?: string | null;
    linkedRfpTicketId?: string | null;
    offlineQueued?: boolean;
  }) => void;
  onDraftSaved?: () => void;
};

/**
 * Create Work Plan for Management Approval (Field Assignment):
 * Wizard intake — sections I–VI and approvals up to Layer 2.
 */
export function TravelOrderRequestModal({
  open,
  taskGroupTitle: _unusedTaskGroupTitle = "Travel Orders",
  mainTaskName = "",
  scopedCompanyTeamId,
  companyScopeAgentId = null,
  allowEditDetails: _allowEditDetails = false,
  resumeLocalId = null,
  variant = "modal",
  onClose,
  onCreated,
  onDraftSaved,
}: TravelOrderRequestModalProps) {
  void _unusedTaskGroupTitle;
  void _allowEditDetails;
  const online = useOnlineStatus();
  const [localDraftId, setLocalDraftId] = useState(() =>
    newTravelOrderOfflineId("todraft"),
  );
  /** Account (server) draft id once this form has been saved online. */
  const [serverDraftId, setServerDraftId] = useState<string | null>(null);
  const [draft, setDraft] = useState<WorkPlanDraft>(() => emptyWorkPlanDraft());
  const [allAgents, setAllAgents] = useState<AgentOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [draftSaving, setDraftSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftNotice, setDraftNotice] = useState<string | null>(null);
  const [queuedOffline, setQueuedOffline] = useState(false);
  const [confirmDiscardDraft, setConfirmDiscardDraft] = useState(false);
  const [orgPath, setOrgPath] = useState<WorkPlanOrgChartApprovalPath | null>(
    null,
  );
  const orgPathRef = useRef<WorkPlanOrgChartApprovalPath | null>(null);
  const [orgPathLoading, setOrgPathLoading] = useState(false);
  const [orgPathError, setOrgPathError] = useState<string | null>(null);
  const [parentBudgetThreshold, setParentBudgetThreshold] = useState(
    DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.parentBudgetThreshold,
  );
  const [absentNextEligibleTeamIds, setAbsentNextEligibleTeamIds] = useState<
    string[] | null
  >(DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.absentNextEligibleTeamIds);
  const [absentNextAllowRequestor, setAbsentNextAllowRequestor] = useState(
    DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.absentNextAllowRequestor,
  );
  const [markFirstApproverAbsent, setMarkFirstApproverAbsent] = useState(false);
  const [firstApproverAbsentRemarks, setFirstApproverAbsentRemarks] =
    useState("");
  const [wizardStepId, setWizardStepId] =
    useState<WorkPlanSectionId>("general");
  /** Inputs that produced the current approval-level snapshot. */
  const recommendationInputsRef = useRef("");
  /** Track PIC defaults so a Party change does not carry the prior team's lead into the new path. */
  const autoPicAgentIdRef = useRef("");
  const autoPicPartySectionIdRef = useRef("");
  /** Gate Pass is the single source of truth for the optional gate fields. */
  const layoutMode: WorkPlanLayoutMode =
    draft.layoutMode === "simple" ? "simple" : "full";
  const isSimpleLayout = layoutMode === "simple";
  const gatePassIncluded = draft.workPlan.gatePassIncluded === true;
  const gatePassDraft: TravelOrderGatePassDraft = emptyGatePassDraft({
    included: gatePassIncluded,
    estDepartureAt: draft.workPlan.travel?.estDepartureAt ?? "",
    estArrivalAt: draft.workPlan.travel?.estArrivalAt ?? "",
  });

  const effectiveMainTask =
    deriveWorkPlanOrderRequest(draft.workPlan).slice(0, 160) ||
    mainTaskName.trim() ||
    "Travel Order for Management Approval";

  /** Prefer org-chart members at Layer 2 and below (Layer 1 is excluded). */
  const approvalAgents = useMemo(() => {
    const designationById = new Map<string, string>();
    for (const seat of orgPath?.seats ?? []) {
      const id = seat.agentId?.trim();
      const designation = seat.hint?.trim();
      if (id && designation) designationById.set(id, designation);
    }
    const withDesignation = (agent: AgentOption): AgentOption => ({
      ...agent,
      subtitle:
        collapseDuplicateDesignation(
          designationById.get(agent.id) || agent.subtitle || "",
        ) || null,
    });
    const onChart = allAgents
      .filter(
        (a) =>
          typeof a.orgChartLayer === "number" &&
          a.orgChartLayer >= WORK_PLAN_APPROVAL_TOP_ORG_LAYER,
      )
      .map(withDesignation);
    return onChart.length > 0 ? onChart : allAgents.map(withDesignation);
  }, [allAgents, orgPath]);

  const personnelCount = draft.workPlan.personnel.filter((p) =>
    p.name.trim(),
  ).length;
  /** Personnel Involved agent ids — feeds the PIC-of-PIC approver rule. */
  const personnelAgentIdsKey = useMemo(
    () =>
      draft.workPlan.personnel
        .map((row) => (row.agentId ?? "").trim())
        .filter(Boolean)
        .sort()
        .join(","),
    [draft.workPlan.personnel],
  );
  const workPlanPicAgentId = (
    draft.workPlan.personInChargeAgentId ?? ""
  ).trim();
  const budgetSkipped = draft.workPlan.budgetNotRequired === true;
  const budgetTotal = budgetSkipped
    ? 0
    : sumWorkPlanBudgetLines(draft.workPlan.budgetLines);
  const approvalLevels =
    draft.approvalLevels.length > 0
      ? draft.approvalLevels.map((l) => ({ ...l, optional: false }))
      : [{ level: 1, agentId: "", optional: false }];
  const approversFilled = approvalLevels.filter((l) => l.agentId.trim()).length;
  const approversTotal = approvalLevels.length;
  const requestorAgent =
    allAgents.find((a) => a.id === (companyScopeAgentId ?? "").trim()) ?? null;

  const canMarkFirstApproverAbsentAtIntake =
    absentNextAllowRequestor &&
    workPlanPartyAllowsAbsentNext(
      draft.workPlan.requestingPartySectionId,
      absentNextEligibleTeamIds,
    ) &&
    approvalLevels.filter((lvl) => lvl.agentId.trim()).length >= 2;

  const firstApproverDisplayName = (() => {
    const firstId = approvalLevels[0]?.agentId?.trim() || "";
    if (!firstId) return "the first approver";
    const fromAgents =
      approvalAgents.find((a) => a.id === firstId)?.name?.trim() ||
      allAgents.find((a) => a.id === firstId)?.name?.trim();
    if (fromAgents) return fromAgents;
    const fromSeat = orgPath?.seats?.find(
      (seat) => seat.agentId?.trim() === firstId,
    )?.agentName?.trim();
    return fromSeat || "the first approver";
  })();

  const completeById = useMemo(() => {
    const map: Partial<Record<WorkPlanSectionId, boolean>> = {};
    for (const item of WORK_PLAN_WIZARD_STEPS) {
      map[item.id] = isWorkPlanSectionComplete(item.id, draft);
    }
    return map;
  }, [draft]);

  const wizardIndex = Math.max(
    0,
    WORK_PLAN_WIZARD_STEPS.findIndex((s) => s.id === wizardStepId),
  );
  const wizardStep =
    WORK_PLAN_WIZARD_STEPS[wizardIndex] ?? WORK_PLAN_WIZARD_STEPS[0]!;
  const isFirstStep = wizardIndex <= 0;
  const isLastStep = wizardIndex >= WORK_PLAN_WIZARD_STEPS.length - 1;
  const wizardProgress = Math.round(
    ((wizardIndex + 1) / WORK_PLAN_WIZARD_STEPS.length) * 100,
  );
  function goToStep(id: WorkPlanSectionId) {
    setWizardStepId(id);
    setError(null);
  }

  function goBack() {
    if (isFirstStep) return;
    const prev = WORK_PLAN_WIZARD_STEPS[wizardIndex - 1];
    if (prev) goToStep(prev.id);
  }

  function goNext() {
    if (!isWorkPlanSectionComplete(wizardStep.id, draft)) {
      setError(`Complete ${wizardStep.title} before continuing.`);
      return;
    }
    if (isLastStep) return;
    const next = WORK_PLAN_WIZARD_STEPS[wizardIndex + 1];
    if (next) goToStep(next.id);
  }

  function firstIncompleteStepId(): WorkPlanSectionId | null {
    for (const step of WORK_PLAN_WIZARD_STEPS) {
      if (!isWorkPlanSectionComplete(step.id, draft)) return step.id;
    }
    return null;
  }

  function levelsWithLabels(
    levels: TravelOrderApprovalLevelDraft[],
    seats: WorkPlanOrgChartApprovalPath["seats"] | null | undefined,
  ) {
    return levels.map((lvl) => {
      const seat = seats?.find((s) => s.sequenceLevel === lvl.level);
      return {
        ...lvl,
        label: "Approved by",
      };
    });
  }

  function parseAgentList(list: unknown): AgentOption[] {
    if (!Array.isArray(list)) return [];
    return list
      .map((row) => {
        const r = row as Record<string, unknown>;
        const id = typeof r.id === "string" ? r.id : "";
        const name = typeof r.name === "string" ? r.name : "";
        if (!id || !name) return null;
        return {
          id,
          name,
          email: typeof r.email === "string" ? r.email : null,
          orgChartLayer:
            typeof r.orgChartLayer === "number" &&
            Number.isFinite(r.orgChartLayer)
              ? Math.floor(r.orgChartLayer)
              : null,
          subtitle:
            collapseDuplicateDesignation(
              typeof r.departmentDesignation === "string"
                ? r.departmentDesignation
                : typeof r.subtitle === "string"
                  ? r.subtitle
                  : "",
            ) || null,
        };
      })
      .filter(Boolean) as AgentOption[];
  }

  async function refreshWorkPlanRoster(): Promise<boolean> {
    if (!isBrowserOnline()) return false;
    try {
      const res = await fetchTravelOrderWithTimeout(
        "/api/agents?anyCompany=1&lite=1&includeOrgChartLayer=1&includeAgentDirectory=1",
        { cache: "no-store" },
        15000,
      );
      if (!res.ok) return false;
      const raw = (await res.json().catch(() => null)) as unknown;
      const list = parseAgentList(
        Array.isArray(raw) ? raw : (raw as { agents?: unknown })?.agents,
      );
      if (list.length === 0) return false;
      setAllAgents(list);
      void cacheAgents(
        list.map((agent) => ({ ...agent, cachedAt: new Date().toISOString() })),
      ).catch(() => undefined);
      return true;
    } catch {
      return false;
    }
  }

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError(null);
    setDraftNotice(null);
    setQueuedOffline(false);
    setConfirmDiscardDraft(false);
    setServerDraftId(null);
    setOrgPath(null);
    setOrgPathError(null);
    setWizardStepId("general");
    setMarkFirstApproverAbsent(false);
    setFirstApproverAbsentRemarks("");

    // Warm-compile create + org-chart path while the user fills the form
    // (dev cold compile often exceeds the short travel-order fetch timeout).
    if (isBrowserOnline()) {
      void fetch("/api/kpi-maintenance/field-assignment", {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
      }).catch(() => undefined);
      void fetch("/api/travel-orders/work-plan-org-chart-path", {
        cache: "no-store",
        credentials: "same-origin",
      }).catch(() => undefined);
    }

    void (async () => {
      if (resumeLocalId) {
        const existing = await getOfflineDraft(resumeLocalId).catch(
          () => undefined,
        );
        if (cancelled) return;
        if (existing?.workPlanDraft) {
          setLocalDraftId(existing.localId);
          setDraft(emptyWorkPlanDraft(existing.workPlanDraft));
        } else {
          // Server-saved drafts share the ?draft= route param with local drafts.
          const saved = await getWorkPlanDraft(resumeLocalId).catch(() => null);
          if (cancelled) return;
          setLocalDraftId(newTravelOrderOfflineId("todraft"));
          if (saved) {
            setServerDraftId(saved.id);
            setDraft(emptyWorkPlanDraft(saved.draft));
          } else {
            setDraft(emptyWorkPlanDraft());
          }
        }
      } else {
        setLocalDraftId(newTravelOrderOfflineId("todraft"));
        setDraft(emptyWorkPlanDraft());
      }

      // New drafts only: soft-fill company label/id. Restored drafts keep stored values
      // because applyWorkPlanRequestorDefaults never overwrites non-empty fields.
      if (isBrowserOnline() && !resumeLocalId) {
        void fetch("/api/me/staff-designated-company", {
          cache: "no-store",
          credentials: "same-origin",
        })
          .then(async (res) => {
            if (!res.ok || cancelled) return;
            const body = (await res.json().catch(() => ({}))) as {
              designatedCompanyName?: string | null;
              designatedCompanyTeamId?: string | null;
            };
            const name = body.designatedCompanyName?.trim() || "";
            const companyId = body.designatedCompanyTeamId?.trim() || "";
            if (!name && !companyId) return;
            setDraft((prev) =>
              applyWorkPlanRequestorDefaults(prev, {
                designatedCompanyName: name || null,
                designatedCompanyTeamId: companyId || null,
              }),
            );
          })
          .catch(() => undefined);
      }

      try {
        if (isBrowserOnline()) {
          const res = await fetchTravelOrderWithTimeout(
            "/api/agents?anyCompany=1&lite=1&includeOrgChartLayer=1&includeAgentDirectory=1",
            { cache: "no-store" },
            15000,
          );
          const raw = (await res.json().catch(() => null)) as unknown;
          const list = parseAgentList(
            Array.isArray(raw) ? raw : (raw as { agents?: unknown })?.agents,
          );
          if (!cancelled && list.length > 0) {
            setAllAgents(list);
            void cacheAgents(
              list.map((a) => ({
                ...a,
                cachedAt: new Date().toISOString(),
              })),
            ).catch(() => undefined);
            return;
          }
        }
      } catch {
        /* fall through to cache */
      }
      const cached = await listCachedAgents().catch(() => []);
      if (!cancelled) setAllAgents(cached);
    })();

    return () => {
      cancelled = true;
    };
  }, [open, resumeLocalId]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/system-settings/work-plan-approvals", {
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json().catch(() => ({}))) as {
          absentNextEligibleTeamIds?: string[] | null;
          absentNextAllowRequestor?: boolean;
        };
        if (cancelled) return;
        setAbsentNextAllowRequestor(data.absentNextAllowRequestor === true);
        if (data.absentNextEligibleTeamIds === undefined) return;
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
        // Keep defaults when settings cannot be loaded.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (canMarkFirstApproverAbsentAtIntake) return;
    if (!markFirstApproverAbsent && !firstApproverAbsentRemarks) return;
    setMarkFirstApproverAbsent(false);
    setFirstApproverAbsentRemarks("");
  }, [
    canMarkFirstApproverAbsentAtIntake,
    markFirstApproverAbsent,
    firstApproverAbsentRemarks,
  ]);

  useEffect(() => {
    if (!open) return;
    if (!isBrowserOnline()) {
      setOrgPath(null);
      return;
    }
    let cancelled = false;
    setOrgPathLoading(true);
    setOrgPathError(null);
    const requestorId = companyScopeAgentId?.trim() || "";
    const partyId = (draft.workPlan.requestingPartySectionId ?? "").trim();
    const replacingPartyDefaultPic = Boolean(
      partyId &&
      ((draft.workPlan.personInChargeAutoAssigned === true &&
        draft.workPlan.personInChargeAutoPartySectionId !== partyId) ||
        (autoPicPartySectionIdRef.current &&
          partyId !== autoPicPartySectionIdRef.current)) &&
      workPlanPicAgentId &&
      (draft.workPlan.personInChargeAutoAssigned === true ||
        workPlanPicAgentId === autoPicAgentIdRef.current),
    );
    const effectivePicAgentId = replacingPartyDefaultPic
      ? ""
      : workPlanPicAgentId;
    const inputsKey = `${requestorId}|${partyId}|${effectivePicAgentId}|${personnelAgentIdsKey}`;
    const params = new URLSearchParams();
    if (requestorId) params.set("agentId", requestorId);
    if (effectivePicAgentId) params.set("pic", effectivePicAgentId);
    if (personnelAgentIdsKey) params.set("personnel", personnelAgentIdsKey);
    if (partyId) params.set("requestingParty", partyId);
    params.set("budgetTotal", String(budgetTotal));
    const qs = params.toString() ? `?${params.toString()}` : "";
    void (async () => {
      const url = `/api/travel-orders/work-plan-org-chart-path${qs}`;
      async function loadOnce(timeoutMs: number) {
        const res = await fetchTravelOrderWithTimeout(
          url,
          { cache: "no-store" },
          timeoutMs,
        );
        const body = (await res
          .json()
          .catch(() => ({}))) as WorkPlanOrgChartApprovalPath & {
          error?: string;
          requestingPartyRequired?: boolean;
          sharedParentIndividualPath?: boolean;
          sharedParentName?: string | null;
        };
        return { res, body };
      }
      try {
        let result: Awaited<ReturnType<typeof loadOnce>>;
        try {
          result = await loadOnce(45_000);
        } catch {
          result = await loadOnce(45_000);
        }
        const { res, body } = result;
        if (cancelled) return;
        if (!res.ok) {
          // No party yet: expected until the requestor picks a team, unless
          // they qualify for the shared-parent individual path.
          if (!partyId && body.requestingPartyRequired !== false) {
            setOrgPathError(null);
            setOrgPath(null);
            setDraft((prev) =>
              prev.workPlan.sharedParentIndividualPath
                ? {
                    ...prev,
                    workPlan: {
                      ...prev.workPlan,
                      sharedParentIndividualPath: false,
                    },
                  }
                : prev,
            );
            return;
          }
          setOrgPathError(
            body.error ?? "Could not load org-chart recommendations.",
          );
          setOrgPath(null);
          return;
        }
        const seats = uniqueWorkPlanApprovalPathSeats(body.seats ?? [], {
          dropUnresolvedWhenAnyResolved: true,
        });
        if (
          typeof body.budgetApprovalThreshold === "number" &&
          Number.isFinite(body.budgetApprovalThreshold) &&
          body.budgetApprovalThreshold >= 0
        ) {
          setParentBudgetThreshold(body.budgetApprovalThreshold);
        }
        // A changed requestor/PIC/personnel set genuinely changes the chain:
        // re-apply the new seats so no recommended approver is lost on submit.
        const forceReapply = recommendationInputsRef.current !== inputsKey;
        recommendationInputsRef.current = inputsKey;
        setOrgPathError(body.error?.trim() || null);
        const nextOrgPath = { ...body, seats };
        orgPathRef.current = nextOrgPath;
        setOrgPath(nextOrgPath);
        if (body.sharedParentIndividualPath === true && !partyId) {
          const label = body.sharedParentName?.trim()
            ? `Reports to ${body.sharedParentName.trim()}`
            : "Shared parent path";
          setDraft((prev) => ({
            ...prev,
            workPlan: {
              ...prev.workPlan,
              sharedParentIndividualPath: true,
              requestingPartySectionId: null,
              requestingParty: label,
            },
          }));
        } else if (partyId) {
          setDraft((prev) =>
            prev.workPlan.sharedParentIndividualPath
              ? {
                  ...prev,
                  workPlan: {
                    ...prev.workPlan,
                    sharedParentIndividualPath: false,
                  },
                }
              : prev,
          );
        }
        // Ensure recommended people appear in the picker list.
        setAllAgents((prev) => {
          const byId = new Map(prev.map((a) => [a.id, a]));
          for (const seat of seats) {
            const id = seat?.agentId?.trim() || "";
            if (!id) continue;
            const designation = collapseDuplicateDesignation(seat.hint) || null;
            const existing = byId.get(id);
            if (existing) {
              byId.set(id, {
                ...existing,
                subtitle:
                  collapseDuplicateDesignation(
                    designation || existing.subtitle || "",
                  ) || null,
              });
              continue;
            }
            byId.set(id, {
              id,
              name: seat.agentName?.trim() || "Approver",
              email: null,
              orgChartLayer: seat.orgChartLayer,
              subtitle: designation,
            });
          }
          const confirmerId =
            body.recommendedConfirmation?.agentId?.trim() || "";
          if (confirmerId && !byId.has(confirmerId)) {
            byId.set(confirmerId, {
              id: confirmerId,
              name:
                body.recommendedConfirmation?.agentName?.trim() || "Confirmer",
              email: null,
              subtitle:
                collapseDuplicateDesignation(
                  body.recommendedConfirmation?.sectionName ||
                    body.recommendedConfirmation?.hint ||
                    "",
                ) || null,
            });
          }
          const headId = body.defaults?.departmentHeadAgentId?.trim() || "";
          if (headId && !byId.has(headId)) {
            byId.set(headId, {
              id: headId,
              name: body.defaults?.departmentHeadName?.trim() || "Team head",
              email: null,
            });
          }
          return [...byId.values()];
        });
        // Prefill empty seats; re-apply when requestor/PIC/personnel changed.
        setDraft((prev) => {
          const picWasEmpty = !prev.workPlan.personInChargeAgentId?.trim();
          let next = applyWorkPlanRequestorDefaults(prev, body.defaults);
          const defaultPicId =
            body.defaults?.departmentHeadAgentId?.trim() || "";
          const defaultPicName =
            body.defaults?.departmentHeadName?.trim() || "";
          if (replacingPartyDefaultPic && defaultPicId) {
            next = {
              ...next,
              workPlan: {
                ...next.workPlan,
                personInChargeAgentId: defaultPicId,
                personInChargeName: defaultPicName || null,
              },
            };
            autoPicAgentIdRef.current = defaultPicId;
          } else if (picWasEmpty && defaultPicId) {
            autoPicAgentIdRef.current = defaultPicId;
          }
          if (
            (replacingPartyDefaultPic || picWasEmpty) &&
            defaultPicId &&
            partyId
          ) {
            next = {
              ...next,
              workPlan: {
                ...next.workPlan,
                personInChargeAutoAssigned: true,
                personInChargeAutoPartySectionId: partyId,
              },
            };
          }
          if (partyId) autoPicPartySectionIdRef.current = partyId;
          if (typeof body.cooIncluded === "boolean") {
            next = {
              ...next,
              workPlan: { ...next.workPlan, cooIncluded: body.cooIncluded },
            };
          }
          if (forceReapply || !next.confirmationByAgentId.trim()) {
            const confirmerId =
              body.recommendedConfirmation?.agentId?.trim() || "";
            if (confirmerId)
              next = { ...next, confirmationByAgentId: confirmerId };
          }
          const hasFilled = next.approvalLevels.some((l) => l.agentId.trim());
          const levels = buildWorkPlanApprovalLevelsFromSeats(seats);
          if (levels.length === 0) return next;
          if (hasFilled && !forceReapply) {
            if (next.approvalLevels.length === levels.length) {
              const reconciled = levels.map((level, index) => {
                const existing = next.approvalLevels[index];
                return existing?.agentId.trim() ? existing : level;
              });
              const unchanged = reconciled.every(
                (level, index) =>
                  level.agentId === next.approvalLevels[index]?.agentId &&
                  level.level === next.approvalLevels[index]?.level,
              );
              return unchanged ? next : { ...next, approvalLevels: reconciled };
            }

            // Keep manual selections for seats that still exist, but drop stale
            // empty levels when the refreshed path is shorter (for example, a
            // requester who is also the team Lead and has no parent-team Lead).
            const reconciled = levels.map((level, index) => {
              const existing = next.approvalLevels[index];
              const oldSeat = orgPathRef.current?.seats?.find(
                (seat) => seat.sequenceLevel === level.level,
              );
              const newSeat = seats.find(
                (seat) => seat.sequenceLevel === level.level,
              );
              const sameRecommendedPerson = Boolean(
                oldSeat &&
                  newSeat &&
                  ((oldSeat.agentId?.trim() &&
                    oldSeat.agentId?.trim() === newSeat.agentId?.trim()) ||
                    (oldSeat.mergedSourceUserId?.trim() &&
                      oldSeat.mergedSourceUserId?.trim() ===
                        newSeat.mergedSourceUserId?.trim())),
              );
              return existing?.agentId.trim() && sameRecommendedPerson
                ? { ...level, agentId: existing.agentId }
                : level;
            });
            return { ...next, approvalLevels: reconciled };
          }
          return { ...next, approvalLevels: levels };
        });
      } catch {
        if (!cancelled) {
          setOrgPathError("Could not load org-chart recommendations.");
          setOrgPath(null);
        }
      } finally {
        if (!cancelled) setOrgPathLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    open,
    companyScopeAgentId,
    workPlanPicAgentId,
    personnelAgentIdsKey,
    draft.workPlan.requestingPartySectionId,
    budgetTotal,
    parentBudgetThreshold,
  ]);

  useEffect(() => {
    if (!open || !companyScopeAgentId) return;
    setDraft((prev) => {
      const hasNamedPersonnel = prev.workPlan.personnel.some((p) =>
        p.name.trim(),
      );
      if (hasNamedPersonnel) return prev;
      const self = allAgents.find((a) => a.id === companyScopeAgentId);
      if (!self) return prev;
      const personnel = [
        emptyPersonnelRow({
          agentId: self.id,
          name: self.name,
          positionDepartment:
            (self.subtitle ?? "").trim() || prev.workPlan.requestingParty,
          responsibilityRole: "Requestor",
        }),
      ];
      return {
        ...prev,
        workPlan: {
          ...prev.workPlan,
          personnel,
          totalPersonnel: 1,
          personnelMode: prev.workPlan.personnelMode || "only_me",
        },
      };
    });
  }, [open, companyScopeAgentId, allAgents]);

  /** Explicit Save draft: account copy when online, device copy offline. */
  async function saveDraft() {
    if (!isBrowserOnline()) {
      await saveDraftLocal();
      return;
    }
    setDraftSaving(true);
    setError(null);
    try {
      const saved = await saveWorkPlanDraft({ id: serverDraftId, draft });
      setServerDraftId(saved.id);
      // The account copy is now the source of truth; drop the device backup.
      void deleteOfflineDraft(localDraftId).catch(() => undefined);
      setDraftNotice("Draft saved to your account. Resume it from Work Plans.");
      onDraftSaved?.();
    } catch (err) {
      if (isTravelOrderNetworkFailure(err)) {
        await saveDraftLocal();
        return;
      }
      setError(err instanceof Error ? err.message : "Could not save draft.");
    } finally {
      setDraftSaving(false);
    }
  }

  /** Offline fallback for Save draft — device-local copy (no autosave). */
  async function saveDraftLocal() {
    setDraftSaving(true);
    setError(null);
    try {
      await saveOfflineDraft({
        localId: localDraftId,
        mainTaskName: effectiveMainTask,
        scopedCompanyTeamId: scopedCompanyTeamId ?? null,
        companyScopeAgentId,
        workPlanDraft: draft,
        draft: null,
        attachmentNames: [],
        syncStatus: "draft",
      });
      setDraftNotice("Draft saved. You can resume it from Travel Orders.");
      onDraftSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save draft.");
    } finally {
      setDraftSaving(false);
    }
  }

  // Snapshot rule: once seats exist on the draft, org-path refresh must not
  // rewrite agent IDs (chart edits / re-fetch). Empty drafts get initial seats;
  // user "Apply recommendations" overwrites explicitly.
  useEffect(() => {
    if (!orgPath?.seats?.length) return;
    setDraft((current) => {
      if (current.approvalLevels.length === 0) {
        return {
          ...current,
          approvalLevels: buildWorkPlanApprovalLevelsFromSeats(orgPath.seats),
        };
      }
      const next = current.approvalLevels.map((level) =>
        level.optional ? { ...level, optional: false } : level,
      );
      const same = next.every(
        (level, i) =>
          level.optional === current.approvalLevels[i]?.optional &&
          level.agentId === current.approvalLevels[i]?.agentId &&
          level.level === current.approvalLevels[i]?.level,
      );
      if (same) return current;
      return { ...current, approvalLevels: next };
    });
  }, [orgPath]);

  function setLayoutMode(mode: WorkPlanLayoutMode) {
    setDraft((prev) => {
      if (prev.layoutMode === mode) return prev;
      return { ...prev, layoutMode: mode };
    });
    if (mode === "simple") setGatePassIncluded(true);
    if (mode === "full") {
      const incomplete = firstIncompleteStepId();
      setWizardStepId(incomplete ?? "general");
    }
    setError(null);
  }

  async function submit() {
    const layoutMode: WorkPlanLayoutMode =
      draft.layoutMode === "simple" ? "simple" : "full";
    // Ensure seat structure exists before validate when org path loaded but levels empty.
    let draftToValidate = draft;
    if (draft.approvalLevels.length === 0 && orgPath?.seats?.length) {
      draftToValidate = {
        ...draft,
        approvalLevels: buildWorkPlanApprovalLevelsFromSeats(orgPath.seats),
      };
      setDraft(draftToValidate);
    } else if (draft.approvalLevels.length === 0) {
      draftToValidate = {
        ...draft,
        approvalLevels: [{ level: 1, agentId: "", optional: false }],
      };
      setDraft(draftToValidate);
    }

    if (layoutMode === "simple") {
      draftToValidate = applyWorkPlanSimpleSubmitDefaults(draftToValidate);
      setDraft(draftToValidate);
    } else {
      draftToValidate = {
        ...draftToValidate,
        layoutMode: "full",
        workPlan: {
          ...draftToValidate.workPlan,
          layoutMode: "full",
        },
      };
      setDraft(draftToValidate);
    }

    const validationError = validateWorkPlanDraft(draftToValidate, {
      mode: layoutMode,
    });
    if (validationError) {
      setError(validationError);
      if (layoutMode === "full") {
        const incomplete = firstIncompleteStepId();
        if (incomplete) setWizardStepId(incomplete);
      }
      return;
    }

    const wantAbsentFirst =
      markFirstApproverAbsent && canMarkFirstApproverAbsentAtIntake;
    if (wantAbsentFirst && !firstApproverAbsentRemarks.trim()) {
      setError(
        "Add remarks explaining why the first approver is not present, or uncheck that option.",
      );
      if (layoutMode === "full") setWizardStepId("approval");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const orderRequest = deriveWorkPlanOrderRequest(draftToValidate.workPlan);
      const form = new FormData();
      form.set(
        "title",
        effectiveMainTask.trim().replace(/\s+/g, " ").toUpperCase() ||
          "TRAVEL ORDER",
      );
      form.set("mainTask", effectiveMainTask.trim());
      form.set("orderRequest", orderRequest);
      form.set("layoutMode", layoutMode);
      form.set("workPlanJson", JSON.stringify(draftToValidate.workPlan));
      form.set(
        "approvalLevels",
        JSON.stringify(
          levelsWithLabels(draftToValidate.approvalLevels, orgPath?.seats),
        ),
      );
      if (draftToValidate.confirmationByAgentId.trim()) {
        form.set(
          "confirmationByAgentId",
          draftToValidate.confirmationByAgentId.trim(),
        );
      }
      if (scopedCompanyTeamId)
        form.set("scopedCompanyTeamId", scopedCompanyTeamId);
      if (wantAbsentFirst) {
        form.set("absentFirstApprover", "1");
        form.set(
          "absentFirstApproverRemarks",
          firstApproverAbsentRemarks.trim(),
        );
      }

      const payloadEntries: Record<string, string> = {};
      for (const [k, v] of form.entries()) {
        if (typeof v === "string") payloadEntries[k] = v;
      }

      async function queueOfflineCreate() {
        await queueFieldAssignmentCreate({
          draftRow: {
            localId: localDraftId,
            mainTaskName: effectiveMainTask,
            scopedCompanyTeamId: scopedCompanyTeamId ?? null,
            companyScopeAgentId,
            workPlanDraft: draftToValidate,
            draft: null,
            attachmentNames: [],
            syncStatus: "pending",
          },
          payload: payloadEntries,
          attachments: [],
        });
        setQueuedOffline(true);
        onCreated({ kpiId: localDraftId, offlineQueued: true });
        onClose();
      }

      if (!isBrowserOnline()) {
        await queueOfflineCreate();
        return;
      }

      try {
        // Cold Next.js compile of this route can exceed 8s in dev; match list-fetch budgets.
        const res = await fetchTravelOrderWithTimeout(
          "/api/kpi-maintenance/field-assignment",
          { method: "POST", body: form },
          45_000,
        );
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
          kpi?: { id?: string };
          travelOrder?: { id?: string };
          linkedRfp?: { id?: string } | null;
        };
        if (!res.ok) {
          setError(body.error ?? "Could not create the travel order.");
          return;
        }
        const kpiId = body.kpi?.id;
        if (!kpiId) {
          setError("Travel order was created but the task id was missing.");
          return;
        }
        void deleteOfflineDraft(localDraftId).catch(() => undefined);
        if (serverDraftId) {
          void deleteWorkPlanDraft(serverDraftId).catch(() => undefined);
        }
        onCreated({
          kpiId,
          travelOrderId: body.travelOrder?.id ?? null,
          linkedRfpTicketId: body.linkedRfp?.id ?? null,
        });
        onClose();
      } catch (err) {
        if (isTravelOrderNetworkFailure(err)) {
          await queueOfflineCreate();
          return;
        }
        throw err;
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not create the travel order. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  function applyOrgChartRecommendations() {
    if (orgPath?.blockingError) return;
    if (!orgPath?.seats?.length && !orgPath?.recommendedConfirmation?.agentId)
      return;
    const seats = orgPath.seats ?? [];
    const confirmerId = orgPath.recommendedConfirmation?.agentId?.trim() || "";
    const partyId = (draft.workPlan.requestingPartySectionId ?? "").trim();
    setDraft((prev) => {
      const levels = seats.length
        ? buildWorkPlanApprovalLevelsFromSeats(seats)
        : [];
      return {
        ...prev,
        workPlan: {
          ...prev.workPlan,
          approvalPathAudit: {
            requestingPartySectionId: partyId,
            approverAgentIds: levels
              .map((level) => level.agentId)
              .filter(Boolean),
            confirmerAgentId: confirmerId,
            recordedAt: new Date().toISOString(),
          },
        },
        approvalLevels: levels.length > 0 ? levels : prev.approvalLevels,
        confirmationByAgentId: confirmerId || prev.confirmationByAgentId,
      };
    });
    setError(null);
  }

  /** Gate Pass on/off also keeps the legacy `includesTravel` alias in sync. */
  function setGatePassIncluded(checked: boolean) {
    setDraft((prev) => ({
      ...prev,
      workPlan: {
        ...prev.workPlan,
        gatePassIncluded: checked,
        includesTravel: checked,
        travel: checked
          ? (prev.workPlan.travel ??
            emptyWorkPlanTravelBlock({
              driverPresent: prev.workPlan.driverPresent,
            }))
          : prev.workPlan.travel,
      },
    }));
  }

  function setGatePassTimes(next: TravelOrderGatePassDraft) {
    setDraft((prev) => ({
      ...prev,
      workPlan: {
        ...prev.workPlan,
        gatePassIncluded: true,
        includesTravel: true,
        travel: emptyWorkPlanTravelBlock({
          ...(prev.workPlan.travel ?? undefined),
          driverPresent: prev.workPlan.driverPresent,
          estDepartureAt: next.estDepartureAt,
          estArrivalAt: next.estArrivalAt,
        }),
      },
    }));
  }

  function updateApprovalLevel(level: number, agentId: string) {
    setDraft((prev) => ({
      ...prev,
      approvalLevels: prev.approvalLevels.map((lvl) =>
        lvl.level === level ? { ...lvl, agentId } : lvl,
      ),
    }));
  }

  const requestorAbsentFirstControls = canMarkFirstApproverAbsentAtIntake ? (
    <div className="space-y-2 rounded-xl border border-amber-300/50 bg-amber-500/[0.06] px-3 py-2.5 dark:border-amber-500/30">
      <label className="inline-flex items-start gap-2 text-sm font-semibold text-amber-950 dark:text-amber-100">
        <input
          type="checkbox"
          className="mt-0.5 max-sm:size-5"
          checked={markFirstApproverAbsent}
          disabled={busy}
          onChange={(e) => {
            setMarkFirstApproverAbsent(e.target.checked);
            if (!e.target.checked) setFirstApproverAbsentRemarks("");
          }}
        />
        <span>First approver not present</span>
      </label>
      <p className="text-xs text-zinc-600 dark:text-zinc-400">
        As requestor you can mark {firstApproverDisplayName} as not present
        before submit. Uses the same on-path / drop rules as seat holders.
      </p>
      {markFirstApproverAbsent ? (
        <textarea
          value={firstApproverAbsentRemarks}
          rows={2}
          maxLength={2000}
          disabled={busy}
          placeholder="Required — why the first approver is not present"
          onChange={(event) =>
            setFirstApproverAbsentRemarks(event.target.value)
          }
          className="w-full rounded-md border border-zinc-300 bg-white px-2.5 py-2 text-xs text-zinc-900 outline-none focus:border-orange-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
        />
      ) : null}
    </div>
  ) : null;

  function requestClose() {
    if (
      offlineDraftHasContent({
        workPlanDraft: draft,
        draft: null,
        attachmentNames: [],
      })
    ) {
      setConfirmDiscardDraft(true);
      return;
    }
    onClose();
  }

  const body = (
    <>
      {!online ? <TravelOrderOfflineBanner /> : null}
      {queuedOffline ? (
        <p className="rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-950 dark:text-amber-100">
          Travel Order saved offline and queued for sync.
        </p>
      ) : null}
      {draftNotice ? (
        <p className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-950 dark:text-emerald-100">
          {draftNotice}
        </p>
      ) : null}
      {error ? (
        <p className="rounded-lg border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-800 dark:text-red-200">
          {error}
        </p>
      ) : null}

      <div className="-mx-1 space-y-3 border-b border-zinc-200 bg-white px-3 py-3 dark:border-zinc-800 dark:bg-zinc-950">
        <div
          className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-700 dark:bg-zinc-900"
          role="group"
          aria-label="Work Plan layout"
        >
          {(
            [
              { id: "simple", label: "Trip Ticket" },
              { id: "full", label: "Work Plan" },
            ] as const
          ).map((option) => (
            <button
              key={option.id}
              type="button"
              disabled={busy}
              onClick={() => setLayoutMode(option.id)}
              className={cn(
                "rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
                layoutMode === option.id
                  ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-950 dark:text-zinc-50"
                  : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200",
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
          <div className="min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900">
            <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              {isSimpleLayout ? "Purpose" : "Activity"}
            </span>
            <p
              className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100"
              title={
                isSimpleLayout
                  ? draft.workPlan.purposeObjective
                  : draft.workPlan.activityProposedWorkPlan
              }
            >
              {(isSimpleLayout
                ? draft.workPlan.purposeObjective
                : draft.workPlan.activityProposedWorkPlan
              ).trim() || "Not set"}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900">
            <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              Personnel
            </span>
            <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {personnelCount}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900">
            <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              Budget
            </span>
            <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {budgetSkipped
                ? "No Budget Needed"
                : `₱${formatWorkPlanAmount(budgetTotal) || "0.00"}`}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900">
            <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              Approvers
            </span>
            <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {approversFilled}/{approversTotal} required
            </p>
          </div>
        </div>
        {!isSimpleLayout ? (
          <>
            <div className="h-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
              <div
                className="h-full rounded-full bg-orange-600 transition-[width]"
                style={{ width: `${wizardProgress}%` }}
              />
            </div>
            <WorkPlanSectionChecklist
              completeById={completeById}
              activeId={wizardStep.id}
              onSelect={goToStep}
            />
          </>
        ) : null}
      </div>

      {isSimpleLayout ? (
        <WorkPlanSimpleIntake
          meta={draft.workPlan}
          agents={allAgents}
          refreshRoster={refreshWorkPlanRoster}
          disabled={busy}
          requestor={requestorAgent}
          requestorDefaults={orgPath?.defaults ?? null}
          onChange={(workPlan) => setDraft((prev) => ({ ...prev, workPlan }))}
          approvalsSlot={
            <div className="space-y-3">
              <WorkPlanApprovalRecommendationGuide
                seats={orgPath?.seats ?? []}
                approvalLevels={approvalLevels}
                users={approvalAgents}
                confirmationAgentId={draft.confirmationByAgentId}
                onApprovalChange={updateApprovalLevel}
                onConfirmationChange={(agentId) =>
                  setDraft((prev) => ({
                    ...prev,
                    confirmationByAgentId: agentId,
                  }))
                }
                requestorOrgLayer={orgPath?.requestorOrgLayer ?? null}
                requestingPartyName={
                  orgPath?.requestingPartyName ?? draft.workPlan.requestingParty
                }
                confirmation={
                  orgPath?.recommendedConfirmation?.agentId?.trim() ||
                  orgPath?.recommendedConfirmation?.agentName?.trim()
                    ? orgPath.recommendedConfirmation
                    : null
                }
                loading={orgPathLoading}
                error={orgPathError ?? orgPath?.blockingError ?? null}
                disabled={busy || Boolean(orgPath?.blockingError)}
                usedFallback={orgPath?.usedFallback ?? true}
                onApply={applyOrgChartRecommendations}
              />
              {requestorAbsentFirstControls}
              <div className="space-y-3 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-sm text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200">
                <p className="font-semibold">Gate Pass</p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Trip Tickets always include a Gate Pass. Enter the estimated
                  departure and arrival for the trip.
                </p>
                <div className="rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-700 dark:bg-zinc-950/40">
                  <TravelOrderGatePassFields
                    value={{ ...gatePassDraft, included: true }}
                    onChange={setGatePassTimes}
                    disabled={busy}
                  />
                </div>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Approvals run in the order listed. Only the people saved on this
                work plan can approve — org chart changes later do not rewrite
                this list.
              </p>
            </div>
          }
        />
      ) : (
        <div className="space-y-3">
          <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-orange-700 dark:text-orange-300">
            {wizardStep.title}
          </h3>

          {wizardStep.id === "general" ||
          wizardStep.id === "details" ||
          wizardStep.id === "people" ||
          wizardStep.id === "budget" ||
          wizardStep.id === "justification" ||
          wizardStep.id === "results" ? (
            <WorkPlanFormFields
              meta={draft.workPlan}
              agents={allAgents}
              refreshRoster={refreshWorkPlanRoster}
              disabled={busy}
              requestor={requestorAgent}
              requestorDefaults={orgPath?.defaults ?? null}
              sectionId={wizardStep.id}
              onChange={(workPlan) =>
                setDraft((prev) => ({ ...prev, workPlan }))
              }
            />
          ) : null}

          {wizardStep.id === "approval" ? (
            <div className="space-y-3">
              <WorkPlanApprovalRecommendationGuide
                seats={orgPath?.seats ?? []}
                approvalLevels={approvalLevels}
                users={approvalAgents}
                confirmationAgentId={draft.confirmationByAgentId}
                onApprovalChange={updateApprovalLevel}
                onConfirmationChange={(agentId) =>
                  setDraft((prev) => ({
                    ...prev,
                    confirmationByAgentId: agentId,
                  }))
                }
                requestorOrgLayer={orgPath?.requestorOrgLayer ?? null}
                requestingPartyName={
                  orgPath?.requestingPartyName ?? draft.workPlan.requestingParty
                }
                confirmation={
                  orgPath?.recommendedConfirmation?.agentId?.trim() ||
                  orgPath?.recommendedConfirmation?.agentName?.trim()
                    ? orgPath.recommendedConfirmation
                    : null
                }
                loading={orgPathLoading}
                error={orgPathError ?? orgPath?.blockingError ?? null}
                disabled={busy || Boolean(orgPath?.blockingError)}
                usedFallback={orgPath?.usedFallback ?? true}
                onApply={applyOrgChartRecommendations}
              />
              {requestorAbsentFirstControls}
              <div className="space-y-3 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-sm text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200">
                <fieldset className="space-y-2" disabled={busy}>
                  <legend className="font-semibold">Departing from</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { fromHq: true, label: "From HQ", hint: "Gate Pass is present" },
                        { fromHq: false, label: "Not From HQ", hint: "No Gate Pass" },
                      ] as const
                    ).map((option) => {
                      const selected = gatePassIncluded === option.fromHq;
                      return (
                        <label
                          key={option.label}
                          className={cn(
                            "flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 transition max-sm:min-h-11",
                            selected
                              ? "border-orange-500/60 bg-orange-500/10 ring-1 ring-orange-500/30"
                              : "border-zinc-200 bg-white hover:border-orange-300/60 dark:border-zinc-700 dark:bg-zinc-950/40",
                          )}
                        >
                          <input
                            type="radio"
                            name="work-plan-departure"
                            className="mt-0.5 accent-orange-600 max-sm:size-5"
                            checked={selected}
                            onChange={() => setGatePassIncluded(option.fromHq)}
                          />
                          <span className="min-w-0">
                            <span className="block font-semibold">{option.label}</span>
                            <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                              {option.hint}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
                {gatePassIncluded ? (
                  <div className="rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-700 dark:bg-zinc-950/40">
                    <TravelOrderGatePassFields
                      value={gatePassDraft}
                      onChange={setGatePassTimes}
                      disabled={busy}
                    />
                  </div>
                ) : null}
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Approvals run in the order listed. Only the people saved on this
                work plan can approve — org chart changes later do not rewrite
                this list. After all approvers sign, the confirmer closes the
                work plan. Every seat is required; you can change any suggested
                person
                {orgPath?.cooIncluded
                  ? ". COO is included, so the COO seat is in the sequence."
                  : "."}
              </p>
            </div>
          ) : null}
        </div>
      )}

      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 pt-3 max-sm:[&_button]:min-h-11 dark:border-zinc-800",
          variant === "page" &&
            "max-sm:sticky max-sm:bottom-0 max-sm:z-20 max-sm:-mx-4 max-sm:bg-white/95 max-sm:px-4 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))] max-sm:backdrop-blur dark:max-sm:bg-surface/95",
        )}
      >
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={busy || draftSaving}
            onClick={requestClose}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy || draftSaving}
            onClick={() => void saveDraft()}
          >
            {draftSaving ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
            ) : null}
            Save draft
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          {!isSimpleLayout ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy || draftSaving || isFirstStep}
              onClick={goBack}
            >
              <ChevronLeft className="mr-1 h-3.5 w-3.5" />
              Back
            </Button>
          ) : null}
          {isSimpleLayout || isLastStep ? (
            <Button
              type="button"
              disabled={busy || draftSaving}
              onClick={() => void submit()}
            >
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Submit for approval
            </Button>
          ) : (
            <Button
              type="button"
              disabled={busy || draftSaving}
              onClick={goNext}
            >
              Next
              <ChevronRight className="ml-1 h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>

      {confirmDiscardDraft ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-4 shadow-xl dark:border-zinc-700 dark:bg-zinc-950">
            <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Discard this draft?
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Unsaved changes will be lost unless you save a draft first.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmDiscardDraft(false)}
              >
                Keep editing
              </Button>
              <Button
                type="button"
                onClick={() => {
                  setConfirmDiscardDraft(false);
                  onClose();
                }}
              >
                Discard
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );

  if (variant === "page") {
    return (
      <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-surface sm:p-5">
        {body}
      </div>
    );
  }

  return (
    <TaskBoardPopup
      open={open}
      onClose={requestClose}
      title="Travel Order for Management Approval"
      size="xl"
    >
      {body}
    </TaskBoardPopup>
  );
}
