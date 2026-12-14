import { Prisma } from "@prisma/client/primary";
import { prisma } from "@/modules/platform/db/prisma";
import {
  deriveWorkPlanOrderRequest,
  emptyWorkPlanDraft,
  type WorkPlanDraft,
  type WorkPlanSavedDraftDto,
} from "@/modules/work-plans/work-plan";

type WorkPlanDraftRow = {
  id: string;
  companyTeamId: string | null;
  payload: unknown;
  createdAt: Date;
  updatedAt: Date;
};

const DRAFT_SELECT = {
  id: true,
  companyTeamId: true,
  payload: true,
  createdAt: true,
  updatedAt: true,
} as const;

/** Coerce a stored/JSON payload into a complete WorkPlanDraft (never throws). */
export function parseWorkPlanDraftPayload(raw: unknown): WorkPlanDraft {
  const body = (raw && typeof raw === "object" ? raw : {}) as {
    workPlan?: unknown;
    approvalLevels?: unknown;
    confirmationByAgentId?: unknown;
    layoutMode?: unknown;
  };
  return emptyWorkPlanDraft({
    workPlan: (body.workPlan && typeof body.workPlan === "object"
      ? body.workPlan
      : {}) as WorkPlanDraft["workPlan"],
    approvalLevels: Array.isArray(body.approvalLevels)
      ? (body.approvalLevels as WorkPlanDraft["approvalLevels"])
      : [],
    confirmationByAgentId:
      typeof body.confirmationByAgentId === "string" ? body.confirmationByAgentId : "",
    layoutMode:
      body.layoutMode === "simple" || body.layoutMode === "full"
        ? body.layoutMode
        : undefined,
  });
}

function toDto(row: WorkPlanDraftRow): WorkPlanSavedDraftDto {
  const draft = parseWorkPlanDraftPayload(row.payload);
  return {
    id: row.id,
    title: deriveWorkPlanOrderRequest(draft.workPlan).trim() || "Untitled Work Plan",
    companyTeamId: row.companyTeamId,
    draft,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function draftToJson(draft: WorkPlanDraft): Prisma.InputJsonValue {
  return JSON.parse(
    JSON.stringify({
      workPlan: draft.workPlan,
      approvalLevels: draft.approvalLevels,
      confirmationByAgentId: draft.confirmationByAgentId,
      layoutMode: draft.layoutMode === "simple" ? "simple" : "full",
    }),
  ) as Prisma.InputJsonValue;
}

export async function listWorkPlanDraftsForAgent(
  agentId: string,
): Promise<WorkPlanSavedDraftDto[]> {
  const rows = await prisma.workPlanDraft.findMany({
    where: { ownerAgentId: agentId },
    orderBy: { updatedAt: "desc" },
    take: 50,
    select: DRAFT_SELECT,
  });
  return rows.map(toDto);
}

export async function getWorkPlanDraftForAgent(
  agentId: string,
  id: string,
): Promise<WorkPlanSavedDraftDto | null> {
  const row = await prisma.workPlanDraft.findFirst({
    where: { id, ownerAgentId: agentId },
    select: DRAFT_SELECT,
  });
  return row ? toDto(row) : null;
}

/** Create a new draft, or update one the caller owns. `null` = id not owned/not found. */
export async function saveWorkPlanDraftForAgent(input: {
  agentId: string;
  companyTeamId: string | null;
  id?: string | null;
  draft: WorkPlanDraft;
}): Promise<WorkPlanSavedDraftDto | null> {
  const payload = draftToJson(input.draft);
  const id = input.id?.trim() || "";

  if (id) {
    const existing = await prisma.workPlanDraft.findFirst({
      where: { id, ownerAgentId: input.agentId },
      select: { id: true },
    });
    if (!existing) return null;
    const row = await prisma.workPlanDraft.update({
      where: { id: existing.id },
      data: { payload, companyTeamId: input.companyTeamId },
      select: DRAFT_SELECT,
    });
    return toDto(row);
  }

  const row = await prisma.workPlanDraft.create({
    data: {
      ownerAgentId: input.agentId,
      companyTeamId: input.companyTeamId,
      payload,
    },
    select: DRAFT_SELECT,
  });
  return toDto(row);
}

export async function deleteWorkPlanDraftForAgent(
  agentId: string,
  id: string,
): Promise<boolean> {
  const result = await prisma.workPlanDraft.deleteMany({
    where: { id, ownerAgentId: agentId },
  });
  return result.count > 0;
}
