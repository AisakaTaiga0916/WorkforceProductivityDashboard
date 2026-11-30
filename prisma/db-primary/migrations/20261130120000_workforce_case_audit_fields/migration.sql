-- Case audit enrichment: actor label, from/to status, reviewedAt.

ALTER TABLE "workforce_cases" ADD COLUMN IF NOT EXISTS "reviewed_at" TIMESTAMPTZ(3);

ALTER TABLE "workforce_case_events" ADD COLUMN IF NOT EXISTS "actor_label" TEXT;
ALTER TABLE "workforce_case_events" ADD COLUMN IF NOT EXISTS "from_status" TEXT;
ALTER TABLE "workforce_case_events" ADD COLUMN IF NOT EXISTS "to_status" TEXT;
