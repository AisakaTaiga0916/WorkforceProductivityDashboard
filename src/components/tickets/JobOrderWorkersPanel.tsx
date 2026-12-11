"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Users, X } from "lucide-react";
import {
  CompanyUserSearchField,
  type CompanyUserOption,
} from "@/components/tickets/CompanyUserSearchField";
import {
  parseJobOrderWorkerAgentIds,
  type JobOrderApprovalMeta,
} from "@/modules/requests/job-order-approval";
import { JOB_ORDER_EXECUTION_TEAM_SECTION_ID } from "@/modules/requests/job-order-section-ids";

export function JobOrderWorkersPanel({
  ticketId,
  ticketStatus,
  jobOrderApprovalMeta,
  assigneeAgentId,
  assigneeName,
  canAssignExecutionAssignee = false,
  canManageCoWorkers = false,
}: {
  ticketId: string;
  ticketStatus: string;
  jobOrderApprovalMeta: JobOrderApprovalMeta;
  assigneeAgentId: string | null;
  assigneeName: string | null;
  approvalsComplete?: boolean;
  canAssignExecutionAssignee?: boolean;
  canManageCoWorkers?: boolean;
}) {
  const router = useRouter();
  const [agents, setAgents] = useState<CompanyUserOption[]>([]);
  const [personnel, setPersonnel] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locked = [
    "FOR_CONFIRMATION",
    "RESOLVED",
    "CLOSED",
    "CANCELLED",
  ].includes(ticketStatus);
  const canManage =
    (canAssignExecutionAssignee || canManageCoWorkers) && !locked;

  useEffect(() => {
    // Synchronize the draft after a saved team is refreshed from the server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPersonnel([
      ...new Set([
        ...(assigneeAgentId ? [assigneeAgentId] : []),
        ...parseJobOrderWorkerAgentIds(jobOrderApprovalMeta),
      ]),
    ]);
  }, [assigneeAgentId, jobOrderApprovalMeta]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/agents", { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error("Could not load personnel.");
        const data = await res.json();
        if (Array.isArray(data)) setAgents(data);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, []);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/tickets/${ticketId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_job_order_execution_assignee",
          executionAssigneeAgentId: personnel[0],
          workerAgentIds: personnel.slice(1),
        }),
      });
      const data = await res.json();
      if (!res.ok)
        throw new Error(data.error ?? "Could not save execution personnel.");
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not save execution personnel.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      id={JOB_ORDER_EXECUTION_TEAM_SECTION_ID}
      className="scroll-mt-24 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 jo-job-order-section"
    >
      <p className="flex items-center gap-2 text-xs font-bold uppercase">
        <Users className="size-4" />
        Execution team
      </p>
      <p className="mt-2 text-xs text-zinc-500">
        Add personnel who will work on this Job Order. Save the team to unlock
        Job Output.
      </p>
      <ul className="my-3 flex flex-wrap gap-2">
        {personnel.map((id) => (
          <li
            key={id}
            className="flex items-center gap-2 rounded-full border border-zinc-500/30 px-3 py-1 text-xs"
          >
            {agents.find((a) => a.id === id)?.name ??
              (id === assigneeAgentId ? assigneeName : null) ??
              "Assigned personnel"}
            {canManage ? (
              <button
                type="button"
                disabled={busy}
                aria-label={`Remove ${agents.find((a) => a.id === id)?.name ?? "personnel"}`}
                onClick={() =>
                  setPersonnel((prev) => prev.filter((value) => value !== id))
                }
              >
                <X className="size-3" />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {personnel.length === 0 ? (
        <p className="my-3 text-xs">No personnel added yet.</p>
      ) : null}
      {canManage ? (
        <div className="space-y-3">
          {pickerOpen ? (
            <CompanyUserSearchField
              label="Personnel"
              users={agents}
              value=""
              excludedIds={new Set(personnel)}
              disabled={busy}
              onChange={(id) => {
                if (id) setPersonnel((prev) => [...new Set([...prev, id])]);
              }}
              placeholder="Search personnel to add..."
            />
          ) : null}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setPickerOpen(true)}
              className="rounded-lg border border-emerald-500 px-3 py-2 text-xs font-semibold"
            >
              Add Personnel
            </button>
            <button
              type="button"
              disabled={busy || personnel.length === 0}
              onClick={() => void save()}
              className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
            >
              {busy ? "Saving..." : "Save Personnel"}
            </button>
          </div>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-xs text-rose-500">
          {error}
        </p>
      ) : null}
    </div>
  );
}
