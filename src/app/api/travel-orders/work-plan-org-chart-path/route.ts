import { NextResponse } from "next/server";
import { requireRole } from "@/lib/access";
import { resolveOpsPermissions } from "@/lib/ops-permissions";
import { resolveAgentDesignatedCompanyId } from "@/modules/platform/scope/staff-company-scope";
import { resolveWorkPlanOrgChartApprovalPath } from "@/modules/work-plans/work-plan-org-chart-path";
import { isValidWorkPlanRequestingParty } from "@/modules/work-plans/work-plan-requesting-party";
import { getWorkPlanApprovalSettings } from "@/modules/platform/settings/work-plan-approval-settings-db";

/**
 * GET /api/travel-orders/work-plan-org-chart-path?agentId=
 *
 * Recommended Work Plan approvers from the **full group org graph** (not a
 * per-company chart). Company on the requestor is used only for designated-
 * company defaults on the form — the ancestor walk is never company-truncated.
 * Apply → save snapshot on the Work Plan; approve uses that snapshot only.
 */
export async function GET(req: Request) {
  const { session, unauthorized } = await requireRole(["Admin", "Personnel"]);
  if (unauthorized || !session) return unauthorized;

  try {
    const perms = await resolveOpsPermissions(session);
    const searchParams = new URL(req.url).searchParams;
    const requestedAgentId = searchParams.get("agentId")?.trim() || "";
    const agentId = requestedAgentId || perms.operator?.id || "";
    if (!agentId) {
      return NextResponse.json(
        {
          requestorAgentId: "",
          requestorOrgLayer: null,
          seats: [],
          usedFallback: true,
          defaults: {},
          recommendedConfirmation: {
            agentId: null,
            agentName: null,
            sectionId: null,
            sectionName: null,
            hint: null,
          },
          error:
            "Could not identify the requestor for org-chart recommendations.",
        },
        { status: 200 },
      );
    }

    if (
      !perms.canAssignWork &&
      perms.operator?.id &&
      agentId !== perms.operator.id
    ) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    // Defaults only (entity / print) — resolver does not scope the graph by this id.
    const companyTeamId = await resolveAgentDesignatedCompanyId(agentId);
    // "Add COO" checkbox; omitted = default (on only for direct reports of the COO).
    const includeCooRaw =
      searchParams.get("includeCoo")?.trim().toLowerCase() ?? "";
    const includeCoo = ["1", "true", "yes"].includes(includeCooRaw)
      ? true
      : ["0", "false", "no"].includes(includeCooRaw)
        ? false
        : null;
    // Personnel Involved + PIC from the form, for the PIC-of-PIC approver rule.
    const personnelAgentIds = (searchParams.get("personnel") ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    const picAgentId = searchParams.get("pic")?.trim() || null;
    const rawBudgetTotal = Number(searchParams.get("budgetTotal") ?? 0);
    const budgetTotal =
      Number.isFinite(rawBudgetTotal) && rawBudgetTotal >= 0
        ? rawBudgetTotal
        : 0;
    const requestingPartySectionId =
      searchParams.get("requestingParty")?.trim() || null;
    const approvalSettings = await getWorkPlanApprovalSettings();

    // No party: allow only shared-parent individual children (Cortez/Rocelyn
    // pattern). Everyone else must pick a Requesting Party team.
    if (!requestingPartySectionId) {
      const path = await resolveWorkPlanOrgChartApprovalPath(agentId, {
        companyTeamId,
        includeCoo,
        personnelAgentIds,
        picAgentId,
        requestingPartySectionId: null,
        budgetTotal,
        parentBudgetThreshold: approvalSettings.parentBudgetThreshold,
        hrEligibleTeamIds: approvalSettings.hrEligibleTeamIds,
        dropLastApproverWhenMultiple:
          approvalSettings.dropLastApproverWhenMultiple,
      });
      if (!path.sharedParentIndividualPath) {
        return NextResponse.json(
          {
            error:
              "Choose your Requesting Party team to load its approval path.",
            requestingPartyRequired: true,
            sharedParentIndividualPath: false,
          },
          { status: 400 },
        );
      }
      return NextResponse.json({
        ...path,
        requestingPartyRequired: false,
        budgetApprovalThreshold: approvalSettings.parentBudgetThreshold,
        hrEligibleTeamIds: approvalSettings.hrEligibleTeamIds,
        dropLastApproverWhenMultiple:
          approvalSettings.dropLastApproverWhenMultiple,
      });
    }

    if (
      !(await isValidWorkPlanRequestingParty(agentId, requestingPartySectionId))
    ) {
      return NextResponse.json(
        { error: "You do not belong in that Team" },
        { status: 403 },
      );
    }
    const path = await resolveWorkPlanOrgChartApprovalPath(agentId, {
      companyTeamId,
      includeCoo,
      personnelAgentIds,
      picAgentId,
      requestingPartySectionId,
      budgetTotal,
      parentBudgetThreshold: approvalSettings.parentBudgetThreshold,
      hrEligibleTeamIds: approvalSettings.hrEligibleTeamIds,
      dropLastApproverWhenMultiple:
        approvalSettings.dropLastApproverWhenMultiple,
    });
    return NextResponse.json({
      ...path,
      requestingPartyRequired: true,
      budgetApprovalThreshold: approvalSettings.parentBudgetThreshold,
      hrEligibleTeamIds: approvalSettings.hrEligibleTeamIds,
      dropLastApproverWhenMultiple:
        approvalSettings.dropLastApproverWhenMultiple,
    });
  } catch (error) {
    console.error("[work-plan-org-chart-path]", error);
    return NextResponse.json(
      {
        requestorAgentId: "",
        requestorOrgLayer: null,
        seats: [],
        usedFallback: true,
        defaults: {},
        recommendedConfirmation: {
          agentId: null,
          agentName: null,
          sectionId: null,
          sectionName: null,
          hint: null,
        },
        error: "Could not load org-chart recommendations.",
      },
      { status: 500 },
    );
  }
}
