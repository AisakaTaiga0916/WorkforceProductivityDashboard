-- Display-only team lead (separate from head_node_id, which task verification reads)
-- and free-text label cards on the org chart.

ALTER TABLE "org_chart_sections"
  ADD COLUMN IF NOT EXISTS "display_lead_node_id" TEXT;

CREATE INDEX IF NOT EXISTS "org_chart_sections_display_lead_node_id_idx"
  ON "org_chart_sections"("display_lead_node_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'org_chart_sections_display_lead_node_id_fkey'
  ) THEN
    ALTER TABLE "org_chart_sections"
      ADD CONSTRAINT "org_chart_sections_display_lead_node_id_fkey"
      FOREIGN KEY ("display_lead_node_id") REFERENCES "org_chart_nodes"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "org_chart_labels" (
  "id" TEXT NOT NULL,
  "company_id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT,
  "pos_x" DOUBLE PRECISION NOT NULL DEFAULT 8,
  "pos_y" DOUBLE PRECISION NOT NULL DEFAULT 8,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "org_chart_labels_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "org_chart_labels_company_id_idx"
  ON "org_chart_labels"("company_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'org_chart_labels_company_id_fkey'
  ) THEN
    ALTER TABLE "org_chart_labels"
      ADD CONSTRAINT "org_chart_labels_company_id_fkey"
      FOREIGN KEY ("company_id") REFERENCES "teams"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
