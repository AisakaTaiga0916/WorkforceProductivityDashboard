/**
 * Server enforcement for Workforce → Manage Chart.
 *
 * `hierarchy.manage` is required for every mutation. Company scope is separate:
 * the team must belong to the shell's current company (or any company when a
 * Super Admin is on All companies).
 */

import type { Session } from "next-auth";
import { NextResponse } from "next/server";
import { prismaPrimary } from "@/modules/platform/db/prisma";
import { PERMISSION_CATALOG } from "@/modules/platform/rbac/permission-catalog";
import { permissionDenied } from "@/modules/platform/rbac/permissions";
import { ADMIN_ROLE_KEY } from "@/modules/platform/rbac/rbac-seed";
import { getCompanyAccess } from "@/modules/platform/scope/company-access";
import {
  chartOnlyOrgMutationAllowed,
  orgChartMutationCompanyAllowed,
} from "@/modules/hierarchy/hierarchy-manage-scope";

const MANAGE_KEY = "hierarchy.manage";

let seedPromise: Promise<void> | null = null;

/**
 * Idempotent: upsert `hierarchy.manage` and grant it to the Admin system role.
 * Super Admin already receives the full catalog at read time. Employee is not granted.
 */
export function ensureHierarchyManageSeeded(): Promise<void> {
  seedPromise ??= (async () => {
    const def = PERMISSION_CATALOG.find((p) => p.key === MANAGE_KEY);
    if (!def) return;
    const permission = await prismaPrimary.permission.upsert({
      where: { key: MANAGE_KEY },
      create: {
        key: def.key,
        resource: def.resource,
        action: def.action,
        description: def.description,
      },
      update: {
        resource: def.resource,
        action: def.action,
        description: def.description,
      },
    });
    const admin = await prismaPrimary.role.findUnique({
      where: { key: ADMIN_ROLE_KEY },
      select: { id: true },
    });
    if (!admin) return;
    await prismaPrimary.rolePermission.upsert({
      where: {
        roleId_permissionId: { roleId: admin.id, permissionId: permission.id },
      },
      create: { roleId: admin.id, permissionId: permission.id },
      update: {},
    });
  })().catch((error: unknown) => {
    seedPromise = null;
    console.warn(
      "[hierarchy.manage] seed skipped:",
      error instanceof Error ? error.message.split("\n")[0] : error,
    );
  });
  return seedPromise;
}

function outsideCompany(): NextResponse {
  return NextResponse.json(
    { error: "Forbidden: that team is outside the current company." },
    { status: 403 },
  );
}

/** View Chart and chart reloads: hierarchy read or manage. */
export async function hierarchyChartReadDenied(
  session: Session,
): Promise<NextResponse | null> {
  const [readDenied, manageDenied] = await Promise.all([
    permissionDenied(session, "hierarchy.read"),
    permissionDenied(session, MANAGE_KEY),
  ]);
  if (!readDenied || !manageDenied) return null;
  return readDenied;
}

export async function hierarchyManageDenied(session: Session): Promise<NextResponse | null> {
  await ensureHierarchyManageSeeded();
  return permissionDenied(session, MANAGE_KEY);
}

export async function denyUnlessCompanyMutable(
  session: Session,
  companyTeamId: string | null | undefined,
): Promise<NextResponse | null> {
  const access = await getCompanyAccess(session);
  if (!orgChartMutationCompanyAllowed(access, companyTeamId)) return outsideCompany();
  return null;
}

export async function denyUnlessSectionsMutable(
  session: Session,
  sectionIds: string[],
): Promise<NextResponse | null> {
  const ids = [...new Set(sectionIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return outsideCompany();
  const sections = await prismaPrimary.orgChartSection.findMany({
    where: { id: { in: ids } },
    select: { id: true, companyTeamId: true },
  });
  if (sections.length !== ids.length) {
    return NextResponse.json({ error: "Team not found." }, { status: 404 });
  }
  for (const section of sections) {
    const denied = await denyUnlessCompanyMutable(session, section.companyTeamId);
    if (denied) return denied;
  }
  return null;
}

/**
 * A person node may be moved or removed when every team they belong to is in
 * scope. People with no team are chart-only and follow that narrower rule.
 */
export async function denyUnlessNodesMutable(
  session: Session,
  nodeIds: string[],
): Promise<NextResponse | null> {
  const ids = [...new Set(nodeIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return outsideCompany();
  const access = await getCompanyAccess(session);
  const memberships = await prismaPrimary.orgChartNodeSectionMembership.findMany({
    where: { nodeId: { in: ids } },
    select: { nodeId: true, section: { select: { companyTeamId: true } } },
  });
  const companiesByNode = new Map<string, string[]>();
  for (const membership of memberships) {
    const companyId = membership.section.companyTeamId;
    if (!companyId) continue;
    const list = companiesByNode.get(membership.nodeId) ?? [];
    list.push(companyId);
    companiesByNode.set(membership.nodeId, list);
  }
  for (const id of ids) {
    const companies = companiesByNode.get(id) ?? [];
    if (companies.length === 0) {
      if (!chartOnlyOrgMutationAllowed(access)) return outsideCompany();
      continue;
    }
    if (!companies.every((companyId) => orgChartMutationCompanyAllowed(access, companyId))) {
      return outsideCompany();
    }
  }
  return null;
}

export async function denyChartOnlyMutation(session: Session): Promise<NextResponse | null> {
  const access = await getCompanyAccess(session);
  if (!chartOnlyOrgMutationAllowed(access)) {
    return NextResponse.json(
      { error: "Add people to a team in the current company." },
      { status: 403 },
    );
  }
  return null;
}
