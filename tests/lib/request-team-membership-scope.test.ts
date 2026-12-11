import { describe, expect, it, vi } from "vitest";

vi.mock("@/modules/platform/db/prisma", () => ({
  prisma: {
    orgChartNode: { findMany: vi.fn(async () => [
      { id: "jake-node", mergedSourceUserId: "jake", parentId: null, sectionId: "purchasing" },
      { id: "report-node", mergedSourceUserId: "report", parentId: "jake-node", sectionId: "purchasing" },
    ]) },
    orgChartSection: { findMany: vi.fn(async () => [{ id: "purchasing", parentId: null, headNodeId: null, displayLeadNodeId: null, reportsToNodeId: null, reportsToUserId: null }]) },
    orgChartNodeSectionMembership: { findMany: vi.fn(async () => [{ nodeId: "jake-node", sectionId: "purchasing" }]) },
  },
}));
vi.mock("@/modules/platform/approvals/approval-position-resolver", () => ({ resolveMergedSourceUserIdForSessionEmail: vi.fn(async () => "jake") }));
vi.mock("@/modules/hierarchy/hris-staff-roster", () => ({ loadHrisAssignableStaff: vi.fn(async () => [
  { mergedSourceUserId: "jake", agentId: "jake-agent", email: "jake@example.com" },
  { mergedSourceUserId: "report", agentId: "report-agent", email: "report@example.com" },
]) }));
vi.mock("@/modules/hierarchy/org-chart-section-roster", () => ({
  resolveOrgChartSectionIdsForMergedUser: vi.fn(async () => ["purchasing"]),
  resolveAgentIdsForOrgChartSection: vi.fn(async () => ["jake-agent", "report-agent", "purchasing-peer"]),
}));
vi.mock("@/modules/platform/scope/staff-company-scope", () => ({ resolveStaffCompanyIds: vi.fn(async () => ["ACI"]) }));
vi.mock("@/modules/requests/rfp-request-board", () => ({ personnelRequestBoardWhere: vi.fn(async (id: string) => ({ assignedAgentId: id })) }));
vi.mock("@/modules/platform/scope/team-access", () => ({ resolveViewerTeamIdForEmail: vi.fn(async () => null) }));

import {
  resolveViewerOrgChartSectionScope,
  resolveViewerRequestSectionScope,
  sectionScopedTicketWhere,
  ticketInViewerSectionScope,
} from "@/modules/platform/scope/org-chart-section-scope";

describe("receiving-team request scope for a member with a direct report", () => {
  it("includes actual receiving-team membership even when the manager has no managed sections", async () => {
    const scope = await resolveViewerRequestSectionScope("jake@example.com");
    expect(scope.isManager).toBe(true);
    expect(scope.sectionIds).toContain("purchasing");
    expect(scope.agentIds).toContain("purchasing-peer");
  });

  it("makes an unassigned request sent to Purchasing visible and accessible", async () => {
    const where = await sectionScopedTicketWhere({ email: "jake@example.com", agentId: "jake-agent", companyId: "ACI" });
    expect(where.OR).toContainEqual({ orgChartSectionId: { in: ["purchasing"] } });
    expect(await ticketInViewerSectionScope({ email: "jake@example.com", orgChartSectionId: "purchasing", teamId: "requestor-company" })).toBe(true);
    expect(await ticketInViewerSectionScope({ email: "jake@example.com", orgChartSectionId: "unrelated", teamId: "requestor-company" })).toBe(false);
  });

  it("keeps task-manager scope limited to the actual downline", async () => {
    const scope = await resolveViewerOrgChartSectionScope("jake@example.com");
    expect(scope.sectionIds).toEqual([]);
    expect(scope.agentIds).not.toContain("purchasing-peer");
  });
});
