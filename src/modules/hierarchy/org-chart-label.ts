/** Presentation-only note on the org chart. Not a team and not an approver. */
export type OrgChartLabelRow = {
  id: string;
  companyId: string;
  companyName: string | null;
  title: string;
  body: string | null;
  /** Percentage of the chart canvas, 0–100. */
  posX: number;
  posY: number;
};

export function clampLabelPercent(value: unknown, fallback = 8) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(0, n));
}
