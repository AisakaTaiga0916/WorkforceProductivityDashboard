/**
 * Team switcher context for org-chart leads / parents who own multiple teams.
 * Cookie-backed, parallel to company-access.
 */

import { cache } from "react";
import { cookies } from "next/headers";
import type { Session } from "next-auth";
import { prisma } from "@/modules/platform/db/prisma";
import { resolveMergedSourceUserIdForSessionEmail } from "@/modules/platform/approvals/approval-position-resolver";
import { getCompanyAccess } from "@/modules/platform/scope/company-access";
import { loadSwitchableOrgChartTeamsForMergedUser } from "@/modules/platform/scope/org-chart-switchable-teams";
import {
  CURRENT_TEAM_COOKIE,
  canAccessTeam,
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
  loadSwitchableOrgChartTeamsForMergedUser,
  loadOrgChartRoleCompanyIdsForMergedUser,
} from "@/modules/platform/scope/org-chart-switchable-teams";

async function findPortalAccountId(userId: string | null, email: string | null): Promise<string | null> {
  if (userId) {
    const byId = await prisma.portalAccount.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (byId) return byId.id;
  }
  const e = email?.trim().toLowerCase();
  if (!e) return null;
  const byEmail = await prisma.portalAccount.findUnique({
    where: { email: e },
    select: { id: true },
  });
  return byEmail?.id ?? null;
}

const loadTeamAccessCached = cache(
  async (
    userId: string | null,
    email: string | null,
    currentCompanyId: string | null,
  ): Promise<TeamAccess> => {
    const [portalAccountId, mergedId] = await Promise.all([
      findPortalAccountId(userId, email),
      resolveMergedSourceUserIdForSessionEmail(email),
    ]);
    const teams = await loadSwitchableOrgChartTeamsForMergedUser(mergedId, currentCompanyId);

    let cookieValue: string | undefined;
    try {
      cookieValue = (await cookies()).get(CURRENT_TEAM_COOKIE)?.value;
    } catch {
      cookieValue = undefined;
    }

    return {
      portalAccountId,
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
export async function getTeamAccess(session: Session | null | undefined): Promise<TeamAccess> {
  const companyId = session ? (await getCompanyAccess(session)).currentCompanyId : null;
  return loadTeamAccessCached(
    session?.user?.id ?? null,
    session?.user?.email?.trim().toLowerCase() ?? null,
    companyId,
  );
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
    const { CURRENT_COMPANY_COOKIE, decodeCompanyContextCookie } = await import(
      "@/modules/platform/scope/company-access-core"
    );
    const { cookies: cookieStore } = await import("next/headers");
    const portalAccountId = await findPortalAccountId(null, e);
    const raw = (await cookieStore()).get(CURRENT_COMPANY_COOKIE)?.value;
    const decoded = decodeCompanyContextCookie(raw);
    if (portalAccountId && decoded?.portalAccountId === portalAccountId) {
      companyId = decoded.companyId;
    }
  } catch {
    companyId = null;
  }
  const access = await loadTeamAccessCached(null, e, companyId);
  return access.currentTeamId;
}
