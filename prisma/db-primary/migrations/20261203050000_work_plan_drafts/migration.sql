-- Server-saved Work Plan intake drafts (resume from any device).
CREATE TABLE "work_plan_drafts" (
    "id" TEXT NOT NULL,
    "owner_agent_id" TEXT NOT NULL,
    "company_team_id" TEXT,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_plan_drafts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "work_plan_drafts_owner_agent_id_updated_at_idx" ON "work_plan_drafts"("owner_agent_id", "updated_at");

ALTER TABLE "work_plan_drafts" ADD CONSTRAINT "work_plan_drafts_owner_agent_id_fkey" FOREIGN KEY ("owner_agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
