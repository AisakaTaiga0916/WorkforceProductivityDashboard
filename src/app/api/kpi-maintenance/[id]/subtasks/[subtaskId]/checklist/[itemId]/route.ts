import { NextResponse } from "next/server";
import { moduleDisabledResponse } from "@/modules/platform/settings/system-modules-db";
import {
  removeSubTaskChecklistItem,
  toggleSubTaskChecklistItem,
  updateSubTaskChecklistItem,
} from "@/modules/tasks/subtask-checklist";
import {
  canManageChecklistStructure,
  canToggleChecklistItem,
  checklistPayload,
  findChecklistSubtask,
  loadChecklistContext,
  persistChecklistJson,
} from "../_shared";

type Ctx = { params: Promise<{ id: string; subtaskId: string; itemId: string }> };

/** PATCH — toggle done (assignee/Admin/SA) or update title/order (Admin/SA). */
export async function PATCH(req: Request, ctx: Ctx) {
  const moduleOff = await moduleDisabledResponse("tasks");
  if (moduleOff) return moduleOff;
  const { id, subtaskId, itemId } = await ctx.params;
  const loaded = await loadChecklistContext(id);
  if (!("row" in loaded) || !loaded.row) return loaded.errorResponse;

  const subtask = findChecklistSubtask(loaded.row, subtaskId);
  if (!subtask) {
    return NextResponse.json({ error: "Sub-task not found." }, { status: 404 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    done?: boolean;
    title?: string;
    sortOrder?: number;
    remarks?: string | null;
  };

  const wantsToggle = typeof body.done === "boolean";
  const wantsAdminStructure =
    body.title !== undefined ||
    (body.sortOrder !== undefined && typeof body.sortOrder === "number");
  const wantsRemarks = body.remarks !== undefined;
  const canToggle = canToggleChecklistItem({
    sessionRole: loaded.session.user.role,
    isAdminRole: loaded.perms.isAdminRole,
    isMainAssignee: loaded.isMainAssignee,
    operator: loaded.perms.operator,
    sessionName: loaded.session.user.name,
    subtask,
  });

  if (wantsToggle && !wantsAdminStructure && !wantsRemarks) {
    if (!canToggle) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const result = toggleSubTaskChecklistItem(
      loaded.row.subKpis,
      subtaskId,
      itemId,
      body.done === true,
    );
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    await persistChecklistJson(loaded.row, result.json, req.url);
    return NextResponse.json({ ...checklistPayload(result.checklist), item: result.item });
  }

  if (wantsRemarks && !wantsAdminStructure && !wantsToggle) {
    if (!canToggle && !canManageChecklistStructure(loaded.perms.isAdminRole)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const result = updateSubTaskChecklistItem(loaded.row.subKpis, subtaskId, itemId, {
      remarks: body.remarks,
    });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    await persistChecklistJson(loaded.row, result.json, req.url);
    return NextResponse.json({ ...checklistPayload(result.checklist), item: result.item });
  }

  if (!canManageChecklistStructure(loaded.perms.isAdminRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (wantsToggle) {
    const toggled = toggleSubTaskChecklistItem(
      loaded.row.subKpis,
      subtaskId,
      itemId,
      body.done === true,
    );
    if (!toggled.ok) {
      return NextResponse.json({ error: toggled.error }, { status: 400 });
    }
    const updated = updateSubTaskChecklistItem(toggled.json, subtaskId, itemId, {
      title: body.title,
      sortOrder: body.sortOrder,
      remarks: body.remarks,
    });
    if (!updated.ok) {
      return NextResponse.json({ error: updated.error }, { status: 400 });
    }
    await persistChecklistJson(loaded.row, updated.json, req.url);
    return NextResponse.json({ ...checklistPayload(updated.checklist), item: updated.item });
  }

  const result = updateSubTaskChecklistItem(loaded.row.subKpis, subtaskId, itemId, {
    title: body.title,
    sortOrder: body.sortOrder,
    remarks: body.remarks,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  await persistChecklistJson(loaded.row, result.json, req.url);
  return NextResponse.json({ ...checklistPayload(result.checklist), item: result.item });
}

/** DELETE — remove a checklist step (Admin / Super Admin). */
export async function DELETE(req: Request, ctx: Ctx) {
  const moduleOff = await moduleDisabledResponse("tasks");
  if (moduleOff) return moduleOff;
  const { id, subtaskId, itemId } = await ctx.params;
  const loaded = await loadChecklistContext(id);
  if (!("row" in loaded) || !loaded.row) return loaded.errorResponse;
  if (!canManageChecklistStructure(loaded.perms.isAdminRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const result = removeSubTaskChecklistItem(loaded.row.subKpis, subtaskId, itemId);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  await persistChecklistJson(loaded.row, result.json, req.url);
  return NextResponse.json(checklistPayload(result.checklist));
}
