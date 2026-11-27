import { NextResponse } from "next/server";
import { moduleDisabledResponse } from "@/modules/platform/settings/system-modules-db";
import {
  addSubTaskChecklistItem,
  listSubTaskChecklist,
  reorderSubTaskChecklist,
} from "@/modules/tasks/subtask-checklist";
import {
  canManageChecklistStructure,
  checklistPayload,
  findChecklistSubtask,
  loadChecklistContext,
  persistChecklistJson,
} from "./_shared";

type Ctx = { params: Promise<{ id: string; subtaskId: string }> };

/** GET — list checklist items for a sub-task. */
export async function GET(_req: Request, ctx: Ctx) {
  const { id, subtaskId } = await ctx.params;
  const loaded = await loadChecklistContext(id);
  if (!("row" in loaded) || !loaded.row) return loaded.errorResponse;

  const result = listSubTaskChecklist(loaded.row.subKpis, subtaskId);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 404 });
  }
  return NextResponse.json(checklistPayload(result.checklist));
}

/** POST — add a checklist step (Admin / Super Admin). */
export async function POST(req: Request, ctx: Ctx) {
  const moduleOff = await moduleDisabledResponse("tasks");
  if (moduleOff) return moduleOff;
  const { id, subtaskId } = await ctx.params;
  const loaded = await loadChecklistContext(id);
  if (!("row" in loaded) || !loaded.row) return loaded.errorResponse;
  if (!canManageChecklistStructure(loaded.perms.isAdminRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!findChecklistSubtask(loaded.row, subtaskId)) {
    return NextResponse.json({ error: "Sub-task not found." }, { status: 404 });
  }

  const body = (await req.json().catch(() => ({}))) as { title?: string };
  const result = addSubTaskChecklistItem(loaded.row.subKpis, subtaskId, String(body.title ?? ""));
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  await persistChecklistJson(loaded.row, result.json, req.url);
  return NextResponse.json({ ...checklistPayload(result.checklist), item: result.item }, { status: 201 });
}

/** PATCH — reorder checklist steps (Admin / Super Admin). */
export async function PATCH(req: Request, ctx: Ctx) {
  const moduleOff = await moduleDisabledResponse("tasks");
  if (moduleOff) return moduleOff;
  const { id, subtaskId } = await ctx.params;
  const loaded = await loadChecklistContext(id);
  if (!("row" in loaded) || !loaded.row) return loaded.errorResponse;
  if (!canManageChecklistStructure(loaded.perms.isAdminRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as { orderedIds?: string[] };
  const result = reorderSubTaskChecklist(
    loaded.row.subKpis,
    subtaskId,
    Array.isArray(body.orderedIds) ? body.orderedIds.map(String) : [],
  );
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  await persistChecklistJson(loaded.row, result.json, req.url);
  return NextResponse.json(checklistPayload(result.checklist));
}
