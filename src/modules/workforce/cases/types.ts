/** Workforce Cases domain types (IR / NTE). */

export const WORKFORCE_CASE_TYPES = ["IR", "NTE"] as const;
export type WorkforceCaseType = (typeof WORKFORCE_CASE_TYPES)[number];

export const WORKFORCE_CASE_STATUSES = [
  "DRAFT",
  "ISSUED",
  "ACKNOWLEDGED",
  "RESPONSE_SUBMITTED",
  "UNDER_REVIEW",
  "CLOSED",
] as const;
export type WorkforceCaseStatus = (typeof WORKFORCE_CASE_STATUSES)[number];

export const WORKFORCE_CASE_EVENT_KINDS = [
  "DRAFT_CREATED",
  "DRAFT_UPDATED",
  "ISSUED",
  "ACKNOWLEDGED",
  "RESPONSE_SUBMITTED",
  "REVIEW_STARTED",
  "CLOSED",
  /** Legacy kinds retained for older rows. */
  "CREATED",
  "UPDATED",
  "UNDER_REVIEW",
  "NOTE",
] as const;
export type WorkforceCaseEventKind = (typeof WORKFORCE_CASE_EVENT_KINDS)[number];

export type CaseAttachmentMeta = {
  storedFileName: string;
  originalName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
};

/** Incident Report body fields. */
export type IrCaseBody = {
  whenAt?: string;
  where?: string;
  whoInvolved?: string;
  whatHappened?: string;
  severity?: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | "";
};

/** Notice to Explain body fields. */
export type NteCaseBody = {
  subject?: string;
  policyReference?: string;
  /** What must be explained (required at issue). */
  statementOfFacts?: string;
  questions?: string;
  /** @deprecated Prefer statementOfFacts; retained for older drafts. */
  instructions?: string;
};

export type CaseBody = IrCaseBody | NteCaseBody;

export type CaseResponseBody = {
  narrative?: string;
  answers?: string;
};

export type WorkforceCaseAgentRef = {
  id: string;
  name: string;
  email: string;
};

export type WorkforceCaseEventDto = {
  id: string;
  kind: string;
  summary: string;
  detail: string | null;
  actorAgentId: string | null;
  actorLabel: string | null;
  actorAgent: WorkforceCaseAgentRef | null;
  fromStatus: string | null;
  toStatus: string | null;
  createdAt: string;
};

export type WorkforceCaseDto = {
  id: string;
  caseNumber: string;
  type: WorkforceCaseType;
  status: WorkforceCaseStatus;
  companyTeamId: string | null;
  title: string;
  body: CaseBody;
  issuedBody: CaseBody | null;
  attachments: CaseAttachmentMeta[];
  responseBody: CaseResponseBody | null;
  respondBy: string | null;
  issuedAt: string | null;
  acknowledgedAt: string | null;
  responseSubmittedAt: string | null;
  reviewedAt: string | null;
  closedAt: string | null;
  linkedIrCaseId: string | null;
  issuerAgentId: string;
  issuerAgent: WorkforceCaseAgentRef | null;
  recipientAgentId: string;
  recipientAgent: WorkforceCaseAgentRef | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  overdue: boolean;
  events?: WorkforceCaseEventDto[];
};

export function isWorkforceCaseType(raw: unknown): raw is WorkforceCaseType {
  return raw === "IR" || raw === "NTE";
}

export function isWorkforceCaseStatus(raw: unknown): raw is WorkforceCaseStatus {
  return (
    typeof raw === "string" &&
    (WORKFORCE_CASE_STATUSES as readonly string[]).includes(raw)
  );
}
