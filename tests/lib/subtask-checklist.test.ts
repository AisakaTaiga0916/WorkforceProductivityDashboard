import { describe, expect, it } from "vitest";
import {
  addSubTaskChecklistItem,
  removeSubTaskChecklistItem,
  reorderSubTaskChecklist,
  toggleSubTaskChecklistItem,
} from "@/modules/tasks/subtask-checklist";
import {
  normalizeSubTaskChecklist,
  subTaskChecklistProgress,
} from "@/modules/tasks/subtask-checklist-model";

describe("subtask checklist model", () => {
  it("returns null progress when empty", () => {
    expect(subTaskChecklistProgress([])).toBeNull();
    expect(subTaskChecklistProgress(undefined)).toBeNull();
  });

  it("normalizes and sorts checklist items", () => {
    const items = normalizeSubTaskChecklist([
      { id: "b", title: " Beta ", done: true, sortOrder: 2 },
      { id: "a", title: "Alpha", done: false, sortOrder: 1 },
      { title: "  ", done: true },
    ]);
    expect(items).toHaveLength(2);
    expect(items.map((it) => it.id)).toEqual(["a", "b"]);
    expect(subTaskChecklistProgress(items)).toEqual({ done: 1, total: 2 });
  });
});

describe("subtask checklist mutations", () => {
  const base = {
    items: [
      {
        id: "sub-1",
        title: "Subtask",
        done: false,
      },
    ],
  };

  it("adds, toggles, reorders, and removes without changing subtask done", () => {
    const added = addSubTaskChecklistItem(base, "sub-1", "Step one");
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.checklist).toHaveLength(1);
    expect(added.item.done).toBe(false);

    const added2 = addSubTaskChecklistItem(added.json, "sub-1", "Step two");
    expect(added2.ok).toBe(true);
    if (!added2.ok) return;

    const toggled = toggleSubTaskChecklistItem(added2.json, "sub-1", added.item.id, true);
    expect(toggled.ok).toBe(true);
    if (!toggled.ok) return;
    expect(toggled.checklist.find((it) => it.id === added.item.id)?.done).toBe(true);
    const parent = (
      toggled.json as { items?: Array<{ id: string; done?: boolean; checklist?: unknown[] }> }
    ).items?.find((it) => it.id === "sub-1");
    expect(parent?.done).toBe(false);

    const reordered = reorderSubTaskChecklist(
      toggled.json,
      "sub-1",
      [added2.item.id, added.item.id],
    );
    expect(reordered.ok).toBe(true);
    if (!reordered.ok) return;
    expect(reordered.checklist.map((it) => it.id)).toEqual([added2.item.id, added.item.id]);

    const removed = removeSubTaskChecklistItem(reordered.json, "sub-1", added.item.id);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.checklist).toHaveLength(1);
    expect(removed.checklist[0]?.id).toBe(added2.item.id);
  });

  it("works on IT project envelopes", () => {
    const raw = {
      kind: "it_project",
      activePhaseId: "phase-1",
      phases: [
        {
          id: "phase-1",
          name: "Phase 1",
          items: [{ id: "it-sub", title: "Build", done: false }],
        },
      ],
    };
    const added = addSubTaskChecklistItem(raw, "it-sub", "Wireframe");
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.checklist[0]?.title).toBe("Wireframe");
    const phaseItems = (
      added.json as { phases: Array<{ items: Array<{ checklist?: unknown[] }> }> }
    ).phases[0]?.items[0]?.checklist;
    expect(normalizeSubTaskChecklist(phaseItems)).toHaveLength(1);
  });
});
