"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/cn";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { fetchTravelOrderWithTimeout, isBrowserOnline, isTravelOrderNetworkFailure } from "@/lib/offline/travel-order-sync";
import type { TravelOrderDto } from "@/modules/work-plans/travel-order";

type BoardColumn = "in" | "out";

function columnTitle(column: BoardColumn): string {
  return column === "out" ? "OUT — Waiting START" : "IN — Waiting END";
}

function columnPlaceholder(column: BoardColumn): string {
  return column === "out"
    ? "No approved gate-pass trips are waiting for START."
    : "No trips are waiting for END. All started trips have returned or are complete.";
}

function readDeviceGps(): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("Geolocation is not available on this device."));
      return;
    }

    let settled = false;
    let best: { latitude: number; longitude: number; accuracy: number } | null = null;
    const finish = (result: { latitude: number; longitude: number }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      try {
        navigator.geolocation.clearWatch(watchId);
      } catch {
        /* ignore */
      }
      resolve(result);
    };
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      try {
        navigator.geolocation.clearWatch(watchId);
      } catch {
        /* ignore */
      }
      reject(new Error(message));
    };

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const latitude = pos.coords.latitude;
        const longitude = pos.coords.longitude;
        const accuracy =
          typeof pos.coords.accuracy === "number" && Number.isFinite(pos.coords.accuracy)
            ? pos.coords.accuracy
            : Number.POSITIVE_INFINITY;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
        if (!best || accuracy <= best.accuracy) {
          best = { latitude, longitude, accuracy };
        }
        if (accuracy <= 35) {
          finish({ latitude, longitude });
        }
      },
      (err) => {
        if (best) {
          finish({ latitude: best.latitude, longitude: best.longitude });
          return;
        }
        fail(err.message || "Could not read GPS position.");
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );

    const timeoutId = setTimeout(() => {
      if (best) {
        finish({ latitude: best.latitude, longitude: best.longitude });
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          finish({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          }),
        (err) => fail(err.message || "Could not read GPS position."),
        { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
      );
    }, 8000);
  });
}

function formatCapturedAt(iso: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return iso;
  return dt.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  });
}

/** Midnight date string (YYYY-MM-DD) for a given ISO datetime, or null. */
function dateKey(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Today's date as YYYY-MM-DD. */
function todayKey(): string {
  return dateKey(new Date().toISOString()) ?? "";
}

/** Add days to a YYYY-MM-DD key. */
function addDays(key: string, days: number): string {
  const [year, month, day] = key.split("-").map(Number);
  const d = new Date(year, month - 1, day);
  d.setDate(d.getDate() + days);
  return dateKey(d.toISOString()) ?? key;
}

/** Whether `key` (YYYY-MM-DD) falls within [fromKey, toKey] inclusive. */
function inRange(key: string | null, fromKey: string | null, toKey: string | null): boolean {
  if (!key || !fromKey || !toKey) return false;
  return key >= fromKey && key <= toKey;
}

/** Whether an ISO datetime matches a date preset + optional custom range. */
function matchesDatePreset(
  iso: string | null | undefined,
  preset: "all" | "today" | "next7" | "overdue" | "custom",
  customFrom: string | null,
  customTo: string | null,
): boolean {
  const key = dateKey(iso);
  if (!key) return false;
  if (preset === "all") return true;
  if (preset === "today") {
    const t = todayKey();
    return key === t;
  }
  if (preset === "next7") {
    return inRange(key, todayKey(), addDays(todayKey(), 7));
  }
  if (preset === "overdue") return key < todayKey();
  if (preset === "custom") {
    return inRange(key, customFrom, customTo);
  }
  return true;
}

type FilterPreset = "all" | "today" | "next7" | "overdue" | "custom";

type GuardFilters = {
  search: string;
  focus: BoardColumn | "all";
  departure: FilterPreset;
  departureFrom: string | null;
  departureTo: string | null;
  arrival: FilterPreset;
  arrivalFrom: string | null;
  arrivalTo: string | null;
  prepared: FilterPreset;
  preparedFrom: string | null;
  preparedTo: string | null;
};

function parseFilters(searchParams: URLSearchParams): GuardFilters {
  const get = (name: string, def: string) =>
    searchParams.get(name) || def;
  const preset = (name: string, def: FilterPreset): FilterPreset => {
    const v = searchParams.get(name);
    return v === "today" || v === "next7" || v === "overdue" || v === "custom" || v === "all"
      ? v
      : def;
  };
  return {
    search: get("search", ""),
    focus: (searchParams.get("focus") === "in" || searchParams.get("focus") === "out"
      ? searchParams.get("focus")!
      : "all") as BoardColumn | "all",
    departure: preset("dep", "next7"),
    departureFrom: searchParams.get("depFrom") || null,
    departureTo: searchParams.get("depTo") || null,
    arrival: preset("arr", "all"),
    arrivalFrom: searchParams.get("arrFrom") || null,
    arrivalTo: searchParams.get("arrTo") || null,
    prepared: preset("prepared", "all"),
    preparedFrom: searchParams.get("preparedFrom") || null,
    preparedTo: searchParams.get("preparedTo") || null,
  };
}

function updateUrlParam(name: string, value: string | null) {
  if (typeof window === "undefined" || !window.URLSearchParams) return;
  const params = new URLSearchParams(window.location.search);
  if (value === null || value === "") {
    params.delete(name);
  } else {
    params.set(name, value);
  }
  window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);
}

function matchesFilters(order: TravelOrderDto, f: GuardFilters): boolean {
  const term = f.search.trim().toLowerCase();
  if (term) {
    const haystack = [
      order.orderRequest || "",
      order.createdByAgent?.name || "",
      order.createdByAgentId || "",
      ...((order.travelers ?? []).map((t) => t.name || "")),
      ...((order.locations ?? []).map((l) => l.label || "")),
    ]
      .join(" ")
      .toLowerCase();
    if (!haystack.includes(term)) return false;
  }

  const depKey = dateKey(order.estDepartureAt);
  if (!matchesDatePreset(order.estDepartureAt, f.departure, f.departureFrom, f.departureTo)) return false;
  if (f.departure === "custom" && depKey && !inRange(depKey, f.departureFrom, f.departureTo)) return false;

  const arrKey = dateKey(order.estArrivalAt);
  if (!matchesDatePreset(order.estArrivalAt, f.arrival, f.arrivalFrom, f.arrivalTo)) return false;
  if (f.arrival === "custom" && arrKey && !inRange(arrKey, f.arrivalFrom, f.arrivalTo)) return false;

  const prepKey = dateKey(order.createdAt);
  if (!matchesDatePreset(order.createdAt, f.prepared, f.preparedFrom, f.preparedTo)) return false;
  if (f.prepared === "custom" && prepKey && !inRange(prepKey, f.preparedFrom, f.preparedTo)) return false;

  if (f.focus === "out" && Boolean(order.actualDepartureStartedAt)) return false;
  if (
    f.focus === "in" &&
    (!Boolean(order.actualDepartureStartedAt) || Boolean(order.actualDepartureEndedAt))
  ) {
    return false;
  }

  return true;
}

/**
 * Guard Gate Pass Board (Phases 2–3).
 *
 * Kanban of Work Plans / Travel Orders eligible for Gate Pass IN/OUT capture
 * with guard-specific search + date filters persisted in the URL.
 *
 * Fetch: GET /api/travel-orders/guard-board (permission-gated to work_plans.gate_pass)
 * Write: PATCH /api/kpi-maintenance/:kpiId/travel-orders/:travelOrderId (gate-pass-visit)
 */
export function GuardGatePassBoard({
  onChanged,
}: {
  onChanged?: () => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const signedInGuard = (session?.user?.name ?? "").trim();

  const [orders, setOrders] = useState<TravelOrderDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [captureError, setCaptureError] = useState<string | null>(null);

  const filters = useMemo(() => parseFilters(searchParams), [searchParams]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/travel-orders/guard-board", {
        cache: "no-store",
        credentials: "same-origin",
      });
      const body = (await res.json().catch(() => ({}))) as {
        travelOrders?: TravelOrderDto[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.error ?? "Could not load guard board.");
      }
      setOrders(Array.isArray(body.travelOrders) ? body.travelOrders : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load guard board.");
      setOrders([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial data fetch on mount
    load();
  }, [load]);

  const filteredOrders = useMemo(() => orders.filter((o) => matchesFilters(o, filters)), [
    orders,
    filters,
  ]);

  const outOrders = filteredOrders.filter((o) => !o.actualDepartureStartedAt);
  const inOrders = filteredOrders.filter(
    (o) => Boolean(o.actualDepartureStartedAt) && !o.actualDepartureEndedAt,
  );

  const setFilter = (name: string, value: string | null) => {
    updateUrlParam(name, value);
    router.refresh();
  };

  async function patchGatePass(orderId: string, kpiMaintenanceId: string, body: Record<string, unknown>) {
    if (!isBrowserOnline()) {
      setCaptureError("You are offline. Start/End capture requires a connection.");
      return null;
    }
    try {
      const res = await fetchTravelOrderWithTimeout(
        `/api/kpi-maintenance/${encodeURIComponent(kpiMaintenanceId)}/travel-orders/${encodeURIComponent(orderId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
        30_000,
      );
      const payload = (await res.json().catch(() => ({}))) as {
        travelOrder?: TravelOrderDto;
        error?: string;
      };
      if (!res.ok || !payload.travelOrder) {
        throw new Error(payload.error ?? "Could not update Gate Pass.");
      }
      setOrders((prev) =>
        prev.map((o) => (o.id === orderId ? payload.travelOrder! : o)),
      );
      void onChanged?.();
      return payload.travelOrder;
    } catch (err) {
      if (isTravelOrderNetworkFailure(err)) {
        setCaptureError("You are offline. Start/End will retry when you reconnect.");
        return null;
      }
      setCaptureError(err instanceof Error ? err.message : "Could not update Gate Pass.");
      return null;
    }
  }

  async function captureActual(order: TravelOrderDto, visitAction: "start" | "end") {
    const key = order.id;
    setBusy((prev) => ({ ...prev, [key]: true }));
    setCaptureError(null);
    try {
      const gps = await readDeviceGps();
      const signedIn = signedInGuard.trim();
      const startGuardOnDuty =
        visitAction === "start" && signedIn ? signedIn : order.gatePassStartGuardOnDuty ?? "";
      const endGuardOnDuty =
        visitAction === "end" && signedIn ? signedIn : order.gatePassEndGuardOnDuty ?? "";

      await patchGatePass(order.id, order.kpiMaintenanceId ?? "", {
        action: "gate-pass-visit",
        gatePass: {
          visitAction,
          latitude: gps.latitude,
          longitude: gps.longitude,
          capturedAt: new Date().toISOString(),
          startGuardOnDuty,
          endGuardOnDuty,
        },
      });
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : "Could not capture GPS for Gate Pass.");
    } finally {
      setBusy((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  }

  const activeFiltersCount =
    (filters.search ? 1 : 0) +
    (filters.focus !== "all" ? 1 : 0) +
    (filters.departure !== "all" ? 1 : 0) +
    (filters.arrival !== "all" ? 1 : 0) +
    (filters.prepared !== "all" ? 1 : 0);

  return (
    <section className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-orange-700 dark:text-orange-400">
            Gate Pass Board
          </p>
          <h2 className="mt-1 text-lg font-bold tracking-tight text-zinc-900 dark:text-zinc-50 sm:text-xl">
            Guard Kiosk — IN / OUT
          </h2>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Capture departure START (OUT) and END (IN) for approved trips with a Gate Pass. GPS +
            guard on duty are stamped on each capture.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={load}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:hover:bg-zinc-900"
        >
          {loading ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
          Refresh
        </button>
      </div>

      {error ? (
        <div className="rounded-lg border border-red-400/40 bg-red-500/10 p-3 text-sm text-red-900 dark:border-red-500/30 dark:bg-red-900/10 dark:text-red-100">
          {error}
        </div>
      ) : null}

      {/* Search + filter bar */}
      <div className="rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-950/60">
        <div className="grid gap-3 sm:grid-cols-12">
          <div className="sm:col-span-4 space-y-2">
            <Label htmlFor="guard-search" className="text-[10px] font-bold uppercase tracking-wide text-zinc-500">
              Search
            </Label>
            <Input
              id="guard-search"
              placeholder="Activity, requestor, personnel, location…"
              value={filters.search}
              onChange={(e) => {
                updateUrlParam("search", e.target.value);
                router.refresh();
              }}
              className="text-xs"
            />
          </div>

          <div className="sm:col-span-2 space-y-2">
            <Label htmlFor="guard-focus" className="text-[10px] font-bold uppercase tracking-wide text-zinc-500">
              Board focus
            </Label>
            <Select
              onValueChange={(v) => setFilter("focus", v === "all" ? null : v)}
              defaultValue={filters.focus === "all" ? "all" : filters.focus}
            >
              <SelectTrigger className="text-xs">
                <SelectValue placeholder={filters.focus === "all" ? "All" : filters.focus === "in" ? "Needs END" : "Needs START"} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="in">Needs END</SelectItem>
                <SelectItem value="out">Needs START</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="sm:col-span-2 space-y-2">
            <Label htmlFor="guard-dep" className="text-[10px] font-bold uppercase tracking-wide text-zinc-500">
              Est. Departure
            </Label>
            <Select
              onValueChange={(v) => {
                setFilter("dep", v);
                if (v !== "custom") {
                  updateUrlParam("depFrom", null);
                  updateUrlParam("depTo", null);
                }
              }}
              defaultValue={filters.departure}
            >
              <SelectTrigger className="text-xs">
                <SelectValue placeholder={filters.departure} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="today">Today</SelectItem>
                <SelectItem value="next7">Next 7 days</SelectItem>
                <SelectItem value="overdue">Overdue</SelectItem>
                <SelectItem value="custom">Custom</SelectItem>
              </SelectContent>
            </Select>
            {filters.departure === "custom" && (
              <div className="flex gap-1">
                <Input
                  type="date"
                  value={filters.departureFrom ?? ""}
                  onChange={(e) => updateUrlParam("depFrom", e.target.value || null)}
                  className="text-xs flex-1"
                />
                <Input
                  type="date"
                  value={filters.departureTo ?? ""}
                  onChange={(e) => updateUrlParam("depTo", e.target.value || null)}
                  className="text-xs flex-1"
                />
              </div>
            )}
          </div>

          <div className="sm:col-span-2 space-y-2">
            <Label htmlFor="guard-arr" className="text-[10px] font-bold uppercase tracking-wide text-zinc-500">
              Est. Arrival
            </Label>
            <Select
              onValueChange={(v) => {
                setFilter("arr", v);
                if (v !== "custom") {
                  updateUrlParam("arrFrom", null);
                  updateUrlParam("arrTo", null);
                }
              }}
              defaultValue={filters.arrival}
            >
              <SelectTrigger className="text-xs">
                <SelectValue placeholder={filters.arrival} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="today">Today</SelectItem>
                <SelectItem value="next7">Next 7 days</SelectItem>
                <SelectItem value="overdue">Overdue</SelectItem>
                <SelectItem value="custom">Custom</SelectItem>
              </SelectContent>
            </Select>
            {filters.arrival === "custom" && (
              <div className="flex gap-1">
                <Input
                  type="date"
                  value={filters.arrivalFrom ?? ""}
                  onChange={(e) => updateUrlParam("arrFrom", e.target.value || null)}
                  className="text-xs flex-1"
                />
                <Input
                  type="date"
                  value={filters.arrivalTo ?? ""}
                  onChange={(e) => updateUrlParam("arrTo", e.target.value || null)}
                  className="text-xs flex-1"
                />
              </div>
            )}
          </div>

          <div className="sm:col-span-2 space-y-2">
            <Label htmlFor="guard-prepared" className="text-[10px] font-bold uppercase tracking-wide text-zinc-500">
              Date Prepared
            </Label>
            <Select
              onValueChange={(v) => {
                setFilter("prepared", v);
                if (v !== "custom") {
                  updateUrlParam("preparedFrom", null);
                  updateUrlParam("preparedTo", null);
                }
              }}
              defaultValue={filters.prepared}
            >
              <SelectTrigger className="text-xs">
                <SelectValue placeholder={filters.prepared} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="today">Today</SelectItem>
                <SelectItem value="next7">Next 7 days</SelectItem>
                <SelectItem value="custom">Custom</SelectItem>
              </SelectContent>
            </Select>
            {filters.prepared === "custom" && (
              <div className="flex gap-1">
                <Input
                  type="date"
                  value={filters.preparedFrom ?? ""}
                  onChange={(e) => updateUrlParam("preparedFrom", e.target.value || null)}
                  className="text-xs flex-1"
                />
                <Input
                  type="date"
                  value={filters.preparedTo ?? ""}
                  onChange={(e) => updateUrlParam("preparedTo", e.target.value || null)}
                  className="text-xs flex-1"
                />
              </div>
            )}
          </div>
        </div>

        {activeFiltersCount > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-1 text-[10px] text-zinc-500 dark:text-zinc-400">
            <span className="font-semibold">Active filters:</span>{" "}
            {filters.search && <span className="bg-orange-50 text-orange-800 dark:bg-orange-900/30 dark:text-orange-200 px-2 py-0.5 rounded">search: &quot;{filters.search}&quot;</span>}
            {filters.focus !== "all" && (
              <span className="bg-orange-50 text-orange-800 dark:bg-orange-900/30 dark:text-orange-200 px-2 py-0.5 rounded">
                focus: {filters.focus}
              </span>
            )}
            {filters.departure !== "all" && (
              <span className="bg-orange-50 text-orange-800 dark:bg-orange-900/30 dark:text-orange-200 px-2 py-0.5 rounded">
                dep: {filters.departure}
              </span>
            )}
            {filters.arrival !== "all" && (
              <span className="bg-orange-50 text-orange-800 dark:bg-orange-900/30 dark:text-orange-200 px-2 py-0.5 rounded">
                arr: {filters.arrival}
              </span>
            )}
            {filters.prepared !== "all" && (
              <span className="bg-orange-50 text-orange-800 dark:bg-orange-900/30 dark:text-orange-200 px-2 py-0.5 rounded">
                prepared: {filters.prepared}
              </span>
            )}
          </div>
        )}
      </div>

      {loading ? (
        <div className="rounded-lg border border-dashed border-zinc-300 bg-zinc-50 p-6 text-center text-xs text-zinc-500 dark:border-zinc-700 dark:bg-zinc-950/50 dark:text-zinc-400">
          Loading gate-pass trips…
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {[
            { column: "out" as BoardColumn, items: outOrders },
            { column: "in" as BoardColumn, items: inOrders },
          ].map((section) => (
            <section
              key={section.column}
              className="rounded-xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-950/60"
            >
              <div className="flex items-center justify-between gap-2 mb-3">
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-600 dark:text-zinc-500">
                  {columnTitle(section.column)} <span className="normal-case text-zinc-400">({section.items.length})</span>
                </span>
              </div>

              {section.items.length === 0 ? (
                <div className="rounded-lg border border-dashed border-zinc-200 bg-zinc-50 px-3 py-3 text-center text-[11px] text-zinc-500 dark:border-zinc-700/50 dark:bg-zinc-900/40 dark:text-zinc-400">
                  {columnPlaceholder(section.column)}
                </div>
              ) : (
                <div className="space-y-2">
                  {section.items.map((order) => {
                    const started = Boolean(order.actualDepartureStartedAt);
                    const isBusy = Boolean(busy[order.id]);
                    const visitAction: "start" | "end" = started ? "end" : "start";
                    const actionLabel = started ? "END" : "START";
                    const actionVariant = started ? "outline" : "default";
                    const actionDisabled = isBusy;
                    return (
                      <article
                        key={order.id}
                        className={cn(
                          "rounded-lg border p-3 mb-2 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950/40",
                          !started
                            ? "border-orange-200 dark:border-orange-900/30"
                            : "border-emerald-200 dark:border-emerald-900/30",
                        )}
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                              {order.orderRequest || "Travel Order"}
                            </p>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-200">
                              {order.status}
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-600 dark:text-zinc-400 truncate">
                            Requestor: {order.createdByAgent?.name || order.createdByAgentId || "—"}
                          </p>
                          {(order.travelers ?? []).length > 0 ? (
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                              Personnel: {(order.travelers ?? []).map((t) => t.name).join(", ")}
                            </p>
                          ) : null}
                          {(order.locations ?? []).length > 0 ? (
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                              Locations: {(order.locations ?? []).map((l) => l.label).join(", ")}
                            </p>
                          ) : null}
                          {order.estDepartureAt ? (
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                              Est. Departure:{new Date(order.estDepartureAt).toLocaleString()}
                            </p>
                          ) : null}
                          {order.estArrivalAt ? (
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                              Est. Arrival: {new Date(order.estArrivalAt).toLocaleString()}
                            </p>
                          ) : null}
                          {order.vehicle ? (
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                              Vehicle: {order.vehicle}
                              {order.driverPresent && order.driverAgent?.name
                                ? ` · Driver: ${order.driverAgent.name}`
                                : ""}
                            </p>
                          ) : null}
                          {started ? (
                            <div className="space-y-1 pt-1">
                              <p className="text-[11px] text-orange-700 dark:text-orange-300 font-medium">
                                IN at {formatCapturedAt(order.actualDepartureStartedAt ?? null)}
                              </p>
                              {order.gatePassStartGuardOnDuty && (
                                <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                                  Guard on Duty: {order.gatePassStartGuardOnDuty}
                                </p>
                              )}
                            </div>
                          ) : null}

                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant={actionVariant}
                              disabled={actionDisabled}
                              onClick={() => void captureActual(order, visitAction)}
                              className={cn(
                                "min-h-12 w-full rounded-xl text-base font-bold sm:w-auto sm:px-8",
                                !started
                                  ? "bg-orange-600 text-white hover:bg-orange-500 disabled:opacity-45"
                                  : "border-emerald-500/50 bg-emerald-500/10 text-emerald-800 hover:bg-emerald-500/20 disabled:opacity-45 dark:text-emerald-200",
                              )}
                            >
                              {isBusy ? (
                                <Loader2 className="mr-1 size-3 animate-spin" aria-hidden />
                              ) : null}
                              {actionLabel}
                            </Button>
                            {started && order.actualDepartureStartedLatitude != null && order.actualDepartureStartedLongitude != null ? (
                              <button
                                type="button"
                                onClick={() => {
                                  // noop: map pin would be opened from the captured detail
                                }}
                                className="text-[10px] text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 underline"
                              >
                                <MapPin className="mr-1 size-3" aria-hidden />
                                IN GPS
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      {captureError ? (
        <div className="mt-3 rounded-lg border border-red-400/40 bg-red-500/10 p-3 text-xs text-red-900 dark:border-red-500/30 dark:bg-red-900/10 dark:text-red-100">
          {captureError}
        </div>
      ) : null}

      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
        OUT: capture departure START (GPS + guard on duty). IN: capture return END; the server
        rejects an End earlier than the Start. Completed trips leave the board.
      </p>
    </section>
  );
}
