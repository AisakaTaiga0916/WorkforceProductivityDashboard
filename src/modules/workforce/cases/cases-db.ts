import { prismaPrimary as prisma } from "@/modules/platform/db/prisma";
import {
  logCaseActivity,
  resolveCaseActorLabel,
} from "@/modules/workforce/cases/case-activity";
import {
  emptyCaseBody,
  freezeCaseBody,
  parseAttachments,
  parseCaseBody,
  parseCaseResponseBody,
  validateCaseBodyForIssue,
  validateTypedResponseForSubmit,
} from "@/modules/workforce/cases/case-body";
import {
  parseRespondByDate,
  respondByIsOnOrAfterToday,
  validateOptionalNotes,
} from "@/modules/workforce/cases/case-validation";
import {
  assertCanAcknowledge,
  assertCanClose,
  assertCanEditDraft,
  assertCanIssue,
  assertCanRespond,
  assertCanReview,
  CaseValidationError,
} from "@/modules/workforce/cases/case-policy";
import { serializeWorkforceCase } from "@/modules/workforce/cases/case-serialize";
import type {
  CaseBody,
  CaseResponseBody,
  WorkforceCaseDto,
  WorkforceCaseStatus,
  WorkforceCaseType,
} from "@/modules/workforce/cases/types";

const agentSelect = { id: true, name: true, email: true } as const;

const caseInclude = {
  issuerAgent: { select: agentSelect },
  recipientAgent: { select: agentSelect },
} as const;

const caseDetailInclude = {
  ...caseInclude,
  events: {
    orderBy: { createdAt: "desc" as const },
    include: { actorAgent: { select: agentSelect } },
  },
};

async function nextCaseNumber(type: WorkforceCaseType): Promise<string> {
  const prefix = type === "IR" ? "IR" : "NTE";
  const year = new Date().getFullYear();
  const count = await prisma.workforceCase.count({
    where: { type, createdAt: { gte: new Date(`${year}-01-01T00:00:00.000Z`) } },
  });
  return `${prefix}-${year}-${String(count + 1).padStart(4, "0")}`;
}

async function reloadCase(caseId: string): Promise<WorkforceCaseDto> {
  const row = await prisma.workforceCase.findUnique({
    where: { id: caseId },
    include: caseDetailInclude,
  });
  if (!row) throw new CaseValidationError("Case not found.");
  return serializeWorkforceCase(row);
}

export async function findWorkforceCaseById(
  id: string,
  opts?: { withEvents?: boolean },
): Promise<WorkforceCaseDto | null> {
  const row = await prisma.workforceCase.findUnique({
    where: { id },
    include: opts?.withEvents ? caseDetailInclude : caseInclude,
  });
  return row ? serializeWorkforceCase(row) : null;
}

export async function createWorkforceCaseDraft(input: {
  type: WorkforceCaseType;
  title: string;
  body?: CaseBody;
  recipientAgentId: string;
  issuerAgentId: string;
  companyTeamId?: string | null;
  createdBy: string;
  linkedIrCaseId?: string | null;
  attachments?: unknown;
}): Promise<WorkforceCaseDto> {
  const body = parseCaseBody(input.type, input.body ?? emptyCaseBody(input.type));
  const actorLabel = await resolveCaseActorLabel(input.issuerAgentId);
  if (input.type === "NTE") {
    await assertLinkedIrCaseValid({
      linkedIrCaseId: input.linkedIrCaseId,
      issuerAgentId: input.issuerAgentId,
    });
  }

  const title =
    input.title.trim() || (input.type === "IR" ? "Incident Report" : "Notice to Explain");
  const attachments = parseAttachments(input.attachments);
  const companyTeamId = input.companyTeamId?.trim() || null;
  const linkedIrCaseId =
    input.type === "NTE" ? input.linkedIrCaseId?.trim() || null : null;

  // Retry on case_number unique collisions from concurrent creates.
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const caseNumber = await nextCaseNumber(input.type);
    try {
      const row = await prisma.$transaction(async (tx) => {
        const created = await tx.workforceCase.create({
          data: {
            caseNumber,
            type: input.type,
            status: "DRAFT",
            title,
            body,
            attachments,
            companyTeamId,
            issuerAgentId: input.issuerAgentId,
            recipientAgentId: input.recipientAgentId,
            linkedIrCaseId,
            createdBy: input.createdBy,
          },
          include: caseInclude,
        });
        await logCaseActivity({
          caseId: created.id,
          actorId: input.issuerAgentId,
          actorLabel,
          action: "DRAFT_CREATED",
          summary: "Draft created",
          fromStatus: null,
          toStatus: "DRAFT",
          tx: tx as never,
        });
        return created;
      });
      return reloadCase(row.id);
    } catch (error) {
      const code =
        error && typeof error === "object" && "code" in error
          ? String((error as { code?: string }).code)
          : "";
      if (code !== "P2002") throw error;
      lastError = error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Could not allocate a unique case number.");
}

export async function updateWorkforceCaseDraft(input: {
  caseId: string;
  actorAgentId: string;
  title?: string;
  body?: CaseBody;
  attachments?: unknown;
  linkedIrCaseId?: string | null;
  respondBy?: string | null;
}): Promise<WorkforceCaseDto> {
  const existing = await prisma.workforceCase.findUnique({ where: { id: input.caseId } });
  if (!existing) throw new CaseValidationError("Case not found.");
  assertCanEditDraft(existing, input.actorAgentId);

  const body =
    input.body !== undefined
      ? parseCaseBody(existing.type, input.body)
      : parseCaseBody(existing.type, existing.body);
  if (existing.type === "NTE" && input.linkedIrCaseId !== undefined) {
    await assertLinkedIrCaseValid({
      linkedIrCaseId: input.linkedIrCaseId,
      issuerAgentId: input.actorAgentId,
    });
  }
  const actorLabel = await resolveCaseActorLabel(input.actorAgentId);
  const nextTitle = input.title !== undefined ? input.title.trim() : existing.title;
  const nextLinked =
    existing.type === "NTE" && input.linkedIrCaseId !== undefined
      ? input.linkedIrCaseId?.trim() || null
      : existing.linkedIrCaseId;
  const nextRespondBy =
    existing.type === "NTE" && input.respondBy !== undefined
      ? input.respondBy?.trim()
        ? new Date(input.respondBy)
        : null
      : existing.respondBy;
  const nextAttachments =
    input.attachments !== undefined
      ? parseAttachments(input.attachments)
      : parseAttachments(existing.attachments);
  const materialChange =
    nextTitle !== existing.title ||
    JSON.stringify(body) !== JSON.stringify(parseCaseBody(existing.type, existing.body)) ||
    nextLinked !== existing.linkedIrCaseId ||
    (nextRespondBy?.getTime?.() ?? null) !== (existing.respondBy?.getTime?.() ?? null) ||
    JSON.stringify(nextAttachments) !== JSON.stringify(parseAttachments(existing.attachments));

  await prisma.$transaction(async (tx) => {
    await tx.workforceCase.update({
      where: { id: input.caseId },
      data: {
        title: nextTitle,
        body,
        attachments: input.attachments !== undefined ? nextAttachments : undefined,
        linkedIrCaseId:
          existing.type === "NTE" && input.linkedIrCaseId !== undefined ? nextLinked : undefined,
        respondBy:
          existing.type === "NTE" && input.respondBy !== undefined ? nextRespondBy : undefined,
      },
    });
    // Skip no-op / identical saves so save-before-issue does not spam audit.
    if (materialChange) {
      await logCaseActivity({
        caseId: input.caseId,
        actorId: input.actorAgentId,
        actorLabel,
        action: "DRAFT_UPDATED",
        summary: "Draft updated",
        fromStatus: "DRAFT",
        toStatus: "DRAFT",
        tx: tx as never,
      });
    }
  });

  return reloadCase(input.caseId);
}

export async function issueWorkforceCase(input: {
  caseId: string;
  actorAgentId: string;
  respondBy?: string | null;
  defaultRespondDays?: number;
}): Promise<WorkforceCaseDto> {
  const existing = await prisma.workforceCase.findUnique({ where: { id: input.caseId } });
  if (!existing) throw new CaseValidationError("Case not found.");
  assertCanIssue(existing, input.actorAgentId);

  const body = parseCaseBody(existing.type, existing.body);
  const title = existing.title.trim();

  let respondBy: Date | null = null;
  if (existing.type === "NTE") {
    const raw = input.respondBy?.trim() || (existing.respondBy ? existing.respondBy.toISOString() : "");
    if (raw) {
      respondBy = parseRespondByDate(raw);
      if (!respondBy) throw new CaseValidationError("Invalid respond-by date.");
    } else if ((input.defaultRespondDays ?? 0) > 0) {
      respondBy = new Date();
      respondBy.setDate(respondBy.getDate() + (input.defaultRespondDays ?? 0));
    }
    const bodyError = validateCaseBodyForIssue(existing.type, title, body, {
      respondBy: respondBy?.toISOString() ?? null,
    });
    if (bodyError) throw new CaseValidationError(bodyError);
    if (!respondBy) throw new CaseValidationError("Respond-by date is required for Notice to Explain.");
    if (!respondByIsOnOrAfterToday(respondBy)) {
      throw new CaseValidationError("Respond-by date must be today or later.");
    }
  } else {
    const bodyError = validateCaseBodyForIssue(existing.type, title, body);
    if (bodyError) throw new CaseValidationError(bodyError);
  }

  const now = new Date();
  const fromStatus = existing.status as WorkforceCaseStatus;
  const actorLabel = await resolveCaseActorLabel(input.actorAgentId);

  await prisma.$transaction(async (tx) => {
    await tx.workforceCase.update({
      where: { id: input.caseId },
      data: {
        status: "ISSUED",
        issuedAt: now,
        issuedBody: freezeCaseBody(body),
        respondBy,
      },
    });
    await logCaseActivity({
      caseId: input.caseId,
      actorId: input.actorAgentId,
      actorLabel,
      action: "ISSUED",
      summary: existing.type === "IR" ? "Incident Report issued" : "Notice to Explain issued",
      fromStatus,
      toStatus: "ISSUED",
      tx: tx as never,
    });
  });

  return reloadCase(input.caseId);
}

export async function acknowledgeWorkforceCase(input: {
  caseId: string;
  actorAgentId: string;
}): Promise<WorkforceCaseDto> {
  const existing = await prisma.workforceCase.findUnique({ where: { id: input.caseId } });
  if (!existing) throw new CaseValidationError("Case not found.");
  assertCanAcknowledge(existing, input.actorAgentId);

  const now = new Date();
  const fromStatus = existing.status as WorkforceCaseStatus;
  const actorLabel = await resolveCaseActorLabel(input.actorAgentId);

  await prisma.$transaction(async (tx) => {
    await tx.workforceCase.update({
      where: { id: input.caseId },
      data: { status: "ACKNOWLEDGED", acknowledgedAt: now },
    });
    await logCaseActivity({
      caseId: input.caseId,
      actorId: input.actorAgentId,
      actorLabel,
      action: "ACKNOWLEDGED",
      summary: "Case acknowledged",
      fromStatus,
      toStatus: "ACKNOWLEDGED",
      tx: tx as never,
    });
  });

  return reloadCase(input.caseId);
}

export async function submitWorkforceCaseResponse(input: {
  caseId: string;
  actorAgentId: string;
  responseBody: CaseResponseBody;
}): Promise<WorkforceCaseDto> {
  const existing = await prisma.workforceCase.findUnique({ where: { id: input.caseId } });
  if (!existing) throw new CaseValidationError("Case not found.");
  assertCanRespond(existing, input.actorAgentId);

  if (existing.responseBody != null) {
    throw new CaseValidationError("Response is locked after submit.");
  }

  const responseBody = parseCaseResponseBody(input.responseBody);
  const err = validateTypedResponseForSubmit(existing.type, responseBody);
  if (err) throw new CaseValidationError(err);

  const now = new Date();
  const fromStatus = existing.status as WorkforceCaseStatus;
  const actorLabel = await resolveCaseActorLabel(input.actorAgentId);

  await prisma.$transaction(async (tx) => {
    await tx.workforceCase.update({
      where: { id: input.caseId },
      data: {
        status: "RESPONSE_SUBMITTED",
        responseBody,
        responseSubmittedAt: now,
      },
    });
    await logCaseActivity({
      caseId: input.caseId,
      actorId: input.actorAgentId,
      actorLabel,
      action: "RESPONSE_SUBMITTED",
      summary: "Response submitted",
      fromStatus,
      toStatus: "RESPONSE_SUBMITTED",
      tx: tx as never,
    });
  });

  return reloadCase(input.caseId);
}

export async function markWorkforceCaseUnderReview(input: {
  caseId: string;
  actorAgentId: string;
}): Promise<WorkforceCaseDto> {
  const existing = await prisma.workforceCase.findUnique({ where: { id: input.caseId } });
  if (!existing) throw new CaseValidationError("Case not found.");
  assertCanReview(existing, input.actorAgentId);

  const now = new Date();
  const fromStatus = existing.status as WorkforceCaseStatus;
  const actorLabel = await resolveCaseActorLabel(input.actorAgentId);

  await prisma.$transaction(async (tx) => {
    await tx.workforceCase.update({
      where: { id: input.caseId },
      data: { status: "UNDER_REVIEW", reviewedAt: now },
    });
    await logCaseActivity({
      caseId: input.caseId,
      actorId: input.actorAgentId,
      actorLabel,
      action: "REVIEW_STARTED",
      summary: "Marked under review",
      fromStatus,
      toStatus: "UNDER_REVIEW",
      tx: tx as never,
    });
  });

  return reloadCase(input.caseId);
}

export async function closeWorkforceCase(input: {
  caseId: string;
  actorAgentId: string;
  note?: string | null;
}): Promise<WorkforceCaseDto> {
  const existing = await prisma.workforceCase.findUnique({ where: { id: input.caseId } });
  if (!existing) throw new CaseValidationError("Case not found.");
  assertCanClose(existing, input.actorAgentId);
  const notesErr = validateOptionalNotes(input.note);
  if (notesErr) throw new CaseValidationError(notesErr);

  const now = new Date();
  const fromStatus = existing.status as WorkforceCaseStatus;
  const actorLabel = await resolveCaseActorLabel(input.actorAgentId);

  await prisma.$transaction(async (tx) => {
    await tx.workforceCase.update({
      where: { id: input.caseId },
      data: { status: "CLOSED", closedAt: now },
    });
    await logCaseActivity({
      caseId: input.caseId,
      actorId: input.actorAgentId,
      actorLabel,
      action: "CLOSED",
      summary: "Case closed",
      detail: input.note?.trim() || null,
      fromStatus,
      toStatus: "CLOSED",
      tx: tx as never,
    });
  });

  return reloadCase(input.caseId);
}

export type ListCasesFilter = {
  scope: "mine" | "issued" | "scoped";
  agentId: string;
  companyTeamIds?: string[];
  /** When true (cases.manage), scoped list is not team-filtered. */
  unrestrictedScoped?: boolean;
  type?: WorkforceCaseType;
  status?: WorkforceCaseStatus;
  recipientAgentId?: string;
  take?: number;
};

export async function listWorkforceCases(filter: ListCasesFilter): Promise<WorkforceCaseDto[]> {
  const take = Math.min(100, Math.max(1, filter.take ?? 50));
  const where: Record<string, unknown> = {};
  if (filter.type) where.type = filter.type;
  if (filter.status) where.status = filter.status;
  if (filter.recipientAgentId) where.recipientAgentId = filter.recipientAgentId;

  if (filter.scope === "mine") {
    where.recipientAgentId = filter.agentId;
    where.status = filter.status ?? { not: "DRAFT" };
  } else if (filter.scope === "issued") {
    where.issuerAgentId = filter.agentId;
  } else if (filter.unrestrictedScoped) {
    // cases.manage — HR-wide / hierarchy view; still respect type/status filters.
  } else {
    const teamIds = (filter.companyTeamIds ?? []).filter(Boolean);
    where.OR = [
      { issuerAgentId: filter.agentId },
      { recipientAgentId: filter.agentId },
      ...(teamIds.length ? [{ companyTeamId: { in: teamIds } }] : []),
    ];
  }

  const rows = await prisma.workforceCase.findMany({
    where,
    include: caseInclude,
    orderBy: { updatedAt: "desc" },
    take,
  });
  return rows.map(serializeWorkforceCase);
}

/** Recipient attention: ISSUED (ack) + NTE ACKNOWLEDGED (pending response). */
export async function listRecipientAttentionCases(agentId: string): Promise<WorkforceCaseDto[]> {
  const rows = await prisma.workforceCase.findMany({
    where: {
      recipientAgentId: agentId,
      OR: [
        { status: "ISSUED" },
        { type: "NTE", status: "ACKNOWLEDGED" },
      ],
    },
    include: caseInclude,
    orderBy: { updatedAt: "desc" },
    take: 50,
  });
  return rows.map(serializeWorkforceCase);
}

/**
 * Issuer attention: NTE/IR awaiting review or close.
 * Includes IR ACKNOWLEDGED (no-response path) and RESPONSE_SUBMITTED / UNDER_REVIEW.
 */
export async function listIssuerReviewAttentionCases(agentId: string): Promise<WorkforceCaseDto[]> {
  const rows = await prisma.workforceCase.findMany({
    where: {
      issuerAgentId: agentId,
      OR: [
        { status: { in: ["RESPONSE_SUBMITTED", "UNDER_REVIEW"] } },
        { type: "IR", status: "ACKNOWLEDGED" },
      ],
    },
    include: caseInclude,
    orderBy: { updatedAt: "desc" },
    take: 50,
  });
  return rows.map(serializeWorkforceCase);
}

/** Ensure optional NTE → IR link points at a visible Incident Report. */
export async function assertLinkedIrCaseValid(input: {
  linkedIrCaseId: string | null | undefined;
  issuerAgentId: string;
  companyTeamIds?: string[];
}): Promise<void> {
  const id = input.linkedIrCaseId?.trim();
  if (!id) return;
  const linked = await prisma.workforceCase.findUnique({
    where: { id },
    select: {
      id: true,
      type: true,
      status: true,
      issuerAgentId: true,
      recipientAgentId: true,
      companyTeamId: true,
    },
  });
  if (!linked) throw new CaseValidationError("Related IR was not found.");
  if (linked.type !== "IR") throw new CaseValidationError("Related case must be an Incident Report.");
  if (linked.status === "DRAFT") {
    throw new CaseValidationError("Related IR must be issued before it can be linked.");
  }
  const visible =
    linked.issuerAgentId === input.issuerAgentId ||
    linked.recipientAgentId === input.issuerAgentId ||
    (linked.companyTeamId &&
      (input.companyTeamIds ?? []).includes(linked.companyTeamId));
  if (!visible) {
    throw new CaseValidationError("Related IR is outside your visibility scope.");
  }
}
