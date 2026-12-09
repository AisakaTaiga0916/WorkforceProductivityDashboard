import {
  getPlatformSettingJson,
  setPlatformSettingJson,
} from "@/lib/platform-settings";
import { invalidateTtlCache, withTtlCache } from "@/lib/ttl-cache";
import {
  DEFAULT_WORK_PLAN_APPROVAL_SETTINGS,
  parseWorkPlanApprovalSettings,
  WORK_PLAN_APPROVAL_SETTING_KEY,
  type WorkPlanApprovalSettings,
} from "@/modules/platform/settings/work-plan-approval-settings";

const CACHE_KEY = `platform-setting:${WORK_PLAN_APPROVAL_SETTING_KEY}:v1`;
const CACHE_TTL_MS = 30_000;

export async function getWorkPlanApprovalSettings(): Promise<WorkPlanApprovalSettings> {
  return withTtlCache(CACHE_KEY, CACHE_TTL_MS, async () => {
    const raw = await getPlatformSettingJson(WORK_PLAN_APPROVAL_SETTING_KEY);
    return parseWorkPlanApprovalSettings(
      raw ?? DEFAULT_WORK_PLAN_APPROVAL_SETTINGS,
    );
  });
}

export async function setWorkPlanApprovalSettings(
  next: WorkPlanApprovalSettings,
): Promise<WorkPlanApprovalSettings> {
  const parsed = parseWorkPlanApprovalSettings(next);
  await setPlatformSettingJson(WORK_PLAN_APPROVAL_SETTING_KEY, parsed);
  invalidateTtlCache(CACHE_KEY);
  return parsed;
}
