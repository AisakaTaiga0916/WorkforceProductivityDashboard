import {
  normalizeSubTaskChecklist,
  SUBTASK_CHECKLIST_REMARKS_MAX,
  SUBTASK_CHECKLIST_TITLE_MAX,
  type SubTaskChecklistItem,
} from "@/modules/tasks/subtask-checklist-model";

export type { SubTaskChecklistItem as ProjectItemChecklistItem };

function nowIso() {
  return new Date().toISOString();
}

function reindex(items: SubTaskChecklistItem[]): SubTaskChecklistItem[] {
  return items.map((it, index) => ({ ...it, sortOrder: index }));
}

export function readProjectItemChecklist(raw: unknown): SubTaskChecklistItem[] {
  return normalizeSubTaskChecklist(raw);
}

export function addProjectItemChecklistStep(
  raw: unknown,
  titleInput: string,
): { ok: true; checklist: SubTaskChecklistItem[] } | { ok: false; error: string } {
  const title = String(titleInput ?? "").trim().slice(0, SUBTASK_CHECKLIST_TITLE_MAX);
  if (!title) return { ok: false, error: "Checklist step title is required" };
  const current = readProjectItemChecklist(raw);
  const stamp = nowIso();
  return {
    ok: true,
    checklist: reindex([
      ...current,
      {
        id: crypto.randomUUID(),
        title,
        done: false,
        sortOrder: current.length,
        createdAt: stamp,
        updatedAt: stamp,
      },
    ]),
  };
}

export function setProjectItemChecklistRemarks(
  raw: unknown,
  checklistItemId: string,
  remarksInput: string,
): { ok: true; checklist: SubTaskChecklistItem[] } | { ok: false; error: string } {
  const id = String(checklistItemId ?? "").trim();
  if (!id) return { ok: false, error: "Checklist item id is required" };
  const remarks = String(remarksInput ?? "").trim().slice(0, SUBTASK_CHECKLIST_REMARKS_MAX);
  const current = readProjectItemChecklist(raw);
  let found = false;
  const stamp = nowIso();
  const checklist = current.map((it) => {
    if (it.id !== id) return it;
    found = true;
    const next: SubTaskChecklistItem = { ...it, updatedAt: stamp };
    if (remarks) next.remarks = remarks;
    else delete next.remarks;
    return next;
  });
  if (!found) return { ok: false, error: "Checklist item not found" };
  return { ok: true, checklist };
}

export function toggleProjectItemChecklistStep(
  raw: unknown,
  checklistItemId: string,
  done: boolean,
): { ok: true; checklist: SubTaskChecklistItem[] } | { ok: false; error: string } {
  const id = String(checklistItemId ?? "").trim();
  if (!id) return { ok: false, error: "Checklist item id is required" };
  const current = readProjectItemChecklist(raw);
  let found = false;
  const stamp = nowIso();
  const checklist = current.map((it) => {
    if (it.id !== id) return it;
    found = true;
    return { ...it, done: done === true, updatedAt: stamp };
  });
  if (!found) return { ok: false, error: "Checklist item not found" };
  return { ok: true, checklist };
}

export function removeProjectItemChecklistStep(
  raw: unknown,
  checklistItemId: string,
): { ok: true; checklist: SubTaskChecklistItem[] } | { ok: false; error: string } {
  const id = String(checklistItemId ?? "").trim();
  if (!id) return { ok: false, error: "Checklist item id is required" };
  const current = readProjectItemChecklist(raw);
  if (!current.some((it) => it.id === id)) return { ok: false, error: "Checklist item not found" };
  return { ok: true, checklist: reindex(current.filter((it) => it.id !== id)) };
}

export function reorderProjectItemChecklist(
  raw: unknown,
  orderedIds: string[],
): { ok: true; checklist: SubTaskChecklistItem[] } | { ok: false; error: string } {
  const current = readProjectItemChecklist(raw);
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    return { ok: false, error: "orderedIds is required" };
  }
  const byId = new Map(current.map((it) => [it.id, it]));
  if (orderedIds.length !== byId.size || orderedIds.some((id) => !byId.has(String(id)))) {
    return { ok: false, error: "orderedIds must include every checklist item exactly once" };
  }
  const stamp = nowIso();
  return {
    ok: true,
    checklist: orderedIds.map((id, index) => ({
      ...byId.get(String(id))!,
      sortOrder: index,
      updatedAt: stamp,
    })),
  };
}
