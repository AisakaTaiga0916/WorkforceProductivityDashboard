-- Workforce chart leader chain: person reports to person within one company.
-- Display only; approval paths keep reading org_chart_nodes.parent_id.

CREATE TABLE IF NOT EXISTS "org_chart_person_parents" (
  "id" TEXT NOT NULL,
  "company_id" TEXT NOT NULL,
  "merged_source_user_id" TEXT NOT NULL,
  "parent_merged_source_user_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "org_chart_person_parents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "org_chart_person_parents_company_id_merged_source_user_id_key"
  ON "org_chart_person_parents"("company_id", "merged_source_user_id");

CREATE INDEX IF NOT EXISTS "org_chart_person_parents_company_id_parent_merged_source_user_id_idx"
  ON "org_chart_person_parents"("company_id", "parent_merged_source_user_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'org_chart_person_parents_company_id_fkey'
  ) THEN
    ALTER TABLE "org_chart_person_parents"
      ADD CONSTRAINT "org_chart_person_parents_company_id_fkey"
      FOREIGN KEY ("company_id") REFERENCES "teams"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
