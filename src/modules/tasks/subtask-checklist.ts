import type { Prisma } from "@prisma/client/primary";
import {
  isItProjectEnvelope,
  parseItProjectSubKpis,
  updateItProjectPhases,
  type ItProjectData,
  type ItProjectPhase,
} from "@/modules/tasks/it-project-subkpis";
import {
  findSubKpiItem,
  mapSubKpiItems,
  type SubKpiItem,
} from "@/modules/tasks/kpi-subkpis";
import {
  normalizeSubTaskChecklist,
  SUBTASK_CHECKLIST_REMARKS_MAX,
  SUBTASK_CHECKLIST_TITLE_MAX,
  type SubTaskChecklistItem,
} from "@/modules/tasks/subtask-checklist-model";

export type {
  SubTaskChecklistItem,
  SubTaskChecklistProgress,
} from "@/modules/tasks/subtask-checklist-model";
export {
  checklistFieldFromRaw,
  cloneSubTaskChecklistForCopy,
  normalizeSubTaskChecklist,
  subTaskChecklistProgress,
  SUBTASK_CHECKLIST_TITLE_MAX,
} from "@/modules/tasks/subtask-checklist-model";

function nowIso() {
  return new Date().toISOString();
}

function reindex(items: SubTaskChecklistItem[]): SubTaskChecklistItem[] {
  return items.map((it, index) => ({ ...it, sortOrder: index }));
}

function findAnySubKpiItem(raw: unknown, subKpiId: string): SubKpiItem | null {
  const id = String(subKpiId ?? "").trim();
  if (!id) return null;
  if (isItProjectEnvelope(raw)) {
    return (
      parseItProjectSubKpis(raw)
        .phases.flatMap((phase) => phase.items)
        .find((it) => it.id === id) ?? null
    );
  }
  return findSubKpiItem(raw, id);
}

function mapPhases(
  data: ItProjectData,
  fn: (phase: ItProjectPhase) => ItProjectPhase,
): ItProjectData {
  const phases = data.phases.map(fn);
  const activeStill = phases.some((p) => p.id === data.activePhaseId);
  return {
    activePhaseId: activeStill ? data.activePhaseId : (phases[0]?.id ?? data.activePhaseId),
    phases,
  };
}

function applyChecklistToSubKpi(
  raw: unknown,
  subKpiId: string,
  nextChecklist: SubTaskChecklistItem[],
): { ok: true; json: Prisma.InputJsonValue; item: SubKpiItem } | { ok: false; error: string } {
  const id = String(subKpiId ?? "").trim();
  if (!id) return { ok: false, error: "Sub-task id is required." };
  const existing = findAnySubKpiItem(raw, id);
  if (!existing) return { ok: false, error: "Sub-task not found." };

  const touch = (it: SubKpiItem): SubKpiItem => {
    if (it.id !== id) return it;
    const next: SubKpiItem = { ...it };
    if (nextChecklist.length === 0) {
      delete next.checklist;
    } else {
      next.checklist = reindex(nextChecklist);
    }
    return next;
  };

  if (isItProjectEnvelope(raw)) {
    const data = parseItProjectSubKpis(raw);
    let found = false;
    const mapped = mapPhases(data, (phase) => ({
      ...phase,
      items: phase.items.map((it) => {
        if (it.id !== id) return it;
        found = true;
        return touch(it);
      }),
    }));
    if (!found) return { ok: false, error: "Sub-task not found." };
    const item = mapped.phases.flatMap((p) => p.items).find((it) => it.id === id)!;
    return { ok: true, json: updateItProjectPhases(raw, mapped), item };
  }

  const json = mapSubKpiItems(raw, touch);
  const item = findSubKpiItem(json, id);
  if (!item) return { ok: false, error: "Sub-task not found." };
  return { ok: true, json, item };
}

export function listSubTaskChecklist(
  raw: unknown,
  subKpiId: string,
): { ok: true; checklist: SubTaskChecklistItem[] } | { ok: false; error: string } {
  const item = findAnySubKpiItem(raw, subKpiId);
  if (!item) return { ok: false, error: "Sub-task not found." };
  return { ok: true, checklist: normalizeSubTaskChecklist(item.checklist) };
}

export function addSubTaskChecklistItem(
  raw: unknown,
  subKpiId: string,
  titleInput: string,
):
  | {
      ok: true;
      json: Prisma.InputJsonValue;
      checklist: SubTaskChecklistItem[];
      item: SubTaskChecklistItem;
    }
  | { ok: false; error: string } {
  const title = String(titleInput ?? "").trim().slice(0, SUBTASK_CHECKLIST_TITLE_MAX);
  if (!title) return { ok: false, error: "Checklist step title is required." };
  const current = listSubTaskChecklist(raw, subKpiId);
  if (!current.ok) return current;
  const stamp = nowIso();
  const item: SubTaskChecklistItem = {
    id: crypto.randomUUID(),
    title,
    done: false,
    sortOrder: current.checklist.length,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const applied = applyChecklistToSubKpi(raw, subKpiId, [...current.checklist, item]);
  if (!applied.ok) return applied;
  return {
    ok: true,
    json: applied.json,
    checklist: normalizeSubTaskChecklist(applied.item.checklist),
    item,
  };
}

export function toggleSubTaskChecklistItem(
  raw: unknown,
  subKpiId: string,
  checklistItemId: string,
  done: boolean,
):
  | {
      ok: true;
      json: Prisma.InputJsonValue;
      checklist: SubTaskChecklistItem[];
      item: SubTaskChecklistItem;
    }
  | { ok: false; error: string } {
  const itemId = String(checklistItemId ?? "").trim();
  if (!itemId) return { ok: false, error: "Checklist item id is required." };
  const current = listSubTaskChecklist(raw, subKpiId);
  if (!current.ok) return current;
  let target: SubTaskChecklistItem | null = null;
  const stamp = nowIso();
  const next = current.checklist.map((it) => {
    if (it.id !== itemId) return it;
    target = { ...it, done: done === true, updatedAt: stamp };
    return target;
  });
  if (!target) return { ok: false, error: "Checklist item not found." };
  const applied = applyChecklistToSubKpi(raw, subKpiId, next);
  if (!applied.ok) return applied;
  return {
    ok: true,
    json: applied.json,
    checklist: normalizeSubTaskChecklist(applied.item.checklist),
    item: target,
  };
}

export function updateSubTaskChecklistItem(
  raw: unknown,
  subKpiId: string,
  checklistItemId: string,
  patch: { title?: string; sortOrder?: number; remarks?: string | null },
):
  | {
      ok: true;
      json: Prisma.InputJsonValue;
      checklist: SubTaskChecklistItem[];
      item: SubTaskChecklistItem;
    }
  | { ok: false; error: string } {
  const itemId = String(checklistItemId ?? "").trim();
  if (!itemId) return { ok: false, error: "Checklist item id is required." };
  const current = listSubTaskChecklist(raw, subKpiId);
  if (!current.ok) return current;
  let target: SubTaskChecklistItem | null = null;
  const stamp = nowIso();
  let next = current.checklist.map((it) => {
    if (it.id !== itemId) return it;
    const updated: SubTaskChecklistItem = { ...it, updatedAt: stamp };
    if (patch.title !== undefined) {
      const title = String(patch.title ?? "").trim().slice(0, SUBTASK_CHECKLIST_TITLE_MAX);
      if (!title) return it;
      updated.title = title;
    }
    if (patch.remarks !== undefined) {
      const remarks = String(patch.remarks ?? "").trim().slice(0, SUBTASK_CHECKLIST_REMARKS_MAX);
      if (remarks) updated.remarks = remarks;
      else delete updated.remarks;
    }
    if (
      patch.sortOrder !== undefined &&
      typeof patch.sortOrder === "number" &&
      Number.isFinite(patch.sortOrder)
    ) {
      updated.sortOrder = Math.trunc(patch.sortOrder);
    }
    target = updated;
    return updated;
  });
  if (!target) return { ok: false, error: "Checklist item not found." };
  if (patch.sortOrder !== undefined) {
    next = [...next].sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
  }
  const applied = applyChecklistToSubKpi(raw, subKpiId, next);
  if (!applied.ok) return applied;
  const saved = normalizeSubTaskChecklist(applied.item.checklist).find((it) => it.id === itemId);
  if (!saved) return { ok: false, error: "Checklist item not found." };
  return {
    ok: true,
    json: applied.json,
    checklist: normalizeSubTaskChecklist(applied.item.checklist),
    item: saved,
  };
}

export function reorderSubTaskChecklist(
  raw: unknown,
  subKpiId: string,
  orderedIds: string[],
):
  | { ok: true; json: Prisma.InputJsonValue; checklist: SubTaskChecklistItem[] }
  | { ok: false; error: string } {
  const current = listSubTaskChecklist(raw, subKpiId);
  if (!current.ok) return current;
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    return { ok: false, error: "orderedIds is required." };
  }
  const byId = new Map(current.checklist.map((it) => [it.id, it]));
  if (orderedIds.length !== byId.size || orderedIds.some((id) => !byId.has(String(id)))) {
    return { ok: false, error: "orderedIds must include every checklist item exactly once." };
  }
  const stamp = nowIso();
  const next = orderedIds.map((id, index) => ({
    ...byId.get(String(id))!,
    sortOrder: index,
    updatedAt: stamp,
  }));
  const applied = applyChecklistToSubKpi(raw, subKpiId, next);
  if (!applied.ok) return applied;
  return {
    ok: true,
    json: applied.json,
    checklist: normalizeSubTaskChecklist(applied.item.checklist),
  };
}

export function removeSubTaskChecklistItem(
  raw: unknown,
  subKpiId: string,
  checklistItemId: string,
):
  | { ok: true; json: Prisma.InputJsonValue; checklist: SubTaskChecklistItem[] }
  | { ok: false; error: string } {
  const itemId = String(checklistItemId ?? "").trim();
  if (!itemId) return { ok: false, error: "Checklist item id is required." };
  const current = listSubTaskChecklist(raw, subKpiId);
  if (!current.ok) return current;
  if (!current.checklist.some((it) => it.id === itemId)) {
    return { ok: false, error: "Checklist item not found." };
  }
  const applied = applyChecklistToSubKpi(
    raw,
    subKpiId,
    current.checklist.filter((it) => it.id !== itemId),
  );
  if (!applied.ok) return applied;
  return {
    ok: true,
    json: applied.json,
    checklist: normalizeSubTaskChecklist(applied.item.checklist),
  };
}
