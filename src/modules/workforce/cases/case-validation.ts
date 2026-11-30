import type {
  CaseBody,
  CaseResponseBody,
  IrCaseBody,
  NteCaseBody,
  WorkforceCaseType,
} from "@/modules/workforce/cases/types";

/** Shared IR/NTE field limits — used by API and forms. */
export const CASE_FIELD_LIMITS = {
  titleMax: 200,
  subjectMax: 200,
  whereMax: 500,
  policyReferenceMax: 300,
  narrativeMin: 20,
  narrativeMax: 10_000,
  responseMinNte: 20,
  responseMax: 10_000,
  notesMax: 2_000,
  whoInvolvedMax: 2_000,
  questionsMax: 10_000,
  /** Reject incident timestamps more than this many days ahead of now. */
  whenAtMaxFutureDays: 1,
} as const;

export const CASE_SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export type CaseSeverity = (typeof CASE_SEVERITIES)[number];

function trim(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

function lengthOk(value: string, min: number, max: number): boolean {
  return value.length >= min && value.length <= max;
}

/** Calendar date YYYY-MM-DD in local TZ (company TZ approximation for v1). */
export function localDateIso(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function parseRespondByDate(raw: string | null | undefined): Date | null {
  const s = trim(raw);
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

/** True when respondBy calendar day is on/after today (local). */
export function respondByIsOnOrAfterToday(respondBy: Date, now = new Date()): boolean {
  const dueDay = localDateIso(respondBy);
  return dueDay >= localDateIso(now);
}

export function validateIrBodyForIssue(body: IrCaseBody, opts?: { now?: Date }): string | null {
  const now = opts?.now ?? new Date();
  const whenAt = trim(body.whenAt);
  if (!whenAt) return "Incident date/time is required.";
  const when = new Date(whenAt);
  if (Number.isNaN(when.getTime())) return "Incident date/time is invalid.";
  const maxFuture = new Date(now);
  maxFuture.setDate(maxFuture.getDate() + CASE_FIELD_LIMITS.whenAtMaxFutureDays);
  if (when.getTime() > maxFuture.getTime()) {
    return "Incident date/time cannot be unreasonably in the future.";
  }

  const where = trim(body.where);
  if (!where) return "Incident location is required.";
  if (where.length > CASE_FIELD_LIMITS.whereMax) {
    return `Location must be at most ${CASE_FIELD_LIMITS.whereMax} characters.`;
  }

  const what = trim(body.whatHappened);
  if (!what) return "Describe what happened.";
  if (!lengthOk(what, CASE_FIELD_LIMITS.narrativeMin, CASE_FIELD_LIMITS.narrativeMax)) {
    return `What happened must be ${CASE_FIELD_LIMITS.narrativeMin}–${CASE_FIELD_LIMITS.narrativeMax} characters.`;
  }

  const who = trim(body.whoInvolved);
  if (!who) return "Who was involved is required.";
  if (who.length > CASE_FIELD_LIMITS.whoInvolvedMax) {
    return `Who involved must be at most ${CASE_FIELD_LIMITS.whoInvolvedMax} characters.`;
  }

  const severity = trim(body.severity).toUpperCase();
  if (severity && !(CASE_SEVERITIES as readonly string[]).includes(severity)) {
    return "Severity must be LOW, MEDIUM, HIGH, or CRITICAL.";
  }
  return null;
}

export function validateNteBodyForIssue(
  body: NteCaseBody,
  opts?: { respondBy?: string | null; now?: Date },
): string | null {
  const subject = trim(body.subject);
  if (!subject) return "Subject is required.";
  if (subject.length > CASE_FIELD_LIMITS.subjectMax) {
    return `Subject must be at most ${CASE_FIELD_LIMITS.subjectMax} characters.`;
  }

  const facts = trim(body.statementOfFacts) || trim(body.instructions);
  if (!facts) return "Statement of facts is required.";
  if (!lengthOk(facts, CASE_FIELD_LIMITS.narrativeMin, CASE_FIELD_LIMITS.narrativeMax)) {
    return `Statement of facts must be ${CASE_FIELD_LIMITS.narrativeMin}–${CASE_FIELD_LIMITS.narrativeMax} characters.`;
  }

  const questions = trim(body.questions);
  if (!questions) return "At least one question is required.";
  if (questions.length > CASE_FIELD_LIMITS.questionsMax) {
    return `Questions must be at most ${CASE_FIELD_LIMITS.questionsMax} characters.`;
  }

  const policy = trim(body.policyReference);
  if (policy.length > CASE_FIELD_LIMITS.policyReferenceMax) {
    return `Policy reference must be at most ${CASE_FIELD_LIMITS.policyReferenceMax} characters.`;
  }

  const respondByRaw = opts?.respondBy;
  if (respondByRaw !== undefined) {
    const respondBy = parseRespondByDate(respondByRaw);
    if (!respondBy) return "Respond-by date is required for Notice to Explain.";
    if (!respondByIsOnOrAfterToday(respondBy, opts?.now)) {
      return "Respond-by date must be today or later.";
    }
  }

  return null;
}

/** Validate required fields before DRAFT → ISSUED. */
export function validateCaseBodyForIssue(
  type: WorkforceCaseType,
  title: string,
  body: CaseBody,
  opts?: { respondBy?: string | null; now?: Date },
): string | null {
  const titleTrim = trim(title);
  if (!titleTrim) return "Title is required.";
  if (titleTrim.length > CASE_FIELD_LIMITS.titleMax) {
    return `Title must be at most ${CASE_FIELD_LIMITS.titleMax} characters.`;
  }
  if (type === "IR") return validateIrBodyForIssue(body as IrCaseBody, opts);
  return validateNteBodyForIssue(body as NteCaseBody, opts);
}

/**
 * NTE: response required (min length).
 * IR: optional; if provided enforce max (and reject whitespace-only as empty).
 */
export function validateResponseForSubmit(
  type: WorkforceCaseType,
  response: CaseResponseBody,
): string | null {
  const text = trim(response.narrative) || trim(response.answers);
  if (type === "NTE") {
    if (!text) return "Response is required for Notice to Explain.";
    if (!lengthOk(text, CASE_FIELD_LIMITS.responseMinNte, CASE_FIELD_LIMITS.responseMax)) {
      return `Response must be ${CASE_FIELD_LIMITS.responseMinNte}–${CASE_FIELD_LIMITS.responseMax} characters.`;
    }
    return null;
  }
  // IR: optional overall, but a submit call must include non-empty text.
  if (!text) {
    return "Response is empty. Skip submit if you have nothing to add.";
  }
  if (text.length > CASE_FIELD_LIMITS.responseMax) {
    return `Response must be at most ${CASE_FIELD_LIMITS.responseMax} characters.`;
  }
  return null;
}

/** Format stored whenAt for `<input type="datetime-local">` (local wall time). */
export function toDatetimeLocalValue(raw: string | null | undefined): string {
  const s = trim(raw);
  if (!s) return "";
  // Already datetime-local shaped (no zone).
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && !/[zZ]|[+-]\d{2}:\d{2}$/.test(s)) {
    return s.slice(0, 16);
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s.slice(0, 16);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${day}T${hh}:${mm}`;
}

export function validateOptionalNotes(notes: string | null | undefined): string | null {
  const text = trim(notes);
  if (!text) return null;
  if (text.length > CASE_FIELD_LIMITS.notesMax) {
    return `Notes must be at most ${CASE_FIELD_LIMITS.notesMax} characters.`;
  }
  return null;
}

/** Client-side mirror: whether draft can be issued (boolean + first error). */
export function draftIssueBlockers(
  type: WorkforceCaseType,
  title: string,
  body: CaseBody,
  respondBy?: string | null,
): string[] {
  const err = validateCaseBodyForIssue(type, title, body, {
    respondBy: type === "NTE" ? respondBy ?? null : undefined,
  });
  return err ? [err] : [];
}
