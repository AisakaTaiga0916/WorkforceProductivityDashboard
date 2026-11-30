-- Workforce Cases (Incident Report + Notice to Explain).

CREATE TYPE "WorkforceCaseType" AS ENUM ('IR', 'NTE');

CREATE TYPE "WorkforceCaseStatus" AS ENUM (
  'DRAFT',
  'ISSUED',
  'ACKNOWLEDGED',
  'RESPONSE_SUBMITTED',
  'UNDER_REVIEW',
  'CLOSED'
);

CREATE TABLE "workforce_cases" (
    "id" TEXT NOT NULL,
    "case_number" TEXT NOT NULL,
    "type" "WorkforceCaseType" NOT NULL,
    "status" "WorkforceCaseStatus" NOT NULL DEFAULT 'DRAFT',
    "company_team_id" TEXT,
    "title" TEXT NOT NULL,
    "body" JSONB NOT NULL DEFAULT '{}',
    "issued_body" JSONB,
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "response_body" JSONB,
    "respond_by" TIMESTAMPTZ(3),
    "issued_at" TIMESTAMPTZ(3),
    "acknowledged_at" TIMESTAMPTZ(3),
    "response_submitted_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "linked_ir_case_id" TEXT,
    "issuer_agent_id" TEXT NOT NULL,
    "recipient_agent_id" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workforce_cases_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "workforce_case_events" (
    "id" TEXT NOT NULL,
    "case_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "detail" TEXT,
    "actor_agent_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workforce_case_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "workforce_cases_case_number_key" ON "workforce_cases"("case_number");

CREATE INDEX "workforce_cases_status_updated_at_idx" ON "workforce_cases"("status", "updated_at");

CREATE INDEX "workforce_cases_type_status_idx" ON "workforce_cases"("type", "status");

CREATE INDEX "workforce_cases_issuer_agent_id_created_at_idx" ON "workforce_cases"("issuer_agent_id", "created_at");

CREATE INDEX "workforce_cases_recipient_agent_id_status_idx" ON "workforce_cases"("recipient_agent_id", "status");

CREATE INDEX "workforce_cases_company_team_id_status_idx" ON "workforce_cases"("company_team_id", "status");

CREATE INDEX "workforce_cases_respond_by_status_idx" ON "workforce_cases"("respond_by", "status");

CREATE INDEX "workforce_cases_linked_ir_case_id_idx" ON "workforce_cases"("linked_ir_case_id");

CREATE INDEX "workforce_case_events_case_id_created_at_idx" ON "workforce_case_events"("case_id", "created_at");

CREATE INDEX "workforce_case_events_actor_agent_id_created_at_idx" ON "workforce_case_events"("actor_agent_id", "created_at");

ALTER TABLE "workforce_cases" ADD CONSTRAINT "workforce_cases_linked_ir_case_id_fkey" FOREIGN KEY ("linked_ir_case_id") REFERENCES "workforce_cases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "workforce_cases" ADD CONSTRAINT "workforce_cases_issuer_agent_id_fkey" FOREIGN KEY ("issuer_agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "workforce_cases" ADD CONSTRAINT "workforce_cases_recipient_agent_id_fkey" FOREIGN KEY ("recipient_agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "workforce_case_events" ADD CONSTRAINT "workforce_case_events_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "workforce_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "workforce_case_events" ADD CONSTRAINT "workforce_case_events_actor_agent_id_fkey" FOREIGN KEY ("actor_agent_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
