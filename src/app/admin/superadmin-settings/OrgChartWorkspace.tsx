"use client";

import type { OrgChartNode } from "@prisma/client/primary";
import type { PersonnelRosterRow } from "@/lib/personnel-accounts-data";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "@xyflow/react/dist/style.css";
import {
  Check,
  GitBranch,
  Search,
  Trash2,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  OrgChartBulkReportsBar,
  type BulkReportsToOptions,
} from "./OrgChartBulkReportsBar";
import {
  OrgChartSectionsPanel,
  type OrgChartSectionRow,
} from "./OrgChartSectionsPanel";
import { clampLabelPercent, type OrgChartLabelRow } from "@/modules/hierarchy/org-chart-label";
import {
  formatOrgChartLevelLabel,
  orgChartLayerById,
  orgChartOptionLabel,
  orgChartOutlineById,
  orgChartReportsToOptions,
  orgChartSectionsLayoutKey,
  ORG_CHART_OUTSIDE_SECTIONS_ID,
  parseReportsToValue,
  sortOrgNodesByLayer,
} from "./org-chart-layers";

const OrgChartDiagram = dynamic(
  () => import("./OrgChartDiagram").then((m) => m.OrgChartDiagram),
  {
    ssr: false,
    loading: () => (
      <div className="h-[640px] w-full animate-pulse rounded-2xl border border-zinc-200/80 bg-zinc-50/60 dark:border-zinc-800 dark:bg-zinc-950/40" />
    ),
  },
);

export type OrgChartNodeRow = OrgChartNode & {
  sectionMemberships: Array<{
    sectionId: string;
    roleId?: string | null;
    role?: { id: string; label: string } | null;
  }>;
};

const AVATAR_PALETTE = [
  "bg-orange-500",
  "bg-sky-500",
  "bg-emerald-500",
  "bg-violet-500",
  "bg-rose-500",
  "bg-amber-500",
  "bg-teal-500",
  "bg-indigo-500",
];

function avatarColor(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

/**
 * Add / remove members and the drill-down org chart diagram.
 * Self-contained by default (owns nodes/message/error/busy) and can be
 * driven from a host that also renders the Sectioning panel: pass `nodes` /
 * `sections` plus the matching `on*Change` callbacks to share one source of
 * truth, and `onMessage` / `onError` / `busy` to share banners.
 */
export function OrgChartWorkspace({
  initialNodes,
  initialSections,
  roster,
  companyOptions = [],
  labels = [],
  sections: controlledSections,
  nodes: controlledNodes,
  onSectionsChange,
  onNodesChange,
  busy: controlledBusy,
  onBusyChange,
  onMessage,
  onError,
  onChartSelectionChange,
  readOnly = false,
  chartMode = "view",
  kpiByMergedId = {},
  allowChartOnly = false,
  canEditAssignmentColor = false,
  initialPortalRoleByMergedId = {},
}: {
  initialNodes: OrgChartNodeRow[];
  initialSections: OrgChartSectionRow[];
  roster: PersonnelRosterRow[];
  /** Companies for the Manage departments panel. */
  companyOptions?: Array<{ id: string; name: string }>;
  /** Presentation notes for the current company. View-only on this canvas. */
  labels?: OrgChartLabelRow[];
  /** Optional: controlled sync with a host that also tracks departments. */
  sections?: OrgChartSectionRow[];
  nodes?: OrgChartNodeRow[];
  onSectionsChange?: (s: OrgChartSectionRow[]) => void;
  onNodesChange?: (n: OrgChartNodeRow[]) => void;
  /** Optional: shared busy / banners with a host panel. */
  busy?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onMessage?: (msg: string | null) => void;
  onError?: (msg: string | null) => void;
  /** Optional: mirror the diagram's multi-select for the host's bulk actions. */
  onChartSelectionChange?: (ids: string[]) => void;
  /** Browse-only (no drag/edit). Ignored when `chartMode` is `manage`. */
  readOnly?: boolean;
  /** View Chart is presentation-only. Manage Chart is the team editor. */
  chartMode?: "view" | "manage";
  /** Optional KPI percents keyed by merged source user id (View Chart person card). */
  kpiByMergedId?: Record<string, { overallPercent: number | null; rangeLabel: string }>;
  /** Super Admin on All companies may add people with no team. */
  allowChartOnly?: boolean;
  /** Admin / Super Admin: edit staff assignment colors from the team member lists. */
  canEditAssignmentColor?: boolean;
  /** Display-only portal roles; roles are managed in Settings → User Management. */
  initialPortalRoleByMergedId?: Record<string, string>;
}) {
  const [internalNodes, setInternalNodes] = useState<OrgChartNodeRow[]>(initialNodes);
  const [internalSections, setInternalSections] =
    useState<OrgChartSectionRow[]>(initialSections);
  const [internalMessage, setInternalMessage] = useState<string | null>(null);
  const [internalError, setInternalError] = useState<string | null>(null);
  const [internalBusy, setInternalBusy] = useState(false);
  const [portalRoleByMergedId] = useState<Record<string, string>>(() => {
    const fromRoster: Record<string, string> = {};
    for (const r of roster) {
      const id = r.mergedSourceUserId?.trim();
      const role = r.staffRole?.trim();
      if (id && role) fromRoster[id] = role;
    }
    return { ...fromRoster, ...initialPortalRoleByMergedId };
  });
  /** Stored assignment colors keyed by merged user id (roster is the source). */
  const [staffAssignmentColorByMergedId, setStaffAssignmentColorByMergedId] = useState<
    Record<string, string>
  >(() => {
    const fromRoster: Record<string, string> = {};
    for (const r of roster) {
      const id = r.mergedSourceUserId?.trim();
      const color = r.staffAssignmentColor?.trim();
      if (id && color) fromRoster[id] = color;
    }
    return fromRoster;
  });

  const nodes = controlledNodes ?? internalNodes;
  const sections = controlledSections ?? internalSections;
  const busy = controlledBusy ?? internalBusy;
  const presentation = chartMode !== "manage" || readOnly;
  /** Lock chart mutations when read-only or a request is in flight. */
  const chartLocked = busy || presentation;
  const [chartQuery, setChartQuery] = useState("");

  const setNodes = useCallback(
    (next: OrgChartNodeRow[]) => {
      setInternalNodes(next);
      onNodesChange?.(next);
    },
    [onNodesChange],
  );

  const setSections = useCallback(
    (next: OrgChartSectionRow[]) => {
      setInternalSections(next);
      onSectionsChange?.(next);
    },
    [onSectionsChange],
  );

  const setMessage = useCallback(
    (msg: string | null) => {
      if (onMessage) onMessage(msg);
      else setInternalMessage(msg);
    },
    [onMessage],
  );

  const setError = useCallback(
    (msg: string | null) => {
      if (onError) onError(msg);
      else setInternalError(msg);
    },
    [onError],
  );

  const setBusy = useCallback(
    (next: boolean) => {
      setInternalBusy(next);
      onBusyChange?.(next);
    },
    [onBusyChange],
  );

  /** Persist an assignment color for a merged HRIS user (tickets/tasks/boards). */
  async function updateStaffAssignmentColor(mergedSourceUserId: string, nextColor: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/personnel/color", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mergedSourceUserId,
          staffAssignmentColor: nextColor.trim() || null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Could not update assignment color.");
        return;
      }
      setStaffAssignmentColorByMergedId((prev) => {
        const next = { ...prev };
        if (nextColor.trim()) next[mergedSourceUserId] = nextColor.trim();
        else delete next[mergedSourceUserId];
        return next;
      });
      setMessage("Assignment color updated.");
    } finally {
      setBusy(false);
    }
  }

  const sectionNameById = useMemo(() => {
    const byId = new Map(sections.map((s) => [s.id, s]));
    const cache = new Map<string, string>();
    function pathFor(id: string, visiting = new Set<string>()): string {
      const cached = cache.get(id);
      if (cached) return cached;
      if (visiting.has(id)) return byId.get(id)?.name ?? id;
      visiting.add(id);
      const s = byId.get(id);
      if (!s) return id;
      const label = s.parentId
        ? `${pathFor(s.parentId, visiting)} › ${s.name}`
        : s.name;
      cache.set(id, label);
      return label;
    }
    for (const s of sections) pathFor(s.id);
    return cache;
  }, [sections]);

  // Org chart customizer state
  const [query, setQuery] = useState("");
  const [selectedPerson, setSelectedPerson] = useState<PersonnelRosterRow | null>(null);
  const [pendingAdds, setPendingAdds] = useState<PersonnelRosterRow[]>([]);
  const [chartSelectedIds, setChartSelectedIds] = useState<string[]>([]);
  const [bulkReportsTo, setBulkReportsTo] = useState<string>("");
  const [addParentId, setAddParentId] = useState<string>("");
  /** Optional department to place new/queued people into when adding. */
  const [addSectionId, setAddSectionId] = useState<string>("");
  /** Ask the diagram to open a department (after add, or when Add form changes). */
  const [focusSectionRequest, setFocusSectionRequest] = useState<{
    sectionId: string;
    token: number;
  } | null>(null);
  /** Persist department drill across chart remounts / lock updates. */
  const [drillStack, setDrillStack] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  const assignedPersonIds = useMemo(
    () => new Set(nodes.map((n) => n.mergedSourceUserId)),
    [nodes],
  );
  const pendingAddIds = useMemo(
    () => new Set(pendingAdds.map((p) => p.mergedSourceUserId)),
    [pendingAdds],
  );

  useEffect(() => {
    // When no department is chosen, queued "add" people who land on the chart
    // are cleared. With a department selected, on-chart people may stay queued
    // so they can be assigned into that department.
    if (addSectionId) return;
    setPendingAdds((prev) => {
      const next = prev.filter((p) => !assignedPersonIds.has(p.mergedSourceUserId));
      return next.length === prev.length ? prev : next;
    });
  }, [assignedPersonIds, addSectionId]);

  const memberRosterIdsInAddSection = useMemo(() => {
    if (!addSectionId) return new Set<string>();
    const ids = new Set<string>();
    for (const n of nodes) {
      const inSection =
        n.sectionId === addSectionId ||
        n.sectionMemberships.some((m) => m.sectionId === addSectionId);
      if (inSection) ids.add(n.mergedSourceUserId);
    }
    return ids;
  }, [nodes, addSectionId]);

  /** Prefer the team lead; else its reports-to person; else walk parents. */
  function reportsToForDepartment(sectionId: string): string {
    const byId = new Map(sections.map((s) => [s.id, s]));
    const nodeIds = new Set(nodes.map((n) => n.id));
    let cur = byId.get(sectionId) ?? null;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      if (cur.headNodeId && nodeIds.has(cur.headNodeId)) {
        return cur.headNodeId;
      }
      if (cur.reportsToNodeId && nodeIds.has(cur.reportsToNodeId)) {
        return cur.reportsToNodeId;
      }
      cur = cur.parentId ? (byId.get(cur.parentId) ?? null) : null;
    }
    return "";
  }

  const requestFocusSection = useCallback((sectionId: string) => {
    const id = sectionId.trim();
    if (!id) return;
    setFocusSectionRequest((prev) => ({
      sectionId: id,
      token: (prev?.token ?? 0) + 1,
    }));
  }, []);

  const applyAddSectionId = useCallback(
    (next: string, opts?: { focus?: boolean }) => {
      setAddSectionId(next);
      if (next) {
        setAddParentId(reportsToForDepartment(next));
        if (opts?.focus !== false) requestFocusSection(next);
      } else if (sections.length > 0 && opts?.focus !== false) {
        // Chart-only individuals appear on the department overview.
        setDrillStack([]);
      }
    },
    // reportsToForDepartment closes over sections/nodes; re-bind when those change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sections, nodes, requestFocusSection],
  );

  const handleDiagramSectionChange = useCallback(
    (sectionId: string | null) => {
      if (!sectionId) return;
      if (sectionId === ORG_CHART_OUTSIDE_SECTIONS_ID) {
        if (addSectionId) setAddSectionId("");
        return;
      }
      if (addSectionId === sectionId) return;
      setAddSectionId(sectionId);
      setAddParentId(reportsToForDepartment(sectionId));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [addSectionId, sections, nodes],
  );

  const departmentOptions = useMemo(() => {
    return [...sections]
      .map((s) => ({
        id: s.id,
        label: sectionNameById.get(s.id) ?? s.name,
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [sections, sectionNameById]);

  const addSectionLabel = useMemo(() => {
    if (!addSectionId) return null;
    return sectionNameById.get(addSectionId) ?? sections.find((s) => s.id === addSectionId)?.name ?? "department";
  }, [addSectionId, sectionNameById, sections]);

  useEffect(() => {
    if (!addSectionId) return;
    setPendingAdds((prev) => {
      const next = prev.filter((p) => !memberRosterIdsInAddSection.has(p.mergedSourceUserId));
      return next.length === prev.length ? prev : next;
    });
  }, [addSectionId, memberRosterIdsInAddSection]);

  const reportsToAssignment = useMemo(
    () => parseReportsToValue(addParentId),
    [addParentId],
  );
  const reportsToParentLabel = useMemo(() => {
    if (reportsToAssignment.parentId) {
      return nodes.find((n) => n.id === reportsToAssignment.parentId)?.personName ?? "manager";
    }
    return "the top level";
  }, [reportsToAssignment, nodes]);
  /** The picker covers the whole roster: people already on the chart carry an
   *  "On chart" badge so the same search works for both Add and Remove. */
  const pickerPeople = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = q
      ? roster.filter((p) =>
          `${p.name} ${p.teamName} ${p.staffRole}`.toLowerCase().includes(q),
        )
      : roster;
    const unassigned = matches.filter((p) => !assignedPersonIds.has(p.mergedSourceUserId));
    const assigned = matches.filter((p) => assignedPersonIds.has(p.mergedSourceUserId));
    return [...unassigned, ...assigned].slice(0, 60);
  }, [roster, query, assignedPersonIds]);

  /** Selected person's chart node, when they are already on the chart. */
  const selectedOnChart = useMemo(
    () =>
      selectedPerson
        ? nodes.find((n) => n.mergedSourceUserId === selectedPerson.mergedSourceUserId) ?? null
        : null,
    [selectedPerson, nodes],
  );

  const sectionsLayoutKey = useMemo(() => orgChartSectionsLayoutKey(sections), [sections]);
  const layerById = useMemo(() => orgChartLayerById(nodes), [nodes]);
  const outlineById = useMemo(
    () => orgChartOutlineById(nodes, sections),
    [nodes, sections, sectionsLayoutKey],
  );
  const reportsToOptionsByLayer = useMemo(() => {
    const sorted = sortOrgNodesByLayer(nodes, layerById, outlineById);
    const groups = new Map<number, typeof nodes>();
    for (const n of sorted) {
      const layer = layerById.get(n.id) ?? 1;
      const list = groups.get(layer) ?? [];
      list.push(n);
      groups.set(layer, list);
    }
    return [...groups.entries()].sort(([a], [b]) => a - b);
  }, [nodes, layerById, outlineById]);

  const bulkMovableIds = useMemo(
    () =>
      chartSelectedIds.filter(
        (id) => !nodes.find((n) => n.id === id)?.parentLocked,
      ),
    [chartSelectedIds, nodes],
  );

  const bulkReportsToOptions = useMemo(
    () => orgChartReportsToOptions(nodes, chartSelectedIds, sections),
    [nodes, chartSelectedIds, sections, sectionsLayoutKey],
  );

  /** Close the roster dropdown on outside click / Escape instead of leaving it
   *  floating over the page. */
  useEffect(() => {
    if (!pickerOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) {
        setPickerOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setPickerOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pickerOpen]);

  const load = useCallback(async () => {
    const nodesRes = await fetch("/api/admin/org-chart", { cache: "no-store" });
    if (!nodesRes.ok) {
      setError("Could not load the chart.");
      return false;
    }
    setNodes(await nodesRes.json());
    return true;
  }, [setError, setNodes]);

  const run = useCallback(
    async (action: () => Promise<Response>, success: string) => {
      setBusy(true);
      setMessage(null);
      setError(null);
      try {
        const res = await action();
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          setError(body?.error ?? "Request failed.");
          return false;
        }
        const loaded = await load();
        if (!loaded) return false;
        setMessage(success);
        return true;
      } finally {
        setBusy(false);
      }
    },
    [load, setBusy, setError, setMessage],
  );

  function togglePendingAdd(person: PersonnelRosterRow) {
    const onChart = assignedPersonIds.has(person.mergedSourceUserId);
    if (onChart && !addSectionId) {
      const chartNode = nodes.find((n) => n.mergedSourceUserId === person.mergedSourceUserId);
      setSelectedPerson(person);
      setChartSelectedIds(chartNode ? [chartNode.id] : []);
      setPendingAdds([]);
      setPickerOpen(false);
      return;
    }
    if (addSectionId && memberRosterIdsInAddSection.has(person.mergedSourceUserId)) {
      setError("That person is already in the selected team.");
      return;
    }
    setPendingAdds((prev) => {
      const exists = prev.some((p) => p.mergedSourceUserId === person.mergedSourceUserId);
      if (exists) return prev.filter((p) => p.mergedSourceUserId !== person.mergedSourceUserId);
      return [...prev, person];
    });
  }

  function addMembers() {
    const toAdd = addSectionId
      ? pendingAdds.filter((p) => !memberRosterIdsInAddSection.has(p.mergedSourceUserId))
      : pendingAdds.filter((p) => !assignedPersonIds.has(p.mergedSourceUserId));
    if (toAdd.length === 0) return;
    const assignment = parseReportsToValue(addParentId);
    const body: Record<string, unknown> = {
      mergedSourceUserIds: toAdd.map((p) => p.mergedSourceUserId),
      parentId: assignment.parentId,
    };
    if (addSectionId) body.sectionId = addSectionId;
    const count = toAdd.length;
    const deptNote = addSectionLabel
      ? ` in “${addSectionLabel}”`
      : sections.length > 0
        ? " as an individual (no team)"
        : "";
    const targetSectionId = addSectionId;
    const reloadSectionCounts = Boolean(addSectionId);
    void run(
      () =>
        fetch("/api/admin/org-chart", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      count === 1
        ? `${toAdd[0]!.name} added under ${reportsToParentLabel}${deptNote}.`
        : `${count} members added under ${reportsToParentLabel}${deptNote}.`,
    ).then(async (ok) => {
      if (!ok) return;
      setPendingAdds([]);
      setQuery("");
      setPickerOpen(false);
      if (targetSectionId) {
        requestFocusSection(targetSectionId);
        if (reloadSectionCounts) {
          try {
            await reloadSections();
          } catch {
            /* chart reload already ran via run() */
          }
        }
      } else if (sections.length > 0) {
        setDrillStack([]);
      }
    });
  }

  // Stable identities: these are passed into the org chart diagram and appear in
  // its rfNodes memo deps — recreating them on every panel render would make
  // React Flow re-adopt all nodes and swallow the next card click.
  const reparent = useCallback(
    (id: string, parentValue: string) => {
      const node = nodes.find((n) => n.id === id);
      if (node?.parentLocked) {
        setError("This member is locked to their current manager.");
        return;
      }
      const assignment = parseReportsToValue(parentValue);
      void run(
        () =>
          fetch("/api/admin/org-chart", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id,
              parentId: assignment.parentId,
            }),
          }),
        "Manager updated.",
      );
    },
    [run, nodes, setError],
  );

  const reparentMany = useCallback(
    (ids: string[], parentValue: string) => {
      const movable = ids.filter((id) => !nodes.find((n) => n.id === id)?.parentLocked);
      if (movable.length === 0) {
        setError("All selected members are locked to their current manager.");
        return;
      }
      const assignment = parseReportsToValue(parentValue);
      const suffix =
        movable.length > 1
          ? ` (${movable.length} members)`
          : movable.length < ids.length
            ? ` (${movable.length} unlocked)`
            : "";
      void run(
        () =>
          fetch("/api/admin/org-chart", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ids: movable,
              parentId: assignment.parentId,
            }),
          }),
        `Moved under the new manager${suffix}.`,
      );
    },
    [run, nodes, setError],
  );

  const reloadSections = useCallback(async () => {
    const res = await fetch("/api/admin/org-chart-sections", { cache: "no-store" });
    if (!res.ok) throw new Error("Could not reload teams.");
    const body = (await res.json()) as OrgChartSectionRow[];
    setSections(body);
  }, [setSections]);

  const reparentSection = useCallback(
    (sectionId: string, newParentId: string | null) => {
      const section = sections.find((s) => s.id === sectionId);
      if (!section) return;
      if (section.parentId === newParentId && !section.reportsToNodeId) return;
      if (newParentId === sectionId) {
        setError("A team cannot be nested under itself.");
        return;
      }
      void (async () => {
        setBusy(true);
        setError(null);
        setMessage(null);
        try {
          const res = await fetch("/api/admin/org-chart-sections", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: sectionId, parentId: newParentId }),
          });
          const body = (await res.json().catch(() => ({}))) as OrgChartSectionRow & {
            error?: string;
          };
          if (!res.ok) throw new Error(body.error ?? "Could not move team.");
          await reloadSections();
          if (newParentId) {
            const parent = sections.find((s) => s.id === newParentId);
            setMessage(
              `Moved “${section.name}” under “${parent?.name ?? body.name ?? "team"}”.`,
            );
          } else {
            setMessage(`Made “${section.name}” a top-level team.`);
          }
        } catch (e) {
          setError(e instanceof Error ? e.message : "Could not move team.");
        } finally {
          setBusy(false);
        }
      })();
    },
    [sections, reloadSections, setBusy, setError, setMessage],
  );

  const setSectionReportsTo = useCallback(
    (sectionId: string, reportsToNodeId: string) => {
      const section = sections.find((s) => s.id === sectionId);
      if (!section) return;
      if (section.reportsToNodeId === reportsToNodeId) return;
      const person = nodes.find((n) => n.id === reportsToNodeId);
      void (async () => {
        setBusy(true);
        setError(null);
        setMessage(null);
        try {
          const res = await fetch("/api/admin/org-chart-sections", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: sectionId, reportsToNodeId }),
          });
          const body = (await res.json().catch(() => ({}))) as OrgChartSectionRow & {
            error?: string;
          };
          if (!res.ok) throw new Error(body.error ?? "Could not update reports-to.");
          await reloadSections();
          await load();
          setMessage(
            `“${section.name}” now reports to ${person?.personName ?? "selected person"}.`,
          );
        } catch (e) {
          setError(e instanceof Error ? e.message : "Could not update reports-to.");
        } finally {
          setBusy(false);
        }
      })();
    },
    [sections, nodes, reloadSections, load, setBusy, setError, setMessage],
  );

  const setParentLockedMany = useCallback(
    (ids: string[], locked: boolean) => {
      const uniqueIds = [...new Set(ids.filter(Boolean))];
      if (uniqueIds.length === 0) return;
      void (async () => {
        setBusy(true);
        setError(null);
        try {
          const res = await fetch("/api/admin/org-chart", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(
              uniqueIds.length === 1
                ? { id: uniqueIds[0], parentLocked: locked }
                : { ids: uniqueIds, parentLocked: locked },
            ),
          });
          const body = (await res.json().catch(() => ({}))) as {
            error?: string;
            parentLocked?: boolean;
          };
          if (!res.ok) {
            setError(body.error ?? "Could not update lock.");
            return;
          }
          const nextLocked = body.parentLocked ?? locked;
          const idSet = new Set(uniqueIds);
          setNodes(
            nodes.map((n) =>
              idSet.has(n.id) ? { ...n, parentLocked: nextLocked } : n,
            ),
          );
          setMessage(
            uniqueIds.length === 1
              ? nextLocked
                ? "Member locked to their current manager."
                : "Member unlocked — reports-to can be changed."
              : nextLocked
                ? `Locked ${uniqueIds.length} members to their current managers.`
                : `Unlocked ${uniqueIds.length} members.`,
          );
        } catch (e) {
          setError(e instanceof Error ? e.message : "Could not update lock.");
        } finally {
          setBusy(false);
        }
      })();
    },
    [nodes, setBusy, setError, setMessage, setNodes],
  );

  const toggleParentLock = useCallback(
    (id: string, locked: boolean) => {
      const ids =
        chartSelectedIds.length > 1 && chartSelectedIds.includes(id)
          ? chartSelectedIds
          : [id];
      setParentLockedMany(ids, locked);
    },
    [chartSelectedIds, setParentLockedMany],
  );

  const bulkLockedCount = useMemo(
    () =>
      chartSelectedIds.filter((id) => nodes.find((n) => n.id === id)?.parentLocked).length,
    [chartSelectedIds, nodes],
  );

  function applyBulkReportsTo() {
    if (bulkMovableIds.length === 0) {
      setError("All selected members are locked to their current manager.");
      return;
    }
    reparentMany(bulkMovableIds, bulkReportsTo);
  }

  function applyBulkLock(locked: boolean) {
    if (chartSelectedIds.length === 0) return;
    setParentLockedMany(chartSelectedIds, locked);
  }

  const move = useCallback(
    (id: string, moveUp: boolean) => {
      void run(
        () =>
          fetch("/api/admin/org-chart", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, moveUp, moveDown: !moveUp }),
          }),
        "Order updated.",
      );
    },
    [run],
  );

  /** When several selected nodes nest under each other, only delete the
   *  outermost ones — cascade removal already clears their selected children. */
  function topmostSelectedIds(ids: string[]) {
    const idSet = new Set(ids);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    return ids.filter((id) => {
      let cur = byId.get(id);
      while (cur?.parentId) {
        if (idSet.has(cur.parentId)) return false;
        cur = byId.get(cur.parentId);
      }
      return true;
    });
  }

  const clearChartSelection = useCallback(() => {
    setChartSelectedIds([]);
    setSelectedPerson(null);
    setQuery("");
    setPickerOpen(false);
  }, []);

  const remove = useCallback(
    (id: string, reports: number) => {
      const name = nodes.find((n) => n.id === id)?.personName ?? "this member";
      const suffix =
        reports > 0
          ? ` This also removes ${reports} direct report${reports === 1 ? "" : "s"}.`
          : "";
      if (!window.confirm(`Remove ${name} from the chart?${suffix}`)) return;
      void run(
        () => fetch(`/api/admin/org-chart?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
        "Member removed from the chart.",
      ).then((ok) => {
        if (ok === false) return;
        clearChartSelection();
      });
    },
    [nodes, run, clearChartSelection],
  );

  const removeMany = useCallback(
    (ids: string[]) => {
      const targets = topmostSelectedIds(ids);
      if (targets.length === 0) return;
      const names = targets
        .map((id) => nodes.find((n) => n.id === id)?.personName ?? "member")
        .slice(0, 5);
      const extra = targets.length > names.length ? ` (+${targets.length - names.length} more)` : "";
      const cascadeNote =
        " Removing a member also removes their direct reports from the chart.";
      if (
        !window.confirm(
          targets.length === 1
            ? `Remove ${names[0]} from the chart?${cascadeNote}`
            : `Remove ${targets.length} members (${names.join(", ")}${extra}) from the chart?${cascadeNote}`,
        )
      ) {
        return;
      }
      void run(async () => {
        let last: Response | null = null;
        for (const id of targets) {
          last = await fetch(`/api/admin/org-chart?id=${encodeURIComponent(id)}`, {
            method: "DELETE",
          });
          if (!last.ok) return last;
        }
        return last!;
      }, targets.length === 1 ? "Member removed from the chart." : `${targets.length} members removed from the chart.`).then(
        (ok) => {
          if (ok === false) return;
          clearChartSelection();
        },
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- topmostSelectedIds uses nodes
    [nodes, run, clearChartSelection],
  );

  function removeSelectedMember() {
    const ids =
      chartSelectedIds.length > 0
        ? chartSelectedIds
        : selectedOnChart
          ? [selectedOnChart.id]
          : [];
    if (ids.length === 0) return;
    if (ids.length > 1) {
      removeMany(ids);
      return;
    }
    const id = ids[0]!;
    const reports = nodes.filter((n) => n.parentId === id).length;
    remove(id, reports);
  }

  const handleChartSelectionChange = useCallback((ids: string[]) => {
    setChartSelectedIds(ids);
  }, []);

  /** Mirror the diagram's multi-select up to the host so its Sectioning panel
   *  can offer "Add N selected" against the same boxes. */
  useEffect(() => {
    onChartSelectionChange?.(chartSelectedIds);
  }, [chartSelectedIds, onChartSelectionChange]);

  /** Live copy of selectedOnChart so handleCardSelect stays identity-stable
   *  (recreating it on every selection would re-trigger the diagram's rfNodes
   *  memo and swallow the next card click) while still reading fresh state. */
  const selectedOnChartRef = useRef(selectedOnChart);
  selectedOnChartRef.current = selectedOnChart;

  /** A card clicked on the chart selects that member in the panel, so Remove
   *  member can act on it directly. */
  const handleCardSelect = useCallback(
    (node: OrgChartNode | null) => {
      if (!node) {
        // Shift-toggle unselected a card: clear only if it was the panel's pick.
        if (selectedOnChartRef.current) setSelectedPerson(null);
        return;
      }
      const row =
        roster.find((p) => p.mergedSourceUserId === node.mergedSourceUserId) ??
        ({
          mergedSourceUserId: node.mergedSourceUserId,
          agentId: null,
          name: node.personName,
          email: "",
          username: null,
          teamId: "",
          teamName: node.companyName ?? "",
          companyIds: [],
          companyNames: node.companyName ? [node.companyName] : [],
          portalAccountId: null,
          staffRole: node.personRole ?? "",
          accountStatus: "ACTIVE",
          staffAssignmentColor: null,
          kpiOverallPercent: null,
          kpiAveragePercent: null,
        } satisfies PersonnelRosterRow);
      setSelectedPerson(row);
      // Only fill an empty selection (e.g. drag swallowed click). Never replace
      // an existing multi-select from Shift-click.
      setChartSelectedIds((prev) => (prev.length === 0 ? [node.id] : prev));
      setPickerOpen(false);
    },
    [roster],
  );

  const handleSectionMemberSelect = useCallback(
    (node: OrgChartNodeRow) => {
      const row =
        roster.find((p) => p.mergedSourceUserId === node.mergedSourceUserId) ?? null;
      setSelectedPerson(row);
      setPickerOpen(false);
    },
    [roster],
  );

  const handleSectionMembersSelect = useCallback(
    (ids: string[], focusNode?: OrgChartNodeRow | null) => {
      setChartSelectedIds(ids);
      if (focusNode) {
        const row =
          roster.find((p) => p.mergedSourceUserId === focusNode.mergedSourceUserId) ?? null;
        setSelectedPerson(row);
      } else if (ids.length === 0) {
        setSelectedPerson(null);
      } else if (ids.length === 1) {
        const node = nodes.find((n) => n.id === ids[0]);
        if (node) {
          const row =
            roster.find((p) => p.mergedSourceUserId === node.mergedSourceUserId) ?? null;
          setSelectedPerson(row);
        }
      }
      setPickerOpen(false);
    },
    [roster, nodes],
  );

  const visibleChart = useMemo(() => {
    if (!presentation) return { sections, nodes };
    const q = chartQuery.trim().toLowerCase();
    if (!q) return { sections, nodes };
    const byId = new Map(sections.map((section) => [section.id, section]));
    const teamHits = new Set(
      sections.filter((section) => section.name.toLowerCase().includes(q)).map((section) => section.id),
    );
    const personHits = nodes.filter((node) => {
      const role = (node.personRole ?? "").toLowerCase();
      return node.personName.toLowerCase().includes(q) || role.includes(q);
    });
    const sectionIds = new Set(teamHits);
    for (const node of personHits) {
      if (node.sectionId) sectionIds.add(node.sectionId);
      for (const membership of node.sectionMemberships ?? []) sectionIds.add(membership.sectionId);
    }
    const withAncestors = new Set(sectionIds);
    for (const id of sectionIds) {
      let parentId = byId.get(id)?.parentId ?? null;
      while (parentId && byId.has(parentId) && !withAncestors.has(parentId)) {
        withAncestors.add(parentId);
        parentId = byId.get(parentId)?.parentId ?? null;
      }
    }
    const headIds = new Set(
      sections
        .filter((section) => withAncestors.has(section.id) && section.headNodeId)
        .map((section) => section.headNodeId as string),
    );
    return {
      sections: sections.filter((section) => withAncestors.has(section.id)),
      nodes: nodes.filter((node) => {
        if (personHits.some((hit) => hit.id === node.id) || headIds.has(node.id)) return true;
        if (node.sectionId && teamHits.has(node.sectionId)) return true;
        return (node.sectionMemberships ?? []).some((membership) => teamHits.has(membership.sectionId));
      }),
    };
  }, [presentation, chartQuery, sections, nodes]);

  const visibleLabels = useMemo(() => {
    if (!presentation) return [];
    const query = chartQuery.trim().toLowerCase();
    return labels.filter((label) => {
      if (!query) return true;
      return (
        label.title.toLowerCase().includes(query) ||
        (label.body ?? "").toLowerCase().includes(query)
      );
    });
  }, [presentation, labels, chartQuery]);

  const unassignedPeople = useMemo(() => {
    if (!presentation) return [];
    const companyIds = new Set(companyOptions.map((company) => company.id));
    const teamIds = new Set(
      sections
        .filter((section) => section.companyTeamId && companyIds.has(section.companyTeamId))
        .map((section) => section.id),
    );
    const assigned = new Set<string>();
    for (const node of nodes) {
      const onTeam =
        Boolean(node.sectionId && teamIds.has(node.sectionId)) ||
        (node.sectionMemberships ?? []).some((membership) => teamIds.has(membership.sectionId));
      if (onTeam && node.mergedSourceUserId) assigned.add(node.mergedSourceUserId);
    }
    const query = chartQuery.trim().toLowerCase();
    const rows: Array<{ id: string; name: string; meta: string; person: PersonnelRosterRow }> = [];
    const seen = new Set<string>();
    const inCompany = (person: PersonnelRosterRow) =>
      companyOptions.length === 0 ||
      companyOptions.some(
        (company) => person.companyIds.includes(company.id) || person.teamId === company.id,
      );
    for (const person of roster) {
      if (!inCompany(person) || assigned.has(person.mergedSourceUserId)) continue;
      const haystack = `${person.name} ${person.email} ${person.staffRole}`.toLowerCase();
      if (query && !haystack.includes(query)) continue;
      seen.add(person.mergedSourceUserId);
      rows.push({
        id: person.mergedSourceUserId,
        name: person.name,
        meta: [person.staffRole, "No team"].filter(Boolean).join(" · "),
        person,
      });
    }
    for (const node of nodes) {
      const mergedId = node.mergedSourceUserId?.trim();
      if (!mergedId || assigned.has(mergedId) || seen.has(mergedId)) continue;
      const haystack = `${node.personName} ${node.personRole ?? ""}`.toLowerCase();
      if (query && !haystack.includes(query)) continue;
      rows.push({
        id: mergedId,
        name: node.personName,
        meta: node.personRole?.trim() || "No team",
        person: {
          mergedSourceUserId: mergedId,
          agentId: null,
          name: node.personName,
          email: "",
          username: null,
          teamId: "",
          teamName: "",
          companyIds: [],
          companyNames: node.companyName ? [node.companyName] : [],
          portalAccountId: null,
          staffRole: node.personRole ?? "",
          accountStatus: "ACTIVE",
          staffAssignmentColor: null,
          kpiOverallPercent: null,
          kpiAveragePercent: null,
        } satisfies PersonnelRosterRow,
      });
    }
    rows.sort((a, b) => a.name.localeCompare(b.name));
    return rows;
  }, [presentation, sections, nodes, roster, companyOptions, chartQuery]);

  const selectedKpi = selectedPerson
    ? kpiByMergedId[selectedPerson.mergedSourceUserId] ?? null
    : null;

  return (
    <section className="space-y-6">
      <p className="rounded-xl border border-sky-200/80 bg-sky-50/70 px-4 py-2.5 text-xs font-medium text-sky-900 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-100">
        Organization structure only. Approvers for requests and work plans are set on each document.
      </p>
      {!onMessage && internalMessage ? (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-100">
          {internalMessage}
        </p>
      ) : null}
      {!onError && internalError ? (
        <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-100">
          {internalError}
        </p>
      ) : null}

      {!presentation ? (
      <div className="rounded-2xl border border-zinc-200/80 bg-white/95 p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <GitBranch className="h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" />
              <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Add or remove member
              </h2>
            </div>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
              Search the roster and click several people to queue them. Leave Department as{" "}
              <span className="font-medium">None (chart only)</span> to add them as individuals on
              the org chart, or choose a department — Reports to fills with that department&apos;s
              lead when available. You can still change Reports to before adding.
            </p>
          </div>
        </div>

        <div className="mt-5 space-y-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,0.9fr)] sm:items-end">
            <div ref={pickerRef} className="relative min-w-0">
              <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-zinc-600 dark:text-zinc-400">
                Person
              </label>
              <div className="flex h-10 items-center gap-2 rounded-xl border border-zinc-300 bg-zinc-50 px-3 transition focus-within:border-orange-500/60 dark:border-zinc-700 dark:bg-zinc-950">
                <Search className="h-4 w-4 shrink-0 text-zinc-400" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPickerOpen(true);
                  }}
                  onFocus={() => setPickerOpen(true)}
                  placeholder={
                    addSectionId
                      ? "Search roster — queue people for this team…"
                      : "Search and click several people…"
                  }
                  className="h-full w-full min-w-0 bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-500 dark:text-zinc-100"
                  autoComplete="off"
                />
                {query ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setQuery("");
                      setPickerOpen(true);
                    }}
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
              {pickerOpen ? (
                <div className="absolute z-20 mt-1.5 w-full overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
                  <p className="border-b border-zinc-100 px-3 py-2 text-[11px] font-medium text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                    {pickerPeople.length} {pickerPeople.length === 1 ? "person" : "people"}
                    {query.trim() ? " found" : " on the roster"}
                    {pendingAdds.length > 0
                      ? ` · ${pendingAdds.length} queued to add`
                      : addSectionId
                        ? " · click to queue into the team"
                        : " · click to queue several under one manager"}
                  </p>
                  {pickerPeople.length === 0 ? (
                    <p className="px-4 py-3 text-xs text-zinc-500">
                      {query.trim()
                        ? "No matches."
                        : "Everyone in the roster is already on the chart."}
                    </p>
                  ) : (
                    <ul className="max-h-60 divide-y divide-zinc-100 overflow-y-auto dark:divide-zinc-800">
                      {pickerPeople.map((p) => {
                        const onChart = assignedPersonIds.has(p.mergedSourceUserId);
                        const queued = pendingAddIds.has(p.mergedSourceUserId);
                        const inDept = memberRosterIdsInAddSection.has(p.mergedSourceUserId);
                        return (
                          <li key={p.mergedSourceUserId}>
                            <button
                              type="button"
                              onClick={() => togglePendingAdd(p)}
                              disabled={Boolean(addSectionId && inDept)}
                              className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-orange-50 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-zinc-800/60 ${
                                queued ? "bg-orange-50 dark:bg-orange-950/30" : ""
                              }`}
                            >
                              <span
                                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white ${avatarColor(p.mergedSourceUserId)}`}
                              >
                                {queued ? <Check className="h-4 w-4" /> : initials(p.name)}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                                  {p.name}
                                </span>
                                <span className="block truncate text-xs text-zinc-500">
                                  {[p.teamName, p.staffRole].filter(Boolean).join(" · ")}
                                </span>
                              </span>
                              {inDept && addSectionId ? (
                                <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-800 dark:bg-sky-950/50 dark:text-sky-200">
                                  In dept
                                </span>
                              ) : onChart ? (
                                <span className="shrink-0 rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                                  On chart
                                </span>
                              ) : queued ? (
                                <span className="shrink-0 rounded-full bg-orange-200/80 px-2 py-0.5 text-[10px] font-semibold text-orange-800 dark:bg-orange-900/50 dark:text-orange-200">
                                  Queued
                                </span>
                              ) : null}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>

            <label className="min-w-0">
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-zinc-600 dark:text-zinc-400">
                Team
              </span>
              <select
                value={addSectionId}
                onChange={(e) => applyAddSectionId(e.target.value)}
                className="h-10 w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 text-sm font-medium text-zinc-900 outline-none transition focus:border-orange-500/60 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              >
                {allowChartOnly ? (
                  <option value="">— None (chart only) —</option>
                ) : (
                  <option value="" disabled>
                    Choose a team…
                  </option>
                )}
                {departmentOptions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
              {!addSectionId && sections.length > 0 ? (
                <p className="mt-1 text-[10px] text-zinc-500 dark:text-zinc-400">
                  Chart only — appears as an individual person card on the org chart (no
                  department).
                </p>
              ) : null}
              {addSectionId && !addParentId ? (
                <p className="mt-1 text-[10px] text-amber-700 dark:text-amber-300">
                  No lead or reports-to on this team — Reports to stays top level until you
                  pick someone.
                </p>
              ) : null}
            </label>

            <label className="min-w-0">
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-zinc-600 dark:text-zinc-400">
                Reports to
              </span>
              <select
                value={addParentId}
                onChange={(e) => setAddParentId(e.target.value)}
                className="h-10 w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 text-sm font-medium text-zinc-900 outline-none transition focus:border-orange-500/60 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              >
                <option value="">— Top level ({formatOrgChartLevelLabel(1)}) —</option>
                {reportsToOptionsByLayer.map(([level, people]) => (
                  <optgroup key={`add-level-${level}`} label={formatOrgChartLevelLabel(level)}>
                    {people.map((n) => (
                      <option key={n.id} value={n.id}>
                        {orgChartOptionLabel(n, outlineById.get(n.id) ?? level, outlineById)}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
          </div>

          {pendingAdds.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                Adding under {reportsToParentLabel}
                {addSectionLabel ? ` · ${addSectionLabel}` : ""}:
              </span>
              {pendingAdds.map((p) => (
                <button
                  key={`queued-${p.mergedSourceUserId}`}
                  type="button"
                  onClick={() => togglePendingAdd(p)}
                  className="inline-flex items-center gap-1 rounded-full border border-orange-300 bg-orange-50 px-2 py-0.5 text-[11px] font-medium text-orange-900 hover:bg-orange-100 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-100 dark:hover:bg-orange-950/70"
                  title="Remove from queue"
                >
                  {p.name}
                  <X className="h-3 w-3" aria-hidden />
                </button>
              ))}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
            <Button
              className="h-10 min-w-[9.5rem] flex-1 rounded-xl px-4 sm:flex-none"
              disabled={busy || pendingAdds.length === 0}
              onClick={addMembers}
            >
              {pendingAdds.length > 1 ? (
                <Users className="mr-2 h-4 w-4" />
              ) : (
                <UserRound className="mr-2 h-4 w-4" />
              )}
              {pendingAdds.length === 0
                ? "Add members"
                : pendingAdds.length === 1
                  ? `Add ${pendingAdds[0]!.name.trim().split(/\s+/)[0] || "member"}`
                  : `Add ${pendingAdds.length} members`}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-10 min-w-[9.5rem] flex-1 rounded-xl border-rose-300 px-4 text-rose-700 hover:border-rose-400 hover:bg-rose-50 hover:text-rose-700 sm:flex-none dark:border-rose-800 dark:text-rose-300 dark:hover:border-rose-700 dark:hover:bg-rose-950/40 dark:hover:text-rose-200"
              disabled={
                busy ||
                (chartSelectedIds.length === 0 && !selectedOnChart)
              }
              onClick={removeSelectedMember}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              {chartSelectedIds.length > 1
                ? `Remove ${chartSelectedIds.length}`
                : "Remove member"}
            </Button>
          </div>

          {chartSelectedIds.length >= 2 ? (
            <div className="rounded-xl border border-orange-300 bg-orange-50 px-3 py-2.5 dark:border-orange-800 dark:bg-orange-950/40">
              <p className="mb-2 text-[11px] font-semibold text-orange-900 dark:text-orange-100">
                Bulk move — {chartSelectedIds.length} chart boxes selected
              </p>
              <OrgChartBulkReportsBar
                selectedCount={chartSelectedIds.length}
                movableCount={bulkMovableIds.length}
                value={bulkReportsTo}
                onChange={setBulkReportsTo}
                onApply={applyBulkReportsTo}
                busy={busy}
                options={bulkReportsToOptions as BulkReportsToOptions}
                lockedSelectedCount={bulkLockedCount}
                onLockSelected={() => applyBulkLock(true)}
                onUnlockSelected={() => applyBulkLock(false)}
              />
            </div>
          ) : null}

          <div
            className={`flex min-h-[42px] flex-wrap items-center gap-2 rounded-xl border px-3.5 py-2 text-xs ${
              pendingAdds.length > 0 || chartSelectedIds.length > 1 || selectedPerson
                ? "border-orange-200 bg-orange-50 font-medium text-orange-900 dark:border-orange-900/50 dark:bg-orange-950/30 dark:text-orange-100"
                : "border-dashed border-zinc-200 bg-zinc-50/70 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/40 dark:text-zinc-400"
            }`}
          >
            {pendingAdds.length > 0 ? (
              <>
                <Users className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {pendingAdds.length} {pendingAdds.length === 1 ? "person" : "people"} queued
                  under {reportsToParentLabel}
                  <span className="font-normal opacity-80">
                    {" "}
                    · click more names to add them to the same manager
                  </span>
                </span>
              </>
            ) : chartSelectedIds.length > 1 ? (
              <>
                <Users className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {chartSelectedIds.length} boxes selected
                  <span className="font-normal opacity-80">
                    {" "}
                    · use Bulk move / Lock above · Shift-click on chart to adjust selection
                  </span>
                </span>
              </>
            ) : selectedPerson ? (
              <>
                <UserRound className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 truncate">
                  Selected: {selectedPerson.name}
                  <span className="font-normal opacity-80"> · {selectedPerson.teamName}</span>
                </span>
                {selectedOnChart ? (
                  <span className="rounded-full bg-orange-200/70 px-2 py-0.5 text-[10px] font-semibold text-orange-800 dark:bg-orange-900/40 dark:text-orange-200">
                    On chart
                  </span>
                ) : (
                  <span className="rounded-full bg-emerald-200/70 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
                    Ready to add
                  </span>
                )}
              </>
            ) : (
              <>
                <Search className="h-3.5 w-3.5 shrink-0 opacity-70" />
                <span>
                  Search and click several people, then choose who they report to.
                </span>
              </>
            )}
          </div>
        </div>
      </div>
      ) : null}

      {presentation ? (
      <div className="rounded-2xl border border-zinc-200/80 bg-white/95 p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Users className="h-4 w-4 text-orange-600 dark:text-orange-400" />
              <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Organizational chart
              </h2>
              <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                {visibleChart.nodes.length} {visibleChart.nodes.length === 1 ? "member" : "members"}
              </span>
            </div>
            <p className="mt-1 max-w-xl text-xs leading-relaxed text-zinc-500">
              Company, teams, and people. Click a person to see their role. This view does not
              edit structure.
            </p>
          </div>
          <label className="flex h-10 min-w-[16rem] items-center gap-2 rounded-xl border border-zinc-300 bg-zinc-50 px-3 text-sm dark:border-zinc-700 dark:bg-zinc-950">
            <Search className="h-4 w-4 shrink-0 text-zinc-400" />
            <input
              type="search"
              value={chartQuery}
              onChange={(e) => setChartQuery(e.target.value)}
              placeholder="Search people, teams, or labels…"
              aria-label="Search people, teams, or labels"
              className="h-full w-full bg-transparent text-zinc-900 outline-none placeholder:text-zinc-500 dark:text-zinc-100"
            />
          </label>
        </div>
        {selectedPerson ? (
          <div className="mt-3 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-950/50">
            <p className="font-semibold text-zinc-900 dark:text-zinc-100">{selectedPerson.name}</p>
            <p className="text-xs text-zinc-500">
              {[selectedPerson.staffRole, selectedPerson.teamName].filter(Boolean).join(" · ") ||
                "No role on file"}
            </p>
            {selectedKpi ? (
              <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-300">
                Overall KPI {selectedKpi.rangeLabel}:{" "}
                {selectedKpi.overallPercent == null ? "—" : `${selectedKpi.overallPercent}%`}
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="relative mt-4 min-h-40">
          {visibleChart.nodes.length === 0 && visibleChart.sections.length === 0 ? (
            <p className="rounded-xl border border-dashed border-zinc-300 px-4 py-10 text-center text-sm text-zinc-500 dark:border-zinc-700">
              {chartQuery.trim()
                ? "No people or teams match that search."
                : "No teams in this company."}
            </p>
          ) : (
            <OrgChartDiagram
              nodes={visibleChart.nodes}
              sections={visibleChart.sections}
              busy={chartLocked}
              readOnly
              onReparent={reparent}
              onReparentMany={reparentMany}
              onMove={move}
              onRemove={remove}
              onToggleParentLock={toggleParentLock}
              onSelectNode={handleCardSelect}
              onSelectionChange={handleChartSelectionChange}
              highlightId={selectedOnChart?.id ?? null}
              sectionNameById={sectionNameById}
              focusSectionRequest={focusSectionRequest}
              onCurrentSectionChange={handleDiagramSectionChange}
              drillStack={drillStack}
              onDrillStackChange={setDrillStack}
            />
          )}
          {visibleLabels.map((label) => (
            <article
              key={label.id}
              className="pointer-events-none absolute z-20 w-44 rounded-xl border border-dashed border-amber-400/80 bg-amber-50/95 px-3 py-2 shadow-sm dark:border-amber-700/70 dark:bg-amber-950/85"
              style={{
                left: `${clampLabelPercent(label.posX)}%`,
                top: `${clampLabelPercent(label.posY)}%`,
              }}
            >
              <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                Label
              </p>
              <p className="text-sm font-semibold text-zinc-900 dark:text-amber-50">{label.title}</p>
              {label.body ? (
                <p className="mt-0.5 text-xs leading-snug text-zinc-600 dark:text-amber-100/80">{label.body}</p>
              ) : null}
            </article>
          ))}
        </div>
        <section className="mt-4 rounded-xl border border-zinc-200 bg-zinc-50/80 p-3 dark:border-zinc-800 dark:bg-zinc-950/40">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Unassigned
            <span className="ml-2 rounded-full bg-zinc-200 px-2 py-0.5 text-[11px] font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              {unassignedPeople.length}
            </span>
          </h3>
          <p className="mt-1 text-xs text-zinc-500">
            People in this company with no team. They stay on the chart and in the company.
          </p>
          {unassignedPeople.length === 0 ? (
            <p className="mt-2 text-xs text-zinc-500">Everyone in this company is on a team.</p>
          ) : (
            <ul className="mt-2 grid gap-1 sm:grid-cols-2">
              {unassignedPeople.length > 80 ? (
                <li className="sm:col-span-2 text-[11px] text-zinc-500">
                  Showing 80 of {unassignedPeople.length}. Search to narrow the list.
                </li>
              ) : null}
              {unassignedPeople.slice(0, 80).map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedPerson(row.person)}
                    className="flex w-full flex-col rounded-lg px-2 py-1.5 text-left hover:bg-white dark:hover:bg-zinc-900"
                  >
                    <span className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      {row.name}
                    </span>
                    <span className="truncate text-[11px] text-zinc-500">{row.meta}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      ) : (
      <OrgChartSectionsPanel
        sections={sections}
        nodes={nodes}
        companyOptions={companyOptions}
        busy={chartLocked}
        chartSelectedIds={chartSelectedIds}
        onSectionsChange={setSections}
        onNodesChange={setNodes}
        onSelectMember={handleSectionMemberSelect}
        onSelectMembers={handleSectionMembersSelect}
        onRemoveSelected={(ids) => {
          if (ids.length > 1) removeMany(ids);
          else if (ids.length === 1) {
            const id = ids[0]!;
            remove(id, nodes.filter((n) => n.parentId === id).length);
          }
        }}
        onMessage={setMessage}
        onError={setError}
        setBusy={setBusy}
        readOnly={false}
        canEditAssignmentColor={canEditAssignmentColor}
        staffAssignmentColorByMergedId={staffAssignmentColorByMergedId}
        onStaffAssignmentColorChange={updateStaffAssignmentColor}
        portalRoleByMergedId={portalRoleByMergedId}
      />
      )}
    </section>
  );
}
