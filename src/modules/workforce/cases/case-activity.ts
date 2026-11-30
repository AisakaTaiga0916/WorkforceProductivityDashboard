import { prismaPrimary as prisma } from "@/modules/platform/db/prisma";
import type {
  WorkforceCaseEventKind,
  WorkforceCaseStatus,
} from "@/modules/workforce/cases/types";

export type CaseActivityRow = {
  id: string;
  caseId: string;
  kind: string;
  summary: string;
  detail: string | null;
  actorAgentId: string | null;
  actorLabel: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  createdAt: string;
};

type TxClient = {
  workforceCaseEvent: {
    create: (args: {
      data: {
        caseId: string;
        kind: string;
        summary: string;
        detail?: string | null;
        actorAgentId?: string | null;
        actorLabel?: string | null;
        fromStatus?: string | null;
        toStatus?: string | null;
      };
    }) => Promise<{ id: string }>;
    findMany: (args: {
      where: { caseId: string };
      orderBy: { createdAt: "desc" };
      take: number;
      include?: { actorAgent: { select: { id: true; name: true; email: true } } };
    }) => Promise<
      Array<{
        id: string;
        caseId: string;
        kind: string;
        summary: string;
        detail: string | null;
        actorAgentId: string | null;
        actorLabel: string | null;
        fromStatus: string | null;
        toStatus: string | null;
        createdAt: Date;
      }>
    >;
  };
};

function client(tx?: TxClient): TxClient {
  return (tx ?? (prisma as unknown as TxClient)) as TxClient;
}

/** Append-only case audit row (call only after a successful transition write). */
export async function logCaseActivity(input: {
  caseId: string;
  actorId?: string | null;
  actorLabel?: string | null;
  action: WorkforceCaseEventKind | string;
  summary: string;
  detail?: string | null;
  fromStatus?: WorkforceCaseStatus | string | null;
  toStatus?: WorkforceCaseStatus | string | null;
  tx?: TxClient;
}): Promise<void> {
  const summary = input.summary.trim();
  if (!input.caseId || !summary) return;
  await client(input.tx).workforceCaseEvent.create({
    data: {
      caseId: input.caseId,
      kind: String(input.action),
      summary,
      detail: input.detail?.trim() || null,
      actorAgentId: input.actorId ?? null,
      actorLabel: input.actorLabel?.trim() || null,
      fromStatus: input.fromStatus ? String(input.fromStatus) : null,
      toStatus: input.toStatus ? String(input.toStatus) : null,
    },
  });
}

/** Newest-first activity timeline for a case. */
export async function listCaseActivities(
  caseId: string,
  take = 100,
): Promise<CaseActivityRow[]> {
  const limit = Math.min(Math.max(take, 1), 200);
  const rows = await client().workforceCaseEvent.findMany({
    where: { caseId },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return rows.map((row) => ({
    id: row.id,
    caseId: row.caseId,
    kind: row.kind,
    summary: row.summary,
    detail: row.detail,
    actorAgentId: row.actorAgentId,
    actorLabel: row.actorLabel,
    fromStatus: row.fromStatus,
    toStatus: row.toStatus,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function resolveCaseActorLabel(agentId: string): Promise<string> {
  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    select: { name: true, email: true },
  });
  return agent?.name?.trim() || agent?.email?.trim() || agentId;
}
