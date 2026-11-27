-- Multi-assignee support for project items (Admin/SA).
CREATE TABLE IF NOT EXISTS "project_item_assignees" (
    "id" TEXT NOT NULL,
    "project_item_id" TEXT NOT NULL,
    "agent_id" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_item_assignees_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "project_item_assignees_project_item_id_agent_id_key"
  ON "project_item_assignees"("project_item_id", "agent_id");

CREATE INDEX IF NOT EXISTS "project_item_assignees_agent_id_idx"
  ON "project_item_assignees"("agent_id");

CREATE INDEX IF NOT EXISTS "project_item_assignees_project_item_id_sort_order_idx"
  ON "project_item_assignees"("project_item_id", "sort_order");

ALTER TABLE "project_item_assignees"
  ADD CONSTRAINT "project_item_assignees_project_item_id_fkey"
  FOREIGN KEY ("project_item_id") REFERENCES "project_items"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "project_item_assignees"
  ADD CONSTRAINT "project_item_assignees_agent_id_fkey"
  FOREIGN KEY ("agent_id") REFERENCES "agents"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill primary assignee into the junction table.
INSERT INTO "project_item_assignees" ("id", "project_item_id", "agent_id", "sort_order", "created_at")
SELECT
  md5(random()::text || clock_timestamp()::text || "id"),
  "id",
  "assigned_agent_id",
  0,
  CURRENT_TIMESTAMP
FROM "project_items"
WHERE "assigned_agent_id" IS NOT NULL
ON CONFLICT ("project_item_id", "agent_id") DO NOTHING;
