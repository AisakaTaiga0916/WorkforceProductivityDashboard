/** Tenant-wide thresholds that affect Work Plan approval routing. */
export const WORK_PLAN_APPROVAL_SETTING_KEY = "work_plan_approval_routing";

export type WorkPlanApprovalSettings = {
  /** Budget strictly above this amount adds the selected team's parent approver. */
  parentBudgetThreshold: number;
};

export const DEFAULT_WORK_PLAN_APPROVAL_SETTINGS: WorkPlanApprovalSettings = {
  parentBudgetThreshold: 3001,
};

export function parseWorkPlanApprovalSettings(
  raw: unknown,
): WorkPlanApprovalSettings {
  const value =
    raw && typeof raw === "object"
      ? (raw as { parentBudgetThreshold?: unknown }).parentBudgetThreshold
      : undefined;
  const threshold = typeof value === "number" ? value : Number.NaN;
  return {
    parentBudgetThreshold:
      Number.isFinite(threshold) && threshold >= 0
        ? threshold
        : DEFAULT_WORK_PLAN_APPROVAL_SETTINGS.parentBudgetThreshold,
  };
}
