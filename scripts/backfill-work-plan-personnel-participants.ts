/** Add already-saved Work Plan personnel to traveler IDs. Dry-run unless --apply. */
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());
async function main() {
  const { prisma } = await import("../src/modules/platform/db/prisma");
  const { collectWorkPlanParticipantAgentIds } =
    await import("../src/modules/work-plans/work-plan-participants");
  const rows = await prisma.travelOrder.findMany({
    select: {
      id: true,
      workPlanMeta: true,
      createdByAgentId: true,
      travelerAgentIds: true,
      updatedAt: true,
    },
  });
  let plans = 0,
    added = 0,
    updated = 0;
  for (const row of rows) {
    if (
      !row.workPlanMeta ||
      typeof row.workPlanMeta !== "object" ||
      !Array.isArray((row.workPlanMeta as Record<string, unknown>).personnel)
    )
      continue;
    const saved = Array.isArray(row.travelerAgentIds)
      ? row.travelerAgentIds.filter(
          (id): id is string => typeof id === "string",
        )
      : [];
    const next = collectWorkPlanParticipantAgentIds(
      row.workPlanMeta,
      row.createdByAgentId,
      saved,
    );
    const missing = next.filter((id) => !saved.includes(id));
    if (!missing.length) continue;
    const valid = await prisma.agent.findMany({
      where: { id: { in: missing } },
      select: { id: true },
    });
    if (!valid.length) continue;
    const repaired = [
      ...new Set([...saved, ...valid.map((agent) => agent.id)]),
    ];
    plans++;
    added += repaired.length - saved.length;
    if (process.argv.includes("--apply")) {
      const result = await prisma.travelOrder.updateMany({
        where: {
          id: row.id,
          updatedAt: row.updatedAt,
          travelerAgentIds: { equals: row.travelerAgentIds ?? [] },
        },
        data: { travelerAgentIds: repaired, updatedAt: row.updatedAt },
      });
      updated += result.count;
    }
  }
  console.log(
    JSON.stringify({
      mode: process.argv.includes("--apply") ? "apply" : "dry-run",
      plans,
      participantLinksToAdd: added,
      updated,
    }),
  );
  await prisma.$disconnect();
}
main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
