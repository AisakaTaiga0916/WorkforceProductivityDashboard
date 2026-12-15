import type { GlobalSearchResult } from "@/lib/global-search";
import { resolveOpsPermissions } from "@/lib/ops-permissions";
import { isPersonnelGuardPortalRole } from "@/lib/staff-role";
import { loadHrisAssignableStaff } from "@/modules/hierarchy/hris-staff-roster";
import { isElevatedUserRole } from "@/modules/platform/auth";
import { prisma } from "@/modules/platform/db/prisma";
import { hasPermission, permissionSubjectFromSession } from "@/modules/platform/rbac/permissions";
import { resolveViewerCompanyId } from "@/modules/platform/scope/company-access";
import { resolveListScopeWhere } from "@/modules/platform/scope/list-scope";
import { requestTypeAcronym } from "@/modules/requests/request-types";
import { isItProjectEnvelope } from "@/modules/tasks/it-project-subkpis";
import { kpiMainTaskLabel } from "@/modules/tasks/kpi-main-task";
import {
  findTravelOrdersVisibleToAgent,
  serializeTravelOrder,
} from "@/modules/work-plans/travel-order-db";
import type { Prisma } from "@prisma/client/primary";
import type { Session } from "next-auth";

const MAX_TOTAL = 10;

function matchesQuery(haystack: string, query: string): boolean {
  return haystack.toLowerCase().includes(query.trim().toLowerCase());
}

/** Admin Group Board–aligned ticket scope: current company ∩ org-chart teams + personal. */
async function buildTicketWhere(session: Session, query: string): Promise<Prisma.TicketWhereInput | null> {
  const q = query.trim();
  if (!q) return null;

  return { AND: [await resolveListScopeWhere({ session, module: "requests" }), { OR: [
    { ticketNumber: { contains: q, mode: "insensitive" } }, { title: { contains: q, mode: "insensitive" } },
    { contactName: { contains: q, mode: "insensitive" } }, { contactEmail: { contains: q, mode: "insensitive" } },
  ] }] };
}

async function searchTickets(session: Session, query: string, limit: number): Promise<GlobalSearchResult[]> {
  const where = await buildTicketWhere(session, query);
  if (!where) return [];
  const rows = await prisma.ticket.findMany({
    where,
    orderBy: { updatedAt: "desc" },
    take: limit,
    select: {
      id: true,
      ticketNumber: true,
      title: true,
      status: true,
      requestType: true,
      contactName: true,
    },
  });
  return rows.map((row) => ({
    id: `ticket-${row.id}`,
    kind: "ticket" as const,
    title: row.title?.trim() || row.ticketNumber,
    subtitle: `${row.ticketNumber}${row.contactName ? ` · ${row.contactName}` : ""}`,
    href: `/agent/tickets/${row.id}`,
    status: row.status.replaceAll("_", " "),
    requestType: row.requestType ?? undefined,
    badge: requestTypeAcronym(row.requestType),
  }));
}

async function searchTasks(
  session: Session,
  query: string,
  limit: number,
): Promise<GlobalSearchResult[]> {
  const q = query.trim();
  if (!q) return [];

  const where = await resolveListScopeWhere({ session, module: "tasks" });
  const rows = await prisma.kpiMaintenance.findMany({
    where,
    orderBy: { updatedAt: "desc" },
    take: 80,
    select: {
      id: true,
      title: true,
      mainTask: true,
      assignedAgentId: true,
      subKpis: true,
      frequency: true,
      createdBy: true,
    },
  });

  const filtered = rows.filter((row) => {
    const label = kpiMainTaskLabel(row);
    return matchesQuery(`${row.title} ${label}`, q);
  });

  return filtered.slice(0, limit).map((row) => ({
    id: `task-${row.id}`,
    kind: "task" as const,
    title: kpiMainTaskLabel(row) || row.title,
    subtitle: row.title,
    href: `/agent/tasks?task=${encodeURIComponent(row.id)}`,
    badge: row.frequency.replaceAll("_", " "),
  }));
}

async function searchProjects(
  session: Session,
  query: string,
  limit: number,
): Promise<GlobalSearchResult[]> {
  const tasks = await searchTasks(session, query, limit * 3);
  if (tasks.length === 0) return [];

  const ids = tasks.map((t) => t.id.replace(/^task-/, ""));
  const rows = await prisma.kpiMaintenance.findMany({
    where: { id: { in: ids } },
    select: { id: true, title: true, mainTask: true, subKpis: true, frequency: true },
  });
  const projectIds = new Set(
    rows.filter((row) => isItProjectEnvelope(row.subKpis)).map((row) => row.id),
  );

  return tasks
    .filter((t) => projectIds.has(t.id.replace(/^task-/, "")))
    .slice(0, limit)
    .map((row) => ({
      ...row,
      id: row.id.replace(/^task-/, "project-"),
      kind: "project" as const,
      badge: "PROJECT",
    }));
}

async function searchTravelOrders(
  session: Session,
  query: string,
  limit: number,
  operatorId: string | null,
  allVisible: boolean,
  gatePassOnly: boolean,
  companyTeamId: string | null,
  managerAgentIds: readonly string[] | null,
): Promise<GlobalSearchResult[]> {
  const q = query.trim();
  if (!q) return [];
  const elevated = allVisible || isElevatedUserRole(session.user.role);
  const visiblePlans =
    gatePassOnly || elevated
      ? undefined
      : await prisma.travelOrder.findMany({
          where: await resolveListScopeWhere({ session, module: "work_plans" }),
          select: { id: true },
        });

  const rows = await findTravelOrdersVisibleToAgent({
    visibleIds: visiblePlans?.map((plan) => plan.id),
    companyTeamId,
    agentId: elevated ? null : operatorId,
    gatePassOnly,
    allVisible: elevated && !companyTeamId,
    managerAgentIds: elevated ? undefined : (managerAgentIds ?? undefined),
  });

  return rows
    .filter((row) => {
      const label = `${row.orderRequest} ${row.kpiMainTask ?? ""} ${row.kpiTitle ?? ""}`;
      return matchesQuery(label, q);
    })
    .slice(0, limit)
    .map((row) => {
      const dto = serializeTravelOrder(row);
      return {
        id: `travel-${dto.id}`,
        kind: "travel_order" as const,
        title: dto.orderRequest?.trim() || dto.kpiMainTask || "Travel Order",
        subtitle: dto.kpiMainTask || dto.kpiTitle || undefined,
        href: `/work/work-plans?plan=${encodeURIComponent(dto.id)}`,
        status: dto.status,
        badge: "T.O.",
      };
    });
}

async function searchUsers(
  session: Session,
  query: string,
  limit: number,
  companyTeamId: string | null,
): Promise<GlobalSearchResult[]> {
  const q = query.trim();
  if (!q) return [];
  const role = session.user.role;
  if (role !== "SuperAdmin" && role !== "HighAdmin" && role !== "Admin") return [];

  const staff = await loadHrisAssignableStaff({
    companyTeamId: isElevatedUserRole(role) ? null : companyTeamId,
  });

  return staff
    .filter((person) => matchesQuery(`${person.name} ${person.email} ${person.teamLabel}`, q))
    .slice(0, limit)
    .map((person) => ({
      id: `user-${person.agentId}`,
      kind: "user" as const,
      title: person.name,
      subtitle: [person.teamLabel, person.email].filter(Boolean).join(" · "),
      href: `/admin/workforce?q=${encodeURIComponent(person.name)}`,
      badge: person.portalRole ?? "STAFF",
    }));
}

export async function runGlobalSearch(
  session: Session,
  query: string,
  opts?: { limit?: number },
): Promise<GlobalSearchResult[]> {
  const q = query.trim();
  if (!q || q.length < 2) return [];

  const limit = Math.min(Math.max(opts?.limit ?? MAX_TOTAL, 1), 20);
  const perKind = {
    ticket: Math.min(4, limit),
    task: Math.min(2, limit),
    travel: Math.min(2, limit),
    user: Math.min(2, limit),
    project: Math.min(1, limit),
  };

  const perms = await resolveOpsPermissions(session);
  const operatorId = perms.operator?.id ?? null;
  const gatePassOnly = isPersonnelGuardPortalRole(session.user.role);
  const elevated = isElevatedUserRole(session.user.role);
  const companyTeamId =
    gatePassOnly || (!elevated && !operatorId)
      ? null
      : await resolveViewerCompanyId(session);
  const allVisible = elevated && !companyTeamId;

  const [canSearchTickets, canSearchTasks, canSearchPlans] = await Promise.all([
    hasPermission(permissionSubjectFromSession(session), "requests.read"),
    hasPermission(permissionSubjectFromSession(session), "tasks.read"),
    hasPermission(permissionSubjectFromSession(session), "work_plans.read"),
  ]);

  const [tickets, tasks, travelOrders, users, projects] = await Promise.all([
    canSearchTickets ? searchTickets(session, q, perKind.ticket) : Promise.resolve([]),
    canSearchTasks
      ? searchTasks(session, q, perKind.task)
      : Promise.resolve([]),
    canSearchPlans ? searchTravelOrders(
      session,
      q,
      perKind.travel,
      operatorId,
      allVisible,
      gatePassOnly,
      companyTeamId,
      perms.managerScope?.agentIds ?? null,
    ) : Promise.resolve([]),
    searchUsers(session, q, perKind.user, companyTeamId),
    canSearchTasks
      ? searchProjects(session, q, perKind.project)
      : Promise.resolve([]),
  ]);

  const merged = [...tickets, ...tasks, ...travelOrders, ...projects, ...users];
  return merged.slice(0, limit);
}
