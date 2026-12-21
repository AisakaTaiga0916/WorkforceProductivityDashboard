"use client";

import { cn } from "@/lib/cn";
import { formatPhilippineBarClock } from "@/lib/philippine-time";
import { usePhilippineTimeSync } from "@/hooks/usePhilippineTimeSync";

/** One-line text clock for the phone header, where the bar clock does not fit. */
export function MobileHeaderClock({ className }: { className?: string }) {
  const displayMs = usePhilippineTimeSync();
  const parts = displayMs != null ? formatPhilippineBarClock(displayMs) : null;

  return (
    <span
      className={cn("font-mono text-[11px] tabular-nums text-orange-700 dark:text-orange-300", className)}
      aria-label={parts?.ariaLabel ?? "Loading time"}
    >
      {parts ? `${parts.hours}:${parts.minutes}:${parts.seconds}` : "--:--:--"}
      <span className="ml-1 text-zinc-500 dark:text-zinc-400">GMT+8</span>
    </span>
  );
}
