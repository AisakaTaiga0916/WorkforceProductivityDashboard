-- Officer-in-Charge assignments for org-chart teams (1+ per team).
CREATE TABLE "org_chart_section_oics" (
    "id" TEXT NOT NULL,
    "section_id" TEXT NOT NULL,
    "node_id" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "org_chart_section_oics_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "org_chart_section_oics_section_id_node_id_key" ON "org_chart_section_oics"("section_id", "node_id");
CREATE INDEX "org_chart_section_oics_node_id_idx" ON "org_chart_section_oics"("node_id");
CREATE INDEX "org_chart_section_oics_section_id_sort_order_idx" ON "org_chart_section_oics"("section_id", "sort_order");

ALTER TABLE "org_chart_section_oics" ADD CONSTRAINT "org_chart_section_oics_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "org_chart_sections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "org_chart_section_oics" ADD CONSTRAINT "org_chart_section_oics_node_id_fkey" FOREIGN KEY ("node_id") REFERENCES "org_chart_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
