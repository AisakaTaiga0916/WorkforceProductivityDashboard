import { NextResponse } from "next/server";
import { requireRole } from "@/lib/access";
import { resolveOpsPermissions } from "@/lib/ops-permissions";
import { isElevatedUserRole } from "@/modules/platform/auth";
import { prisma } from "@/modules/platform/db/prisma";
import {
  isItProjectEnvelope,
  itProjectAllItems,
  parseItProjectSubKpis,
} from "@/modules/tasks/it-project-subkpis";
import { normalizeTimeZone } from "@/modules/tasks/kpi-recurrence";
import {
  findSubKpiItem,
  hasSubKpiAssignedTo,
  subKpiAssignedToOperator,
} from "@/modules/tasks/kpi-subkpis";
import { KPI_ROW_SELECT, type KpiRow, snapshotIfRecurring } from "../../_shared";

export async function loadChecklistContext(taskId: string) {
  const { session, unauthorized } = await requireRole(["Admin", "Personnel"]);
  if (unauthorized || !session) return { errorResponse: unauthorized as NextResponse };

  const perms = await resolveOpsPermissions(session);
  const row = await prisma.kpiMaintenance.findUnique({
    where: { id: taskId },
    select: KPI_ROW_SELECT,
  });
  if (!row) {
    return { errorResponse: NextResponse.json({ error: "Task not found." }, { status: 404 }) };
  }

  const isMainAssignee = Boolean(perms.operator && perms.operator.id === row.assignedAgentId);
  const canAccess =
    perms.canAssignWork ||
    isMainAssignee ||
    hasSubKpiAssignedTo(row.subKpis, perms.operator?.id) ||
    isElevatedUserRole(session.user.role);
  if (!canAccess) {
    return { errorResponse: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }

  return { session, perms, row, isMainAssignee };
}

export function findChecklistSubtask(row: KpiRow, subtaskId: string) {
  if (isItProjectEnvelope(row.subKpis)) {
    return (
      itProjectAllItems(parseItProjectSubKpis(row.subKpis)).find((it) => it.id === subtaskId) ?? null
    );
  }
  return findSubKpiItem(row.subKpis, subtaskId);
}

export function canToggleChecklistItem(opts: {
  sessionRole: string;
  isAdminRole: boolean;
  isMainAssignee: boolean;
  operator: { id?: string | null; name?: string | null } | null | undefined;
  sessionName?: string | null;
  subtask: { assignedAgentId?: string | null; assignedAgentName?: string | null };
}) {
  if (opts.isAdminRole || isElevatedUserRole(opts.sessionRole)) return true;
  if (opts.isMainAssignee) return true;
  return subKpiAssignedToOperator(opts.subtask, {
    id: opts.operator?.id,
    name: opts.operator?.name ?? opts.sessionName,
  });
}

export function canManageChecklistStructure(isAdminRole: boolean) {
  return isAdminRole === true;
}

export async function persistChecklistJson(row: KpiRow, updatedJson: unknown, reqUrl: string) {
  const tz = normalizeTimeZone(new URL(reqUrl).searchParams.get("tz"));
  await prisma.kpiMaintenance.update({
    where: { id: row.id },
    data: { subKpis: updatedJson as never },
  });
  await snapshotIfRecurring(row, updatedJson, tz);
}

export function checklistPayload(checklist: unknown) {
  return { checklist };
}
