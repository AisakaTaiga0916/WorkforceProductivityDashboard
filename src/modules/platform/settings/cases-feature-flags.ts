/** Platform setting: Workforce Cases (IR / NTE) feature flags — separate from request-type toggles. */

export const CASES_FEATURE_FLAGS_KEY = "cases_feature_flags";

export type CasesFeatureFlags = {
  /** When false, Incident Report cannot be issued (drafts may still exist). */
  irEnabled: boolean;
  /** When false, Notice to Explain cannot be issued. */
  nteEnabled: boolean;
  /** Default working days for NTE respondBy when issuer omits a deadline (0 = require explicit). */
  nteDefaultRespondDays: number;
};

export const DEFAULT_CASES_FEATURE_FLAGS: CasesFeatureFlags = {
  irEnabled: false,
  nteEnabled: false,
  nteDefaultRespondDays: 5,
};

export function parseCasesFeatureFlags(raw: unknown): CasesFeatureFlags {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_CASES_FEATURE_FLAGS };
  const o = raw as Record<string, unknown>;
  const daysRaw = o.nteDefaultRespondDays;
  const days =
    typeof daysRaw === "number" && Number.isFinite(daysRaw)
      ? Math.max(0, Math.min(60, Math.floor(daysRaw)))
      : DEFAULT_CASES_FEATURE_FLAGS.nteDefaultRespondDays;
  return {
    irEnabled: typeof o.irEnabled === "boolean" ? o.irEnabled : DEFAULT_CASES_FEATURE_FLAGS.irEnabled,
    nteEnabled: typeof o.nteEnabled === "boolean" ? o.nteEnabled : DEFAULT_CASES_FEATURE_FLAGS.nteEnabled,
    nteDefaultRespondDays: days,
  };
}
