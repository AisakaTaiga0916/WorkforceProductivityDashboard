import type {
  CaseAttachmentMeta,
  CaseBody,
  CaseResponseBody,
  IrCaseBody,
  NteCaseBody,
  WorkforceCaseType,
} from "@/modules/workforce/cases/types";
import {
  validateCaseBodyForIssue as validateCaseBodyForIssueCore,
  validateResponseForSubmit as validateResponseForSubmitCore,
} from "@/modules/workforce/cases/case-validation";

function asTrimmed(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

export function emptyIrBody(partial?: Partial<IrCaseBody>): IrCaseBody {
  return {
    whenAt: partial?.whenAt ?? "",
    where: partial?.where ?? "",
    whoInvolved: partial?.whoInvolved ?? "",
    whatHappened: partial?.whatHappened ?? "",
    severity: partial?.severity ?? "",
  };
}

export function emptyNteBody(partial?: Partial<NteCaseBody>): NteCaseBody {
  const facts =
    partial?.statementOfFacts ??
    partial?.instructions ??
    "";
  return {
    subject: partial?.subject ?? "",
    policyReference: partial?.policyReference ?? "",
    statementOfFacts: facts,
    questions: partial?.questions ?? "",
    instructions: facts,
  };
}

export function emptyCaseBody(type: WorkforceCaseType, partial?: CaseBody): CaseBody {
  if (type === "IR") return emptyIrBody(partial as Partial<IrCaseBody> | undefined);
  return emptyNteBody(partial as Partial<NteCaseBody> | undefined);
}

export function parseCaseBody(type: WorkforceCaseType, raw: unknown): CaseBody {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  if (type === "IR") {
    const severityRaw = asTrimmed(o.severity).toUpperCase();
    const severity =
      severityRaw === "LOW" ||
      severityRaw === "MEDIUM" ||
      severityRaw === "HIGH" ||
      severityRaw === "CRITICAL"
        ? severityRaw
        : ("" as const);
    return emptyIrBody({
      whenAt: asTrimmed(o.whenAt),
      where: asTrimmed(o.where),
      whoInvolved: asTrimmed(o.whoInvolved),
      whatHappened: asTrimmed(o.whatHappened),
      severity,
    });
  }
  const facts = asTrimmed(o.statementOfFacts) || asTrimmed(o.instructions);
  return emptyNteBody({
    subject: asTrimmed(o.subject),
    policyReference: asTrimmed(o.policyReference),
    statementOfFacts: facts,
    questions: asTrimmed(o.questions),
    instructions: facts,
  });
}

export function parseCaseResponseBody(raw: unknown): CaseResponseBody {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    narrative: asTrimmed(o.narrative),
    answers: asTrimmed(o.answers),
  };
}

export function parseAttachments(raw: unknown): CaseAttachmentMeta[] {
  if (!Array.isArray(raw)) return [];
  const out: CaseAttachmentMeta[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const storedFileName = asTrimmed(o.storedFileName);
    if (!storedFileName) continue;
    out.push({
      storedFileName,
      originalName: asTrimmed(o.originalName) || storedFileName,
      mimeType: asTrimmed(o.mimeType) || "application/octet-stream",
      size: typeof o.size === "number" && Number.isFinite(o.size) ? Math.max(0, o.size) : 0,
      uploadedAt: asTrimmed(o.uploadedAt) || new Date().toISOString(),
    });
  }
  return out.slice(0, 20);
}

/** Validate required fields before DRAFT → ISSUED. */
export function validateCaseBodyForIssue(
  type: WorkforceCaseType,
  title: string,
  body: CaseBody,
  opts?: { respondBy?: string | null; now?: Date },
): string | null {
  return validateCaseBodyForIssueCore(type, title, body, opts);
}

/** @deprecated Prefer validateResponseForSubmit(type, response). */
export function validateResponseForSubmit(response: CaseResponseBody): string | null {
  return validateResponseForSubmitCore("NTE", response);
}

export function validateTypedResponseForSubmit(
  type: WorkforceCaseType,
  response: CaseResponseBody,
): string | null {
  return validateResponseForSubmitCore(type, response);
}

/** Deep-freeze snapshot for issuedBody (plain JSON clone). */
export function freezeCaseBody(body: CaseBody): CaseBody {
  return JSON.parse(JSON.stringify(body)) as CaseBody;
}

export {
  CASE_FIELD_LIMITS,
  CASE_SEVERITIES,
  draftIssueBlockers,
  validateOptionalNotes,
} from "@/modules/workforce/cases/case-validation";
