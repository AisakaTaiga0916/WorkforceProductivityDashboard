import { NextResponse } from "next/server";
import {
  getPlatformSettingJson,
  setPlatformSettingJson,
} from "@/lib/platform-settings";
import { withTtlCache, invalidateTtlCache } from "@/lib/ttl-cache";
import {
  CASES_FEATURE_FLAGS_KEY,
  DEFAULT_CASES_FEATURE_FLAGS,
  parseCasesFeatureFlags,
  type CasesFeatureFlags,
} from "@/modules/platform/settings/cases-feature-flags";
import type { WorkforceCaseType } from "@/modules/workforce/cases/types";

const CACHE_KEY = `platform-setting:${CASES_FEATURE_FLAGS_KEY}:v1`;
const CACHE_TTL_MS = 30_000;

export async function getCasesFeatureFlags(): Promise<CasesFeatureFlags> {
  return withTtlCache(CACHE_KEY, CACHE_TTL_MS, async () => {
    const raw = await getPlatformSettingJson(CASES_FEATURE_FLAGS_KEY);
    return parseCasesFeatureFlags(raw ?? DEFAULT_CASES_FEATURE_FLAGS);
  });
}

export async function setCasesFeatureFlags(
  next: CasesFeatureFlags,
): Promise<CasesFeatureFlags> {
  const parsed = parseCasesFeatureFlags(next);
  await setPlatformSettingJson(CASES_FEATURE_FLAGS_KEY, parsed);
  invalidateTtlCache(CACHE_KEY);
  return parsed;
}

export async function isCasesTypeEnabled(type: WorkforceCaseType): Promise<boolean> {
  const flags = await getCasesFeatureFlags();
  return type === "IR" ? flags.irEnabled === true : flags.nteEnabled === true;
}

/** 403 when IR/NTE type is disabled in Cases settings; null when enabled. */
export async function casesTypeDisabledResponse(
  type: WorkforceCaseType,
): Promise<NextResponse | null> {
  if (await isCasesTypeEnabled(type)) return null;
  const label = type === "IR" ? "Incident Report" : "Notice to Explain";
  return NextResponse.json(
    {
      error: `${label} is turned off in Cases settings.`,
      code: "CASES_TYPE_DISABLED",
      type,
    },
    { status: 403 },
  );
}
