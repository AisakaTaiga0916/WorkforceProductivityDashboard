/**
 * Work Plan “next approver not present” routing for approval levels 1–2.
 * Server helpers (org-chart OIC + reports-to resolution).
 */

import { prisma } from "@/modules/platform/db/prisma";
import { resolveMergedSourceUserIdForAgent } from "@/modules/platform/approvals/approval-position-resolver";
import { loadHrisAssignableStaff } from "@/modules/hierarchy/hris-staff-roster";
import { getWorkPlanApprovalSettings } from "@/modules/platform/settings/work-plan-approval-settings-db";
import { workPlanPartyAllowsAbsentNext } from "@/modules/platform/settings/work-plan-approval-settings";
import type { TravelOrderApprovalLevelStored } from "@/modules/work-plans/travel-order";
import {
  applyRequestorAbsentFirstApprover as applyRequestorAbsentFirstApproverCore,
} from "@/modules/work-plans/work-plan-absent-next-core";

export {
  WORK_PLAN_ABSENT_NEXT_MAX_LEVEL,
  applyAbsentNextRouting,
  applyRequestorAbsentFirstApprover,
  canTagAbsentNextOnLevel,
  type WorkPlanAbsentNextTag,
} from "@/modules/work-plans/work-plan-absent-next-core";

/**
 * Settings-gated requestor skip of the first approver (intake submit or
 * post-submit before any seat acts). Resolves reports-to and rewrites seats.
 */
export async function routeRequestorAbsentFirstApprover(input: {
  levels: TravelOrderApprovalLevelStored[];
  remarks: string;
  taggedByAgentId: string;
  requestingPartySectionId: string;
  taggedAt?: string;
}): Promise<TravelOrderApprovalLevelStored[]> {
  const remarks = input.remarks.trim();
  if (!remarks) {
    throw new Error(
      "Remarks are required when tagging the first approver as not present.",
    );
  }
  if (remarks.length > 2000) {
    throw new Error("Remarks must be 2000 characters or fewer.");
  }
  const taggedByAgentId = input.taggedByAgentId.trim();
  if (!taggedByAgentId) {
    throw new Error(
      "Only the Work Plan requestor can mark the first approver absent.",
    );
  }
  const partySectionId = input.requestingPartySectionId.trim();
  if (!partySectionId) {
    throw new Error(
      "Absent tagging requires a Requesting Party team on this Work Plan.",
    );
  }
  const approvalSettings = await getWorkPlanApprovalSettings();
  if (!approvalSettings.absentNextAllowRequestor) {
    throw new Error(
      "Requestor absent tagging for the first approver is not enabled. Ask a Superadmin to turn it on in Work Plan approval settings.",
    );
  }
  if (
    !workPlanPartyAllowsAbsentNext(
      partySectionId,
      approvalSettings.absentNextEligibleTeamIds,
    )
  ) {
    throw new Error(
      "Absent tagging is not enabled for this Requesting Party team.",
    );
  }

  const first = [...input.levels].sort((a, b) => a.level - b.level)[0];
  const skippedAgentId = first?.agentId?.trim() || "";
  if (!skippedAgentId) {
    throw new Error("There is no first approver to mark as not present.");
  }
  const routedToAgentId =
    await resolveReportsToAgentIdForAgent(skippedAgentId);
  return applyRequestorAbsentFirstApproverCore({
    levels: input.levels,
    remarks,
    taggedByAgentId,
    routedToAgentId,
    taggedAt: input.taggedAt,
  });
}

/**
 * True when this agent is a chart OIC on the Requesting Party section
 * (OrgChartSectionOic → node → merged user → agent).
 */
export async function isAgentRequestingPartyOic(
  agentId: string,
  requestingPartySectionId: string,
): Promise<boolean> {
  const sectionId = requestingPartySectionId.trim();
  const id = agentId.trim();
  if (!sectionId || !id) return false;
  const mergedId = await resolveMergedSourceUserIdForAgent(id);
  if (!mergedId) return false;

  const oics = await prisma.orgChartSectionOic.findMany({
    where: { sectionId },
    select: {
      node: { select: { mergedSourceUserId: true } },
    },
  });
  return oics.some(
    (row) => row.node.mergedSourceUserId?.trim() === mergedId.trim(),
  );
}

/**
 * Resolve the portal agent id for the org-chart reports-to of `agentId`.
 *
 * Priority matches Work Plan / Manage Chart for team leads:
 * 1. Section Reports-to when the person is head or display lead of a team
 * 2. OrgChartPersonParent leader-chain link
 * 3. OrgChartNode.parentId people-tree parent
 *
 * Team leads often have a people-tree parent (e.g. a GM) that differs from the
 * team’s Reports-to used on the approval path — prefer the team field first.
 */
export async function resolveReportsToAgentIdForAgent(
  agentId: string,
): Promise<string | null> {
  const id = agentId.trim();
  if (!id) return null;
  const mergedId = await resolveMergedSourceUserIdForAgent(id);
  if (!mergedId) return null;

  const [nodes, personParent, staff] = await Promise.all([
    prisma.orgChartNode.findMany({
      where: { mergedSourceUserId: mergedId },
      select: { id: true, parentId: true },
    }),
    prisma.orgChartPersonParent.findFirst({
      where: { mergedSourceUserId: mergedId },
      orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
      select: { parentMergedSourceUserId: true },
    }),
    loadHrisAssignableStaff({}),
  ]);

  const nodeIds = nodes.map((n) => n.id);
  let parentMerged: string | null = null;

  if (nodeIds.length > 0) {
    const leadSections = await prisma.orgChartSection.findMany({
      where: {
        OR: [
          { headNodeId: { in: nodeIds } },
          { displayLeadNodeId: { in: nodeIds } },
        ],
      },
      select: {
        reportsToUserId: true,
        reportsToNodeId: true,
        updatedAt: true,
      },
      orderBy: [{ updatedAt: "desc" }],
    });
    for (const section of leadSections) {
      const fromUser = section.reportsToUserId?.trim() || null;
      if (fromUser) {
        parentMerged = fromUser;
        break;
      }
      if (section.reportsToNodeId) {
        const reportsToNode = await prisma.orgChartNode.findUnique({
          where: { id: section.reportsToNodeId },
          select: { mergedSourceUserId: true },
        });
        const fromNode = reportsToNode?.mergedSourceUserId?.trim() || null;
        if (fromNode) {
          parentMerged = fromNode;
          break;
        }
      }
    }
  }

  if (!parentMerged) {
    parentMerged = personParent?.parentMergedSourceUserId?.trim() || null;
  }

  if (!parentMerged) {
    const nodeWithParent = nodes.find((n) => n.parentId);
    if (nodeWithParent?.parentId) {
      const parentNode = await prisma.orgChartNode.findUnique({
        where: { id: nodeWithParent.parentId },
        select: { mergedSourceUserId: true },
      });
      parentMerged = parentNode?.mergedSourceUserId?.trim() || null;
    }
  }

  if (!parentMerged) return null;

  const staffRow = staff.find(
    (row) =>
      row.mergedSourceUserId &&
      String(row.mergedSourceUserId).trim() === parentMerged,
  );
  return staffRow?.agentId?.trim() || null;
}
