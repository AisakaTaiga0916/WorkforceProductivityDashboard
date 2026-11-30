import type {
  WorkforceCaseStatus,
  WorkforceCaseType,
} from "@/modules/workforce/cases/types";

export type CasePolicyRow = {
  type: WorkforceCaseType | string;
  status: WorkforceCaseStatus | string;
  issuerAgentId: string;
  recipientAgentId: string;
};

/** Wrong actor (403) or illegal status / type transition (409). */
export class CasePolicyError extends Error {
  readonly status: 403 | 409;

  constructor(status: 403 | 409, message: string) {
    super(message);
    this.name = "CasePolicyError";
    this.status = status;
  }
}

/** Input / body validation failures (400). */
export class CaseValidationError extends Error {
  readonly status = 400 as const;

  constructor(message: string) {
    super(message);
    this.name = "CaseValidationError";
  }
}

function asStatus(raw: string): WorkforceCaseStatus | string {
  return raw;
}

/** Recipient only · ISSUED → ACKNOWLEDGED */
export function assertCanAcknowledge(caseRow: CasePolicyRow, actorId: string): void {
  if (caseRow.recipientAgentId !== actorId) {
    throw new CasePolicyError(403, "Only the recipient can acknowledge this case.");
  }
  if (asStatus(caseRow.status) !== "ISSUED") {
    throw new CasePolicyError(409, "Only issued cases can be acknowledged.");
  }
}

/** Recipient only · ACKNOWLEDGED → RESPONSE_SUBMITTED (IR response optional at validation layer) */
export function assertCanRespond(caseRow: CasePolicyRow, actorId: string): void {
  if (caseRow.recipientAgentId !== actorId) {
    throw new CasePolicyError(403, "Only the recipient can submit a response.");
  }
  if (asStatus(caseRow.status) !== "ACKNOWLEDGED") {
    throw new CasePolicyError(
      409,
      "Acknowledge the case before submitting a response.",
    );
  }
}

/**
 * Issuer only ·
 * NTE: RESPONSE_SUBMITTED → UNDER_REVIEW
 * IR: ACKNOWLEDGED or RESPONSE_SUBMITTED → UNDER_REVIEW
 */
export function assertCanReview(caseRow: CasePolicyRow, actorId: string): void {
  if (caseRow.issuerAgentId !== actorId) {
    throw new CasePolicyError(403, "Only the issuer can mark this case under review.");
  }
  const status = asStatus(caseRow.status);
  if (caseRow.type === "NTE") {
    if (status !== "RESPONSE_SUBMITTED") {
      throw new CasePolicyError(
        409,
        "Notice to Explain must have a submitted response before review.",
      );
    }
    return;
  }
  if (caseRow.type === "IR") {
    if (status !== "ACKNOWLEDGED" && status !== "RESPONSE_SUBMITTED") {
      throw new CasePolicyError(
        409,
        "Incident Report must be acknowledged before review.",
      );
    }
    return;
  }
  throw new CasePolicyError(409, "Case is not ready for review.");
}

/**
 * Issuer only ·
 * Prefer UNDER_REVIEW → CLOSED.
 * Also: RESPONSE_SUBMITTED → CLOSED; IR ACKNOWLEDGED → CLOSED.
 * NTE cannot close before response.
 */
export function assertCanClose(caseRow: CasePolicyRow, actorId: string): void {
  if (caseRow.issuerAgentId !== actorId) {
    throw new CasePolicyError(403, "Only the issuer can close this case.");
  }
  const status = asStatus(caseRow.status);
  if (status === "DRAFT") {
    throw new CasePolicyError(409, "Issue the case before closing.");
  }
  if (status === "CLOSED") {
    throw new CasePolicyError(409, "Case is already closed.");
  }
  if (status === "UNDER_REVIEW") return;
  if (status === "RESPONSE_SUBMITTED") return;
  if (status === "ACKNOWLEDGED" && caseRow.type === "IR") return;
  if (status === "ACKNOWLEDGED" && caseRow.type === "NTE") {
    throw new CasePolicyError(
      409,
      "Notice to Explain requires a response before it can be closed.",
    );
  }
  if (status === "ISSUED") {
    throw new CasePolicyError(409, "Case must progress past issued before closing.");
  }
  throw new CasePolicyError(409, "Case cannot be closed from its current status.");
}

/** Issuer only · DRAFT → ISSUED */
export function assertCanIssue(caseRow: CasePolicyRow, actorId: string): void {
  if (caseRow.issuerAgentId !== actorId) {
    throw new CasePolicyError(403, "Only the issuer can issue this draft.");
  }
  if (asStatus(caseRow.status) !== "DRAFT") {
    throw new CasePolicyError(409, "Only draft cases can be issued.");
  }
}

/** Issuer only · status DRAFT */
export function assertCanEditDraft(caseRow: CasePolicyRow, actorId: string): void {
  if (caseRow.issuerAgentId !== actorId) {
    throw new CasePolicyError(403, "Only the issuer can edit this draft.");
  }
  if (asStatus(caseRow.status) !== "DRAFT") {
    throw new CasePolicyError(409, "Only draft cases can be edited.");
  }
}
