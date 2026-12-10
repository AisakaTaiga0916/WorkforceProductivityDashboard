/**
 * Team switcher context: org-chart leads/parents (their teams) and Super Admin
 * (full active team catalog). Cookie-backed, parallel to company-access.
 */

import { cache } from "react";
import { cookies } from "next/headers";
import type { Session } from "next-auth";
import { prisma } from "@/modules/platform/db/prisma";
import { isElevatedPlatformRole } from "@/lib/staff-role";
import { resolveMergedSourceUserIdForSessionEmail } from "@/modules/platform/approvals/approval-position-resolver";
import { getCompanyAccess } from "@/modules/platform/scope/company-access";
import {
  loadAllActiveOrgChartTeams,
  loadSwitchableOrgChartTeamsForMergedUser,
} from "@/modules/platform/scope/org-chart-switchable-teams";
import {
  CURRENT_TEAM_COOKIE,
  pickCurrentTeamId,
  type AccessibleTeam,
  type TeamAccess,
} from "./team-access-core";

export {
  ALL_TEAMS_VALUE,
  CURRENT_TEAM_COOKIE,
  canAccessTeam,
  type AccessibleTeam,
  type TeamAccess,
} from "./team-access-core";

export {
  loadAllActiveOrgChartTeams,
  loadSwitchableOrgChartTeamsForMergedUser,
  loadOrgChartRoleCompanyIdsForMergedUser,
} from "@/modules/platform/scope/org-chart-switchable-teams";

async function findPortalAccount(
  userId: string | null,
  email: string | null,
): Promise<{ id: string; role: string } | null> {
  const select = { id: true, role: true } as const;
  if (userId) {
    const byId = await prisma.portalAccount.findUnique({
      where: { id: userId },
      select,
    });
    if (byId) return byId;
  }
  const e = email?.trim().toLowerCase();
  if (!e) return null;
  return prisma.portalAccount.findUnique({ where: { email: e }, select });
}

const loadTeamAccessCached = cache(
  async (
    userId: string | null,
    email: string | null,
    role: string,
    currentCompanyId: string | null,
  ): Promise<TeamAccess> => {
    const [portal, mergedId] = await Promise.all([
      findPortalAccount(userId, email),
      resolveMergedSourceUserIdForSessionEmail(email),
    ]);
    const portalAccountId = portal?.id ?? null;
    // Session role when present; else portal legacy role (email-only board scopes).
    const global =
      isElevatedPlatformRole(role) || isElevatedPlatformRole(portal?.role);
    // Super Admin: full group team catalog (company switcher does not gate this list).
    // Leads/parents: only teams they head or parent (optionally within current company).
    const teams = global
      ? await loadAllActiveOrgChartTeams(null)
      : await loadSwitchableOrgChartTeamsForMergedUser(
          mergedId,
          currentCompanyId,
        );

    let cookieValue: string | undefined;
    try {
      cookieValue = (await cookies()).get(CURRENT_TEAM_COOKIE)?.value;
    } catch {
      cookieValue = undefined;
    }

    return {
      portalAccountId,
      global,
      teams,
      currentTeamId: pickCurrentTeamId({
        portalAccountId,
        teams,
        cookieValue,
      }),
    };
  },
);

/** Team access + current switcher context (request-cached). */
export async function getTeamAccess(
  session: Session | null | undefined,
): Promise<TeamAccess> {
  const companyId = session
    ? (await getCompanyAccess(session)).currentCompanyId
    : null;
  return loadTeamAccessCached(
    session?.user?.id ?? null,
    session?.user?.email?.trim().toLowerCase() ?? null,
    session?.user?.role ?? "",
    companyId,
  );
}

/** Org-chart teams the signed-in user belongs to, for the Workforce own-team view. */
export async function loadOwnOrgChartTeamsForSession(
  session: Session | null | undefined,
): Promise<AccessibleTeam[]> {
  const mergedId = await resolveMergedSourceUserIdForSessionEmail(
    session?.user?.email?.trim().toLowerCase() ?? null,
  );
  const key = mergedId?.trim();
  if (!key) return [];
  const sections = await prisma.orgChartSection.findMany({
    where: {
      isActive: true,
      OR: [
        { memberships: { some: { node: { mergedSourceUserId: key } } } },
        { nodes: { some: { mergedSourceUserId: key } } },
        { headNode: { mergedSourceUserId: key } },
      ],
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      companyTeamId: true,
      companyTeam: { select: { name: true } },
    },
  });
  return sections.map((section) => ({
    id: section.id,
    name: section.name.trim() || section.id,
    companyId: section.companyTeamId,
    companyName: section.companyTeam?.name?.trim() || null,
    reason: "head" as const,
  }));
}

/** Active focused team id, or null for the full union. */
export async function resolveViewerTeamId(
  session: Session | null | undefined,
): Promise<string | null> {
  return (await getTeamAccess(session)).currentTeamId;
}

/**
 * Active team for email-only call sites (boards that already resolved the viewer by email).
 * Uses the same cookie + company context as {@link getTeamAccess}.
 */
export async function resolveViewerTeamIdForEmail(
  email: string | null | undefined,
): Promise<string | null> {
  const e = email?.trim().toLowerCase() ?? null;
  if (!e) return null;
  let companyId: string | null = null;
  try {
    const { CURRENT_COMPANY_COOKIE, decodeCompanyContextCookie } =
      await import("@/modules/platform/scope/company-access-core");
    const { cookies: cookieStore } = await import("next/headers");
    const portalAccountId = (await findPortalAccount(null, e))?.id ?? null;
    const raw = (await cookieStore()).get(CURRENT_COMPANY_COOKIE)?.value;
    const decoded = decodeCompanyContextCookie(raw);
    if (portalAccountId && decoded?.portalAccountId === portalAccountId) {
      companyId = decoded.companyId;
    }
  } catch {
    companyId = null;
  }
  const access = await loadTeamAccessCached(null, e, "", companyId);
  return access.currentTeamId;
}
