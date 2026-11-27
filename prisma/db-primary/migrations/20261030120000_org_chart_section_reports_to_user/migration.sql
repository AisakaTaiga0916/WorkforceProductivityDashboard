-- Workforce chart: a team may report to a person in the same company.
-- Display only; approvals keep reading reports_to_node_id / head_node_id.

ALTER TABLE "org_chart_sections"
  ADD COLUMN IF NOT EXISTS "reports_to_user_id" TEXT;

CREATE INDEX IF NOT EXISTS "org_chart_sections_reports_to_user_id_idx"
  ON "org_chart_sections"("reports_to_user_id");
