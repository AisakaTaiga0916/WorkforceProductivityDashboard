import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { safeGetServerSession } from "@/lib/server-session";
import {
  ALL_TEAMS_VALUE,
  CURRENT_TEAM_COOKIE,
  canAccessTeam,
  getTeamAccess,
  loadOwnOrgChartTeamsForSession,
} from "@/modules/platform/scope/team-access";
import { encodeTeamContextCookie } from "@/modules/platform/scope/team-access-core";

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

/** GET /api/me/team-context — switcher options (leads/parents, or all teams for Super Admin). */
export async function GET() {
  const session = await safeGetServerSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const [access, memberTeams] = await Promise.all([
    getTeamAccess(session),
    loadOwnOrgChartTeamsForSession(session),
  ]);
  return NextResponse.json({
    teams: access.teams,
    memberTeams: memberTeams.map(({ id, name }) => ({ id, name })),
    currentTeamId: access.currentTeamId,
    global: access.global,
  });
}

/**
 * POST /api/me/team-context — body `{ teamId: string | "all" }`.
 * Leads/parents: their teams. Super Admin: any active org-chart team.
 * Remembered in a cookie bound to the account.
 */
export async function POST(req: Request) {
  const session = await safeGetServerSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { teamId?: unknown };
  const requested = typeof body.teamId === "string" ? body.teamId.trim() : "";

  const access = await getTeamAccess(session);
  if (!access.portalAccountId) {
    return NextResponse.json({ error: "No account for this session." }, { status: 403 });
  }

  let teamId: string | null;
  if (!requested || requested === ALL_TEAMS_VALUE) {
    teamId = null;
  } else if (canAccessTeam(access, requested)) {
    teamId = requested;
  } else {
    return NextResponse.json({ error: "You do not have access to that team." }, { status: 403 });
  }

  (await cookies()).set(CURRENT_TEAM_COOKIE, encodeTeamContextCookie(access.portalAccountId, teamId), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
  return NextResponse.json({ currentTeamId: teamId });
}
