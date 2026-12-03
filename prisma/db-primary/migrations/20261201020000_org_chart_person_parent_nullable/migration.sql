-- Allow leader-chain roots: null parent = top of chain (display only).
ALTER TABLE "org_chart_person_parents"
  ALTER COLUMN "parent_merged_source_user_id" DROP NOT NULL;
