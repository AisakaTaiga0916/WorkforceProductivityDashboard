export type TeamLeadApprovalMeta = {
  approverAgentId: string;
  status: "PENDING" | "APPROVED";
  approvedAt: string | null;
  approvedByAgentId: string | null;
};

export function parseTeamLeadApprovalMeta(
  raw: unknown,
): TeamLeadApprovalMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const approverAgentId =
    typeof value.approverAgentId === "string"
      ? value.approverAgentId.trim()
      : "";
  if (!approverAgentId) return null;
  const status = value.status === "APPROVED" ? "APPROVED" : "PENDING";
  return {
    approverAgentId,
    status,
    approvedAt:
      typeof value.approvedAt === "string" && value.approvedAt.trim()
        ? value.approvedAt.trim()
        : null,
    approvedByAgentId:
      typeof value.approvedByAgentId === "string" &&
      value.approvedByAgentId.trim()
        ? value.approvedByAgentId.trim()
        : null,
  };
}

export function isTeamLeadApprovalPending(
  meta: TeamLeadApprovalMeta | null | undefined,
): boolean {
  return meta?.status === "PENDING";
}
