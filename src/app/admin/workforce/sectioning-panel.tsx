"use client";

import { useState } from "react";
import type { OrgChartSectionRow } from "../superadmin-settings/OrgChartSectionsPanel";
import type { OrgChartNodeRow } from "../superadmin-settings/OrgChartWorkspace";
import type { PersonnelRosterRow } from "@/lib/personnel-accounts-data";
import { ManageChart } from "./manage-chart";
import { ViewChart } from "./view-chart";
import type { OrgChartLabelRow } from "@/modules/hierarchy/org-chart-label";
import type { OrgChartPersonParentRow } from "@/modules/hierarchy/org-chart-person-parent";

type CompanyOption = { id: string; name: string };

/**
 * Workforce → Org Chart. View Chart is the read-only team tree. Manage Chart
 * edits teams and membership. Structure only — approvers live on each document.
 */
export function WorkforceSectioningClient({
  initialSections,
  initialNodes,
  roster,
  companyOptions,
  initialLabels = [],
  initialPersonParents = [],
  chartMode = "view",
  focusedTeamName = null,
  currentCompanyId = null,
  kpiByMergedId = {},
}: {
  initialSections: OrgChartSectionRow[];
  initialNodes: OrgChartNodeRow[];
  roster: PersonnelRosterRow[];
  companyOptions: CompanyOption[];
  initialLabels?: OrgChartLabelRow[];
  initialPersonParents?: OrgChartPersonParentRow[];
  chartMode?: "view" | "manage";
  /** Sidebar Team switcher lens (null = All teams). */
  focusedTeamName?: string | null;
  /** Sidebar company lens — designation hint only; does not gate edits. */
  currentCompanyId?: string | null;
  kpiByMergedId?: Record<string, { overallPercent: number | null; rangeLabel: string }>;
}) {
  const [sections, setSections] = useState(initialSections);
  const [nodes, setNodes] = useState(initialNodes);
  const [labels, setLabels] = useState(initialLabels);
  const [personParents, setPersonParents] = useState(initialPersonParents);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasCompanies = companyOptions.length > 0;
  const showingLabel = focusedTeamName?.trim() || "All teams";

  return (
    <div className="space-y-3">
      {message ? (
        <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-200">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-200">
          {error}
        </p>
      ) : null}
      <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400">
        <p className="text-sm text-zinc-800 dark:text-zinc-100">
          Showing: <strong className="font-semibold">{showingLabel}</strong>
        </p>
        <p className="mt-0.5">
          {chartMode === "manage"
            ? "Group org chart. Lead and reports-to are display names and do not set approvers. Remove team moves its members to Unassigned. Labels are notes, not teams. Use the sidebar Team switcher to focus a team tree."
            : "Group org chart. Lead and reports-to are display names; approvers are set on requests and work plans. Use the sidebar Team switcher to focus a team tree."}
        </p>
      </div>

      {!hasCompanies ? (
        <p className="rounded-xl border border-dashed border-zinc-300 px-4 py-10 text-center text-sm text-zinc-500 dark:border-zinc-700">
          No companies are available for your account, so the org chart cannot be shown.
        </p>
      ) : chartMode === "manage" ? (
        <ManageChart
          sections={sections}
          nodes={nodes}
          roster={roster}
          companyOptions={companyOptions}
          currentCompanyId={currentCompanyId}
          labels={labels}
          personParents={personParents}
          onSectionsChange={setSections}
          onNodesChange={setNodes}
          onLabelsChange={setLabels}
          onPersonParentsChange={setPersonParents}
          onMessage={setMessage}
          onError={setError}
        />
      ) : (
        <ViewChart
          sections={sections}
          nodes={nodes}
          roster={roster}
          labels={labels}
          personParents={personParents}
          companyOptions={companyOptions}
          kpiByMergedId={kpiByMergedId}
        />
      )}
    </div>
  );
}
