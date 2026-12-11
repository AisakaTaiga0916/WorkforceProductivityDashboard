ALTER TABLE tickets
  ADD COLUMN IF NOT EXISTS team_lead_approval_meta JSONB;
