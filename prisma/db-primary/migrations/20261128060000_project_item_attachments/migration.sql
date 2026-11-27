-- Project item attachments (clipboard / drop / browse uploads).
ALTER TABLE "project_items" ADD COLUMN IF NOT EXISTS "attachments" JSONB;
