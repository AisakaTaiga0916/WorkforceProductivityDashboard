import { NextResponse } from "next/server";
import { requirePermission } from "@/modules/platform/rbac/permissions";
import {
  DEFAULT_CASES_FEATURE_FLAGS,
  parseCasesFeatureFlags,
} from "@/modules/platform/settings/cases-feature-flags";
import {
  getCasesFeatureFlags,
  setCasesFeatureFlags,
} from "@/modules/platform/settings/cases-feature-flags-db";

/** GET/PUT Cases IR/NTE feature flags (SuperAdmin settings). */
export async function GET() {
  const { unauthorized } = await requirePermission("settings.read");
  if (unauthorized) return unauthorized;
  const flags = await getCasesFeatureFlags();
  return NextResponse.json({ flags });
}

export async function PUT(req: Request) {
  const { unauthorized } = await requirePermission("settings.update");
  if (unauthorized) return unauthorized;
  const body = (await req.json().catch(() => ({}))) as { flags?: unknown };
  const parsed = parseCasesFeatureFlags(body.flags ?? DEFAULT_CASES_FEATURE_FLAGS);
  const flags = await setCasesFeatureFlags(parsed);
  return NextResponse.json({ flags });
}
