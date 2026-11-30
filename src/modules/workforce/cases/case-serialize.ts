import {
  parseAttachments,
  parseCaseBody,
  parseCaseResponseBody,
} from "@/modules/workforce/cases/case-body";
import type {
  WorkforceCaseDto,
  WorkforceCaseEventDto,
  WorkforceCaseStatus,
  WorkforceCaseType,
} from "@/modules/workforce/cases/types";

type AgentRow = { id: string; name: string; email: string } | null | undefined;

type CaseRow = {
  id: string;
  caseNumber: string;
  type: string;
  status: string;
  companyTeamId: string | null;
  title: string;
  body: unknown;
  issuedBody: unknown;
  attachments: unknown;
  responseBody: unknown;
  respondBy: Date | string | null;
  issuedAt: Date | string | null;
  acknowledgedAt: Date | string | null;
  responseSubmittedAt: Date | string | null;
  reviewedAt?: Date | string | null;
  closedAt: Date | string | null;
  linkedIrCaseId: string | null;
  issuerAgentId: string;
  recipientAgentId: string;
  createdBy: string;
  createdAt: Date | string;
  updatedAt: Date | string;
  issuerAgent?: AgentRow;
  recipientAgent?: AgentRow;
  events?: Array<{
    id: string;
    kind: string;
    summary: string;
    detail: string | null;
    actorAgentId: string | null;
    actorLabel?: string | null;
    fromStatus?: string | null;
    toStatus?: string | null;
    createdAt: Date | string;
    actorAgent?: AgentRow;
  }>;
};

function iso(raw: Date | string | null | undefined): string | null {
  if (!raw) return null;
  if (raw instanceof Date) return raw.toISOString();
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? String(raw) : d.toISOString();
}

function mapAgent(agent: AgentRow) {
  if (!agent) return null;
  return { id: agent.id, name: agent.name, email: agent.email };
}

export function isCaseOverdue(input: {
  type: string;
  status: string;
  respondBy: Date | string | null;
  responseSubmittedAt?: Date | string | null;
  now?: Date;
}): boolean {
  if (input.type !== "NTE") return false;
  if (!input.respondBy) return false;
  if (input.responseSubmittedAt) return false;
  if (
    input.status === "CLOSED" ||
    input.status === "RESPONSE_SUBMITTED" ||
    input.status === "UNDER_REVIEW" ||
    input.status === "DRAFT"
  ) {
    return false;
  }
  const due = input.respondBy instanceof Date ? input.respondBy : new Date(input.respondBy);
  if (Number.isNaN(due.getTime())) return false;
  return (input.now ?? new Date()).getTime() > due.getTime();
}

export function serializeWorkforceCase(row: CaseRow): WorkforceCaseDto {
  const type = row.type as WorkforceCaseType;
  const status = row.status as WorkforceCaseStatus;
  const events: WorkforceCaseEventDto[] | undefined = row.events
    ? row.events.map((e) => ({
        id: e.id,
        kind: e.kind,
        summary: e.summary,
        detail: e.detail,
        actorAgentId: e.actorAgentId,
        actorLabel: e.actorLabel ?? e.actorAgent?.name ?? null,
        actorAgent: mapAgent(e.actorAgent),
        fromStatus: e.fromStatus ?? null,
        toStatus: e.toStatus ?? null,
        createdAt: iso(e.createdAt) ?? "",
      }))
    : undefined;

  return {
    id: row.id,
    caseNumber: row.caseNumber,
    type,
    status,
    companyTeamId: row.companyTeamId,
    title: row.title,
    body: parseCaseBody(type, row.body),
    issuedBody: row.issuedBody != null ? parseCaseBody(type, row.issuedBody) : null,
    attachments: parseAttachments(row.attachments),
    responseBody: row.responseBody != null ? parseCaseResponseBody(row.responseBody) : null,
    respondBy: iso(row.respondBy),
    issuedAt: iso(row.issuedAt),
    acknowledgedAt: iso(row.acknowledgedAt),
    responseSubmittedAt: iso(row.responseSubmittedAt),
    reviewedAt: iso(row.reviewedAt),
    closedAt: iso(row.closedAt),
    linkedIrCaseId: row.linkedIrCaseId,
    issuerAgentId: row.issuerAgentId,
    issuerAgent: mapAgent(row.issuerAgent),
    recipientAgentId: row.recipientAgentId,
    recipientAgent: mapAgent(row.recipientAgent),
    createdBy: row.createdBy,
    createdAt: iso(row.createdAt) ?? "",
    updatedAt: iso(row.updatedAt) ?? "",
    overdue: isCaseOverdue(row),
    ...(events ? { events } : {}),
  };
}
