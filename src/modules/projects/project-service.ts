import { resolveOpsPermissions } from "@/lib/ops-permissions";
import { listActiveCompanies } from "@/modules/platform/companies/company-directory";
import { prisma } from "@/modules/platform/db/prisma";
import { resolveListScopeWhere } from "@/modules/platform/scope/list-scope";
import {
  resolveViewerOrgChartSectionScope,
  roleUsesCompanyDepartmentTaskAssignScope,
} from "@/modules/platform/scope/org-chart-section-scope";
import { resolveStaffCompanyIds } from "@/modules/platform/scope/staff-company-scope";
import {
  deleteProjectItemAttachmentFile,
  MAX_PROJECT_ATTACHMENTS_PER_ITEM,
  parseProjectItemAttachments,
  persistProjectItemAttachment,
  validateProjectAttachmentFile,
  type ProjectItemAttachmentMeta,
} from "@/modules/projects/project-item-attachments";
import {
  addProjectItemChecklistStep,
  readProjectItemChecklist,
  removeProjectItemChecklistStep,
  reorderProjectItemChecklist,
  setProjectItemChecklistRemarks,
  toggleProjectItemChecklistStep,
} from "@/modules/projects/project-item-checklist";
import {
  isProjectStatusValue,
  PROJECT_STATUS_LABELS,
  type ProjectStatusValue,
} from "@/modules/projects/project-status";
import type { SubTaskChecklistItem } from "@/modules/tasks/subtask-checklist-model";
import { Prisma } from "@prisma/client/primary";
import type { Session } from "next-auth";

export type ProjectViewer = {
  listWhere?: Prisma.ProjectWhereInput;
  role: string;
  isGlobal: boolean;
  operatorAgentId: string | null;
  companyIds: string[];
  /**
   * Org-chart membership tree (focused team). When set for Admin/Personnel,
   * list/detail visibility keys off these agents instead of company alone.
   */
  sectionAgentIds: string[];
  /** Manager downline emails, matched against Project.createdBy. */
  createdByEmails: string[];
  /** True when the viewer has org-chart reports; never widen to the whole company. */
  isManager: boolean;
};

export async function resolveProjectViewer(session: {
  user: { role: string; email?: string | null; name?: string | null };
}, preference?: unknown): Promise<ProjectViewer> {
  const role = session.user.role;
  const isGlobal = role === "SuperAdmin" || role === "HighAdmin";
  const [ops, companyIds, sectionScope] = await Promise.all([
    resolveOpsPermissions(session),
    isGlobal ? Promise.resolve([] as string[]) : resolveStaffCompanyIds(session.user.email),
    !isGlobal && roleUsesCompanyDepartmentTaskAssignScope(role)
      ? resolveViewerOrgChartSectionScope(session.user.email)
      : Promise.resolve({
          sectionIds: [] as string[],
          agentIds: [] as string[],
          agentEmails: [] as string[],
          isManager: false,
        }),
  ]);
  return {
    listWhere: await resolveListScopeWhere({ session: session as Session, module: "projects", preference }),
    role,
    isGlobal,
    operatorAgentId: ops.operator?.id ?? null,
    companyIds,
    sectionAgentIds: sectionScope.agentIds,
    createdByEmails: sectionScope.agentEmails ?? [],
    isManager: sectionScope.isManager === true,
  };
}

function personalProjectWhere(agentId: string): Prisma.ProjectWhereInput[] {
  return [
    { leadAgentId: agentId },
    { phases: { some: { assignedAgentId: agentId } } },
    { phases: { some: { items: { some: { assignedAgentId: agentId } } } } },
    {
      phases: {
        some: { items: { some: { assignees: { some: { agentId } } } } },
      },
    },
  ];
}

/** Org-chart membership agents, project lead, or phase/item assignment. Globals see everything. */
export function projectWhereForViewer(viewer: ProjectViewer): Prisma.ProjectWhereInput {
  if (viewer.isGlobal) return {};
  const ors: Prisma.ProjectWhereInput[] = [];

  // Admin / Personnel with org-chart membership: team tree agents (not company-wide).
  // Managers stay on their exact downline even when none of it maps to an agent row.
  if (viewer.sectionAgentIds.length > 0 || viewer.isManager) {
    ors.push({ leadAgentId: { in: viewer.sectionAgentIds } });
    ors.push({
      phases: { some: { assignedAgentId: { in: viewer.sectionAgentIds } } },
    });
    ors.push({
      phases: {
        some: {
          items: { some: { assignedAgentId: { in: viewer.sectionAgentIds } } },
        },
      },
    });
    ors.push({
      phases: {
        some: {
          items: {
            some: {
              assignees: { some: { agentId: { in: viewer.sectionAgentIds } } },
            },
          },
        },
      },
    });
  } else if (viewer.companyIds.length > 0) {
    ors.push({ scopedCompanyTeamId: { in: viewer.companyIds } });
  }

  for (const email of viewer.createdByEmails ?? []) {
    const trimmed = email.trim();
    if (!trimmed) continue;
    ors.push({ createdBy: { equals: trimmed, mode: "insensitive" } });
  }

  if (viewer.operatorAgentId) {
    ors.push(...personalProjectWhere(viewer.operatorAgentId));
  }
  return ors.length > 0 ? { OR: ors } : { id: "__none__" };
}

export type ProjectItemAssigneeDto = {
  id: string;
  name: string;
};

export type ProjectItemDto = {
  id: string;
  title: string;
  status: ProjectStatusValue;
  priority: string | null;
  dueDate: string | null;
  assignedAgentId: string | null;
  assignedAgentName: string | null;
  /** All assignees on the item (primary first). Admin/SA may set multiple. */
  assignees: ProjectItemAssigneeDto[];
  startedAt: string | null;
  endedAt: string | null;
  checklist: SubTaskChecklistItem[];
  attachments: ProjectItemAttachmentMeta[];
};

export type ProjectActivityDto = {
  id: string;
  author: string;
  summary: string;
  detail: string | null;
  createdAt: string;
};

export type ProjectPhaseDto = {
  id: string;
  name: string;
  sortOrder: number;
  dueDate: string | null;
  assignedAgentId: string | null;
  assignedAgentName: string | null;
  items: ProjectItemDto[];
};

export type ProjectDto = {
  id: string;
  title: string;
  status: ProjectStatusValue;
  dueDate: string | null;
  scopedCompanyTeamId: string | null;
  companyName: string | null;
  leadAgentId: string | null;
  leadAgentName: string | null;
  originJobOrderTicketId: string | null;
  activePhaseId: string | null;
  createdAt: string;
  updatedAt: string;
  phases: ProjectPhaseDto[];
};

const PROJECT_INCLUDE = {
  leadAgent: { select: { name: true } },
  phases: {
    orderBy: { sortOrder: "asc" },
    include: {
      assignedAgent: { select: { name: true } },
      items: {
        orderBy: { sortOrder: "asc" },
        include: {
          assignedAgent: { select: { name: true } },
          assignees: {
            orderBy: { sortOrder: "asc" },
            include: { agent: { select: { id: true, name: true } } },
          },
        },
      },
    },
  },
} satisfies Prisma.ProjectInclude;

type ProjectRow = Prisma.ProjectGetPayload<{ include: typeof PROJECT_INCLUDE }>;

function toYmd(value: Date | null | undefined): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

function mapProjectRow(row: ProjectRow, companyNames: Map<string, string>): ProjectDto {
  return {
    id: row.id,
    title: row.title,
    status: row.status as ProjectStatusValue,
    dueDate: toYmd(row.dueDate),
    scopedCompanyTeamId: row.scopedCompanyTeamId,
    companyName: row.scopedCompanyTeamId
      ? (companyNames.get(row.scopedCompanyTeamId) ?? null)
      : null,
    leadAgentId: row.leadAgentId,
    leadAgentName: row.leadAgent?.name ?? null,
    originJobOrderTicketId: row.originJobOrderTicketId,
    activePhaseId: row.activePhaseId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    phases: row.phases.map((phase) => ({
      id: phase.id,
      name: phase.name,
      sortOrder: phase.sortOrder,
      dueDate: toYmd(phase.dueDate),
      assignedAgentId: phase.assignedAgentId,
      assignedAgentName: phase.assignedAgent?.name ?? null,
      items: phase.items.map((item) => {
        const assignees: ProjectItemAssigneeDto[] = item.assignees.map((row) => ({
          id: row.agent.id,
          name: row.agent.name,
        }));
        if (
          item.assignedAgentId &&
          item.assignedAgent &&
          !assignees.some((a) => a.id === item.assignedAgentId)
        ) {
          assignees.unshift({ id: item.assignedAgentId, name: item.assignedAgent.name });
        }
        const primary = assignees[0] ?? null;
        return {
          id: item.id,
          title: item.title,
          status: item.status as ProjectStatusValue,
          priority: item.priority ?? null,
          dueDate: toYmd(item.dueDate),
          assignedAgentId: primary?.id ?? item.assignedAgentId,
          assignedAgentName: primary?.name ?? item.assignedAgent?.name ?? null,
          assignees,
          startedAt: item.startedAt?.toISOString() ?? null,
          endedAt: item.endedAt?.toISOString() ?? null,
          checklist: readProjectItemChecklist(item.checklist),
          attachments: parseProjectItemAttachments(item.attachments),
        };
      }),
    })),
  };
}

async function replaceProjectItemAssignees(itemId: string, agentIds: string[]) {
  const uniqueIds = [...new Set(agentIds.map((id) => id.trim()).filter(Boolean))];
  const agents =
    uniqueIds.length > 0
      ? await prisma.agent.findMany({
          where: { id: { in: uniqueIds } },
          select: { id: true, name: true },
        })
      : [];
  if (agents.length !== uniqueIds.length) {
    return { ok: false as const, error: "One or more assignees were not found" };
  }
  const byId = new Map(agents.map((a) => [a.id, a]));
  const ordered = uniqueIds.map((id) => byId.get(id)!);
  await prisma.$transaction([
    prisma.projectItemAssignee.deleteMany({ where: { projectItemId: itemId } }),
    ...(ordered.length > 0
      ? [
          prisma.projectItemAssignee.createMany({
            data: ordered.map((agent, index) => ({
              projectItemId: itemId,
              agentId: agent.id,
              sortOrder: index,
            })),
          }),
        ]
      : []),
    prisma.projectItem.update({
      where: { id: itemId },
      data: { assignedAgentId: ordered[0]?.id ?? null },
    }),
  ]);
  return {
    ok: true as const,
    assignees: ordered.map((a) => ({ id: a.id, name: a.name })),
  };
}

async function recordProjectActivity(
  projectId: string,
  author: string,
  summary: string,
  detail?: string | null,
) {
  try {
    await prisma.projectActivity.create({
      data: {
        projectId,
        author: author.slice(0, 120) || "User",
        summary: summary.slice(0, 200),
        detail: detail?.trim() ? detail.trim().slice(0, 1000) : null,
      },
    });
  } catch (error) {
    // Never fail the primary mutation if audit logging is unavailable
    // (e.g. stale Prisma client before a process restart).
    console.warn("[projects] activity log failed", error);
  }
}

export async function listProjectActivitiesForViewer(
  viewer: ProjectViewer,
  projectId: string,
  take = 40,
): Promise<ProjectActivityDto[] | null> {
  const project = await prisma.project.findFirst({
    where: { AND: [projectWhereForViewer(viewer), { id: projectId }] },
    select: { id: true },
  });
  if (!project) return null;
  const rows = await prisma.projectActivity.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(take, 1), 100),
  });
  return rows.map((row) => ({
    id: row.id,
    author: row.author,
    summary: row.summary,
    detail: row.detail,
    createdAt: row.createdAt.toISOString(),
  }));
}

async function loadCompanyNames(): Promise<Map<string, string>> {
  const companies = await listActiveCompanies();
  return new Map(companies.map((company) => [company.id, company.name]));
}

export async function listProjectsForViewer(viewer: ProjectViewer): Promise<ProjectDto[]> {
  const [rows, companyNames] = await Promise.all([
    prisma.project.findMany({
      where: viewer.listWhere ?? projectWhereForViewer(viewer),
      orderBy: [{ status: "asc" }, { dueDate: "asc" }, { createdAt: "desc" }],
      include: PROJECT_INCLUDE,
    }),
    loadCompanyNames(),
  ]);
  return rows.map((row) => mapProjectRow(row, companyNames));
}

export async function getProjectDtoForViewer(
  viewer: ProjectViewer,
  projectId: string,
): Promise<ProjectDto | null> {
  const [row, companyNames] = await Promise.all([
    prisma.project.findFirst({
      where: { AND: [projectWhereForViewer(viewer), { id: projectId }] },
      include: PROJECT_INCLUDE,
    }),
    loadCompanyNames(),
  ]);
  return row ? mapProjectRow(row, companyNames) : null;
}

export async function findProjectItemForViewer(
  viewer: ProjectViewer,
  projectId: string,
  itemId: string,
): Promise<{ projectId: string; itemId: string; title: string; attachments: unknown } | null> {
  const project = await prisma.project.findFirst({
    where: { AND: [projectWhereForViewer(viewer), { id: projectId }] },
    select: { id: true },
  });
  if (!project) return null;
  const item = await prisma.projectItem.findFirst({
    where: { id: itemId, phase: { projectId } },
    select: { id: true, title: true, attachments: true },
  });
  if (!item) return null;
  return {
    projectId: project.id,
    itemId: item.id,
    title: item.title,
    attachments: item.attachments,
  };
}

export async function appendProjectItemAttachments(
  viewer: ProjectViewer,
  projectId: string,
  itemId: string,
  files: File[],
  author: string,
): Promise<
  | { ok: true; project: ProjectDto; attachments: ProjectItemAttachmentMeta[] }
  | { ok: false; status: number; error: string }
> {
  const item = await findProjectItemForViewer(viewer, projectId, itemId);
  if (!item) return { ok: false, status: 404, error: "Item not found" };

  const current = parseProjectItemAttachments(item.attachments);
  if (current.length >= MAX_PROJECT_ATTACHMENTS_PER_ITEM) {
    return {
      ok: false,
      status: 400,
      error: `You can upload up to ${MAX_PROJECT_ATTACHMENTS_PER_ITEM} attachments per item.`,
    };
  }
  const remaining = MAX_PROJECT_ATTACHMENTS_PER_ITEM - current.length;
  const batch = files.slice(0, remaining);
  if (batch.length === 0) return { ok: false, status: 400, error: "No files provided" };

  const uploaded: ProjectItemAttachmentMeta[] = [];
  for (const file of batch) {
    const validated = validateProjectAttachmentFile(file);
    if (!validated.ok) {
      for (const meta of uploaded) {
        await deleteProjectItemAttachmentFile(projectId, itemId, meta.storedFileName);
      }
      return { ok: false, status: 400, error: validated.error };
    }
    uploaded.push(
      await persistProjectItemAttachment(projectId, itemId, file, validated.mimeType),
    );
  }

  const next = [...current, ...uploaded];
  await prisma.projectItem.update({
    where: { id: itemId },
    data: { attachments: next as never },
  });
  await recordProjectActivity(
    projectId,
    author,
    uploaded.length === 1 ? "Attachment added" : "Attachments added",
    `${item.title}: ${uploaded.map((a) => a.originalName).join(", ")}`,
  );
  const project = await getProjectDtoForViewer(viewer, projectId);
  if (!project) return { ok: false, status: 404, error: "Project not found" };
  return { ok: true, project, attachments: next };
}

export async function removeProjectItemAttachment(
  viewer: ProjectViewer,
  projectId: string,
  itemId: string,
  storedFileName: string,
  author: string,
): Promise<
  | { ok: true; project: ProjectDto; attachments: ProjectItemAttachmentMeta[] }
  | { ok: false; status: number; error: string }
> {
  const item = await findProjectItemForViewer(viewer, projectId, itemId);
  if (!item) return { ok: false, status: 404, error: "Item not found" };

  const current = parseProjectItemAttachments(item.attachments);
  const target = current.find((a) => a.storedFileName === storedFileName);
  if (!target) return { ok: false, status: 404, error: "Attachment not found" };

  const next = current.filter((a) => a.storedFileName !== storedFileName);
  await prisma.projectItem.update({
    where: { id: itemId },
    data: { attachments: next.length > 0 ? (next as never) : Prisma.DbNull },
  });
  await deleteProjectItemAttachmentFile(projectId, itemId, storedFileName);
  await recordProjectActivity(
    projectId,
    author,
    "Attachment removed",
    `${item.title}: ${target.originalName}`,
  );
  const project = await getProjectDtoForViewer(viewer, projectId);
  if (!project) return { ok: false, status: 404, error: "Project not found" };
  return { ok: true, project, attachments: next };
}

export type CreateProjectInput = {
  title: string;
  scopedCompanyTeamId: string | null;
  dueDate: Date | null;
  firstPhaseName: string;
  originJobOrderTicketId: string | null;
};

export async function createProject(
  session: { user: { role: string; email?: string | null; name?: string | null } },
  viewer: ProjectViewer,
  input: CreateProjectInput,
): Promise<ProjectDto> {
  const createdBy = session.user.email?.trim() || session.user.name?.trim() || session.user.role;
  const project = await prisma.project.create({
    data: {
      title: input.title,
      status: "PENDING",
      dueDate: input.dueDate,
      scopedCompanyTeamId: input.scopedCompanyTeamId,
      // Creator is lead so membership-scoped viewers can always read their own project.
      leadAgentId: viewer.operatorAgentId,
      originJobOrderTicketId: input.originJobOrderTicketId,
      createdBy,
      createdByRole: session.user.role,
      phases: {
        create: {
          name: input.firstPhaseName,
          sortOrder: 0,
        },
      },
    },
    include: { phases: { select: { id: true } } },
  });
  const activePhaseId = project.phases[0]?.id ?? null;
  if (activePhaseId) {
    await prisma.project.update({ where: { id: project.id }, data: { activePhaseId } });
  }
  await recordProjectActivity(project.id, createdBy, "Project created", input.title);
  const dto = await getProjectDtoForViewer(viewer, project.id);
  if (!dto) throw new Error("Project created but not readable by viewer");
  return dto;
}

/** Company picker options the viewer may create projects for. */
export function companyOptionsForViewer(
  viewer: ProjectViewer,
  companies: Array<{ id: string; name: string }>,
): Array<{ id: string; name: string }> {
  return viewer.isGlobal ? companies : companies.filter((c) => viewer.companyIds.includes(c.id));
}

/**
 * Validates the requested company for a create; defaults to the viewer's first
 * company so Personnel-created projects stay visible to their company.
 */
export async function resolveCreateCompanyId(
  viewer: ProjectViewer,
  requested: unknown,
): Promise<{ ok: true; companyId: string } | { ok: false; error: string }> {
  const companies = await listActiveCompanies();
  const requestedId = typeof requested === "string" && requested.trim() ? requested.trim() : null;
  if (requestedId) {
    if (!companies.some((c) => c.id === requestedId)) return { ok: false, error: "Unknown company" };
    if (!viewer.isGlobal && !viewer.companyIds.includes(requestedId)) {
      return { ok: false, error: "Company is outside your scope" };
    }
    return { ok: true, companyId: requestedId };
  }
  const fallback = viewer.companyIds[0] ?? null;
  if (fallback && companies.some((c) => c.id === fallback)) {
    return { ok: true, companyId: fallback };
  }
  return { ok: false, error: "Choose a company for this project" };
}

export type ActionResult = { status: number; body: unknown };

const ERROR_BAD_REQUEST = (error: string): ActionResult => ({ status: 400, body: { error } });
const ERROR_NOT_FOUND: ActionResult = { status: 404, body: { error: "Project not found" } };

export function parseYmdDate(value: unknown): { ok: true; value: Date | null } | { ok: false } {
  if (value === null || value === undefined || value === "") return { ok: true, value: null };
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return { ok: false };
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    return { ok: false };
  }
  return { ok: true, value: date };
}

function trimmedString(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > max) return null;
  return text;
}

/**
 * Apply one board/detail mutation. Callers must already hold `projects.update`;
 * scope is enforced here via `projectWhereForViewer`.
 */
export async function applyProjectAction(
  viewer: ProjectViewer,
  projectId: string,
  body: Record<string, unknown>,
  authorLabel = "User",
): Promise<ActionResult> {
  try {
    return await applyProjectActionInner(viewer, projectId, body, authorLabel);
  } catch (error) {
    console.error("[projects] applyProjectAction failed", error);
    const message =
      error instanceof Error && error.message.trim()
        ? error.message.split("\n")[0]!.slice(0, 240)
        : "Update failed";
    return { status: 500, body: { error: message } };
  }
}

async function applyProjectActionInner(
  viewer: ProjectViewer,
  projectId: string,
  body: Record<string, unknown>,
  authorLabel: string,
): Promise<ActionResult> {
  const action = body.action;
  const project = await prisma.project.findFirst({
    where: { AND: [projectWhereForViewer(viewer), { id: projectId }] },
    select: { id: true, activePhaseId: true },
  });
  if (!project) return ERROR_NOT_FOUND;

  let activitySummary: string | null = null;
  let activityDetail: string | null = null;

  switch (action) {
    case "setStatus": {
      if (!isProjectStatusValue(body.status)) return ERROR_BAD_REQUEST("Invalid status");
      await prisma.project.update({ where: { id: projectId }, data: { status: body.status } });
      activitySummary = "Project status updated";
      activityDetail = PROJECT_STATUS_LABELS[body.status];
      break;
    }
    case "setDueDate": {
      const parsed = parseYmdDate(body.dueDate);
      if (!parsed.ok) return ERROR_BAD_REQUEST("Invalid due date");
      await prisma.project.update({ where: { id: projectId }, data: { dueDate: parsed.value } });
      activitySummary = "Project target date updated";
      activityDetail = parsed.value ? parsed.value.toISOString().slice(0, 10) : "Cleared";
      break;
    }
    case "setLeadAgent": {
      const rawId =
        body.assignedAgentId === null || body.assignedAgentId === ""
          ? null
          : trimmedString(body.assignedAgentId, 64);
      if (body.assignedAgentId !== null && body.assignedAgentId !== "" && !rawId) {
        return ERROR_BAD_REQUEST("Invalid lead assignee");
      }
      if (rawId) {
        const agent = await prisma.agent.findUnique({ where: { id: rawId }, select: { id: true, name: true } });
        if (!agent) return ERROR_BAD_REQUEST("Assignee not found");
        await prisma.project.update({ where: { id: projectId }, data: { leadAgentId: agent.id } });
        activitySummary = "Project lead assigned";
        activityDetail = agent.name;
      } else {
        await prisma.project.update({ where: { id: projectId }, data: { leadAgentId: null } });
        activitySummary = "Project lead cleared";
      }
      break;
    }
    case "addPhase": {
      const name = trimmedString(body.name, 120);
      if (!name) return ERROR_BAD_REQUEST("Phase name is required");
      const last = await prisma.projectPhase.aggregate({
        where: { projectId },
        _max: { sortOrder: true },
      });
      await prisma.projectPhase.create({
        data: { projectId, name, sortOrder: (last._max.sortOrder ?? -1) + 1 },
      });
      activitySummary = "Phase added";
      activityDetail = name;
      break;
    }
    case "renamePhase": {
      const phaseId = trimmedString(body.phaseId, 64);
      const name = trimmedString(body.name, 120);
      if (!phaseId || !name) return ERROR_BAD_REQUEST("Phase name is required");
      const updated = await prisma.projectPhase.updateMany({
        where: { id: phaseId, projectId },
        data: { name },
      });
      if (updated.count === 0) return ERROR_BAD_REQUEST("Unknown phase");
      activitySummary = "Phase renamed";
      activityDetail = name;
      break;
    }
    case "removePhase": {
      const phaseId = trimmedString(body.phaseId, 64);
      if (!phaseId) return ERROR_BAD_REQUEST("Unknown phase");
      const phaseCount = await prisma.projectPhase.count({ where: { projectId } });
      if (phaseCount <= 1) return ERROR_BAD_REQUEST("A project needs at least one phase");
      const existing = await prisma.projectPhase.findFirst({
        where: { id: phaseId, projectId },
        select: { name: true },
      });
      const deleted = await prisma.projectPhase.deleteMany({ where: { id: phaseId, projectId } });
      if (deleted.count === 0) return ERROR_BAD_REQUEST("Unknown phase");
      if (project.activePhaseId === phaseId) {
        const nextPhase = await prisma.projectPhase.findFirst({
          where: { projectId },
          orderBy: { sortOrder: "asc" },
          select: { id: true },
        });
        await prisma.project.update({
          where: { id: projectId },
          data: { activePhaseId: nextPhase?.id ?? null },
        });
      }
      activitySummary = "Phase removed";
      activityDetail = existing?.name ?? phaseId;
      break;
    }
    case "setPhaseDueDate": {
      const phaseId = trimmedString(body.phaseId, 64);
      if (!phaseId) return ERROR_BAD_REQUEST("Unknown phase");
      const parsed = parseYmdDate(body.dueDate);
      if (!parsed.ok) return ERROR_BAD_REQUEST("Invalid due date");
      const updated = await prisma.projectPhase.updateMany({
        where: { id: phaseId, projectId },
        data: { dueDate: parsed.value },
      });
      if (updated.count === 0) return ERROR_BAD_REQUEST("Unknown phase");
      activitySummary = "Phase due date updated";
      activityDetail = parsed.value ? parsed.value.toISOString().slice(0, 10) : "Cleared";
      break;
    }
    case "setPhaseAssignee": {
      const phaseId = trimmedString(body.phaseId, 64);
      if (!phaseId) return ERROR_BAD_REQUEST("Unknown phase");
      const rawId =
        body.assignedAgentId === null || body.assignedAgentId === ""
          ? null
          : trimmedString(body.assignedAgentId, 64);
      if (body.assignedAgentId !== null && body.assignedAgentId !== "" && !rawId) {
        return ERROR_BAD_REQUEST("Invalid assignee");
      }
      const phase = await prisma.projectPhase.findFirst({
        where: { id: phaseId, projectId },
        select: { id: true, name: true },
      });
      if (!phase) return ERROR_BAD_REQUEST("Unknown phase");
      if (rawId) {
        const agent = await prisma.agent.findUnique({ where: { id: rawId }, select: { id: true, name: true } });
        if (!agent) return ERROR_BAD_REQUEST("Assignee not found");
        await prisma.projectPhase.update({
          where: { id: phase.id },
          data: { assignedAgentId: agent.id },
        });
        activitySummary = "Phase assignee updated";
        activityDetail = `${phase.name} → ${agent.name}`;
      } else {
        await prisma.projectPhase.update({
          where: { id: phase.id },
          data: { assignedAgentId: null },
        });
        activitySummary = "Phase assignee cleared";
        activityDetail = phase.name;
      }
      break;
    }
    case "addItem": {
      const phaseId = trimmedString(body.phaseId, 64);
      const title = trimmedString(body.title, 200);
      if (!phaseId || !title) return ERROR_BAD_REQUEST("Item title is required");
      const phase = await prisma.projectPhase.findFirst({
        where: { id: phaseId, projectId },
        select: { id: true, name: true },
      });
      if (!phase) return ERROR_BAD_REQUEST("Unknown phase");
      const parsed = parseYmdDate(body.dueDate);
      if (!parsed.ok) return ERROR_BAD_REQUEST("Invalid due date");
      const last = await prisma.projectItem.aggregate({
        where: { phaseId },
        _max: { sortOrder: true },
      });
      await prisma.projectItem.create({
        data: {
          phaseId,
          title,
          dueDate: parsed.value,
          sortOrder: (last._max.sortOrder ?? -1) + 1,
        },
      });
      activitySummary = "Item added";
      activityDetail = `${phase.name}: ${title}`;
      break;
    }
    case "renameItem":
    case "setItemStatus":
    case "setItemDueDate":
    case "setItemAssignee":
    case "setItemAssignees":
    case "removeItem": {
      const itemId = trimmedString(body.itemId, 64);
      if (!itemId) return ERROR_BAD_REQUEST("Unknown item");
      const item = await prisma.projectItem.findFirst({
        where: { id: itemId, phase: { projectId } },
        select: { id: true, title: true },
      });
      if (!item) return ERROR_BAD_REQUEST("Unknown item");

      if (action === "removeItem") {
        await prisma.projectItem.delete({ where: { id: itemId } });
        activitySummary = "Item removed";
        activityDetail = item.title;
        break;
      }
      if (action === "renameItem") {
        const title = trimmedString(body.title, 200);
        if (!title) return ERROR_BAD_REQUEST("Item title is required");
        await prisma.projectItem.update({ where: { id: itemId }, data: { title } });
        activitySummary = "Item renamed";
        activityDetail = `${item.title} → ${title}`;
        break;
      }
      if (action === "setItemStatus") {
        if (!isProjectStatusValue(body.status)) return ERROR_BAD_REQUEST("Invalid status");
        await prisma.projectItem.update({ where: { id: itemId }, data: { status: body.status } });
        activitySummary = "Item status updated";
        activityDetail = `${item.title}: ${PROJECT_STATUS_LABELS[body.status]}`;
        break;
      }
      if (action === "setItemDueDate") {
        const parsed = parseYmdDate(body.dueDate);
        if (!parsed.ok) return ERROR_BAD_REQUEST("Invalid due date");
        await prisma.projectItem.update({ where: { id: itemId }, data: { dueDate: parsed.value } });
        activitySummary = "Item due date updated";
        activityDetail = `${item.title}: ${
          parsed.value ? parsed.value.toISOString().slice(0, 10) : "Cleared"
        }`;
        break;
      }
      if (action === "setItemAssignees") {
        if (!(viewer.role === "SuperAdmin" || viewer.role === "HighAdmin" || viewer.role === "Admin")) {
          return { status: 403, body: { error: "Only Admin or Super Admin can assign multiple people" } };
        }
        const rawIds = Array.isArray(body.assignedAgentIds)
          ? body.assignedAgentIds.map((id) => String(id ?? "").trim()).filter(Boolean)
          : [];
        const replaced = await replaceProjectItemAssignees(itemId, rawIds);
        if (!replaced.ok) return ERROR_BAD_REQUEST(replaced.error);
        activitySummary =
          replaced.assignees.length === 0
            ? "Item assignees cleared"
            : replaced.assignees.length === 1
              ? "Item assignee updated"
              : "Item assignees updated";
        activityDetail =
          replaced.assignees.length === 0
            ? item.title
            : `${item.title} → ${replaced.assignees.map((a) => a.name).join(", ")}`;
        break;
      }
      {
        const rawId =
          body.assignedAgentId === null || body.assignedAgentId === ""
            ? null
            : trimmedString(body.assignedAgentId, 64);
        if (body.assignedAgentId !== null && body.assignedAgentId !== "" && !rawId) {
          return ERROR_BAD_REQUEST("Invalid assignee");
        }
        const replaced = await replaceProjectItemAssignees(itemId, rawId ? [rawId] : []);
        if (!replaced.ok) return ERROR_BAD_REQUEST(replaced.error);
        if (replaced.assignees[0]) {
          activitySummary = "Item assignee updated";
          activityDetail = `${item.title} → ${replaced.assignees[0].name}`;
        } else {
          activitySummary = "Item assignee cleared";
          activityDetail = item.title;
        }
      }
      break;
    }
    case "startItem":
    case "endItem": {
      const itemId = trimmedString(body.itemId, 64);
      if (!itemId) return ERROR_BAD_REQUEST("Unknown item");
      const item = await prisma.projectItem.findFirst({
        where: { id: itemId, phase: { projectId } },
        select: { id: true, title: true, status: true, startedAt: true, endedAt: true },
      });
      if (!item) return ERROR_BAD_REQUEST("Unknown item");
      if (action === "startItem") {
        if (item.startedAt) return ERROR_BAD_REQUEST("Item already started");
        if (item.endedAt) return ERROR_BAD_REQUEST("Item already ended");
        const now = new Date();
        await prisma.projectItem.update({
          where: { id: itemId },
          data: {
            startedAt: now,
            status: "ON_GOING",
          },
        });
        activitySummary = "Item started";
        activityDetail = `${item.title} · ${now.toLocaleString()} · status ${PROJECT_STATUS_LABELS.ON_GOING}`;
        break;
      }
      if (!item.startedAt) return ERROR_BAD_REQUEST("Start the item before ending it");
      if (item.endedAt) return ERROR_BAD_REQUEST("Item already ended");
      const now = new Date();
      const startedLabel = item.startedAt.toLocaleString();
      await prisma.projectItem.update({
        where: { id: itemId },
        data: {
          endedAt: now,
          status: "DONE",
        },
      });
      activitySummary = "Item ended";
      activityDetail = `${item.title} · ended ${now.toLocaleString()} · started ${startedLabel} · status Done`;
      break;
    }
    case "addItemChecklistStep":
    case "toggleItemChecklistStep":
    case "setItemChecklistRemarks":
    case "removeItemChecklistStep":
    case "reorderItemChecklist": {
      const itemId = trimmedString(body.itemId, 64);
      if (!itemId) return ERROR_BAD_REQUEST("Unknown item");
      const item = await prisma.projectItem.findFirst({
        where: { id: itemId, phase: { projectId } },
        select: { id: true, title: true, checklist: true, startedAt: true },
      });
      if (!item) return ERROR_BAD_REQUEST("Unknown item");

      if (action === "addItemChecklistStep") {
        const result = addProjectItemChecklistStep(item.checklist, String(body.title ?? ""));
        if (!result.ok) return ERROR_BAD_REQUEST(result.error);
        await prisma.projectItem.update({
          where: { id: itemId },
          data: { checklist: result.checklist as never },
        });
        const added = result.checklist[result.checklist.length - 1];
        const stampedAt = new Date().toLocaleString();
        activitySummary = "Checklist step added";
        activityDetail = `${item.title} · ${added?.title ?? "step"} · ${stampedAt}`;
        break;
      }
      if (action === "toggleItemChecklistStep") {
        if (!item.startedAt) {
          return ERROR_BAD_REQUEST("Start the item before checking off checklist steps");
        }
        const checklistItemId = trimmedString(body.checklistItemId, 64);
        if (!checklistItemId || typeof body.done !== "boolean") {
          return ERROR_BAD_REQUEST("checklistItemId and done are required");
        }
        const result = toggleProjectItemChecklistStep(item.checklist, checklistItemId, body.done);
        if (!result.ok) return ERROR_BAD_REQUEST(result.error);
        await prisma.projectItem.update({
          where: { id: itemId },
          data: { checklist: result.checklist as never },
        });
        const step = result.checklist.find((it) => it.id === checklistItemId);
        const stampedAt = new Date().toLocaleString();
        activitySummary = body.done ? "Checklist step completed" : "Checklist step reopened";
        activityDetail = [
          item.title,
          step?.title ?? checklistItemId,
          body.done ? "marked done" : "reopened",
          stampedAt,
          step?.remarks ? `remarks: ${step.remarks}` : null,
        ]
          .filter(Boolean)
          .join(" · ");
        break;
      }
      if (action === "setItemChecklistRemarks") {
        const checklistItemId = trimmedString(body.checklistItemId, 64);
        if (!checklistItemId) return ERROR_BAD_REQUEST("checklistItemId is required");
        const result = setProjectItemChecklistRemarks(
          item.checklist,
          checklistItemId,
          String(body.remarks ?? ""),
        );
        if (!result.ok) return ERROR_BAD_REQUEST(result.error);
        await prisma.projectItem.update({
          where: { id: itemId },
          data: {
            checklist: result.checklist.length > 0 ? (result.checklist as never) : Prisma.DbNull,
          },
        });
        const step = result.checklist.find((it) => it.id === checklistItemId);
        const remarksText = step?.remarks?.trim() || "(cleared)";
        const stampedAt = new Date().toLocaleString();
        activitySummary = "Checklist remarks updated";
        activityDetail = `${item.title} · ${step?.title ?? checklistItemId} · ${remarksText} · ${stampedAt}`;
        break;
      }
      if (action === "removeItemChecklistStep") {
        const checklistItemId = trimmedString(body.checklistItemId, 64);
        if (!checklistItemId) return ERROR_BAD_REQUEST("checklistItemId is required");
        const before = readProjectItemChecklist(item.checklist);
        const step = before.find((it) => it.id === checklistItemId);
        const result = removeProjectItemChecklistStep(item.checklist, checklistItemId);
        if (!result.ok) return ERROR_BAD_REQUEST(result.error);
        await prisma.projectItem.update({
          where: { id: itemId },
          data: {
            checklist: result.checklist.length > 0 ? (result.checklist as never) : Prisma.DbNull,
          },
        });
        const stampedAt = new Date().toLocaleString();
        activitySummary = "Checklist step removed";
        activityDetail = `${item.title}: ${step?.title ?? checklistItemId} · ${stampedAt}`;
        break;
      }
      {
        const orderedIds = Array.isArray(body.orderedIds)
          ? body.orderedIds.map((id) => String(id))
          : [];
        const result = reorderProjectItemChecklist(item.checklist, orderedIds);
        if (!result.ok) return ERROR_BAD_REQUEST(result.error);
        await prisma.projectItem.update({
          where: { id: itemId },
          data: { checklist: result.checklist as never },
        });
        const stampedAt = new Date().toLocaleString();
        activitySummary = "Checklist reordered";
        activityDetail = `${item.title} · ${stampedAt}`;
      }
      break;
    }
    default:
      return ERROR_BAD_REQUEST("Unknown action");
  }

  if (activitySummary) {
    await recordProjectActivity(projectId, authorLabel, activitySummary, activityDetail);
  }

  const updated = await getProjectDtoForViewer(viewer, projectId);
  if (!updated) return ERROR_NOT_FOUND;
  return { status: 200, body: { project: updated } };
}
