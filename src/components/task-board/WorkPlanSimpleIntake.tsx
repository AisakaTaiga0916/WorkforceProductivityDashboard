"use client";

import type { ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import { WorkPlanGeneralSection } from "@/components/task-board/WorkPlanGeneralSection";
import { WorkPlanPeopleSection } from "@/components/task-board/WorkPlanPeopleSection";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/field";
import {
  emptyVenue,
  joinWorkPlanVenues,
  type WorkPlanMeta,
  type WorkPlanRequestorDefaults,
  type WorkPlanVenue,
} from "@/modules/work-plans/work-plan";

type AgentOpt = {
  id: string;
  name: string;
  email?: string | null;
  subtitle?: string | null;
};

type Props = {
  meta: WorkPlanMeta;
  agents: AgentOpt[];
  refreshRoster?: () => Promise<boolean>;
  requestor?: AgentOpt | null;
  requestorDefaults?: WorkPlanRequestorDefaults | null;
  disabled?: boolean;
  onChange: (next: WorkPlanMeta) => void;
  /** Approvals + Gate Pass controls rendered under Personnel. */
  approvalsSlot: ReactNode;
};

/**
 * Simplified Work Plan intake: Purpose, Locations, Party/PIC, Personnel,
 * Approvals, optional Gate Pass. Full-only fields stay in the draft model.
 */
export function WorkPlanSimpleIntake({
  meta,
  agents,
  refreshRoster,
  requestor = null,
  requestorDefaults = null,
  disabled = false,
  onChange,
  approvalsSlot,
}: Props) {
  const venues = meta.venues?.length ? meta.venues : [emptyVenue()];

  function patch(partial: Partial<WorkPlanMeta>) {
    onChange({ ...meta, ...partial });
  }

  function patchVenues(next: WorkPlanVenue[]) {
    patch({ venues: next, venueLocation: joinWorkPlanVenues(next) });
  }

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-orange-700 dark:text-orange-300">
          Purpose
        </h3>
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            Purpose / Objective <span className="text-rose-600">*</span>
          </span>
          <Textarea
            rows={3}
            value={meta.purposeObjective}
            disabled={disabled}
            placeholder="Why this work is needed"
            onChange={(e) => patch({ purposeObjective: e.target.value })}
          />
        </label>
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-orange-700 dark:text-orange-300">
            Locations <span className="text-rose-600">*</span>
          </h3>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || venues.length >= 10}
            onClick={() => patchVenues([...venues, emptyVenue()])}
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            Add location
          </Button>
        </div>
        <div className="space-y-2">
          {venues.map((venue, index) => (
            <div
              key={`simple-venue-${index}`}
              className="flex items-end gap-2 rounded-xl border border-zinc-200 p-2.5 dark:border-zinc-700"
            >
              <label className="min-w-0 flex-1 space-y-1">
                <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-zinc-500">
                  Location {index + 1}
                </span>
                <Input
                  placeholder={`Location ${index + 1}`}
                  value={venue.label}
                  disabled={disabled}
                  onChange={(e) => {
                    patchVenues(
                      venues.map((row, i) =>
                        i === index
                          ? emptyVenue({ label: e.target.value })
                          : row,
                      ),
                    );
                  }}
                />
              </label>
              <button
                type="button"
                disabled={disabled || venues.length <= 1}
                className="mb-0.5 shrink-0 rounded-md p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-rose-950/40"
                title="Remove location"
                onClick={() => {
                  const next = venues.filter((_, i) => i !== index);
                  patchVenues(next.length > 0 ? next : [emptyVenue()]);
                }}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-orange-700 dark:text-orange-300">
          Requesting Party &amp; PIC
        </h3>
        <WorkPlanGeneralSection
          meta={meta}
          agents={agents}
          disabled={disabled}
          variant="simple"
          requestorDefaults={requestorDefaults}
          onChange={onChange}
        />
      </section>

      <section className="space-y-2">
        <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-orange-700 dark:text-orange-300">
          Personnel
        </h3>
        <WorkPlanPeopleSection
          meta={meta}
          agents={agents}
          refreshRoster={refreshRoster}
          requestor={requestor}
          disabled={disabled}
          onChange={onChange}
        />
      </section>

      <section className="space-y-2">
        <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-orange-700 dark:text-orange-300">
          Approvals
        </h3>
        {approvalsSlot}
      </section>
    </div>
  );
}
