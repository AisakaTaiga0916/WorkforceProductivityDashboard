import { describe, expect, it } from "vitest";
import {
  addNamedSegmentToSubKpis,
  collectAllSubKpiItems,
  hasBoardMoveBlockingSubtasks,
  normalizeSubKpis,
  UNSEGMENTED_SEGMENT_ID,
} from "@/modules/tasks/kpi-subkpis";

describe("hasBoardMoveBlockingSubtasks", () => {
  it("is false for empty / pillar-only checklists", () => {
    expect(hasBoardMoveBlockingSubtasks({ segmented: false, items: [] })).toBe(false);
  });

  it("is true when the parent has at least one subtask", () => {
    expect(
      hasBoardMoveBlockingSubtasks({
        segmented: false,
        items: [{ id: "a", title: "Step", done: false }],
      }),
    ).toBe(true);
  });
});

describe("addNamedSegmentToSubKpis", () => {
  it("adds an empty named segment on a flat checklist and keeps items", () => {
    const raw = {
      segmented: false,
      items: [{ id: "a", title: "Existing", done: false }],
    };
    const result = addNamedSegmentToSubKpis(raw, "Phase 2");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const norm = normalizeSubKpis(result.next);
    expect(norm.segmented).toBe(true);
    if (!norm.segmented) return;
    const named = norm.segments.filter((s) => s.id !== UNSEGMENTED_SEGMENT_ID);
    expect(named.some((s) => s.label === "Phase 2" && s.items.length === 0)).toBe(true);
    expect(collectAllSubKpiItems(norm).some((it) => it.title === "Existing")).toBe(true);
  });

  it("rejects blank labels", () => {
    const result = addNamedSegmentToSubKpis({ segmented: false, items: [] }, "  ");
    expect(result.ok).toBe(false);
  });
});
