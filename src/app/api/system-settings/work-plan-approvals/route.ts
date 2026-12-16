import { NextResponse } from "next/server";
import { requireSession } from "@/lib/access";
import { requirePermission } from "@/modules/platform/rbac/permissions";
import { prisma } from "@/modules/platform/db/prisma";
import {
  getWorkPlanApprovalSettings,
  setWorkPlanApprovalSettings,
} from "@/modules/platform/settings/work-plan-approval-settings-db";
import { parseWorkPlanApprovalSettings } from "@/modules/platform/settings/work-plan-approval-settings";

/** People-chart individuals (person→person) + team-node people for HR allow-list. */
async function loadHrEligiblePeopleOptions(): Promise<
  Array<{ id: string; name: string }>
> {
  const [nodes, links] = await Promise.all([
    prisma.orgChartNode.findMany({
      select: { mergedSourceUserId: true, personName: true },
    }),
    prisma.orgChartPersonParent.findMany({
      select: {
        mergedSourceUserId: true,
        parentMergedSourceUserId: true,
      },
    }),
  ]);

  const byId = new Map<string, string>();
  for (const node of nodes) {
    const id = node.mergedSourceUserId.trim();
    const name = (node.personName ?? "").trim();
    if (!id || !name || byId.has(id)) continue;
    byId.set(id, name);
  }

  const missing = new Set<string>();
  for (const link of links) {
    const child = link.mergedSourceUserId.trim();
    const parent = link.parentMergedSourceUserId?.trim() || "";
    if (child && !byId.has(child)) missing.add(child);
    if (parent && !byId.has(parent)) missing.add(parent);
  }

  if (missing.size > 0) {
    const numeric = [...missing].filter((id) => /^\d+$/.test(id));
    if (numeric.length > 0) {
      const portals = await prisma.portalAccount.findMany({
        where: {
          mergedSourceUserId: { in: numeric.map((id) => BigInt(id)) },
          accountStatus: { not: "LEGACY_CONFLICT" },
        },
        select: { mergedSourceUserId: true, name: true },
      });
      for (const portal of portals) {
        const id =
          portal.mergedSourceUserId != null
            ? String(portal.mergedSourceUserId)
            : "";
        const name = portal.name.trim();
        if (!id || !name || byId.has(id)) continue;
        byId.set(id, name);
      }
    }
    // Still-missing ids: fall back to the raw merged id so the seat can be selected.
    for (const id of missing) {
      if (!byId.has(id)) byId.set(id, id);
    }
  }

  return [...byId.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function GET() {
  const session = await requireSession();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const [settings, people] = await Promise.all([
    getWorkPlanApprovalSettings(),
    loadHrEligiblePeopleOptions(),
  ]);
  return NextResponse.json(
    { ...settings, people },
    {
      headers: {
        "Cache-Control": "private, max-age=15, stale-while-revalidate=30",
      },
    },
  );
}

export async function PUT(req: Request) {
  const { unauthorized } = await requirePermission("settings.update");
  if (unauthorized) return unauthorized;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const existing = await getWorkPlanApprovalSettings();
  const incomingThreshold = body.parentBudgetThreshold;
  if (
    typeof incomingThreshold !== "number" ||
    !Number.isFinite(incomingThreshold) ||
    incomingThreshold < 0
  ) {
    return NextResponse.json(
      { error: "Budget threshold must be a non-negative number." },
      { status: 400 },
    );
  }

  const settings = parseWorkPlanApprovalSettings({
    parentBudgetThreshold: incomingThreshold,
    hrEligibleTeamIds: Object.prototype.hasOwnProperty.call(
      body,
      "hrEligibleTeamIds",
    )
      ? body.hrEligibleTeamIds
      : existing.hrEligibleTeamIds,
    absentNextEligibleTeamIds: Object.prototype.hasOwnProperty.call(
      body,
      "absentNextEligibleTeamIds",
    )
      ? body.absentNextEligibleTeamIds
      : existing.absentNextEligibleTeamIds,
    absentNextAllowRequestor: Object.prototype.hasOwnProperty.call(
      body,
      "absentNextAllowRequestor",
    )
      ? body.absentNextAllowRequestor
      : existing.absentNextAllowRequestor,
    dropLastApproverWhenMultiple: Object.prototype.hasOwnProperty.call(
      body,
      "dropLastApproverWhenMultiple",
    )
      ? body.dropLastApproverWhenMultiple
      : existing.dropLastApproverWhenMultiple,
  });

  return NextResponse.json(await setWorkPlanApprovalSettings(settings));
}
