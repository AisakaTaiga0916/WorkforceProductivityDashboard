"use client";

import { useState, type ReactNode } from "react";
import { Folder, FolderOpen } from "lucide-react";
import { cn } from "@/lib/cn";

type WorkPlanTeamFolderProps = {
  name: string;
  count: number;
  defaultOpen?: boolean;
  children: ReactNode;
};

/** Collapsible team folder for the Work Plans tab list. */
export function WorkPlanTeamFolder({
  name,
  count,
  defaultOpen = false,
  children,
}: WorkPlanTeamFolderProps) {
  const [open, setOpen] = useState(defaultOpen);
  const FolderIcon = open ? FolderOpen : Folder;
  const planLabel = count === 1 ? "1 work plan" : `${count} work plans`;

  return (
    <section className="overflow-hidden rounded-xl border border-zinc-200 bg-white/70 dark:border-zinc-700 dark:bg-zinc-950/40">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "flex w-full items-center gap-3 px-3 py-2.5 text-left transition",
          open
            ? "bg-orange-50/90 dark:bg-orange-950/30"
            : "bg-zinc-50 hover:bg-orange-50/60 dark:bg-zinc-900/60 dark:hover:bg-orange-950/20",
        )}
        aria-expanded={open}
      >
        <span
          aria-hidden
          className="relative flex size-9 shrink-0 items-center justify-center"
        >
          <span
            className={cn(
              "absolute left-1.5 top-1 h-2 w-[55%] rounded-t-sm border border-b-0",
              open
                ? "border-orange-400 bg-orange-200 dark:border-orange-500 dark:bg-orange-800"
                : "border-zinc-300 bg-zinc-200 dark:border-zinc-600 dark:bg-zinc-700",
            )}
          />
          <FolderIcon
            className={cn(
              "relative size-5",
              open
                ? "text-orange-600 dark:text-orange-300"
                : "text-orange-500 dark:text-orange-400",
            )}
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {name}
          </span>
          <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
            {planLabel}
          </span>
        </span>
        <span
          className={cn(
            "inline-flex min-w-7 shrink-0 items-center justify-center rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums",
            open
              ? "bg-orange-600 text-white"
              : "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200",
          )}
        >
          {count}
        </span>
      </button>
      {open ? (
        <div className="space-y-2 border-t border-zinc-200 p-2 sm:space-y-3 sm:p-3 dark:border-zinc-700">
          {children}
        </div>
      ) : null}
    </section>
  );
}
