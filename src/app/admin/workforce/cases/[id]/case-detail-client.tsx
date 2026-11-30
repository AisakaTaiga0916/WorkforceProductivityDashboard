"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CASE_FIELD_LIMITS,
  CASE_SEVERITIES,
  draftIssueBlockers,
  toDatetimeLocalValue,
} from "@/modules/workforce/cases/case-validation";
import type {
  IrCaseBody,
  NteCaseBody,
  WorkforceCaseDto,
} from "@/modules/workforce/cases/types";

type CaseViewer = {
  agentId: string | null;
  isIssuer: boolean;
  isRecipient: boolean;
  canEditDraft: boolean;
  canIssue: boolean;
  canAcknowledge: boolean;
  canRespond: boolean;
  canReview: boolean;
  canClose: boolean;
};

type Props = {
  caseId: string;
  backHref?: string;
  backLabel?: string;
};

const inputClass =
  "w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm disabled:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:disabled:bg-zinc-950";
const labelClass = "block space-y-1 text-sm";
const hintClass = "text-[10px] font-semibold uppercase tracking-wide text-zinc-500";

function StatusBadge({ status, overdue }: { status: string; overdue?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
        {status}
      </span>
      {overdue ? (
        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
          Overdue
        </span>
      ) : null}
    </span>
  );
}

function FieldCount({ value, max }: { value: string; max: number }) {
  return (
    <span className="text-[10px] tabular-nums text-zinc-400">
      {value.trim().length}/{max}
    </span>
  );
}

export function CaseDetailClient({
  caseId,
  backHref = "/admin/workforce/cases",
  backLabel = "Back to Cases",
}: Props) {
  const [row, setRow] = useState<WorkforceCaseDto | null>(null);
  const [viewer, setViewer] = useState<CaseViewer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [responseNarrative, setResponseNarrative] = useState("");
  const [closeNote, setCloseNote] = useState("");

  const applyPayload = useCallback((body: { case?: WorkforceCaseDto; viewer?: CaseViewer }) => {
    if (body.case) setRow(body.case);
    if (body.viewer) setViewer(body.viewer);
  }, []);

  const load = useCallback(async () => {
    setError(null);
    const res = await fetch(`/api/workforce/cases/${caseId}`, { cache: "no-store" });
    const body = (await res.json().catch(() => ({}))) as {
      case?: WorkforceCaseDto;
      viewer?: CaseViewer;
      error?: string;
    };
    if (!res.ok || !body.case) {
      setError(body.error || "Could not load case.");
      setRow(null);
      setViewer(null);
      return;
    }
    applyPayload(body);
    if (!body.case || body.case.status !== "DRAFT") return;
    // Seed missing draft fields from title / recipient without an extra save.
    if (body.case.type === "NTE") {
      const nte = body.case.body as NteCaseBody;
      if (!nte.subject?.trim() && body.case.title.trim()) {
        setRow({
          ...body.case,
          body: { ...nte, subject: body.case.title.trim() },
        });
      }
    } else if (body.case.type === "IR") {
      const ir = body.case.body as IrCaseBody;
      if (!ir.whoInvolved?.trim() && body.case.recipientAgent?.name) {
        setRow({
          ...body.case,
          body: { ...ir, whoInvolved: body.case.recipientAgent.name },
        });
      }
    }
  }, [applyPayload, caseId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function persistDraft(current: WorkforceCaseDto): Promise<WorkforceCaseDto> {
    const nte = current.body as NteCaseBody;
    const res = await fetch(`/api/workforce/cases/${caseId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: current.title,
        caseBody: current.body,
        respondBy: current.type === "NTE" ? current.respondBy : undefined,
        linkedIrCaseId: current.type === "NTE" ? current.linkedIrCaseId : undefined,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      case?: WorkforceCaseDto;
      viewer?: CaseViewer;
      error?: string;
    };
    if (!res.ok || !body.case) throw new Error(body.error || "Save failed.");
    // Keep local nte subject synced into title when issuer edits subject.
    if (current.type === "NTE" && nte.subject?.trim() && !current.title.trim()) {
      body.case = { ...body.case, title: nte.subject.trim() };
    }
    applyPayload(body);
    return body.case;
  }

  async function runAction(action: string, payload: Record<string, unknown> = {}) {
    setBusy(true);
    setError(null);
    try {
      if (action === "issue" && row?.status === "DRAFT") {
        const saved = await persistDraft(row);
        setRow(saved);
      }
      const res = await fetch(`/api/workforce/cases/${caseId}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...payload }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        case?: WorkforceCaseDto;
        viewer?: CaseViewer;
        error?: string;
      };
      if (!res.ok || !body.case) throw new Error(body.error || "Action failed.");
      applyPayload(body);
      if (!body.viewer) await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft() {
    if (!row || row.status !== "DRAFT") return;
    setBusy(true);
    setError(null);
    try {
      await persistDraft(row);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  const issueBlockers = useMemo(() => {
    if (!row || row.status !== "DRAFT") return [];
    return draftIssueBlockers(row.type, row.title, row.body, row.respondBy);
  }, [row]);

  if (error && !row) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-rose-600">{error}</p>
        <Link href={backHref} className="text-sm text-orange-600 underline">
          {backLabel}
        </Link>
      </div>
    );
  }
  if (!row) return <p className="text-sm text-zinc-500">Loading…</p>;

  const displayBody = (row.issuedBody ?? row.body) as IrCaseBody & NteCaseBody;
  const isDraft = row.status === "DRAFT";
  const canEdit = Boolean(viewer?.canEditDraft && isDraft);
  const isIssuer = Boolean(viewer?.isIssuer);
  const isRecipient = Boolean(viewer?.isRecipient);

  function patchIr(key: keyof IrCaseBody, value: string) {
    setRow({
      ...row!,
      body: { ...(row!.body as IrCaseBody), [key]: value },
    });
  }

  function patchNte(key: keyof NteCaseBody, value: string) {
    const nextBody = { ...(row!.body as NteCaseBody), [key]: value };
    if (key === "statementOfFacts") nextBody.instructions = value;
    if (key === "subject") {
      setRow({
        ...row!,
        title: value.trim() || row!.title,
        body: nextBody,
      });
      return;
    }
    setRow({ ...row!, body: nextBody });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={backHref} className="text-xs text-orange-600 hover:underline">
            ← {backLabel.replace(/^Back to\s+/i, "")}
          </Link>
          <h1 className="mt-1 text-2xl font-bold text-zinc-900 dark:text-zinc-50">{row.title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-zinc-500">
            <span>
              {row.caseNumber} · {row.type === "IR" ? "Incident Report" : "Notice to Explain"}
            </span>
            <StatusBadge status={row.status} overdue={row.overdue} />
          </p>
          {row.type === "NTE" && row.respondBy ? (
            <p className={`mt-1 text-xs ${row.overdue ? "font-semibold text-rose-600" : "text-zinc-500"}`}>
              Respond by {new Date(row.respondBy).toLocaleString()}
              {row.overdue ? " — overdue" : ""}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {canEdit ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void saveDraft()}
                className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-semibold dark:border-zinc-700"
              >
                Save draft
              </button>
              <button
                type="button"
                disabled={busy || issueBlockers.length > 0}
                title={issueBlockers[0] || "Issue case"}
                onClick={() => void runAction("issue", { respondBy: row.respondBy })}
                className="rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                Issue
              </button>
            </>
          ) : null}
          {viewer?.canAcknowledge ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void runAction("acknowledge")}
              className="rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white"
            >
              Acknowledge
            </button>
          ) : null}
          {viewer?.canReview ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void runAction("under_review")}
              className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-semibold dark:border-zinc-700"
            >
              Mark under review
            </button>
          ) : null}
          {viewer?.canClose ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void runAction("close", { note: closeNote || null })}
              className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-semibold dark:border-zinc-700"
            >
              Close
            </button>
          ) : null}
        </div>
      </div>

      {error ? <p className="text-sm text-rose-600">{error}</p> : null}
      {canEdit && issueBlockers.length > 0 ? (
        <p className="text-xs text-amber-700 dark:text-amber-300">{issueBlockers[0]}</p>
      ) : null}

      {/* Issuer IR intake */}
      {row.type === "IR" ? (
        <section className="space-y-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wide text-orange-700">
              Incident Report
            </h2>
            {!canEdit ? (
              <span className="text-[10px] font-semibold uppercase text-zinc-400">
                {isDraft ? "Draft" : "Issued — locked"}
              </span>
            ) : null}
          </div>
          {canEdit ? (
            <label className={labelClass}>
              <span className={hintClass}>Title *</span>
              <input
                value={row.title}
                maxLength={CASE_FIELD_LIMITS.titleMax}
                onChange={(e) => setRow({ ...row, title: e.target.value })}
                className={inputClass}
              />
            </label>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelClass}>
              <span className={hintClass}>When / date-time *</span>
              <input
                type={canEdit ? "datetime-local" : "text"}
                value={
                  canEdit
                    ? toDatetimeLocalValue(displayBody.whenAt)
                    : String(displayBody.whenAt ?? "")
                }
                disabled={!canEdit}
                onChange={(e) => patchIr("whenAt", e.target.value)}
                className={inputClass}
              />
            </label>
            <label className={labelClass}>
              <span className={hintClass}>Where *</span>
              <input
                value={String(displayBody.where ?? "")}
                disabled={!canEdit}
                maxLength={CASE_FIELD_LIMITS.whereMax}
                onChange={(e) => patchIr("where", e.target.value)}
                className={inputClass}
              />
            </label>
            <label className={`${labelClass} sm:col-span-2`}>
              <span className={hintClass}>Who involved * (recipient + others)</span>
              <input
                value={String(displayBody.whoInvolved ?? "")}
                disabled={!canEdit}
                maxLength={CASE_FIELD_LIMITS.whoInvolvedMax}
                placeholder={row.recipientAgent?.name || "Names involved"}
                onChange={(e) => patchIr("whoInvolved", e.target.value)}
                className={inputClass}
              />
            </label>
            <label className={`${labelClass} sm:col-span-2`}>
              <div className="flex items-center justify-between gap-2">
                <span className={hintClass}>What happened *</span>
                {canEdit ? (
                  <FieldCount
                    value={String(displayBody.whatHappened ?? "")}
                    max={CASE_FIELD_LIMITS.narrativeMax}
                  />
                ) : null}
              </div>
              <textarea
                rows={5}
                value={String(displayBody.whatHappened ?? "")}
                disabled={!canEdit}
                maxLength={CASE_FIELD_LIMITS.narrativeMax}
                onChange={(e) => patchIr("whatHappened", e.target.value)}
                className={inputClass}
              />
            </label>
            <label className={labelClass}>
              <span className={hintClass}>Severity (optional)</span>
              {canEdit ? (
                <select
                  value={String(displayBody.severity ?? "")}
                  onChange={(e) => patchIr("severity", e.target.value)}
                  className={inputClass}
                >
                  <option value="">—</option>
                  {CASE_SEVERITIES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="text-sm text-zinc-800 dark:text-zinc-200">
                  {displayBody.severity || "—"}
                </p>
              )}
            </label>
          </div>
        </section>
      ) : (
        /* Issuer NTE intake — different layout from IR */
        <section className="space-y-3 rounded-xl border border-orange-200/80 bg-orange-50/30 p-4 dark:border-orange-900/40 dark:bg-orange-950/10">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wide text-orange-700">
              Notice to Explain
            </h2>
            {!canEdit ? (
              <span className="text-[10px] font-semibold uppercase text-zinc-400">
                {isDraft ? "Draft" : "Issued — locked"}
              </span>
            ) : null}
          </div>
          <label className={labelClass}>
            <span className={hintClass}>Subject / title *</span>
            <input
              value={canEdit ? String((row.body as NteCaseBody).subject ?? "") : String(displayBody.subject ?? "")}
              disabled={!canEdit}
              maxLength={CASE_FIELD_LIMITS.subjectMax}
              onChange={(e) => patchNte("subject", e.target.value)}
              className={inputClass}
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelClass}>
              <span className={hintClass}>Policy / rule reference</span>
              <input
                value={String(displayBody.policyReference ?? "")}
                disabled={!canEdit}
                maxLength={CASE_FIELD_LIMITS.policyReferenceMax}
                onChange={(e) => patchNte("policyReference", e.target.value)}
                className={inputClass}
              />
            </label>
            <label className={labelClass}>
              <span className={hintClass}>Respond by *</span>
              <input
                type="date"
                value={
                  row.respondBy
                    ? new Date(row.respondBy).toISOString().slice(0, 10)
                    : ""
                }
                disabled={!canEdit}
                onChange={(e) =>
                  setRow({
                    ...row,
                    respondBy: e.target.value
                      ? new Date(`${e.target.value}T23:59:59`).toISOString()
                      : null,
                  })
                }
                className={inputClass}
              />
            </label>
            <label className={`${labelClass} sm:col-span-2`}>
              <span className={hintClass}>Related IR (optional)</span>
              <input
                value={row.linkedIrCaseId ?? ""}
                disabled={!canEdit}
                placeholder="Paste issued IR case id"
                onChange={(e) =>
                  setRow({ ...row, linkedIrCaseId: e.target.value.trim() || null })
                }
                className={inputClass}
              />
              <span className="text-[11px] text-zinc-500">
                Must be an issued Incident Report you can view. Picker coming later.
              </span>
            </label>
          </div>
          <label className={labelClass}>
            <div className="flex items-center justify-between gap-2">
              <span className={hintClass}>Statement of facts *</span>
              {canEdit ? (
                <FieldCount
                  value={String(displayBody.statementOfFacts || displayBody.instructions || "")}
                  max={CASE_FIELD_LIMITS.narrativeMax}
                />
              ) : null}
            </div>
            <textarea
              rows={4}
              value={String(displayBody.statementOfFacts || displayBody.instructions || "")}
              disabled={!canEdit}
              maxLength={CASE_FIELD_LIMITS.narrativeMax}
              placeholder="What must be explained…"
              onChange={(e) => patchNte("statementOfFacts", e.target.value)}
              className={inputClass}
            />
          </label>
          <label className={labelClass}>
            <div className="flex items-center justify-between gap-2">
              <span className={hintClass}>Questions * (one or more)</span>
              {canEdit ? (
                <FieldCount
                  value={String(displayBody.questions ?? "")}
                  max={CASE_FIELD_LIMITS.questionsMax}
                />
              ) : null}
            </div>
            <textarea
              rows={4}
              value={String(displayBody.questions ?? "")}
              disabled={!canEdit}
              maxLength={CASE_FIELD_LIMITS.questionsMax}
              placeholder={"1. …\n2. …"}
              onChange={(e) => patchNte("questions", e.target.value)}
              className={inputClass}
            />
          </label>
        </section>
      )}

      <p className="text-xs text-zinc-500">
        Recipient: {row.recipientAgent?.name ?? row.recipientAgentId}
        {" · "}
        Issuer: {row.issuerAgent?.name ?? row.issuerAgentId}
        {isRecipient ? " · You are the recipient" : null}
        {isIssuer ? " · You are the issuer" : null}
      </p>

      {/* Recipient response */}
      {viewer?.canRespond ? (
        <section className="space-y-2 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <h2 className="text-xs font-bold uppercase tracking-wide text-orange-700">
            Your response
            {row.type === "NTE" ? " *" : " (optional)"}
          </h2>
          <p className="text-xs text-zinc-500">
            {row.type === "NTE"
              ? `Required · at least ${CASE_FIELD_LIMITS.responseMinNte} characters.`
              : "Optional for Incident Reports."}
          </p>
          <textarea
            rows={5}
            value={responseNarrative}
            maxLength={CASE_FIELD_LIMITS.responseMax}
            onChange={(e) => setResponseNarrative(e.target.value)}
            className={inputClass}
            placeholder={
              row.type === "NTE"
                ? "Your written explanation…"
                : "Optional comments or clarification…"
            }
          />
          <div className="flex items-center justify-between gap-2">
            <FieldCount value={responseNarrative} max={CASE_FIELD_LIMITS.responseMax} />
            <button
              type="button"
              disabled={
                busy ||
                (row.type === "NTE"
                  ? responseNarrative.trim().length < CASE_FIELD_LIMITS.responseMinNte
                  : !responseNarrative.trim())
              }
              onClick={() =>
                void runAction("submit_response", {
                  responseBody: { narrative: responseNarrative },
                })
              }
              className="rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              Submit response
            </button>
          </div>
        </section>
      ) : null}

      {row.responseBody ? (
        <section className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <h2 className="text-xs font-bold uppercase tracking-wide text-orange-700">
            Submitted response
          </h2>
          <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-800 dark:text-zinc-200">
            {row.responseBody.narrative || row.responseBody.answers || "—"}
          </p>
          {row.status === "RESPONSE_SUBMITTED" && isRecipient ? (
            <p className="mt-2 text-xs text-zinc-500">Waiting for issuer review / close.</p>
          ) : null}
        </section>
      ) : null}

      {viewer?.canClose ? (
        <label className={labelClass}>
          <span className={hintClass}>Close notes (optional)</span>
          <textarea
            rows={2}
            value={closeNote}
            maxLength={CASE_FIELD_LIMITS.notesMax}
            onChange={(e) => setCloseNote(e.target.value)}
            className={inputClass}
            placeholder="Outcome notes…"
          />
        </label>
      ) : null}

      {row.events?.length ? (
        <section className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <h2 className="text-xs font-bold uppercase tracking-wide text-orange-700">Audit</h2>
          <ul className="mt-2 space-y-1 text-xs text-zinc-600 dark:text-zinc-400">
            {row.events.map((e) => (
              <li key={e.id}>
                {new Date(e.createdAt).toLocaleString()} · {e.kind}
                {e.fromStatus && e.toStatus ? ` (${e.fromStatus} → ${e.toStatus})` : ""}
                {" · "}
                {e.summary}
                {e.actorLabel ? ` · ${e.actorLabel}` : ""}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
