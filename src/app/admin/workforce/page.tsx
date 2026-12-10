import { redirect } from "next/navigation";
import { requireSession } from "@/lib/access";
import {
  filterPersonnelAccountsForManagerScope,
  loadPersonnelAccountsPayload,
} from "@/lib/personnel-accounts-data";
import { loadOnDutySnapshot } from "@/lib/load-on-duty-snapshot";
import { prisma } from "@/modules/platform/db/prisma";
import { getCompanyAccess } from "@/modules/platform/scope/company-access";
import {
  getTeamAccess,
  loadAllActiveOrgChartTeams,
  loadOwnOrgChartTeamsForSession,
} from "@/modules/platform/scope/team-access";
import {
  hasPermission,
  permissionSubjectFromSession,
} from "@/modules/platform/rbac/permissions";
import { ensureHierarchyManageSeeded } from "@/modules/hierarchy/hierarchy-manage-access";
import { resolveViewerOnDutyCompanyFilter } from "@/modules/platform/scope/staff-company-scope";
import {
  expandOrgChartSectionIdsWithDescendants,
  resolveManagerScopeForSessionEmail,
  resolvePortalTechnicalRolesByMergedSourceUserIds,
} from "@/modules/platform/scope/org-chart-section-scope";
import { WorkforceClient } from "./ui";
import type { OrgChartSectionRow } from "../superadmin-settings/OrgChartSectionsPanel";
import {
  firstVisibleWorkforceView,
  isWorkforceViewVisible,
} from "@/modules/platform/settings/workforce-view-visibility";
import { getWorkforceViewVisibility } from "@/modules/platform/settings/workforce-view-visibility-db";
import { parsePersonnelKpiRange } from "@/modules/workforce/personnel-kpi-range";
import { loadPersonnelKpiOverview } from "@/modules/workforce/personnel-kpi-server";
import type { PersonnelKpiOverview } from "@/modules/workforce/personnel-kpi";
import type { OrgChartLabelRow } from "@/modules/hierarchy/org-chart-label";
import type { OrgChartPersonParentRow } from "@/modules/hierarchy/org-chart-person-parent";

export const dynamic = "force-dynamic";

// Workforce renders six employee cards per Org Chart team page.
const ON_DUTY_PAGE_SIZE = 6;

function firstQuery(v: string | string[] | undefined) {
  return Array.isArray(v) ? v[0] : v;
}

export default async function WorkforcePage({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string | string[];
    tab?: string | string[];
    q?: string | string[];
    role?: string | string[];
    onDutyCompany?: string | string[];
    range?: string | string[];
    from?: string | string[];
    to?: string | string[];
  }>;
}) {
  const session = await requireSession();
  if (!session?.user) redirect("/signin");

  await ensureHierarchyManageSeeded();
  const subject = permissionSubjectFromSession(session);
  const [canReadHierarchy, canManageHierarchy, canMultiTeamScope] =
    await Promise.all([
      hasPermission(subject, "hierarchy.read"),
      hasPermission(subject, "hierarchy.manage"),
      hasPermission(subject, "workforce.multi_team_scope"),
    ]);
  const isWorkforceAdmin = ["SuperAdmin", "HighAdmin", "Admin"].includes(
    session.user.role,
  );
  // Employees (default seed) have neither hierarchy.read nor Admin role — no Workforce.
  if (!isWorkforceAdmin && !canReadHierarchy && !canManageHierarchy)
    redirect("/");

  const params = await searchParams;
  const viewVisibility = await getWorkforceViewVisibility();
  const visibleViews = {
    activity:
      (isWorkforceAdmin || canReadHierarchy || canManageHierarchy) &&
      isWorkforceViewVisible(viewVisibility, "activity"),
    sections:
      (isWorkforceAdmin || canReadHierarchy) &&
      isWorkforceViewVisible(viewVisibility, "sections"),
  };
  if (!visibleViews.activity && !visibleViews.sections) redirect("/");
  const viewParam = firstQuery(params.view);
  const tabParam = firstQuery(params.tab);
  const canonicalView = viewParam === "org-chart" ? "sections" : viewParam;
  const initialView = firstVisibleWorkforceView(
    {
      hiddenViews: [
        ...(visibleViews.activity ? [] : ["activity" as const]),
        ...(visibleViews.sections ? [] : ["sections" as const]),
        ...viewVisibility.hiddenViews,
      ],
    },
    canonicalView,
  );
  if (
    initialView === "sections" &&
    tabParam === "manage" &&
    !canManageHierarchy
  ) {
    const next = new URLSearchParams();
    next.set("view", "org-chart");
    next.set("tab", "view");
    const q = firstQuery(params.q)?.trim();
    const role = firstQuery(params.role)?.trim();
    const onDutyCompany = firstQuery(params.onDutyCompany)?.trim();
    if (q) next.set("q", q);
    if (role) next.set("role", role);
    if (onDutyCompany) next.set("onDutyCompany", onDutyCompany);
    redirect(`/admin/workforce?${next.toString()}`);
  }
  const initialOrgTab =
    tabParam === "manage" && canManageHierarchy ? "manage" : "view";
  const initialSearchQuery = firstQuery(params.q)?.trim() ?? "";
  const initialRoleFilter = firstQuery(params.role)?.trim() ?? "";
  const initialKpiRange = parsePersonnelKpiRange({
    range: firstQuery(params.range),
    from: firstQuery(params.from),
    to: firstQuery(params.to),
  });

  const [
    access,
    lockedCompanyFilter,
    managerScope,
    teamAccess,
    ownWorkforceTeams,
  ] = await Promise.all([
    getCompanyAccess(session),
    resolveViewerOnDutyCompanyFilter(session),
    session.user.role === "Admin"
      ? resolveManagerScopeForSessionEmail(session.user.email)
      : Promise.resolve(null),
    getTeamAccess(session),
    loadOwnOrgChartTeamsForSession(session),
  ]);
  const currentCompanyId = access.currentCompanyId;
  const currentCompanyName =
    access.companies.find((c) => c.id === currentCompanyId)?.name ?? null;
  const workforceOwnTeam =
    ownWorkforceTeams.find((team) => team.id === teamAccess.currentTeamId) ??
    ownWorkforceTeams[0] ??
    null;
  const workforceTeamFolders = canMultiTeamScope
    ? await loadAllActiveOrgChartTeams(null)
    : ownWorkforceTeams;
  const initialOnDutyCompanyFilter =
    firstQuery(params.onDutyCompany)?.trim() ?? "";

  const [payloadRaw, onDuty, orgPayload] = await Promise.all([
    loadPersonnelAccountsPayload({ role: session.user.role, currentCompanyId }),
    // Activity reads attendance from the merged DB; the rest of Workforce must render without it.
    loadOnDutySnapshot({
      page: 1,
      pageSize: ON_DUTY_PAGE_SIZE,
      teamFilterId: workforceOwnTeam?.id ?? "__none__",
      ...(managerScope?.isManager
        ? {
            mergedSourceUserIds: managerScope.mergedSourceUserIds,
            emails: managerScope.agentEmails,
          }
        : {}),
    }).catch((e: unknown) => {
      console.warn(
        "[workforce] on-duty snapshot unavailable:",
        e instanceof Error ? e.message.split("\n")[0] : e,
      );
      return {
        agents: [],
        page: 1,
        totalPages: 1,
        total: 0,
        companies: [],
        onDutyCount: 0,
      };
    }),
    visibleViews.sections
      ? Promise.all([
          prisma.orgChartNode.findMany({
            include: {
              sectionMemberships: {
                select: {
                  sectionId: true,
                  roleId: true,
                  role: { select: { id: true, label: true } },
                },
                orderBy: { createdAt: "asc" },
              },
            },
            orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          }),
          prisma.orgChartSection.findMany({
            orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
            include: {
              companyTeam: { select: { id: true, name: true } },
              headNode: {
                select: {
                  id: true,
                  personName: true,
                  personRole: true,
                  companyName: true,
                  mergedSourceUserId: true,
                },
              },
              displayLeadNode: {
                select: {
                  id: true,
                  personName: true,
                },
              },
              reportsToNode: {
                select: {
                  id: true,
                  personName: true,
                  personRole: true,
                  companyName: true,
                },
              },
              roles: {
                select: { id: true, label: true, sortOrder: true },
                orderBy: [{ sortOrder: "asc" }, { label: "asc" }],
              },
              oics: {
                select: {
                  nodeId: true,
                  sortOrder: true,
                  node: { select: { id: true, personName: true } },
                },
                orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
              },
              _count: { select: { memberships: true } },
            },
          }),
        ])
      : Promise.resolve(null),
  ]);

  const payload = filterPersonnelAccountsForManagerScope(
    payloadRaw,
    managerScope,
  );

  let initialKpiOverview: PersonnelKpiOverview | null = null;
  let initialKpiError: string | null = null;
  const canReadKpi =
    visibleViews.activity &&
    (await hasPermission(permissionSubjectFromSession(session), "tasks.read"));
  if (visibleViews.activity && !canReadKpi) {
    initialKpiError = "You don't have access to task KPI data.";
  }
  if (canReadKpi) {
    try {
      initialKpiOverview = await loadPersonnelKpiOverview({
        personnel: payload.personnel,
        companyId: currentCompanyId,
        range: initialKpiRange,
      });
    } catch (e: unknown) {
      initialKpiError = "KPI data is temporarily unavailable.";
      console.warn(
        "[workforce] KPI overview unavailable:",
        e instanceof Error ? e.message.split("\n")[0] : e,
      );
    }
  }

  // Group org graph by default; Team switcher is the optional display lens (not company).
  const focusedTeamId = teamAccess.currentTeamId;
  const focusedTeamName = focusedTeamId
    ? (teamAccess.teams.find((team) => team.id === focusedTeamId)?.name ?? null)
    : null;

  let scopedOrgNodes = orgPayload?.[0] ?? [];
  let scopedOrgSections = orgPayload?.[1] ?? [];
  if (focusedTeamId && orgPayload) {
    const treeIds = await expandOrgChartSectionIdsWithDescendants([
      focusedTeamId,
    ]);
    const keep = new Set(treeIds);
    const byId = new Map(
      scopedOrgSections.map((section) => [section.id, section] as const),
    );
    let ancestor = byId.get(focusedTeamId)?.parentId ?? null;
    while (ancestor && byId.has(ancestor) && !keep.has(ancestor)) {
      keep.add(ancestor);
      ancestor = byId.get(ancestor)?.parentId ?? null;
    }
    scopedOrgSections = scopedOrgSections.filter((section) =>
      keep.has(section.id),
    );
    // Keep membership matches plus heads/reports-to referenced by kept sections
    // (ancestors may reference leaders with no membership in the focused subtree).
    const referencedNodeIds = new Set<string>();
    for (const section of scopedOrgSections) {
      if (section.headNodeId) referencedNodeIds.add(section.headNodeId);
      if (section.displayLeadNodeId)
        referencedNodeIds.add(section.displayLeadNodeId);
      if (section.reportsToNodeId)
        referencedNodeIds.add(section.reportsToNodeId);
      for (const oic of section.oics ?? []) {
        if (oic.nodeId) referencedNodeIds.add(oic.nodeId);
      }
    }
    scopedOrgNodes = scopedOrgNodes.filter(
      (node) =>
        referencedNodeIds.has(node.id) ||
        (node.sectionMemberships ?? []).some((membership) =>
          keep.has(membership.sectionId),
        ),
    );
  }

  const headMergedIds = scopedOrgSections
    .map((s) => s.headNode?.mergedSourceUserId)
    .filter((id): id is string => Boolean(id?.trim()));
  const memberMergedIds = scopedOrgNodes
    .map((n) => n.mergedSourceUserId?.trim())
    .filter((id): id is string => Boolean(id));
  const portalRoleLookupIds = [
    ...new Set([...headMergedIds, ...memberMergedIds]),
  ];
  const portalRoleByMergedId =
    portalRoleLookupIds.length > 0
      ? await resolvePortalTechnicalRolesByMergedSourceUserIds(
          portalRoleLookupIds,
        )
      : new Map<string, string>();

  const initialOrgSections: OrgChartSectionRow[] | undefined = orgPayload
    ? scopedOrgSections.map((s) => {
        const mergedId = s.headNode?.mergedSourceUserId?.trim() ?? "";
        const portalRole = mergedId
          ? (portalRoleByMergedId.get(mergedId) ?? null)
          : null;
        return {
          id: s.id,
          name: s.name,
          description: s.description,
          sortOrder: s.sortOrder,
          isActive: s.isActive,
          parentId: s.parentId,
          companyTeamId: s.companyTeamId,
          companyName: s.companyTeam?.name ?? null,
          headNodeId: s.headNodeId,
          displayLeadNodeId: s.displayLeadNodeId,
          displayLeadName: s.displayLeadNode?.personName ?? null,
          headName: s.headNode?.personName ?? null,
          headRole: portalRole ?? s.headNode?.personRole ?? null,
          headCompanyName: s.headNode?.companyName ?? null,
          reportsToNodeId: s.reportsToNodeId,
          reportsToUserId: s.reportsToUserId,
          reportsToName: s.reportsToNode?.personName ?? null,
          reportsToRole: s.reportsToNode?.personRole ?? null,
          reportsToCompanyName: s.reportsToNode?.companyName ?? null,
          roles: s.roles,
          oicNodeIds: (s.oics ?? []).map((row) => row.nodeId),
          oicNames: (s.oics ?? [])
            .map((row) => row.node?.personName?.trim() || "")
            .filter(Boolean),
          memberCount: s._count.memberships,
        };
      })
    : undefined;

  const accessibleCompanyIds = access.companies.map((company) => company.id);
  const labelRows = visibleViews.sections
    ? await prisma.orgChartLabel.findMany({
        where: access.global ? {} : { companyId: { in: accessibleCompanyIds } },
        orderBy: [{ title: "asc" }],
        include: { company: { select: { name: true } } },
      })
    : [];
  const initialOrgPersonParents: OrgChartPersonParentRow[] =
    visibleViews.sections
      ? await prisma.orgChartPersonParent.findMany({
          where: access.global
            ? {}
            : { companyId: { in: accessibleCompanyIds } },
          select: {
            companyId: true,
            mergedSourceUserId: true,
            parentMergedSourceUserId: true,
          },
          orderBy: { createdAt: "asc" },
        })
      : [];
  const initialOrgLabels: OrgChartLabelRow[] = labelRows.map((label) => ({
    id: label.id,
    companyId: label.companyId,
    companyName: label.company?.name ?? null,
    title: label.title,
    body: label.body,
    posX: label.posX,
    posY: label.posY,
  }));

  return (
    <WorkforceClient
      initialView={initialView}
      initialSearchQuery={initialSearchQuery}
      initialRoleFilter={initialRoleFilter}
      initialOnDutyCompanyFilter={initialOnDutyCompanyFilter}
      initialPersonnel={payload.personnel}
      initialOnDutyAgents={onDuty.agents}
      initialOnDutyPage={onDuty.page}
      onDutyTotalPages={onDuty.totalPages}
      onDutyTotal={onDuty.total}
      onDutyActiveCount={onDuty.onDutyCount}
      initialOnDutyCompanies={
        lockedCompanyFilter && lockedCompanyFilter !== "__none__"
          ? [lockedCompanyFilter]
          : onDuty.companies
      }
      onDutyPageSize={ON_DUTY_PAGE_SIZE}
      lockedCompanyFilter={lockedCompanyFilter}
      userEmail={session.user.email}
      visibleViews={visibleViews}
      canManageChart={canManageHierarchy}
      initialOrgTab={initialOrgTab}
      currentCompanyName={currentCompanyName}
      currentCompanyId={currentCompanyId}
      focusedTeamName={focusedTeamName}
      managerTeamNames={
        managerScope?.isManager
          ? teamAccess.teams.map((team) => team.name)
          : undefined
      }
      initialOrgSections={initialOrgSections}
      initialOrgNodes={orgPayload ? scopedOrgNodes : undefined}
      initialOrgLabels={initialOrgLabels}
      initialOrgPersonParents={initialOrgPersonParents}
      // Org chart ignores sidebar company; Team switcher is the lens.
      sectionCompanyOptions={access.companies.map((company) => ({
        id: company.id,
        name: company.name,
      }))}
      canMultiTeamScope={canMultiTeamScope}
      workforceTeamFolders={workforceTeamFolders.map(({ id, name }) => ({
        id,
        name,
      }))}
      workforceOwnTeams={ownWorkforceTeams.map(({ id, name }) => ({
        id,
        name,
      }))}
      workforceOwnTeamId={workforceOwnTeam?.id ?? null}
      workforceOwnTeamName={workforceOwnTeam?.name ?? null}
      initialKpiOverview={initialKpiOverview}
      initialKpiError={initialKpiError}
      initialKpiRange={initialKpiRange}
    />
  );
}
