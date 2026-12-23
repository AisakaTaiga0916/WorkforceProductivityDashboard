import { KpiFrequency } from "@prisma/client/primary";
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/access";
import { permissionDenied } from "@/modules/platform/rbac/permissions";
import { moduleDisabledResponse } from "@/modules/platform/settings/system-modules-db";
import {
  applyPillarOnlyTaskCreate,
  setTaskCount,
  wrapForPersist,
  markFieldAssignmentTask,
} from "@/modules/tasks/kpi-subkpis";
import { resolveOpsPermissions } from "@/lib/ops-permissions";
import { prisma } from "@/modules/platform/db/prisma";
import { resolveAgentDesignatedCompanyId } from "@/modules/platform/scope/staff-company-scope";
import {
  agentIdsFromApprovalLevels,
  normalizeApprovalLevelsForStore,
  type TravelOrderApprovalLevelDraft,
} from "@/modules/work-plans/travel-order";
import {
  createTravelOrderWithLocations,
  serializeTravelOrder,
  updateTravelOrderAttachments,
} from "@/modules/work-plans/travel-order-db";
import {
  MAX_TRAVEL_ORDER_ATTACHMENTS,
  persistTravelOrderAttachment,
  removeTravelOrderUploadDir,
} from "@/modules/work-plans/travel-order-uploads";
import {
  applyWorkPlanSimpleSubmitDefaults,
  deriveWorkPlanOrderRequest,
  emptyWorkPlanDraft,
  emptyWorkPlanMeta,
  normalizeWorkPlanLayoutMode,
  normalizeWorkPlanMetaForStore,
  validateWorkPlanDraft,
  workPlanVenueLabels,
  type WorkPlanMeta,
} from "@/modules/work-plans/work-plan";
import { resolveWorkPlanOrgChartApprovalPath } from "@/modules/work-plans/work-plan-org-chart-path";
import { isValidWorkPlanRequestingParty } from "@/modules/work-plans/work-plan-requesting-party";
import { logWorkPlanActivity } from "@/modules/work-plans/work-plan-activity";
import { routeRequestorAbsentFirstApprover } from "@/modules/work-plans/work-plan-absent-next";
import { getWorkPlanApprovalSettings } from "@/modules/platform/settings/work-plan-approval-settings-db";

/**
 * POST /api/kpi-maintenance/field-assignment
 * Creates a one-off Task Management card + linked Work Plan for Management Approval.
 * Available to all Admin/Personnel; auto-assigns the card to the creator.
 */
export async function POST(req: Request) {
  const { session, unauthorized } = await requireRole(["Admin", "Personnel"]);
  if (unauthorized || !session) return unauthorized;
  const permissionError = await permissionDenied(session, "work_plans.submit");
  if (permissionError) return permissionError;
  const moduleOff = await moduleDisabledResponse("work_plans");
  if (moduleOff) return moduleOff;
  const perms = await resolveOpsPermissions(session);

  const creatorAgentId = perms.operator?.id ?? null;
  if (!creatorAgentId) {
    return NextResponse.json(
      {
        error:
          "Your account is not linked to a personnel record. Cannot create a travel order.",
      },
      { status: 400 },
    );
  }

  const creatorCompanyId =
    await resolveAgentDesignatedCompanyId(creatorAgentId);
  if (!creatorCompanyId) {
    return NextResponse.json(
      {
        error:
          "Your account has no company assignment. Ask an admin to set your company first.",
      },
      { status: 400 },
    );
  }

  const form = await req.formData();
  const workPlanRaw = String(form.get("workPlanJson") ?? "").trim();
  if (!workPlanRaw) {
    return NextResponse.json(
      { error: "Travel Order details are required (workPlanJson)." },
      { status: 400 },
    );
  }

  let workPlanParsed: WorkPlanMeta;
  try {
    workPlanParsed = emptyWorkPlanMeta(
      JSON.parse(workPlanRaw) as Partial<WorkPlanMeta>,
    );
  } catch {
    return NextResponse.json(
      { error: "Invalid workPlanJson." },
      { status: 400 },
    );
  }

  let approvalLevelsDraft: TravelOrderApprovalLevelDraft[] = [];
  const approvalLevelsRaw = String(form.get("approvalLevels") ?? "").trim();
  if (approvalLevelsRaw) {
    try {
      const parsed = JSON.parse(approvalLevelsRaw) as unknown;
      if (!Array.isArray(parsed)) {
        return NextResponse.json(
          { error: "Invalid approvalLevels." },
          { status: 400 },
        );
      }
      approvalLevelsDraft = parsed.map((row, index) => {
        const r = (row ?? {}) as Record<string, unknown>;
        return {
          level:
            typeof r.level === "number" && Number.isFinite(r.level)
              ? Math.floor(r.level)
              : index + 1,
          agentId: typeof r.agentId === "string" ? r.agentId.trim() : "",
          // Work Plans: every seat required — never persist optional flags.
          optional: false,
          alternateAgentIds: Array.isArray(r.alternateAgentIds)
            ? r.alternateAgentIds
                .filter((id): id is string => typeof id === "string")
                .map((id) => id.trim())
                .filter(Boolean)
            : [],
        };
      });
    } catch {
      return NextResponse.json(
        { error: "Invalid approvalLevels." },
        { status: 400 },
      );
    }
  }

  const confirmationByAgentId = String(
    form.get("confirmationByAgentId") ?? "",
  ).trim();
  const layoutMode =
    normalizeWorkPlanLayoutMode(form.get("layoutMode")) ?? "full";
  let draft = emptyWorkPlanDraft({
    workPlan: workPlanParsed,
    approvalLevels: approvalLevelsDraft,
    confirmationByAgentId,
    layoutMode,
  });
  if (layoutMode === "simple") {
    draft = applyWorkPlanSimpleSubmitDefaults(draft);
  } else {
    draft = {
      ...draft,
      layoutMode: "full",
      workPlan: emptyWorkPlanMeta({
        ...draft.workPlan,
        layoutMode: "full",
      }),
    };
  }
  const validationError = validateWorkPlanDraft(draft, { mode: layoutMode });
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  const workPlanMeta = normalizeWorkPlanMetaForStore(draft.workPlan);
  const partyId = workPlanMeta.requestingPartySectionId?.trim() || "";
  const approvalSettings = await getWorkPlanApprovalSettings();
  const sharedParentPathRequested =
    workPlanMeta.sharedParentIndividualPath === true && !partyId;

  if (partyId) {
    if (!(await isValidWorkPlanRequestingParty(creatorAgentId, partyId))) {
      return NextResponse.json(
        { error: "You do not belong in that Team" },
        { status: 403 },
      );
    }
  } else if (!sharedParentPathRequested) {
    return NextResponse.json(
      { error: "Choose a Requesting Party team." },
      { status: 400 },
    );
  }

  const resolvedPath = await resolveWorkPlanOrgChartApprovalPath(
    creatorAgentId,
    {
      requestingPartySectionId: partyId || null,
      picAgentId: workPlanMeta.personInChargeAgentId,
      personnelAgentIds: workPlanMeta.personnel
        .map((row) => row.agentId ?? "")
        .filter(Boolean),
      parentBudgetThreshold: approvalSettings.parentBudgetThreshold,
      hrEligibleTeamIds: approvalSettings.hrEligibleTeamIds,
      dropLastApproverWhenMultiple:
        approvalSettings.dropLastApproverWhenMultiple,
    },
  );
  if (
    sharedParentPathRequested &&
    resolvedPath.sharedParentIndividualPath !== true
  ) {
    return NextResponse.json(
      { error: "Choose a Requesting Party team." },
      { status: 400 },
    );
  }
  if (resolvedPath.sharedParentIndividualPath === true) {
    workPlanMeta.sharedParentIndividualPath = true;
    if (!workPlanMeta.requestingParty.trim()) {
      workPlanMeta.requestingParty = resolvedPath.sharedParentName
        ? `Reports to ${resolvedPath.sharedParentName}`
        : "Shared parent path";
    }
  }
  if (resolvedPath.blockingError) {
    return NextResponse.json(
      { error: resolvedPath.blockingError },
      { status: 400 },
    );
  }
  if (
    !resolvedPath.recommendedConfirmation.agentId &&
    !draft.confirmationByAgentId.trim()
  ) {
    return NextResponse.json(
      {
        error: resolvedPath.sharedParentIndividualPath
          ? "Could not resolve a confirmer for this shared-parent approval path."
          : "The Requesting Party team has no lead or OIC linked to a personnel agent.",
      },
      { status: 400 },
    );
  }
  if (
    !draft.approvalLevels.length ||
    draft.approvalLevels.some((level) => !level.agentId.trim())
  ) {
    return NextResponse.json(
      { error: "Complete every required approval seat before submitting." },
      { status: 400 },
    );
  }
  workPlanMeta.approvalPathAudit = {
    requestingPartySectionId: partyId,
    approverAgentIds: draft.approvalLevels.map((level) => level.agentId.trim()),
    confirmerAgentId: draft.confirmationByAgentId.trim(),
    recordedAt: new Date().toISOString(),
    ...(workPlanMeta.sharedParentIndividualPath
      ? { sharedParentIndividualPath: true }
      : {}),
  };
  console.info(
    "[work-plan-approval-path] submitted snapshot",
    workPlanMeta.approvalPathAudit,
  );
  const orderRequest =
    String(form.get("orderRequest") ?? "").trim() ||
    deriveWorkPlanOrderRequest(workPlanMeta);
  // Preserve optional labels from the client when present.
  let clientLabels: Array<{ level: number; label?: string | null }> = [];
  if (approvalLevelsRaw) {
    try {
      const parsed = JSON.parse(approvalLevelsRaw) as Array<{
        level?: number;
        label?: string | null;
      }>;
      if (Array.isArray(parsed)) {
        clientLabels = parsed.map((row, index) => ({
          level:
            typeof row.level === "number" && Number.isFinite(row.level)
              ? Math.floor(row.level)
              : index + 1,
          label: typeof row.label === "string" ? row.label : null,
        }));
      }
    } catch {
      /* already validated above */
    }
  }
  let approvalLevels = normalizeApprovalLevelsForStore(
    draft.approvalLevels.map((lvl) => {
      const label =
        clientLabels.find((c) => c.level === lvl.level)?.label?.trim() ||
        `Level ${lvl.level}`;
      return { ...lvl, label };
    }),
  );

  const absentFirstRaw = String(form.get("absentFirstApprover") ?? "")
    .trim()
    .toLowerCase();
  const markFirstApproverAbsent =
    absentFirstRaw === "1" ||
    absentFirstRaw === "true" ||
    absentFirstRaw === "yes";
  const absentFirstRemarks = String(
    form.get("absentFirstApproverRemarks") ?? "",
  ).trim();
  if (markFirstApproverAbsent) {
    try {
      approvalLevels = await routeRequestorAbsentFirstApprover({
        levels: approvalLevels,
        remarks: absentFirstRemarks,
        taggedByAgentId: creatorAgentId,
        requestingPartySectionId: partyId,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Could not mark the first approver as not present.";
      return NextResponse.json({ error: message }, { status: 400 });
    }
    workPlanMeta.approvalPathAudit = {
      requestingPartySectionId: partyId,
      approverAgentIds: approvalLevels.map((level) => level.agentId?.trim()).filter((id): id is string => Boolean(id)),
      confirmerAgentId: draft.confirmationByAgentId.trim(),
      recordedAt: new Date().toISOString(),
    };
  }

  const approvedByAgentIds = agentIdsFromApprovalLevels(approvalLevels);

  const mainTask =
    String(form.get("mainTask") ?? "").trim() || orderRequest.slice(0, 160);
  const title =
    mainTask.replace(/\s+/g, " ").toUpperCase() ||
    String(form.get("title") ?? "").trim() ||
    "TRAVEL ORDER";

  const scopedCompanyTeamId = creatorCompanyId;
  const picAgentId = workPlanMeta.personInChargeAgentId?.trim() || null;
  const confirmerId = draft.confirmationByAgentId.trim();

  const [approvers, pic, confirmer] = await Promise.all([
    prisma.agent.findMany({
      where: { id: { in: approvedByAgentIds } },
      select: { id: true },
    }),
    picAgentId
      ? prisma.agent.findUnique({
          where: { id: picAgentId },
          select: { id: true, name: true },
        })
      : Promise.resolve(null),
    prisma.agent.findUnique({
      where: { id: confirmerId },
      select: { id: true },
    }),
  ]);
  if (approvers.length !== approvedByAgentIds.length) {
    return NextResponse.json(
      { error: "One or more selected approvers were not found." },
      { status: 400 },
    );
  }
  if (!confirmer) {
    return NextResponse.json(
      { error: "The selected confirmer was not found." },
      { status: 400 },
    );
  }
  if (picAgentId) {
    if (!pic) {
      return NextResponse.json(
        { error: "Person-in-Charge was not found." },
        { status: 400 },
      );
    }
    if (!workPlanMeta.personInChargeName?.trim()) {
      workPlanMeta.personInChargeName = pic.name;
    }
  }

  const pendingOrderAttachments: File[] = [];
  for (const [key, value] of form.entries()) {
    if (!(value instanceof File) || value.size <= 0) continue;
    if (key === "attachment" || key === "attachments") {
      pendingOrderAttachments.push(value);
    }
  }

  let finalMainTask = mainTask;
  const existing = await prisma.kpiMaintenance.findFirst({
    where: { title, mainTask: finalMainTask },
    select: { id: true },
  });
  if (existing) {
    finalMainTask = `${mainTask} (${new Date().toISOString().slice(0, 16).replace("T", " ")})`;
  }

  const createdBy =
    typeof session.user?.email === "string" && session.user.email.trim()
      ? session.user.email.trim()
      : "admin";
  const createdByRole = perms.isAdminRole ? "Admin" : "Personnel";

  let subKpis = wrapForPersist({ segmented: false, flat: [] });
  subKpis = applyPillarOnlyTaskCreate(
    subKpis,
    {
      checkbox: false,
      screenshots: false,
      screenshotUpload: false,
      numerical: true,
    },
    { numericalTarget: 100 },
  );
  subKpis = setTaskCount(subKpis, 0);
  subKpis = markFieldAssignmentTask(subKpis);

  const kpi = await prisma.kpiMaintenance.create({
    data: {
      title,
      mainTask: finalMainTask,
      isRecurring: false,
      frequency: KpiFrequency.MONTHLY,
      subKpis,
      enableSubtaskAssignees: false,
      scopedCompanyTeamId,
      assignedAgentId: creatorAgentId,
      createdBy,
      createdByRole,
    },
  });

  let travelOrder: Awaited<ReturnType<typeof createTravelOrderWithLocations>>;
  try {
    travelOrder = await createTravelOrderWithLocations({
      kpiMaintenanceId: kpi.id,
      orderRequest,
      workPlanMeta,
      approvedByAgentIds,
      approvalLevels,
      confirmationByAgentId: confirmerId,
      createdBy,
      createdByAgentId: creatorAgentId,
      companyTeamId: scopedCompanyTeamId,
      status: "SUBMITTED",
      locations: workPlanVenueLabels(workPlanMeta).map((label, sortOrder) => ({ label, sortOrder })),
    });
  } catch (err) {
    await prisma.kpiMaintenance
      .delete({ where: { id: kpi.id } })
      .catch(() => undefined);
    const message =
      err instanceof Error ? err.message : "Could not create the travel order.";
    console.error("[field-assignment] work plan create failed:", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }

  try {
    if (pendingOrderAttachments.length > 0) {
      if (pendingOrderAttachments.length > MAX_TRAVEL_ORDER_ATTACHMENTS) {
        throw new Error(
          `You can attach at most ${MAX_TRAVEL_ORDER_ATTACHMENTS} files.`,
        );
      }
      const savedResults = await Promise.all(
        pendingOrderAttachments
          .slice(0, MAX_TRAVEL_ORDER_ATTACHMENTS)
          .map((file) =>
            persistTravelOrderAttachment(kpi.id, travelOrder.id, file),
          ),
      );
      const uploaded = [];
      for (const saved of savedResults) {
        if ("error" in saved) {
          throw new Error(saved.error);
        }
        uploaded.push(saved);
      }
      const nextAttachments = [...(travelOrder.attachments ?? []), ...uploaded];
      await updateTravelOrderAttachments(travelOrder.id, nextAttachments);
      travelOrder = { ...travelOrder, attachments: nextAttachments };
    }
  } catch (err) {
    await prisma.travelOrder
      .delete({ where: { id: travelOrder.id } })
      .catch(() => undefined);
    await prisma.kpiMaintenance
      .delete({ where: { id: kpi.id } })
      .catch(() => undefined);
    await removeTravelOrderUploadDir(kpi.id, travelOrder.id).catch(
      () => undefined,
    );
    const message =
      err instanceof Error
        ? err.message
        : "Could not save work-plan attachments.";
    console.error("[field-assignment] upload/attach failed; rolled back:", err);
    return NextResponse.json({ error: message }, { status: 400 });
  }

  // Phase 1A: Work Plan submit must not create a linked Request for Payment.
  // Standalone RFP remains under Requests. Historical linked tickets stay read-only.

  await logWorkPlanActivity({
    orderId: travelOrder.id,
    kind: "submit",
    summary: "Work Plan submitted for approval",
    actorAgentId: creatorAgentId,
    actorLabel: session.user.name,
    detail: {
      requestingPartySectionId: partyId,
      approvalSeatAgentIds: approvedByAgentIds,
      confirmerAgentId: confirmerId,
      locationCount: travelOrder.locations.length,
      definitionFrozen: true,
    },
  });
  if (markFirstApproverAbsent) {
    await logWorkPlanActivity({
      orderId: travelOrder.id,
      kind: "absent_first",
      summary: "First approver marked not present by requestor at intake",
      actorAgentId: creatorAgentId,
      actorLabel: session.user.name,
      detail: {
        remarks: absentFirstRemarks,
        approvalSeatAgentIds: approvedByAgentIds,
        requestingPartySectionId: partyId,
      },
    });
  }

  return NextResponse.json(
    {
      kpi: { id: kpi.id, isFieldAssignment: true },
      travelOrder: serializeTravelOrder(travelOrder),
    },
    { status: 201 },
  );
}
