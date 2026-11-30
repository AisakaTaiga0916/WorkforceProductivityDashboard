import type { WorkforceCaseDto } from "@/modules/workforce/cases/types";

/** Whether the viewer may see case detail (issuer, recipient, or company-scoped). */
export function canViewWorkforceCase(
  viewer: { agentId: string | null; companyTeamIds: string[]; canViewScoped: boolean },
  caseRow: Pick<
    WorkforceCaseDto,
    "issuerAgentId" | "recipientAgentId" | "companyTeamId" | "status"
  >,
): boolean {
  if (!viewer.agentId) return false;
  if (caseRow.issuerAgentId === viewer.agentId) return true;
  if (caseRow.recipientAgentId === viewer.agentId && caseRow.status !== "DRAFT") return true;
  if (!viewer.canViewScoped) return false;
  if (!caseRow.companyTeamId) return false;
  return viewer.companyTeamIds.includes(caseRow.companyTeamId);
}

export function canEditWorkforceCaseDraft(
  viewerAgentId: string | null,
  caseRow: Pick<WorkforceCaseDto, "issuerAgentId" | "status">,
): boolean {
  return Boolean(
    viewerAgentId && caseRow.status === "DRAFT" && caseRow.issuerAgentId === viewerAgentId,
  );
}

export function canIssueWorkforceCase(
  viewerAgentId: string | null,
  caseRow: Pick<WorkforceCaseDto, "issuerAgentId" | "status">,
): boolean {
  return canEditWorkforceCaseDraft(viewerAgentId, caseRow);
}

/** Issuer-only review/close (v1 — no HR override). */
export function canReviewWorkforceCase(
  viewer: { agentId: string | null; canApprove: boolean },
  caseRow: Pick<WorkforceCaseDto, "issuerAgentId" | "status" | "type">,
): boolean {
  if (!viewer.agentId || !viewer.canApprove) return false;
  if (caseRow.issuerAgentId !== viewer.agentId) return false;
  if (caseRow.status === "DRAFT" || caseRow.status === "CLOSED" || caseRow.status === "ISSUED") {
    return false;
  }
  if (caseRow.type === "NTE") {
    return caseRow.status === "RESPONSE_SUBMITTED" || caseRow.status === "UNDER_REVIEW";
  }
  // IR: acknowledge (optional response) then review/close.
  return (
    caseRow.status === "ACKNOWLEDGED" ||
    caseRow.status === "RESPONSE_SUBMITTED" ||
    caseRow.status === "UNDER_REVIEW"
  );
}

export function canCloseWorkforceCase(
  viewer: { agentId: string | null; canApprove: boolean },
  caseRow: Pick<WorkforceCaseDto, "issuerAgentId" | "status" | "type">,
): boolean {
  if (!viewer.agentId || !viewer.canApprove) return false;
  if (caseRow.issuerAgentId !== viewer.agentId) return false;
  if (caseRow.status === "UNDER_REVIEW" || caseRow.status === "RESPONSE_SUBMITTED") return true;
  return caseRow.type === "IR" && caseRow.status === "ACKNOWLEDGED";
}

export type CaseViewerFlags = {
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

/** UI capability flags for case detail (issuer vs recipient). */
export function buildCaseViewerFlags(
  agentId: string | null,
  caseRow: Pick<WorkforceCaseDto, "issuerAgentId" | "recipientAgentId" | "status" | "type">,
): CaseViewerFlags {
  const isIssuer = Boolean(agentId && agentId === caseRow.issuerAgentId);
  const isRecipient = Boolean(agentId && agentId === caseRow.recipientAgentId);
  return {
    agentId,
    isIssuer,
    isRecipient,
    canEditDraft: isIssuer && caseRow.status === "DRAFT",
    canIssue: isIssuer && caseRow.status === "DRAFT",
    canAcknowledge: isRecipient && caseRow.status === "ISSUED",
    canRespond: isRecipient && caseRow.status === "ACKNOWLEDGED",
    canReview:
      isIssuer &&
      (caseRow.status === "RESPONSE_SUBMITTED" ||
        (caseRow.type === "IR" && caseRow.status === "ACKNOWLEDGED")),
    canClose:
      isIssuer &&
      (caseRow.status === "UNDER_REVIEW" ||
        caseRow.status === "RESPONSE_SUBMITTED" ||
        (caseRow.type === "IR" && caseRow.status === "ACKNOWLEDGED")),
  };
}
