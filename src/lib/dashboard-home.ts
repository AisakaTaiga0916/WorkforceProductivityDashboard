import { findSessionAgentId } from "@/lib/session-agent";
import { WORK_APPROVALS_PARAM } from "@/lib/work-deep-link-params";
import { isElevatedUserRole } from "@/modules/platform/auth";
import { prisma } from "@/modules/platform/db/prisma";
import { hasPermission, permissionSubjectFromSession } from "@/modules/platform/rbac/permissions";
import { resolveViewerCompanyId } from "@/modules/platform/scope/company-access";
import { resolveListScopeContext, resolveListScopeWhere } from "@/modules/platform/scope/list-scope";
import {
  resolveViewerDepartmentScopeLabel
} from "@/modules/platform/scope/org-chart-section-scope";
import { isSystemModuleEnabled } from "@/modules/platform/settings/system-modules-db";
import { isProjectAtRisk } from "@/modules/projects/project-metrics";
import {
  listProjectsForViewer,
  resolveProjectViewer,
} from "@/modules/projects/project-service";
import { ACTIVE_REQUEST_STATUSES, OPEN_PIPELINE_STATUSES } from "@/modules/requests/active-request-statuses";
import { loadJobOrderOutputActionsForAgent } from "@/modules/requests/job-order-workers-server";
import { listPendingRequestApprovalsForAgent } from "@/modules/requests/request-approval-attention";
import {
  loadTicketBoardLaneEnteredAtMap,
  loadTicketForConfirmationEnteredAtMap,
  loadTicketLastActivityAtMap,
} from "@/modules/requests/request-board-columns";
import { requestTypeAcronym } from "@/modules/requests/request-types";
import { getTicketSlaState } from "@/modules/requests/sla";
import { formatTicketPriorityLabel } from "@/modules/requests/ticket-priority-label";
import { formatTicketStatusLabel } from "@/modules/requests/ticket-status-label";
import {
  itProjectChecklistProgressFromRaw,
  usesProjectTimelineTracker,
} from "@/modules/tasks/it-project-subkpis";
import { isItProjectImplementationPillar } from "@/modules/tasks/it-task-pillar-titles";
import { taskKanbanDerivedStatus } from "@/modules/tasks/kpi-cycle-state";
import { kpiMainTaskLabel } from "@/modules/tasks/kpi-main-task";
import { DEFAULT_TIME_ZONE } from "@/modules/tasks/kpi-recurrence";
import {
  hasSubKpiAssignedTo,
  isFieldAssignmentTask,
  isProjectTask,
  kpiChecklistProgress,
  taskUsesInvertedRecording,
} from "@/modules/tasks/kpi-subkpis";
import { countTaskBoardLanes } from "@/modules/tasks/task-board-lane-counts";
import { isCompletionEffectivelyVerified } from "@/modules/tasks/task-completion-verification";
import { listPendingVerificationKpiIdsForOrgChartHead } from "@/modules/tasks/task-completion-verification-access";
import {
  listPendingTravelApprovalsForAgent,
  listPendingTravelConfirmationsForAgent,
} from "@/modules/work-plans/travel-order-db";
import {
  deriveWorkPlanOrderRequest,
  parseWorkPlanMeta,
} from "@/modules/work-plans/work-plan";
import type { Prisma, TicketPriority, TicketStatus } from "@prisma/client/primary";
import type { Session } from "next-auth";

function travelOrderNeedsActionTitle(
  row: {
    orderRequest?: string | null;
    workPlanMeta?: unknown;
  },
  fallback: string,
): string {
  const meta = parseWorkPlanMeta(row.workPlanMeta);
  if (meta) {
    const derived = deriveWorkPlanOrderRequest(meta).trim();
    if (derived) return derived;
  }
  return row.orderRequest?.trim() || fallback;
}

export type DashboardActionItem = {
  id: string;
  kind: "ticket" | "travel_order" | "task" | "approval" | "case";
  title: string;
  subtitle?: string;
  href: string;
  status?: string;
  badge?: string;
  slaState?: "ON_TRACK" | "AT_RISK" | "BREACHED";
  priority?: string;
  updatedAt: string;
};

export type DashboardSummary = {
  open: number;
  inProgress: number;
  forConfirmation: number;
  closed: number;
  unassigned: number;
  slaBreached: number;
  slaAtRisk: number;
  tasksCurrent: number;
  tasksDelayed: number;
  projectsAtRisk: number;
  pendingApprovals: number;
  escalated: number;
  avgResponseMinutes: number;
  resolutionRate: number;
};

export type StaffDashboardHome = {
  greeting: string;
  /** First given name; HRIS names are stored "Last, First Middle". */
  givenName: string;
  scopeLabel: string;
  scopeParts: { scope: string; company: string };
  isAdminView: boolean;
  isPersonnelView: boolean;
  summary: DashboardSummary;
};

export function givenNameFrom(name: string | null | undefined): string {
  const trimmed = name?.trim() ?? "";
  if (!trimmed) return "there";
  const afterComma = trimmed.includes(",") ? trimmed.slice(trimmed.indexOf(",") + 1).trim() : trimmed;
  return afterComma.split(/\s+/)[0] || trimmed.split(/[\s,]+/)[0] || "there";
}

function minsBetween(a: Date, b: Date) {
  return Math.max(0, (a.getTime() - b.getTime()) / 60000);
}

function todayLocalYmd(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** Tickets the viewer may see on home / reports (Request Board scope for the current company). */
export async function resolveStaffTicketScope(session: Session): Promise<{
  ticketScope: Prisma.TicketWhereInput;
  scopedCompanyTeamId: string | null;
  scopedCompanyName: string | null;
  departmentScopeLabel: string | null;
  personnelAgentId: string | null;
  isSuperAdmin: boolean;
  isPersonnel: boolean;
  isAdminView: boolean;
}> {
  const user = session.user;
  const isElevated = isElevatedUserRole(user.role);
  const isPersonnel = user.role === "Personnel";
  const isAdminView = isElevated || user.role === "Admin";
  const usesSectionBoardScope =
    user.role === "Admin" || user.role === "HighAdmin" || user.role === "Personnel";
  const personnelAgent = usesSectionBoardScope
    ? await findSessionAgentId({ email: user.email, name: user.name })
    : null;

  let scopedCompanyTeamId: string | null = null;
  let departmentScopeLabel: string | null = null;

  scopedCompanyTeamId = await resolveViewerCompanyId(session);
  const ticketScope = await resolveListScopeWhere({ session, module: "requests" });
  departmentScopeLabel = await resolveViewerDepartmentScopeLabel(user.email);

  const scopedCompanyName =
    user.role !== "SuperAdmin" && scopedCompanyTeamId
      ? (
          await prisma.company.findUnique({
            where: { id: scopedCompanyTeamId },
            select: { name: true },
          })
        )?.name ?? null
      : null;

  return {
    ticketScope,
    scopedCompanyTeamId,
    scopedCompanyName,
    departmentScopeLabel,
    personnelAgentId: personnelAgent?.id ?? null,
    isSuperAdmin: isElevated,
    isPersonnel,
    isAdminView,
  };
}

export function ticketToActionItem(row: {
  id: string;
  ticketNumber: string;
  title: string;
  status: TicketStatus;
  priority: TicketPriority;
  requestType: string | null;
  description?: string | null;
  updatedAt: Date;
  contactName: string;
  boardLaneEnteredAt?: Date | null;
  lastActivityAt?: Date | null;
  forConfirmationAt?: Date | null;
  resolutionDueAt: Date;
  firstResponseAt: Date | null;
  firstResponseDueAt: Date;
}): DashboardActionItem {
  const slaState = getTicketSlaState(row as Parameters<typeof getTicketSlaState>[0]);
  return {
    id: row.id,
    kind: "ticket",
    title: row.title?.trim() || row.ticketNumber,
    subtitle: `${row.ticketNumber} · ${row.contactName}`,
    href: `/agent/tickets/${row.id}`,
    status: formatTicketStatusLabel(row.status),
    badge: requestTypeAcronym(row.requestType),
    slaState,
    priority: formatTicketPriorityLabel(row.priority),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function isTimelineBoardRecord(record: { title?: string | null; subKpis?: unknown }): boolean {
  return (
    isItProjectImplementationPillar(String(record.title ?? "")) ||
    usesProjectTimelineTracker(record.subKpis)
  );
}

function taskProgressForDashboard(
  row: {
    title: string;
    mainTask: string | null;
    subKpis: unknown;
    completionVerificationStatus?: string | null;
    lastFullCompletionAt?: Date | string | null;
  },
  verificationEnabled: boolean,
): { total: number; done: number } {
  if (isTimelineBoardRecord(row)) {
    return itProjectChecklistProgressFromRaw(row.subKpis);
  }
  return kpiChecklistProgress(row.subKpis, kpiMainTaskLabel(row), {
    parentCardEffectivelyVerified: isCompletionEffectivelyVerified(row),
    verificationEnabled,
  });
}

/** Unfinished task cards for this agent, newest first — every card is checked (Dashboard tab). */
export async function listOpenTasksAssignedToAgent(agentId: string): Promise<DashboardActionItem[]> {
  return (await loadTaskItemsForAgent(agentId)).pending;
}

/**
 * Task cards where the agent is main assignee, a sub-task assignee, or a work plan traveler,
 * split by lane. `scanLimit` checks only the most recently updated cards.
 */
async function loadTaskItemsForAgent(
  agentId: string,
  scanLimit?: number,
): Promise<{ pending: DashboardActionItem[]; done: DashboardActionItem[] }> {
  const { kpiIdsWhereAgentIsTravelOrderTraveler } = await import("@/modules/work-plans/travel-order-db");
  const { isTaskCompletionVerificationEnabled } = await import(
    "@/modules/platform/settings/task-verification-settings-db"
  );
  const [travelerKpiIds, rows, verificationEnabled] = await Promise.all([
    kpiIdsWhereAgentIsTravelOrderTraveler(agentId),
    prisma.kpiMaintenance.findMany({
      select: {
        id: true,
        title: true,
        mainTask: true,
        frequency: true,
        subKpis: true,
        isRecurring: true,
        recurrenceWeekday: true,
        recurrenceMonthDay: true,
        periodCycleStartAt: true,
        nonRecurringEndAt: true,
        assignedAgentId: true,
        completionVerificationStatus: true,
        lastFullCompletionAt: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: "desc" },
      ...(scanLimit ? { take: scanLimit } : {}),
    }),
    isTaskCompletionVerificationEnabled(),
  ]);

  const nowMs = Date.now();
  const timeZone = DEFAULT_TIME_ZONE;
  const pending: DashboardActionItem[] = [];
  const done: DashboardActionItem[] = [];

  for (const row of rows) {
    const assigned =
      row.assignedAgentId === agentId ||
      hasSubKpiAssignedTo(row.subKpis, agentId) ||
      travelerKpiIds.has(row.id);
    if (!assigned) continue;

    const p = taskProgressForDashboard(row, verificationEnabled);
    const inverted = taskUsesInvertedRecording({ title: row.title, subKpis: row.subKpis });
    const lane =
      inverted && !isTimelineBoardRecord(row)
        ? taskKanbanDerivedStatus(row, {
            total: p.total,
            done: 0,
            nowMs,
            timeZone,
            verificationEnabled,
          }) === "DELAYED"
          ? "DELAYED"
          : "CURRENT"
        : taskKanbanDerivedStatus(row, {
            total: p.total,
            done: p.done,
            nowMs,
            timeZone,
            verificationEnabled,
          });

    const badge = isFieldAssignmentTask(row.subKpis)
      ? "Field"
      : isProjectTask(row.subKpis)
        ? "Project"
        : "Task";
    const label = kpiMainTaskLabel(row);
    const pillar = row.title.trim();
    const isDone = lane === "DONE";
    const item: DashboardActionItem = {
      id: row.id,
      kind: "task",
      title: label || pillar || "Task",
      subtitle: pillar && pillar.toLowerCase() !== label.toLowerCase() ? pillar : undefined,
      href: `/work/tasks?task=${encodeURIComponent(row.id)}`,
      status: isDone ? "Done" : "Pending",
      badge,
      updatedAt: row.updatedAt.toISOString(),
    };
    if (isDone) done.push(item);
    else pending.push(item);
  }

  return { pending, done };
}

/** Tasks whose completion the viewer must verify (the Task Board's For My Approval queue). */
async function listTaskVerificationActions(
  session: Session,
  operatorAgentId: string | null,
  take = 20,
): Promise<DashboardActionItem[]> {
  if (!(await isSystemModuleEnabled("tasks"))) return [];
  if (!(await hasPermission(permissionSubjectFromSession(session), "tasks.verify"))) return [];
  const ids = await listPendingVerificationKpiIdsForOrgChartHead({
    email: session.user.email,
    operatorAgentId,
    role: session.user.role,
    take,
  });
  if (ids.length === 0) return [];
  const rows = await prisma.kpiMaintenance.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      title: true,
      mainTask: true,
      itProjectName: true,
      pendingVerificationAt: true,
      updatedAt: true,
    },
  });
  return rows.map((row) => {
    const label = kpiMainTaskLabel(row);
    const pillar = row.title.trim();
    return {
      id: `task-verify-${row.id}`,
      kind: "approval" as const,
      title: label || pillar || "Task",
      subtitle: pillar && pillar.toLowerCase() !== label.toLowerCase() ? pillar : undefined,
      href: `/work/tasks?${WORK_APPROVALS_PARAM}=1`,
      status: "Awaiting verification",
      badge: "Task",
      updatedAt: (row.pendingVerificationAt ?? row.updatedAt).toISOString(),
    };
  });
}

const ACCOUNT_REQUEST_LABELS: Record<string, string> = {
  PASSWORD_RESET: "Password reset",
  DELETION: "Account deletion",
};

/** Agent id used for travel-order approval seats (platform Super Admin is not a seat). */
async function viewerApprovalAgentId(session: Session): Promise<string | null> {
  const user = session.user;
  const usesSectionBoardScope =
    user.role === "Admin" || user.role === "HighAdmin" || user.role === "Personnel";
  if (!usesSectionBoardScope) return null;
  return (await findSessionAgentId({ email: user.email, name: user.name }))?.id ?? null;
}

/**
 * Agent id for workforce case attention (issuer review / recipient ack-respond).
 * Includes Super Admin when they have a linked agent (they can issue cases).
 */
async function viewerCaseAgentId(session: Session): Promise<string | null> {
  const user = session.user;
  if (!user?.email && !user?.name) return null;
  return (await findSessionAgentId({ email: user.email, name: user.name }))?.id ?? null;
}

/**
 * Decisions waiting on the viewer: request approval seats (RFP / IRS / FTR / JO),
 * work plan approvals and confirmations, task verifications, and account requests
 * (admins with users.update). Newest first.
 * Single source for the Dashboard "Needs your action" tab, its badge, the Pending approvals
 * card, and the sidebar Dashboard badge — so all of them show the same number.
 */
export async function listViewerNeedsActionItems(
  session: Session,
  opts?: { agentId?: string | null },
): Promise<DashboardActionItem[]> {
  const isAdminView = isElevatedUserRole(session.user.role) || session.user.role === "Admin";
  // Travel seats stay null for platform Super Admin. Cases still resolve a linked agent
  // so issuers (including Super Admin) see RESPONSE_SUBMITTED / UNDER_REVIEW items.
  const seatAgentId =
    opts?.agentId !== undefined ? opts.agentId : await viewerApprovalAgentId(session);
  const caseAgentId =
    opts?.agentId != null ? opts.agentId : await viewerCaseAgentId(session);
  const canReviewAccounts =
    isAdminView && (await hasPermission(permissionSubjectFromSession(session), "users.update"));
  const { isSystemModuleEnabled } = await import("@/modules/platform/settings/system-modules-db");
  const { listRecipientAttentionCases, listIssuerReviewAttentionCases } = await import(
    "@/modules/workforce/cases/cases-db"
  );
  const casesOn = await isSystemModuleEnabled("cases").catch(() => false);

  const [
    travelApprovals,
    travelConfirmations,
    taskVerifications,
    accountRequests,
    recipientCases,
    issuerReviewCases,
    jobOrderOutputActions,
    requestApprovals,
  ] = await Promise.all([
    seatAgentId
      ? listPendingTravelApprovalsForAgent(seatAgentId).catch(() => [])
      : Promise.resolve([]),
    seatAgentId
      ? listPendingTravelConfirmationsForAgent(seatAgentId).catch(() => [])
      : Promise.resolve([]),
    listTaskVerificationActions(session, seatAgentId, 200).catch(
      () => [] as DashboardActionItem[],
    ),
    canReviewAccounts
      ? prisma.accountActionRequest.findMany({
          where: { status: "PENDING" },
          orderBy: { createdAt: "desc" },
          take: 200,
          select: {
            id: true,
            requestType: true,
            createdAt: true,
            portalAccount: { select: { name: true, email: true } },
          },
        })
      : Promise.resolve([]),
    casesOn && caseAgentId
      ? listRecipientAttentionCases(caseAgentId).catch(() => [])
      : Promise.resolve([]),
    casesOn && caseAgentId
      ? listIssuerReviewAttentionCases(caseAgentId).catch(() => [])
      : Promise.resolve([]),
    loadJobOrderOutputActionsForAgent(caseAgentId),
    listPendingRequestApprovalsForAgent(seatAgentId ?? caseAgentId),
  ]);
  const [visiblePlans, visibleRequests, visibleTasks] = await Promise.all([
    prisma.travelOrder.findMany({ where: await resolveListScopeWhere({ session, module: "work_plans" }), select: { id: true } }),
    prisma.ticket.findMany({ where: await resolveListScopeWhere({ session, module: "requests" }), select: { id: true } }),
    prisma.kpiMaintenance.findMany({ where: await resolveListScopeWhere({ session, module: "tasks" }), select: { id: true } }),
  ]);
  const visibleTaskIds = new Set(visibleTasks.map(row => row.id));
  const visiblePlanIds = new Set(visiblePlans.map(row => row.id));
  const visibleRequestIds = new Set(visibleRequests.map(row => row.id));
  const approvalTicketIds = new Set(
    requestApprovals.filter((row) => visibleRequestIds.has(row.id)).map((row) => row.id),
  );
  const nowIso = new Date().toISOString();
  const items: DashboardActionItem[] = [
    ...requestApprovals.filter((row) => visibleRequestIds.has(row.id)).map((row) => ({
      id: row.id,
      kind: "ticket" as const,
      title: row.title,
      subtitle: row.ticketNumber,
      href: `/agent/tickets/${row.id}`,
      status: row.status,
      badge: row.badge,
      updatedAt: row.updatedAt.toISOString(),
    })),
    ...jobOrderOutputActions
      .filter((row) => visibleRequestIds.has(row.id) && !approvalTicketIds.has(row.id))
      .map(row => ({
      id: row.id,
      kind: "ticket" as const,
      title: row.title?.trim() || row.ticketNumber,
      subtitle: row.ticketNumber,
      href: `/agent/tickets/${row.id}`,
      status: "Submit Job Output",
      badge: "J.O.",
      updatedAt: row.updatedAt.toISOString(),
    })),
    ...travelApprovals.filter(row => visiblePlanIds.has(row.id)).map((row) => {
      const title = travelOrderNeedsActionTitle(row, "Work plan approval");
      const subtitleRaw = (row.kpiMainTask || row.kpiTitle || "").trim();
      const subtitle =
        subtitleRaw &&
        subtitleRaw.localeCompare(title, undefined, { sensitivity: "accent" }) !== 0
          ? subtitleRaw
          : undefined;
      return {
        id: `travel-approval-${row.id}`,
        kind: "travel_order" as const,
        title,
        subtitle,
        href: `/work/work-plans?plan=${encodeURIComponent(row.id)}`,
        status: "Awaiting approval",
        badge: "T.O.",
        updatedAt: row.updatedAt?.toISOString?.() ?? nowIso,
      };
    }),
    ...travelConfirmations.filter(row => visiblePlanIds.has(row.id)).map((row) => {
      const title = travelOrderNeedsActionTitle(row, "Work plan confirmation");
      const subtitleRaw = (row.kpiMainTask || row.kpiTitle || "").trim();
      const subtitle =
        subtitleRaw &&
        subtitleRaw.localeCompare(title, undefined, { sensitivity: "accent" }) !== 0
          ? subtitleRaw
          : undefined;
      return {
        id: `travel-confirm-${row.id}`,
        kind: "travel_order" as const,
        title,
        subtitle,
        href: `/work/work-plans?plan=${encodeURIComponent(row.id)}`,
        status: "Awaiting confirmation",
        badge: "T.O.",
        updatedAt: row.updatedAt?.toISOString?.() ?? nowIso,
      };
    }),
    ...taskVerifications.filter(item => visibleTaskIds.has(item.id.replace(/^task-verify-/, ""))),
    ...accountRequests.map((row) => ({
      id: `account-request-${row.id}`,
      kind: "approval" as const,
      title: `${ACCOUNT_REQUEST_LABELS[row.requestType] ?? "Account request"} — ${
        row.portalAccount.name || row.portalAccount.email
      }`,
      subtitle: row.portalAccount.email,
      href: "/admin/workforce",
      status: "Awaiting review",
      badge: "Account",
      updatedAt: row.createdAt.toISOString(),
    })),
    ...recipientCases.map((c) => ({
      id: `case-recipient-${c.id}`,
      kind: "case" as const,
      title: c.title,
      subtitle: c.caseNumber,
      href: `/cases/${encodeURIComponent(c.id)}`,
      status:
        c.status === "ISSUED"
          ? "Acknowledge"
          : c.overdue
            ? "Response overdue"
            : "Submit response",
      badge: c.type,
      updatedAt: c.updatedAt || nowIso,
    })),
    ...issuerReviewCases.map((c) => ({
      id: `case-review-${c.id}`,
      kind: "case" as const,
      title: c.title,
      subtitle: c.caseNumber,
      href: `/cases/${encodeURIComponent(c.id)}`,
      status:
        c.status === "UNDER_REVIEW"
          ? "Close case"
          : c.status === "ACKNOWLEDGED"
            ? "Review / close"
            : "Review response",
      badge: c.type,
      updatedAt: c.updatedAt || nowIso,
    })),
  ];
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Sidebar Dashboard badge: same items as the "Needs your action" tab. */
export async function countViewerPendingApprovals(session: Session): Promise<number> {
  return (await listViewerNeedsActionItems(session)).length;
}

export async function loadStaffDashboardHome(session: Session): Promise<StaffDashboardHome> {
  const user = session.user;
  const firstName = user.name?.split(" ")[0] ?? "there";

  const ctx = await resolveStaffTicketScope(session);
  const {
    ticketScope,
    personnelAgentId,
    isPersonnel,
    isAdminView,
  } = ctx;

  /** Overdue dwell applies to every Request Board lane, including For confirmation. */
  const boardLaneWhere: Prisma.TicketWhereInput = {
    status: { in: ACTIVE_REQUEST_STATUSES },
    ...ticketScope,
  };
  const unassignedWhere: Prisma.TicketWhereInput = isAdminView
    ? {
        assignedAgentId: null,
        status: { in: [...OPEN_PIPELINE_STATUSES, "ESCALATED"] },
        ...ticketScope,
      }
    : { id: "__none__" };

  const countStatus = (status: TicketStatus | TicketStatus[]) =>
    prisma.ticket.count({
      where: {
        status: Array.isArray(status) ? { in: status } : status,
        ...ticketScope,
      },
    });

  const [
    open,
    inProgress,
    forConfirmation,
    closed,
    unassigned,
    escalated,
    firstResponses,
    totalTickets,
    resolvedClosed,
    taskLanes,
    boardLaneCandidates,
    needsActionItems,
  ] = await Promise.all([
    countStatus("OPEN"),
    countStatus(["IN_PROGRESS", "PENDING_INFO", "ESCALATED"]),
    countStatus(["FOR_CONFIRMATION", "RESOLVED"]),
    countStatus("CLOSED"),
    prisma.ticket.count({ where: unassignedWhere }),
    countStatus("ESCALATED"),
    prisma.ticket.findMany({
      where: { firstResponseAt: { not: null }, ...ticketScope },
      select: { createdAt: true, firstResponseAt: true },
      take: 60,
      orderBy: { updatedAt: "desc" },
    }),
    prisma.ticket.count({ where: ticketScope }),
    prisma.ticket.count({
      where: { status: { in: ["FOR_CONFIRMATION", "RESOLVED", "CLOSED"] }, ...ticketScope },
    }),
    countTaskBoardLanes({
      role: user.role ?? "Personnel",
      email: user.email,
      name: user.name,
      companyTeamId: ctx.scopedCompanyTeamId,
    }),
    prisma.ticket.findMany({
      where: boardLaneWhere,
      select: {
        id: true,
        ticketNumber: true,
        title: true,
        status: true,
        priority: true,
        requestType: true,
        description: true,
        updatedAt: true,
        createdAt: true,
        resolvedAt: true,
        contactName: true,
        resolutionDueAt: true,
        firstResponseAt: true,
        firstResponseDueAt: true,
      },
      // Cap so we can evaluate 24h dwell without Prisma Client needing the new column.
      take: 500,
      orderBy: { updatedAt: "asc" },
    }),
    listViewerNeedsActionItems(session, { agentId: personnelAgentId }).catch(
      () => [] as DashboardActionItem[],
    ),
  ]);

  const candidateIds = boardLaneCandidates.map((t) => t.id);
  const [laneEnteredById, lastActivityById, forConfirmationById] = await Promise.all([
    loadTicketBoardLaneEnteredAtMap(candidateIds),
    loadTicketLastActivityAtMap(candidateIds),
    loadTicketForConfirmationEnteredAtMap(candidateIds),
  ]);

  const withOverdueFields = <
    T extends {
      id: string;
      status: TicketStatus;
      requestType?: string | null;
      updatedAt: Date;
      createdAt?: Date;
      resolvedAt?: Date | null;
    },
  >(
    row: T,
  ) => ({
    ...row,
    boardLaneEnteredAt: laneEnteredById.get(row.id) ?? row.updatedAt,
    lastActivityAt: lastActivityById.get(row.id) ?? null,
    forConfirmationAt:
      forConfirmationById.get(row.id) ??
      (row.status === "FOR_CONFIRMATION" ? (row.resolvedAt ?? laneEnteredById.get(row.id) ?? null) : null),
  });

  let slaBreached = 0;
  let slaAtRisk = 0;
  for (const row of boardLaneCandidates) {
    const state = getTicketSlaState(withOverdueFields(row));
    if (state === "BREACHED") slaBreached += 1;
    else if (state === "AT_RISK") slaAtRisk += 1;
  }

  const avgResponseMinutes =
    firstResponses.length === 0
      ? 0
      : Math.round(
          firstResponses.reduce(
            (sum, row) => sum + minsBetween(row.firstResponseAt ?? row.createdAt, row.createdAt),
            0,
          ) / firstResponses.length,
        );

  const resolutionRate = totalTickets === 0 ? 0 : (resolvedClosed / totalTickets) * 100;
  const pendingApprovals = needsActionItems.length;

  let projectsAtRisk = 0;
  if (await isSystemModuleEnabled("projects")) {
    const projectViewer = await resolveProjectViewer(session);
    const projects = await listProjectsForViewer(projectViewer);
    const today = todayLocalYmd();
    projectsAtRisk = projects.filter((project) => isProjectAtRisk(project, today)).length;
  }

  const scopeContext = await resolveListScopeContext(session);
  const companyLabel = scopeContext.companyAccess.companies.find(company => company.id === scopeContext.companyAccess.currentCompanyId)?.name ?? (scopeContext.companyAccess.global ? "All accessible companies" : "No company");
  const scopeName = scopeContext.effectiveListScope === "involved" ? "Your involved work" : scopeContext.effectiveListScope === "team" ? "Your teams" : "Company";
  const scopeLabel = `${scopeName} ? ${companyLabel}`;

  return {
    greeting: firstName,
    givenName: givenNameFrom(user.name),
    scopeLabel,
    scopeParts: { scope: scopeName, company: companyLabel },
    isAdminView,
    isPersonnelView: isPersonnel,
    summary: {
      open,
      inProgress,
      forConfirmation,
      closed,
      unassigned,
      slaBreached,
      slaAtRisk,
      tasksCurrent: taskLanes.current,
      tasksDelayed: taskLanes.delayed,
      projectsAtRisk,
      pendingApprovals,
      escalated,
      avgResponseMinutes,
      resolutionRate,
    },
  };
}

export type CustomerStatusSummary = {
  open: number;
  inProgress: number;
  forConfirmation: number;
  closed: number;
};

export function summarizeCustomerTicketStatuses(
  statuses: TicketStatus[],
): CustomerStatusSummary {
  const summary: CustomerStatusSummary = {
    open: 0,
    inProgress: 0,
    forConfirmation: 0,
    closed: 0,
  };
  for (const status of statuses) {
    if (status === "OPEN") summary.open += 1;
    else if (status === "IN_PROGRESS" || status === "PENDING_INFO" || status === "ESCALATED") {
      summary.inProgress += 1;
    } else if (status === "FOR_CONFIRMATION" || status === "RESOLVED") {
      summary.forConfirmation += 1;
    } else if (status === "CLOSED") summary.closed += 1;
  }
  return summary;
}
