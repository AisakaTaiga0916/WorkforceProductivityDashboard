"use client";

import { useSyncExternalStore } from "react";
import { COMPANY_CONTEXT_CHANGED_EVENT } from "@/components/CompanySwitcher";
import { TEAM_CONTEXT_CHANGED_EVENT } from "@/components/TeamSwitcher";

export type SidebarSummary = {
  open: number;
  inProgress: number;
  forConfirmation: number;
  tasksCurrent: number;
  tasksDone: number;
  tasksDelayed: number;
  onDutyCount: number;
  onDutyPreview: Array<{ id: string; name: string; companyName: string }>;
  selfOnDuty: boolean | null;
  /** When false, Workforce → Activity is hidden — omit On Duty / Status block. */
  showActivity: boolean;
  companyDesignation: string | null;
  departmentDesignation: string | null;
  /** Dashboard badge: items waiting on the viewer's approval. */
  pendingApprovals: number;
};

export type SidebarSummaryState = {
  data: SidebarSummary | null;
  failed: boolean;
};

const POLL_MS = 60_000;
const INITIAL: SidebarSummaryState = { data: null, failed: false };

let state: SidebarSummaryState = INITIAL;
const listeners = new Set<() => void>();
let timer: number | null = null;

function count(value: unknown): number {
  return Math.max(0, Number(value) || 0);
}

function label(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function normalize(payload: Partial<SidebarSummary>): SidebarSummary {
  return {
    open: count(payload.open),
    inProgress: count(payload.inProgress),
    forConfirmation: count(payload.forConfirmation),
    tasksCurrent: count(payload.tasksCurrent),
    tasksDone: count(payload.tasksDone),
    tasksDelayed: count(payload.tasksDelayed),
    onDutyCount: count(payload.onDutyCount),
    onDutyPreview: Array.isArray(payload.onDutyPreview) ? payload.onDutyPreview.slice(0, 2) : [],
    selfOnDuty: typeof payload.selfOnDuty === "boolean" ? payload.selfOnDuty : null,
    showActivity: payload.showActivity !== false,
    companyDesignation: label(payload.companyDesignation),
    departmentDesignation: label(payload.departmentDesignation),
    pendingApprovals: count(payload.pendingApprovals),
  };
}

function setState(next: SidebarSummaryState) {
  state = next;
  for (const listener of listeners) listener();
}

/** Re-fetch now (e.g. after an action that changes queue counts). */
export async function refreshSidebarSummary(): Promise<void> {
  try {
    const res = await fetch("/api/dashboard/sidebar-summary", { cache: "no-store" });
    if (!res.ok) throw new Error("failed");
    setState({ data: normalize((await res.json()) as Partial<SidebarSummary>), failed: false });
  } catch {
    setState({ data: state.data, failed: true });
  }
}

const onContextChanged = () => void refreshSidebarSummary();

function start() {
  void refreshSidebarSummary();
  timer = window.setInterval(() => {
    if (document.visibilityState === "hidden") return;
    void refreshSidebarSummary();
  }, POLL_MS);
  window.addEventListener("workforce-view-visibility-changed", onContextChanged);
  window.addEventListener(COMPANY_CONTEXT_CHANGED_EVENT, onContextChanged);
  window.addEventListener(TEAM_CONTEXT_CHANGED_EVENT, onContextChanged);
}

function stop() {
  if (timer != null) window.clearInterval(timer);
  timer = null;
  window.removeEventListener("workforce-view-visibility-changed", onContextChanged);
  window.removeEventListener(COMPANY_CONTEXT_CHANGED_EVENT, onContextChanged);
  window.removeEventListener(TEAM_CONTEXT_CHANGED_EVENT, onContextChanged);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stop();
  };
}

const subscribeNone = () => () => {};

/**
 * One shared poll of /api/dashboard/sidebar-summary for every sidebar consumer.
 * Pass `enabled = false` for roles the summary API rejects, so they never poll.
 */
export function useSidebarSummary(enabled = true): SidebarSummaryState {
  return useSyncExternalStore(
    enabled ? subscribe : subscribeNone,
    () => (enabled ? state : INITIAL),
    () => INITIAL,
  );
}
