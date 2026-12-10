ALTER TABLE "travel_order_locations"
  ADD COLUMN IF NOT EXISTS "started_gps_unavailable" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "started_gps_note" TEXT,
  ADD COLUMN IF NOT EXISTS "ended_gps_unavailable" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "ended_gps_note" TEXT;

ALTER TABLE "travel_orders"
  ADD COLUMN IF NOT EXISTS "actual_departure_started_gps_unavailable" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "actual_departure_started_gps_note" TEXT,
  ADD COLUMN IF NOT EXISTS "actual_departure_ended_gps_unavailable" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "actual_departure_ended_gps_note" TEXT;

CREATE TABLE IF NOT EXISTS "work_plan_events" (
  "id" TEXT PRIMARY KEY,
  "order_id" TEXT NOT NULL REFERENCES "travel_orders"("id") ON DELETE RESTRICT,
  "kind" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "detail" JSONB,
  "actor_agent_id" TEXT,
  "actor_label" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "work_plan_events_order_id_created_at_idx"
  ON "work_plan_events"("order_id", "created_at");

CREATE OR REPLACE FUNCTION "prevent_work_plan_event_mutation"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'work_plan_events is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "work_plan_events_no_update_delete" ON "work_plan_events";
CREATE TRIGGER "work_plan_events_no_update_delete"
  BEFORE UPDATE OR DELETE ON "work_plan_events"
  FOR EACH ROW EXECUTE FUNCTION "prevent_work_plan_event_mutation"();

