"use client";

import type {
  ProjectActivityDto,
  ProjectDto,
  ProjectItemDto,
} from "@/modules/projects/project-service";
import {
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  type ProjectStatusValue,
} from "@/modules/projects/project-status";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { useWorkCreateDeepLink } from "@/lib/work-create-deep-link";
import { WORK_ACTION_ICON_CLASS, WorkTabActions } from "@/components/WorkTabActions";
import {
  AgentAssigneeSearch,
  type AssigneeSearchAgent,
} from "@/components/agent-assignee-search";
import { ProjectItemAssignees } from "@/components/projects/ProjectItemAssignees";
import { ProjectItemAttachments } from "@/components/projects/ProjectItemAttachments";
import { ProjectItemChecklist } from "@/components/projects/ProjectItemChecklist";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, CalendarDays, FolderPlus, LayoutList, Plus, Trash2, X } from "lucide-react";

type CompanyOption = { id: string; name: string };
type BoardPayload = { projects: ProjectDto[]; companies: CompanyOption[]; canCreate: boolean };

const LANE_STYLES: Record<ProjectStatusValue, string> = {
  PENDING: "border-zinc-200 dark:border-zinc-800",
  ON_GOING: "border-sky-200 dark:border-sky-900",
  FINALIZING: "border-amber-200 dark:border-amber-900",
  DONE: "border-emerald-200 dark:border-emerald-900",
};

const STATUS_BADGE: Record<ProjectStatusValue, string> = {
  PENDING: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  ON_GOING: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  FINALIZING: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  DONE: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
};

function todayYmd(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function isOverdue(dueDate: string | null, status: ProjectStatusValue): boolean {
  return Boolean(dueDate && status !== "DONE" && dueDate < todayYmd());
}

function progressOf(project: ProjectDto): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const phase of project.phases) {
    for (const item of phase.items) {
      total += 1;
      if (item.status === "DONE") done += 1;
    }
  }
  return { done, total };
}

function sortProjects(rows: ProjectDto[]): ProjectDto[] {
  const order = new Map(PROJECT_STATUSES.map((status, index) => [status, index]));
  return [...rows].sort((a, b) => {
    const byStatus = (order.get(a.status) ?? 0) - (order.get(b.status) ?? 0);
    if (byStatus !== 0) return byStatus;
    if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
    if (a.dueDate && !b.dueDate) return -1;
    if (!a.dueDate && b.dueDate) return 1;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

function InlineText({
  value,
  onSave,
  className,
}: {
  value: string;
  onSave: (next: string) => void;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const cancelled = useRef(false);

  if (!editing) {
    return (
      <button
        type="button"
        title="Click to rename"
        onClick={() => {
          setDraft(value);
          cancelled.current = false;
          setEditing(true);
        }}
        className={cn(
          "min-w-0 truncate text-left font-medium text-zinc-800 hover:text-orange-700 dark:text-zinc-200 dark:hover:text-orange-300",
          className,
        )}
      >
        {value}
      </button>
    );
  }

  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false;
      setEditing(false);
      return;
    }
    const next = draft.trim();
    setEditing(false);
    if (next && next !== value) onSave(next);
  };

  return (
    <input
      autoFocus
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          cancelled.current = true;
          event.currentTarget.blur();
        }
      }}
      className="min-w-0 flex-1 rounded border border-orange-300 bg-white px-1.5 py-0.5 text-sm font-medium text-zinc-900 outline-none dark:border-orange-700 dark:bg-zinc-900 dark:text-zinc-100"
    />
  );
}

function ProjectCard({ project, onOpen }: { project: ProjectDto; onOpen: () => void }) {
  const { done, total } = progressOf(project);
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  const overdue = isOverdue(project.dueDate, project.status);

  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full rounded-lg border border-zinc-200 bg-white p-3 text-left shadow-sm transition-colors hover:border-orange-300 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-orange-800"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 flex-1 text-sm font-semibold leading-snug text-zinc-900 dark:text-zinc-100">
          {project.title}
        </p>
        {overdue ? (
          <span className="shrink-0 rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-700 dark:bg-rose-950 dark:text-rose-300">
            Late
          </span>
        ) : null}
      </div>
      <p className="mt-1 truncate text-[11px] text-zinc-500 dark:text-zinc-400">
        {[project.companyName, project.leadAgentName].filter(Boolean).join(" · ") || "Unassigned"}
      </p>
      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
        <span className={cn("inline-flex items-center gap-1", overdue && "font-semibold text-rose-600 dark:text-rose-400")}>
          <CalendarDays className="h-3.5 w-3.5" aria-hidden />
          {project.dueDate ?? "No target date"}
        </span>
        <span>
          {project.phases.length} phase{project.phases.length === 1 ? "" : "s"}
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded bg-zinc-100 dark:bg-zinc-800">
        <div className="h-full rounded bg-orange-500" style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
        {done}/{total} items done
      </p>
    </button>
  );
}

function NewProjectModal({
  companies,
  onClose,
  onCreated,
}: {
  companies: CompanyOption[];
  onClose: () => void;
  onCreated: (project: ProjectDto) => void;
}) {
  const [title, setTitle] = useState("");
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? "");
  const [dueDate, setDueDate] = useState("");
  const [firstPhaseName, setFirstPhaseName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: title.trim(),
        scopedCompanyTeamId: companyId || undefined,
        dueDate: dueDate || null,
        firstPhaseName: firstPhaseName.trim() || undefined,
      }),
    });
    const json = (await res.json().catch(() => null)) as
      | { project?: ProjectDto; error?: string }
      | null;
    setBusy(false);
    if (!res.ok || !json?.project) {
      setError(json?.error ?? "Could not create the project");
      return;
    }
    onCreated(json.project);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:items-center"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-label="Add project"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-4 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Add Project</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="mt-3 space-y-3">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-zinc-700 dark:text-zinc-300">Title</span>
            <input
              autoFocus
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={200}
              placeholder="Project title"
              className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-orange-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-zinc-700 dark:text-zinc-300">Company</span>
            <select
              value={companyId}
              onChange={(event) => setCompanyId(event.target.value)}
              className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-orange-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            >
              {companies.length === 0 ? <option value="">No companies available</option> : null}
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name}
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-zinc-700 dark:text-zinc-300">Target date</span>
              <input
                type="date"
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-orange-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-zinc-700 dark:text-zinc-300">First phase</span>
              <input
                value={firstPhaseName}
                onChange={(event) => setFirstPhaseName(event.target.value)}
                maxLength={120}
                placeholder="Phase 1"
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-orange-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </label>
          </div>

          {error ? <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p> : null}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void submit()} disabled={busy || !title.trim()}>
              {busy ? "Creating…" : "Create Project"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function formatStamp(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString();
}

function ItemRow({
  projectId,
  item,
  agents,
  onPatch,
  onReplaceProject,
  canMultiAssign = false,
}: {
  projectId: string;
  item: ProjectItemDto;
  agents: AssigneeSearchAgent[];
  onPatch: (body: Record<string, unknown>) => Promise<boolean>;
  onReplaceProject: (project: ProjectDto) => void;
  canMultiAssign?: boolean;
}) {
  const canStart = !item.startedAt && !item.endedAt;
  const canMarkDone = !item.endedAt && item.status !== "DONE";
  const startedLabel = formatStamp(item.startedAt);
  const endedLabel = formatStamp(item.endedAt);
  const statusOptions =
    item.status === "DONE"
      ? PROJECT_STATUSES
      : PROJECT_STATUSES.filter((status) => status !== "DONE");

  function markItemDone() {
    if (item.startedAt && !item.endedAt) {
      void onPatch({ action: "endItem", itemId: item.id });
      return;
    }
    void onPatch({ action: "setItemStatus", itemId: item.id, status: "DONE" });
  }

  return (
    <div className="rounded-lg border border-zinc-200 bg-white px-2 py-1.5 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={item.status}
          disabled={item.status === "DONE" || Boolean(item.endedAt)}
          onChange={(event) =>
            void onPatch({ action: "setItemStatus", itemId: item.id, status: event.target.value })
          }
          className={cn(
            "shrink-0 rounded-full border-0 px-2 py-0.5 text-[11px] font-semibold outline-none",
            STATUS_BADGE[item.status],
          )}
          aria-label="Item status"
        >
          {statusOptions.map((status) => (
            <option key={status} value={status}>
              {PROJECT_STATUS_LABELS[status]}
            </option>
          ))}
        </select>
        <InlineText
          value={item.title}
          onSave={(next) => void onPatch({ action: "renameItem", itemId: item.id, title: next })}
          className="min-w-[8rem] flex-1 text-sm"
        />
        <div className="min-w-[12rem] flex-1 basis-[12rem]">
          <ProjectItemAssignees
            assignees={item.assignees ?? []}
            agents={agents}
            multi={canMultiAssign}
            emptyHint={agents.length === 0 ? "No assignees in company roster" : null}
            onChange={(assigneeIds) => {
              if (canMultiAssign) {
                void onPatch({
                  action: "setItemAssignees",
                  itemId: item.id,
                  assignedAgentIds: assigneeIds,
                });
                return;
              }
              void onPatch({
                action: "setItemAssignee",
                itemId: item.id,
                assignedAgentId: assigneeIds[0] ?? null,
              });
            }}
          />
        </div>
        <input
          type="date"
          value={item.dueDate ?? ""}
          onChange={(event) =>
            void onPatch({
              action: "setItemDueDate",
              itemId: item.id,
              dueDate: event.target.value || null,
            })
          }
          className="shrink-0 rounded border border-zinc-300 bg-white px-1.5 py-0.5 text-[11px] text-zinc-700 outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300"
          aria-label="Item due date"
        />
        <button
          type="button"
          aria-label="Remove item"
          onClick={() => void onPatch({ action: "removeItem", itemId: item.id })}
          className="shrink-0 rounded p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!canStart}
          onClick={() => void onPatch({ action: "startItem", itemId: item.id })}
          className={cn(
            "rounded-lg px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide",
            canStart
              ? "bg-emerald-600 text-white hover:bg-emerald-500"
              : "cursor-not-allowed bg-zinc-200 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-500",
          )}
        >
          Start
        </button>
        <button
          type="button"
          disabled={!canMarkDone}
          onClick={() => markItemDone()}
          className={cn(
            "rounded-lg px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide",
            canMarkDone
              ? "bg-orange-600 text-white hover:bg-orange-500"
              : "cursor-not-allowed bg-zinc-200 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-500",
          )}
        >
          Done
        </button>
        {startedLabel || endedLabel ? (
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
            {startedLabel ? `Started ${startedLabel}` : null}
            {startedLabel && endedLabel ? " · " : null}
            {endedLabel ? `Ended ${endedLabel}` : null}
          </p>
        ) : null}
      </div>

      <ProjectItemChecklist
        itemId={item.id}
        items={item.checklist}
        canEdit={item.status !== "DONE" && !item.endedAt}
        started={Boolean(item.startedAt)}
        onPatch={onPatch}
        itemAlreadyDone={item.status === "DONE" || Boolean(item.endedAt)}
        onRequestMarkItemDone={() => markItemDone()}
        onRefuseMarkItemDone={() => {
          if (item.status === "DONE" || item.endedAt || item.status === "FINALIZING") return;
          void onPatch({ action: "setItemStatus", itemId: item.id, status: "FINALIZING" });
        }}
      />
      <ProjectItemAttachments
        projectId={projectId}
        itemId={item.id}
        attachments={item.attachments ?? []}
        disabled={item.status === "DONE" || Boolean(item.endedAt)}
        onProject={onReplaceProject}
      />
    </div>
  );
}

function ProjectProgressChart({ project }: { project: ProjectDto }) {
  const [openItemId, setOpenItemId] = useState<string | null>(null);
  const chartRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onDocDown(event: MouseEvent) {
      const target = event.target as Node | null;
      if (chartRef.current?.contains(target)) return;
      setOpenItemId(null);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpenItemId(null);
    }
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const phaseRows = project.phases.map((phase) => {
    const doneCount = phase.items.filter((item) => item.status === "DONE").length;
    const totalCount = phase.items.length;
    const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
    return { id: phase.id, name: phase.name, done: doneCount, total: totalCount, pct };
  });
  const itemRows = project.phases.flatMap((phase) =>
    phase.items.map((item) => {
      const checklist = item.checklist ?? [];
      const checklistDone = checklist.filter((step) => step.done).length;
      const checklistTotal = checklist.length;
      const pct =
        item.status === "DONE"
          ? 100
          : checklistTotal > 0
            ? Math.round((checklistDone / checklistTotal) * 100)
            : item.status === "ON_GOING" || item.status === "FINALIZING"
              ? 50
              : 0;
      return {
        id: item.id,
        title: item.title,
        phaseName: phase.name,
        label: `${phase.name} · ${item.title}`,
        pct,
        status: item.status,
        checklist,
        checklistDone,
        checklistTotal,
        checklistLabel:
          checklistTotal > 0 ? `${checklistDone}/${checklistTotal} steps` : PROJECT_STATUS_LABELS[item.status],
      };
    }),
  );

  return (
    <div
      ref={chartRef}
      className="space-y-5 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div>
        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-zinc-500 dark:text-zinc-400">
          Phase progress
        </p>
        <div className="mt-3 space-y-3">
          {phaseRows.length === 0 ? (
            <p className="text-sm text-zinc-500">No phases yet.</p>
          ) : (
            phaseRows.map((row) => (
              <div key={row.id}>
                <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">{row.name}</span>
                  <span className="shrink-0 tabular-nums text-zinc-500 dark:text-zinc-400">
                    {row.done}/{row.total} · {row.pct}%
                  </span>
                </div>
                <div className="h-3 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-orange-700 to-orange-500 transition-[width]"
                    style={{ width: `${row.pct}%` }}
                  />
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div>
        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-zinc-500 dark:text-zinc-400">
          Item progress
        </p>
        <p className="mt-1 text-[10px] text-zinc-500 dark:text-zinc-400">
          Click a task to see its checklist steps and remarks.
        </p>
        <div className="mt-3 space-y-3">
          {itemRows.length === 0 ? (
            <p className="text-sm text-zinc-500">No items yet.</p>
          ) : (
            itemRows.map((row, index) => {
              const open = openItemId === row.id;
              const openAbove = index >= itemRows.length - 2;
              return (
                <div key={row.id} className="relative">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenItemId((prev) => (prev === row.id ? null : row.id))}
                    className={cn(
                      "w-full rounded-lg border px-2.5 py-2 text-left transition",
                      open
                        ? "border-orange-400 bg-orange-50/70 dark:border-orange-700 dark:bg-orange-950/30"
                        : "border-transparent hover:border-zinc-200 hover:bg-zinc-50 dark:hover:border-zinc-700 dark:hover:bg-zinc-950/50",
                    )}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">{row.label}</span>
                      <span className="shrink-0 tabular-nums text-zinc-500 dark:text-zinc-400">
                        {row.checklistLabel} · {row.pct}%
                      </span>
                    </div>
                    <div className="h-2.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                      <div
                        className={cn(
                          "h-full rounded-full transition-[width]",
                          row.status === "DONE"
                            ? "bg-emerald-500"
                            : row.status === "FINALIZING"
                              ? "bg-amber-500"
                              : row.status === "ON_GOING"
                                ? "bg-sky-500"
                                : "bg-gradient-to-r from-orange-700 to-orange-500",
                        )}
                        style={{ width: `${Math.max(row.pct, row.pct > 0 ? 4 : 0)}%` }}
                      />
                    </div>
                  </button>

                  {open ? (
                    <div
                      className={cn(
                        "absolute left-0 right-0 z-20 rounded-lg border border-zinc-200 bg-white p-2.5 shadow-xl dark:border-zinc-700 dark:bg-zinc-950",
                        openAbove ? "bottom-full mb-1.5" : "top-full mt-1.5",
                      )}
                      role="dialog"
                      aria-label={`${row.title} checklist`}
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <p className="truncate text-[11px] font-semibold text-zinc-800 dark:text-zinc-100">
                          {row.title}
                          <span className="font-normal text-zinc-500"> · {row.phaseName}</span>
                        </p>
                        <span className="shrink-0 text-[10px] tabular-nums text-zinc-500">
                          {row.checklistTotal > 0
                            ? `${row.checklistDone}/${row.checklistTotal} · ${row.pct}%`
                            : PROJECT_STATUS_LABELS[row.status]}
                        </span>
                      </div>
                      {row.checklistTotal === 0 ? (
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">No checklist steps yet.</p>
                      ) : (
                        <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
                          {row.checklist.map((step) => (
                            <li
                              key={step.id}
                              className="rounded-md border border-zinc-100 px-2 py-1.5 dark:border-zinc-800"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span
                                  className={cn(
                                    "min-w-0 flex-1 text-[11px] text-zinc-700 dark:text-zinc-200",
                                    step.done && "line-through opacity-70",
                                  )}
                                >
                                  {step.done ? "✓ " : "○ "}
                                  {step.title}
                                </span>
                                <span
                                  className={cn(
                                    "shrink-0 text-[10px] font-bold uppercase tracking-wide",
                                    step.done
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-zinc-400 dark:text-zinc-500",
                                  )}
                                >
                                  {step.done ? "Done" : "Pending"}
                                </span>
                              </div>
                              <div className="mt-1 h-1 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                                <div
                                  className={cn(
                                    "h-full rounded-full transition-[width]",
                                    step.done ? "w-full bg-emerald-500" : "w-0 bg-zinc-400",
                                  )}
                                />
                              </div>
                              {step.remarks?.trim() ? (
                                <p className="mt-1.5 whitespace-pre-wrap rounded border border-dashed border-zinc-200 bg-zinc-50 px-1.5 py-1 text-[10px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                                  <span className="font-semibold text-zinc-500 dark:text-zinc-400">
                                    Remarks:{" "}
                                  </span>
                                  {step.remarks.trim()}
                                </p>
                              ) : null}
                              {step.done && step.updatedAt ? (
                                <p className="mt-1 text-[10px] text-zinc-500 dark:text-zinc-400">
                                  {new Date(step.updatedAt).toLocaleString()}
                                </p>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

export function ProjectDetailView({
  project,
  patchProject,
  replaceProject,
  error = null,
  canMultiAssign = false,
}: {
  project: ProjectDto;
  patchProject: (body: Record<string, unknown>) => Promise<boolean>;
  replaceProject: (project: ProjectDto) => void;
  error?: string | null;
  canMultiAssign?: boolean;
}) {
  const [addItemDrafts, setAddItemDrafts] = useState<Record<string, string>>({});
  const [addPhaseName, setAddPhaseName] = useState("");
  const [agents, setAgents] = useState<AssigneeSearchAgent[]>([]);
  const [activities, setActivities] = useState<ProjectActivityDto[]>([]);
  const [activitiesLoading, setActivitiesLoading] = useState(false);
  const [detailView, setDetailView] = useState<"list" | "chart">("list");
  const { done, total } = progressOf(project);
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;

  const reloadActivities = useCallback(async () => {
    setActivitiesLoading(true);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/activity?take=40`, {
        cache: "no-store",
      });
      const json = (await res.json().catch(() => null)) as
        | { activities?: ProjectActivityDto[] }
        | null;
      if (res.ok && Array.isArray(json?.activities)) setActivities(json.activities);
    } finally {
      setActivitiesLoading(false);
    }
  }, [project.id]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const urls = project.scopedCompanyTeamId
        ? [
            `/api/agents?company=${encodeURIComponent(project.scopedCompanyTeamId)}&lite=1`,
            "/api/agents?anyCompany=1&lite=1",
          ]
        : ["/api/agents?anyCompany=1&lite=1"];
      let next: AssigneeSearchAgent[] = [];
      for (const url of urls) {
        const res = await fetch(url, { cache: "no-store" });
        const json = (await res.json().catch(() => null)) as AssigneeSearchAgent[] | null;
        if (!active) return;
        if (res.ok && Array.isArray(json) && json.length > 0) {
          next = json;
          break;
        }
        if (res.ok && Array.isArray(json)) next = json;
      }
      if (active) setAgents(next);
    })();
    return () => {
      active = false;
    };
  }, [project.scopedCompanyTeamId]);

  useEffect(() => {
    void reloadActivities();
  }, [reloadActivities, project.updatedAt]);

  const patchAndRefresh = useCallback(
    async (body: Record<string, unknown>) => {
      const ok = await patchProject(body);
      if (ok) void reloadActivities();
      return ok;
    },
    [patchProject, reloadActivities],
  );

  return (
    <section className="min-w-0 space-y-4">
      <div className="rounded-xl border border-zinc-200 bg-zinc-50 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex items-start justify-between gap-3 border-b border-zinc-200 p-4 dark:border-zinc-800">
          <div className="min-w-0">
            <Link
              href="/work/projects"
              className="mb-2 inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-orange-700 hover:underline dark:text-orange-400"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
              Back to projects
            </Link>
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100 sm:text-xl">
              {project.title}
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              {[project.companyName, project.leadAgentName].filter(Boolean).join(" · ") || "Unassigned"}
              {project.originJobOrderTicketId ? ` · from Job Order ${project.originJobOrderTicketId}` : ""}
            </p>
          </div>
        </div>
        {error ? (
          <p className="border-b border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
            {error}
          </p>
        ) : null}

        <div className="space-y-3 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <span className="font-medium text-zinc-600 dark:text-zinc-400">Status</span>
              <select
                value={project.status}
                onChange={(event) =>
                  void patchAndRefresh({ action: "setStatus", status: event.target.value })
                }
                className={cn(
                  "rounded-lg border-0 px-2.5 py-1 text-xs font-semibold outline-none",
                  STATUS_BADGE[project.status],
                )}
              >
                {PROJECT_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {PROJECT_STATUS_LABELS[status]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <span className="font-medium text-zinc-600 dark:text-zinc-400">Target date</span>
              <input
                type="date"
                value={project.dueDate ?? ""}
                onChange={(event) =>
                  void patchAndRefresh({
                    action: "setDueDate",
                    dueDate: event.target.value || null,
                  })
                }
                className="rounded-lg border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-700 outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
              />
            </label>
            <div className="min-w-[14rem] flex-1">
              <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-zinc-500">
                Project lead
              </p>
              <AgentAssigneeSearch
                value={project.leadAgentId ?? ""}
                agents={agents}
                selectedLabel={project.leadAgentName}
                placeholder="Assign project lead…"
                allowClear
                emptyHint={agents.length === 0 ? "No assignees in company roster" : null}
                inputClassName="rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-900"
                onSelect={(agentId) =>
                  void patchAndRefresh({
                    action: "setLeadAgent",
                    assignedAgentId: agentId || null,
                  })
                }
              />
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2 text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
              <span>Overall progress</span>
              <span>
                {done}/{total} · {percent}%
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
              <div
                className="h-full rounded-full bg-orange-500 transition-[width]"
                style={{ width: `${percent}%` }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-500">View</span>
            <div className="inline-flex rounded-lg border border-zinc-300 p-0.5 dark:border-zinc-700">
              <button
                type="button"
                onClick={() => setDetailView("list")}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition",
                  detailView === "list"
                    ? "bg-orange-600 text-white"
                    : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800",
                )}
              >
                <LayoutList className="size-3.5" aria-hidden />
                Details
              </button>
              <button
                type="button"
                onClick={() => setDetailView("chart")}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition",
                  detailView === "chart"
                    ? "bg-orange-600 text-white"
                    : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800",
                )}
              >
                Chart
              </button>
            </div>
          </div>
        </div>

        <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(16rem,0.9fr)]">
          <div className="space-y-3">
            {detailView === "chart" ? <ProjectProgressChart project={project} /> : null}
            {detailView === "list" ? (
              <>
            {project.phases.map((phase) => {
              const phaseDone = phase.items.filter((item) => item.status === "DONE").length;
              const phaseTotal = phase.items.length;
              const phasePct =
                phaseTotal > 0 ? Math.round((phaseDone / phaseTotal) * 100) : 0;
              return (
                <div
                  key={phase.id}
                  className="rounded-xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <InlineText
                      value={phase.name}
                      onSave={(next) =>
                        void patchAndRefresh({
                          action: "renamePhase",
                          phaseId: phase.id,
                          name: next,
                        })
                      }
                      className="text-sm font-semibold"
                    />
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {phaseDone}/{phaseTotal} done
                    </span>
                    <span className="ml-auto flex flex-wrap items-center gap-2">
                      <input
                        type="date"
                        value={phase.dueDate ?? ""}
                        onChange={(event) =>
                          void patchAndRefresh({
                            action: "setPhaseDueDate",
                            phaseId: phase.id,
                            dueDate: event.target.value || null,
                          })
                        }
                        className="rounded border border-zinc-300 bg-white px-1.5 py-0.5 text-[11px] text-zinc-700 outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300"
                        aria-label="Phase due date"
                      />
                      <button
                        type="button"
                        aria-label="Remove phase"
                        disabled={project.phases.length <= 1}
                        onClick={() =>
                          void patchAndRefresh({ action: "removePhase", phaseId: phase.id })
                        }
                        className="rounded p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-rose-950"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded bg-zinc-100 dark:bg-zinc-800">
                    <div
                      className="h-full rounded bg-orange-500 transition-[width]"
                      style={{ width: `${phasePct}%` }}
                    />
                  </div>

                  <div className="mt-2 space-y-1.5">
                    {phase.items.map((item) => (
                      <ItemRow
                        key={item.id}
                        projectId={project.id}
                        item={item}
                        agents={agents}
                        onPatch={patchAndRefresh}
                        onReplaceProject={replaceProject}
                        canMultiAssign={canMultiAssign}
                      />
                    ))}
                  </div>

                  <div className="mt-2 flex items-center gap-2">
                    <input
                      value={addItemDrafts[phase.id] ?? ""}
                      onChange={(event) =>
                        setAddItemDrafts((prev) => ({ ...prev, [phase.id]: event.target.value }))
                      }
                      onKeyDown={(event) => {
                        if (event.key !== "Enter") return;
                        const title = (addItemDrafts[phase.id] ?? "").trim();
                        if (!title) return;
                        void patchAndRefresh({
                          action: "addItem",
                          phaseId: phase.id,
                          title,
                        }).then((ok) => {
                          if (ok) setAddItemDrafts((prev) => ({ ...prev, [phase.id]: "" }));
                        });
                      }}
                      placeholder="Add item and press Enter"
                      className="flex-1 rounded-lg border border-dashed border-zinc-300 bg-transparent px-2 py-1.5 text-sm text-zinc-800 outline-none focus:border-orange-400 dark:border-zinc-700 dark:text-zinc-200"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const title = (addItemDrafts[phase.id] ?? "").trim();
                        if (!title) return;
                        void patchAndRefresh({
                          action: "addItem",
                          phaseId: phase.id,
                          title,
                        }).then((ok) => {
                          if (ok) setAddItemDrafts((prev) => ({ ...prev, [phase.id]: "" }));
                        });
                      }}
                      className="rounded-lg border border-zinc-300 p-1.5 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                      aria-label="Add item"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                </div>
              );
            })}

            <div className="flex items-center gap-2">
              <input
                value={addPhaseName}
                onChange={(event) => setAddPhaseName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  const name = addPhaseName.trim();
                  if (!name) return;
                  void patchAndRefresh({ action: "addPhase", name }).then((ok) => {
                    if (ok) setAddPhaseName("");
                  });
                }}
                placeholder="Add phase and press Enter"
                className="flex-1 rounded-lg border border-dashed border-zinc-300 bg-transparent px-2 py-1.5 text-sm text-zinc-800 outline-none focus:border-orange-400 dark:border-zinc-700 dark:text-zinc-200"
              />
              <button
                type="button"
                onClick={() => {
                  const name = addPhaseName.trim();
                  if (!name) return;
                  void patchAndRefresh({ action: "addPhase", name }).then((ok) => {
                    if (ok) setAddPhaseName("");
                  });
                }}
                className="rounded-lg border border-zinc-300 p-1.5 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                aria-label="Add phase"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
              </>
            ) : null}
          </div>

          <aside className="rounded-xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900 lg:sticky lg:top-4 lg:self-start">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">Audit trail</h3>
              <button
                type="button"
                onClick={() => void reloadActivities()}
                className="text-[11px] font-semibold text-orange-700 hover:underline dark:text-orange-400"
              >
                Refresh
              </button>
            </div>
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              Includes starts, ends, assignees, checklist steps, attachments, and remarks.
            </p>
            <div className="mt-3 max-h-[min(70vh,36rem)] space-y-2 overflow-y-auto pr-1">
              {activitiesLoading && activities.length === 0 ? (
                <p className="text-xs text-zinc-500 dark:text-zinc-400">Loading…</p>
              ) : null}
              {!activitiesLoading && activities.length === 0 ? (
                <p className="rounded-lg border border-dashed border-zinc-200 px-3 py-6 text-center text-[11px] text-zinc-400 dark:border-zinc-800 dark:text-zinc-500">
                  No activity yet
                </p>
              ) : null}
              {activities.map((entry) => {
                const isLifecycle =
                  entry.summary === "Item started" || entry.summary === "Item ended";
                const isChecklist =
                  entry.summary.startsWith("Checklist") ||
                  entry.summary.includes("Checklist");
                return (
                  <div
                    key={entry.id}
                    className={cn(
                      "rounded-lg border px-2.5 py-2",
                      isLifecycle
                        ? "border-orange-200 bg-orange-50/70 dark:border-orange-900/50 dark:bg-orange-950/30"
                        : isChecklist
                          ? "border-sky-200 bg-sky-50/70 dark:border-sky-900/50 dark:bg-sky-950/30"
                          : "border-zinc-100 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950/60",
                    )}
                  >
                    <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      {entry.summary}
                    </p>
                    {entry.detail ? (
                      <p className="mt-0.5 whitespace-pre-wrap text-[11px] text-zinc-600 dark:text-zinc-400">
                        {entry.detail}
                      </p>
                    ) : null}
                    <p className="mt-1 text-[10px] text-zinc-500 dark:text-zinc-500">
                      {entry.author} · {new Date(entry.createdAt).toLocaleString()}
                    </p>
                  </div>
                );
              })}
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}

export function ProjectStatusBoard() {
  const router = useRouter();
  const [payload, setPayload] = useState<BoardPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      const res = await fetch("/api/projects", { cache: "no-store" });
      const json = (await res.json().catch(() => null)) as
        | (BoardPayload & { error?: string })
        | null;
      if (!active) return;
      if (!res.ok || !json) {
        setError(json?.error ?? "Could not load projects");
        return;
      }
      setPayload({
        projects: sortProjects(json.projects ?? []),
        companies: json.companies ?? [],
        canCreate: Boolean(json.canCreate),
      });
    })();
    return () => {
      active = false;
    };
  }, []);

  const applyProject = useCallback((project: ProjectDto) => {
    setPayload((prev) => {
      if (!prev) return prev;
      const exists = prev.projects.some((row) => row.id === project.id);
      const projects = exists
        ? prev.projects.map((row) => (row.id === project.id ? project : row))
        : [...prev.projects, project];
      return { ...prev, projects: sortProjects(projects) };
    });
  }, []);

  const openCreate = useCallback(() => setCreateOpen(true), []);
  useWorkCreateDeepLink(Boolean(payload?.canCreate), openCreate);

  const patchProject = useCallback(
    async (id: string, body: Record<string, unknown>): Promise<boolean> => {
      setError(null);
      const res = await fetch(`/api/projects/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => null)) as
        | { project?: ProjectDto; error?: string }
        | null;
      if (!res.ok || !json?.project) {
        setError(json?.error ?? "Update failed");
        return false;
      }
      applyProject(json.project);
      return true;
    },
    [applyProject],
  );

  const projects = payload?.projects ?? [];

  return (
    <section className="min-w-0">
      {payload?.canCreate ? (
        <WorkTabActions>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className={WORK_ACTION_ICON_CLASS}
            aria-label="Add Project"
            title="Add Project"
          >
            <FolderPlus className="size-4" aria-hidden />
          </button>
        </WorkTabActions>
      ) : null}

      {error ? (
        <p className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </p>
      ) : null}

      {payload === null && !error ? (
        <p className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">Loading projects…</p>
      ) : null}

      {payload !== null ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {PROJECT_STATUSES.map((status) => {
            const rows = projects.filter((project) => project.status === status);
            return (
              <section
                key={status}
                className={cn(
                  "rounded-xl border bg-white/70 p-3 dark:bg-zinc-950/40",
                  LANE_STYLES[status],
                )}
              >
                <div className="mb-2 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                    {PROJECT_STATUS_LABELS[status]}
                  </h2>
                  <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                    {rows.length}
                  </span>
                </div>
                <div className="space-y-2">
                  {rows.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-zinc-200 px-3 py-6 text-center text-[11px] text-zinc-400 dark:border-zinc-800 dark:text-zinc-500">
                      Nothing here
                    </p>
                  ) : (
                    rows.map((project) => (
                      <ProjectCard
                        key={project.id}
                        project={project}
                        onOpen={() => router.push(`/work/projects/${project.id}`)}
                      />
                    ))
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ) : null}

      {createOpen && payload ? (
        <NewProjectModal
          companies={payload.companies}
          onClose={() => setCreateOpen(false)}
          onCreated={(project) => {
            applyProject(project);
            setCreateOpen(false);
            router.push(`/work/projects/${project.id}`);
          }}
        />
      ) : null}
    </section>
  );
}
