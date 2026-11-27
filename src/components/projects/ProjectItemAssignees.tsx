"use client";

import { X } from "lucide-react";
import {
  AgentAssigneeSearch,
  type AssigneeSearchAgent,
} from "@/components/agent-assignee-search";
import type { ProjectItemAssigneeDto } from "@/modules/projects/project-service";

type ProjectItemAssigneesProps = {
  assignees: ProjectItemAssigneeDto[];
  agents: AssigneeSearchAgent[];
  /** Admin/SA: add/remove multiple. Others: single replace via search. */
  multi: boolean;
  disabled?: boolean;
  emptyHint?: string | null;
  onChange: (assigneeIds: string[]) => void;
};

export function ProjectItemAssignees({
  assignees,
  agents,
  multi,
  disabled = false,
  emptyHint = null,
  onChange,
}: ProjectItemAssigneesProps) {
  const ids = assignees.map((a) => a.id);
  const available = agents.filter((a) => !ids.includes(a.id));

  if (!multi) {
    const primary = assignees[0] ?? null;
    return (
      <AgentAssigneeSearch
        value={primary?.id ?? ""}
        agents={agents}
        selectedLabel={primary?.name}
        placeholder="Assign item…"
        allowClear
        emptyHint={emptyHint}
        inputClassName="rounded-lg border border-zinc-300 bg-white py-1 pl-7 pr-2 text-[11px] dark:border-zinc-700 dark:bg-zinc-950"
        onSelect={(agentId) => onChange(agentId ? [agentId] : [])}
      />
    );
  }

  return (
    <div className="min-w-0 space-y-1.5">
      {assignees.length > 0 ? (
        <ul className="flex flex-wrap gap-1">
          {assignees.map((person) => (
            <li
              key={person.id}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-orange-300/70 bg-orange-50 px-2 py-0.5 text-[10px] font-semibold text-orange-900 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-200"
            >
              <span className="truncate">{person.name}</span>
              <button
                type="button"
                disabled={disabled}
                aria-label={`Remove ${person.name}`}
                onClick={() => onChange(ids.filter((id) => id !== person.id))}
                className="rounded-full p-0.5 text-orange-700 hover:bg-orange-100 disabled:opacity-40 dark:text-orange-300 dark:hover:bg-orange-900/50"
              >
                <X className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[10px] text-zinc-500 dark:text-zinc-400">No assignees yet</p>
      )}
      <AgentAssigneeSearch
        value=""
        agents={available}
        placeholder={assignees.length > 0 ? "Add another assignee…" : "Assign item…"}
        allowClear={false}
        emptyHint={
          agents.length === 0
            ? emptyHint
            : available.length === 0
              ? "All roster people are already assigned"
              : emptyHint
        }
        inputClassName="rounded-lg border border-zinc-300 bg-white py-1 pl-7 pr-2 text-[11px] dark:border-zinc-700 dark:bg-zinc-950"
        onSelect={(agentId) => {
          if (!agentId || ids.includes(agentId)) return;
          onChange([...ids, agentId]);
        }}
      />
    </div>
  );
}
