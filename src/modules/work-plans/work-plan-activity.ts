import { randomUUID } from "crypto";
import { prisma } from "@/modules/platform/db/prisma";

export type WorkPlanActivityInput = {
  orderId: string;
  kind: string;
  summary: string;
  detail?: Record<string, unknown>;
  actorAgentId?: string | null;
  actorLabel?: string | null;
};

/** Append-only Work Plan execution history. Call only after the mutation succeeds. */
export async function logWorkPlanActivity(input: WorkPlanActivityInput): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO work_plan_events
      (id, order_id, kind, summary, detail, actor_agent_id, actor_label, created_at)
    VALUES
      (${randomUUID().replace(/-/g, "")}, ${input.orderId}, ${input.kind}, ${input.summary},
       ${input.detail ? JSON.stringify(input.detail) : null}::jsonb,
       ${input.actorAgentId ?? null}, ${input.actorLabel ?? null}, NOW())
  `;
}
