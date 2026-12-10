import { NextResponse } from "next/server";
import { requireSession } from "@/lib/access";
import { isElevatedPlatformRole } from "@/lib/staff-role";
import { loadOnDutySnapshot } from "@/lib/load-on-duty-snapshot";
import { resolveViewerOnDutyCompanyFilter } from "@/modules/platform/scope/staff-company-scope";
import { resolveManagerScopeForSessionEmail } from "@/modules/platform/scope/org-chart-section-scope";
import { withTtlCache } from "@/lib/ttl-cache";
import {
  hasPermission,
  permissionSubjectFromSession,
} from "@/modules/platform/rbac/permissions";
import { ensureHierarchyManageSeeded } from "@/modules/hierarchy/hierarchy-manage-access";
import {
  loadAllActiveOrgChartTeams,
  loadOwnOrgChartTeamsForSession,
} from "@/modules/platform/scope/team-access";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const session = await requireSession();
  if (!session?.user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await ensureHierarchyManageSeeded();
  const subject = permissionSubjectFromSession(session);
  const role = session.user.role;
  const hasWorkforceRead =
    isElevatedPlatformRole(role) ||
    role === "Admin" ||
    role === "Personnel" ||
    (await hasPermission(subject, "hierarchy.read")) ||
    (await hasPermission(subject, "hierarchy.manage"));
  if (!hasWorkforceRead)
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { searchParams } = new URL(req.url);
  const pageSizeRaw =
    Number.parseInt(searchParams.get("pageSize") ?? "6", 10) || 6;
  const pageSize = Math.min(48, Math.max(1, pageSizeRaw));
  const pageRaw = Number.parseInt(searchParams.get("page") ?? "1", 10) || 1;
  let companyFilter = searchParams.get("company")?.trim() ?? "";
  const requestedTeamId = searchParams.get("teamId")?.trim() ?? "";
  const workforceScope = searchParams.get("scope");
  const multiTeamScope = workforceScope === "multi";
  const searchQuery = searchParams.get("q")?.trim() ?? "";
  const roleFilter = searchParams.get("role")?.trim() ?? "";

  const [locked, managerScope] = await Promise.all([
    resolveViewerOnDutyCompanyFilter(session),
    !multiTeamScope &&
    session &&
    (session.user.role === "Admin" || session.user.role === "Personnel")
      ? resolveManagerScopeForSessionEmail(session.user.email)
      : Promise.resolve(null),
  ]);
  let teamFilterId: string | undefined;
  if (multiTeamScope) {
    if (!(await hasPermission(subject, "workforce.multi_team_scope"))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const selectedTeam = (await loadAllActiveOrgChartTeams(null)).find(
      (team) => team.id === requestedTeamId,
    );
    if (!selectedTeam)
      return NextResponse.json(
        { error: "Team is outside your scope." },
        { status: 403 },
      );
    teamFilterId = selectedTeam.id;
    companyFilter = "";
  } else if (workforceScope === "own") {
    const ownTeams = await loadOwnOrgChartTeamsForSession(session);
    const ownTeam = requestedTeamId
      ? ownTeams.find((team) => team.id === requestedTeamId)
      : ownTeams[0];
    teamFilterId = ownTeam?.id ?? "__none__";
    companyFilter = "";
  } else if (locked) {
    companyFilter = locked;
  }

  const managerKey = managerScope?.isManager
    ? (session?.user?.email?.toLowerCase() ?? "manager")
    : "";
  const cacheKey = `on-duty:${session.user.id ?? session.user.email ?? session.user.role}:${workforceScope ?? "default"}:${managerKey}:${teamFilterId ?? ""}:${pageRaw}:${pageSize}:${companyFilter}:${searchQuery.toLowerCase()}:${roleFilter.toLowerCase()}`;
  const result = await withTtlCache(cacheKey, 10_000, () =>
    loadOnDutySnapshot({
      page: pageRaw,
      pageSize,
      companyFilter,
      teamFilterId,
      searchQuery,
      roleFilter,
      ...(managerScope?.isManager
        ? {
            mergedSourceUserIds: managerScope.mergedSourceUserIds,
            emails: managerScope.agentEmails,
          }
        : {}),
    }),
  );

  const companies = workforceScope
    ? []
    : locked && companyFilter
      ? [companyFilter]
      : result.companies;

  return NextResponse.json(
    { ...result, companies },
    {
      headers: {
        "cache-control": "private, max-age=10, stale-while-revalidate=20",
      },
    },
  );
}
