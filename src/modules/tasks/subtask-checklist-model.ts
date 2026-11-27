/** Flat checklist step under a sub-task (not a nested work item). */
export type SubTaskChecklistItem = {
  id: string;
  title: string;
  done: boolean;
  sortOrder: number;
  /** Optional free-text remarks for the step. */
  remarks?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type SubTaskChecklistProgress = {
  done: number;
  total: number;
};

export const SUBTASK_CHECKLIST_TITLE_MAX = 200;
export const SUBTASK_CHECKLIST_REMARKS_MAX = 500;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

export function normalizeSubTaskChecklist(raw: unknown): SubTaskChecklistItem[] {
  if (!Array.isArray(raw)) return [];
  const items: SubTaskChecklistItem[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!isPlainObject(entry)) continue;
    const title =
      typeof entry.title === "string"
        ? entry.title.trim().slice(0, SUBTASK_CHECKLIST_TITLE_MAX)
        : "";
    if (!title) continue;
    const id =
      typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : crypto.randomUUID();
    const sortOrder =
      typeof entry.sortOrder === "number" && Number.isFinite(entry.sortOrder)
        ? Math.trunc(entry.sortOrder)
        : i;
    const createdAt =
      typeof entry.createdAt === "string" && entry.createdAt.trim()
        ? entry.createdAt.trim()
        : undefined;
    const updatedAt =
      typeof entry.updatedAt === "string" && entry.updatedAt.trim()
        ? entry.updatedAt.trim()
        : undefined;
    const remarks =
      typeof entry.remarks === "string"
        ? entry.remarks.trim().slice(0, SUBTASK_CHECKLIST_REMARKS_MAX)
        : "";
    items.push({
      id,
      title,
      done: entry.done === true,
      sortOrder,
      ...(remarks ? { remarks } : {}),
      ...(createdAt ? { createdAt } : {}),
      ...(updatedAt ? { updatedAt } : {}),
    });
  }
  return items.sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
}

/** Display-only progress; null when there are no checklist items. */
export function subTaskChecklistProgress(
  items: SubTaskChecklistItem[] | undefined | null,
): SubTaskChecklistProgress | null {
  const list = items ?? [];
  if (list.length === 0) return null;
  return {
    done: list.filter((it) => it.done).length,
    total: list.length,
  };
}

export function checklistFieldFromRaw(raw: unknown): { checklist?: SubTaskChecklistItem[] } {
  const checklist = normalizeSubTaskChecklist(raw);
  return checklist.length > 0 ? { checklist } : {};
}

export function cloneSubTaskChecklistForCopy(
  source: SubTaskChecklistItem[] | undefined,
): SubTaskChecklistItem[] {
  const stamp = new Date().toISOString();
  return normalizeSubTaskChecklist(source).map((it, index) => ({
    id: crypto.randomUUID(),
    title: it.title,
    done: false,
    sortOrder: index,
    createdAt: stamp,
    updatedAt: stamp,
  }));
}
