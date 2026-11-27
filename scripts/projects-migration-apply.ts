/**
 * Projects migration — apply cutover for PROJECT-classified kpi_maintenance rows.
 *
 * Inserts into `projects` / `project_phases` / `project_items` keyed by
 * `legacyKpiMaintenanceId`, then deletes the source kpi_maintenance row
 * (activities/snapshots cascade). Idempotent: re-running skips rows already
 * present under the same legacy id.
 *
 * Usage:
 *   npx tsx scripts/projects-migration-apply.ts --dry-run
 *   npx tsx scripts/projects-migration-apply.ts --confirm
 *   npx tsx scripts/projects-migration-apply.ts --confirm --id=cmtid37hs003sj1nym8fa2v4r
 */
import { PrismaClient, type Prisma } from "@prisma/client/primary";
import { classifyKpiRowForProjects } from "../src/modules/projects/project-migration-classify";
import {
  IT_PROJECT_ENVELOPE_KIND,
  normalizeItProjectStatus,
  type ItProjectStatus,
} from "../src/modules/tasks/it-project-subkpis";
import { checklistFieldFromRaw } from "../src/modules/tasks/subtask-checklist-model";

const prisma = new PrismaClient();

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run") || !args.has("--confirm");
const onlyId = process.argv.find((a) => a.startsWith("--id="))?.slice("--id=".length);

type ProjectStatus = "PENDING" | "ON_GOING" | "FINALIZING" | "DONE";
type ProjectPriority = "HIGH" | "MEDIUM" | "LOW";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function mapStatus(value: unknown): ProjectStatus {
  const ui = normalizeItProjectStatus(value);
  const map: Record<ItProjectStatus, ProjectStatus> = {
    Pending: "PENDING",
    "On Going": "ON_GOING",
    Finalizing: "FINALIZING",
    Done: "DONE",
  };
  return ui ? map[ui] : "PENDING";
}

function mapPriority(value: unknown): ProjectPriority | null {
  if (value === "High") return "HIGH";
  if (value === "Medium") return "MEDIUM";
  if (value === "Low") return "LOW";
  return null;
}

function parseYmd(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseInstant(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function deriveProjectStatus(itemStatuses: ProjectStatus[]): ProjectStatus {
  if (itemStatuses.length === 0) return "PENDING";
  if (itemStatuses.every((s) => s === "DONE")) return "DONE";
  if (itemStatuses.some((s) => s === "FINALIZING")) return "FINALIZING";
  if (itemStatuses.some((s) => s === "ON_GOING" || s === "DONE" || s === "FINALIZING")) {
    return "ON_GOING";
  }
  return "PENDING";
}

async function agentExists(id: string | null | undefined, known: Set<string>): Promise<string | null> {
  const trimmed = id?.trim() || null;
  if (!trimmed) return null;
  if (known.has(trimmed)) return trimmed;
  const row = await prisma.agent.findUnique({ where: { id: trimmed }, select: { id: true } });
  if (row) {
    known.add(row.id);
    return row.id;
  }
  return null;
}

async function migrateRow(
  row: {
    id: string;
    title: string;
    mainTask: string | null;
    isRecurring: boolean;
    itProjectName: string | null;
    subKpis: unknown;
    scopedCompanyTeamId: string | null;
    assignedAgentId: string | null;
    createdBy: string;
    createdByRole: string;
    createdAt: Date;
  },
  knownAgents: Set<string>,
) {
  const classification = classifyKpiRowForProjects({
    title: row.title,
    isRecurring: row.isRecurring,
    itProjectName: row.itProjectName,
    subKpis: row.subKpis,
  });
  if (classification.classification !== "PROJECT") {
    return { skipped: true as const, reason: classification.classification };
  }

  const existing = await prisma.project.findUnique({
    where: { legacyKpiMaintenanceId: row.id },
    select: { id: true, title: true },
  });
  if (existing) {
    return { skipped: true as const, reason: `already migrated as ${existing.id}` };
  }

  const envelope = isPlainObject(row.subKpis) ? row.subKpis : {};
  const phasesRaw = Array.isArray(envelope.phases) ? envelope.phases : [];
  const activePhaseId =
    typeof envelope.activePhaseId === "string" && envelope.activePhaseId.trim()
      ? envelope.activePhaseId.trim()
      : null;
  const originJobOrderTicketId =
    typeof envelope.linkedJobOrderTicketId === "string" && envelope.linkedJobOrderTicketId.trim()
      ? envelope.linkedJobOrderTicketId.trim()
      : null;

  const leadAgentId = await agentExists(row.assignedAgentId, knownAgents);
  let scopedCompanyTeamId = row.scopedCompanyTeamId?.trim() || null;
  if (!scopedCompanyTeamId && leadAgentId) {
    const agent = await prisma.agent.findUnique({
      where: { id: leadAgentId },
      select: { teamId: true },
    });
    scopedCompanyTeamId = agent?.teamId ?? null;
  }

  const phaseCreates: Prisma.ProjectPhaseCreateWithoutProjectInput[] = [];
  const itemStatuses: ProjectStatus[] = [];
  let phaseSort = 0;

  for (const phaseRaw of phasesRaw) {
    if (!isPlainObject(phaseRaw)) continue;
    const phaseId =
      typeof phaseRaw.id === "string" && phaseRaw.id.trim() ? phaseRaw.id.trim() : undefined;
    const phaseName =
      (typeof phaseRaw.name === "string" && phaseRaw.name.trim()) || `Phase ${phaseSort + 1}`;
    const phaseAssignee = await agentExists(
      typeof phaseRaw.assignedAgentId === "string" ? phaseRaw.assignedAgentId : null,
      knownAgents,
    );
    const itemsRaw = Array.isArray(phaseRaw.items) ? phaseRaw.items : [];
    const itemCreates: Prisma.ProjectItemCreateWithoutPhaseInput[] = [];
    let itemSort = 0;

    for (const itemRaw of itemsRaw) {
      if (!isPlainObject(itemRaw)) continue;
      const itemId =
        typeof itemRaw.id === "string" && itemRaw.id.trim() ? itemRaw.id.trim() : undefined;
      const title =
        (typeof itemRaw.title === "string" && itemRaw.title.trim()) || `Item ${itemSort + 1}`;
      const status = mapStatus(itemRaw.projectStatus ?? (itemRaw.done === true ? "Done" : "Pending"));
      itemStatuses.push(status);
      const assignedAgentId = await agentExists(
        typeof itemRaw.assignedAgentId === "string" ? itemRaw.assignedAgentId : null,
        knownAgents,
      );
      const checklist = checklistFieldFromRaw(itemRaw.checklist);
      const knownKeys = new Set([
        "id",
        "title",
        "done",
        "projectStatus",
        "projectPriority",
        "assignedAgentId",
        "assignedAgentName",
        "dueDate",
        "endDate",
        "startDate",
        "actualDate",
        "startedAt",
        "endedAt",
        "checklist",
      ]);
      const migratedMeta: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(itemRaw)) {
        if (!knownKeys.has(k) && v != null && v !== "") migratedMeta[k] = v;
      }
      if (itemRaw.startDate) migratedMeta.startDate = itemRaw.startDate;
      if (itemRaw.actualDate) migratedMeta.actualDate = itemRaw.actualDate;

      itemCreates.push({
        ...(itemId ? { id: itemId } : {}),
        title,
        status,
        priority: mapPriority(itemRaw.projectPriority),
        dueDate: parseYmd(itemRaw.dueDate ?? itemRaw.endDate),
        assignedAgentId,
        sortOrder: itemSort,
        startedAt: parseInstant(itemRaw.startedAt),
        endedAt: parseInstant(itemRaw.endedAt),
        checklist: checklist.length ? (checklist as Prisma.InputJsonValue) : undefined,
        migratedMeta:
          Object.keys(migratedMeta).length > 0
            ? (migratedMeta as Prisma.InputJsonValue)
            : undefined,
      });
      itemSort += 1;
    }

    phaseCreates.push({
      ...(phaseId ? { id: phaseId } : {}),
      name: phaseName,
      sortOrder: phaseSort,
      dueDate: parseYmd(phaseRaw.dueDate),
      assignedAgentId: phaseAssignee,
      lastDelayNotifiedOn: parseYmd(phaseRaw.lastDelayNotifiedOn),
      items: { create: itemCreates },
    });
    phaseSort += 1;
  }

  if (phaseCreates.length === 0) {
    phaseCreates.push({ name: "Phase 1", sortOrder: 0, items: { create: [] } });
  }

  const title =
    row.itProjectName?.trim() ||
    row.mainTask?.trim() ||
    row.title.trim() ||
    "Migrated project";
  const status = deriveProjectStatus(itemStatuses);
  const resolvedActive =
    activePhaseId && phaseCreates.some((p) => p.id === activePhaseId)
      ? activePhaseId
      : typeof phaseCreates[0]?.id === "string"
        ? phaseCreates[0].id
        : null;

  if (dryRun) {
    return {
      skipped: false as const,
      dryRun: true,
      title,
      status,
      phases: phaseCreates.length,
      items: itemStatuses.length,
      scopedCompanyTeamId,
      leadAgentId,
    };
  }

  const project = await prisma.$transaction(async (tx) => {
    const created = await tx.project.create({
      data: {
        title,
        status,
        scopedCompanyTeamId,
        leadAgentId,
        activePhaseId: resolvedActive,
        originJobOrderTicketId,
        legacyKpiMaintenanceId: row.id,
        createdBy: row.createdBy,
        createdByRole: row.createdByRole,
        createdAt: row.createdAt,
        phases: { create: phaseCreates },
        activities: {
          create: {
            author: "projects-migration-apply",
            summary: "Migrated from Tasks stack",
            detail: `Source kpi_maintenance ${row.id}`,
          },
        },
      },
      select: { id: true, title: true, status: true },
    });

    // Retire legacy task-board project row (children cascade).
    await tx.ticket.updateMany({
      where: { linkedKpiMaintenanceId: row.id },
      data: { linkedKpiMaintenanceId: null },
    });
    await tx.kpiMaintenance.delete({ where: { id: row.id } });
    return created;
  });

  return {
    skipped: false as const,
    dryRun: false,
    projectId: project.id,
    title: project.title,
    status: project.status,
    phases: phaseCreates.length,
    items: itemStatuses.length,
    scopedCompanyTeamId,
    leadAgentId,
  };
}

async function main() {
  if (dryRun) {
    console.log("[projects-migration-apply] DRY RUN — pass --confirm to write");
  } else {
    console.log("[projects-migration-apply] APPLYING cutover");
  }

  const rows = await prisma.kpiMaintenance.findMany({
    where: onlyId ? { id: onlyId } : undefined,
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      title: true,
      mainTask: true,
      isRecurring: true,
      itProjectName: true,
      subKpis: true,
      scopedCompanyTeamId: true,
      assignedAgentId: true,
      createdBy: true,
      createdByRole: true,
      createdAt: true,
    },
  });

  const knownAgents = new Set<string>();
  const results = [];
  for (const row of rows) {
    const classification = classifyKpiRowForProjects({
      title: row.title,
      isRecurring: row.isRecurring,
      itProjectName: row.itProjectName,
      subKpis: row.subKpis,
    });
    if (classification.classification !== "PROJECT") continue;
    results.push({ id: row.id, ...(await migrateRow(row, knownAgents)) });
  }

  console.log(JSON.stringify({ dryRun, count: results.length, results }, null, 2));
  const projects = await prisma.project.count();
  console.log(`[projects-migration-apply] projects table now holds ${projects} row(s)`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
