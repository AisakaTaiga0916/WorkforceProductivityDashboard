/**
 * Full wipe of operational data across Primary + Secondary.
 * Keeps users and access (Portal/Auth identities, Agents, Companies, org chart,
 * departments/positions, RBAC, platform settings, board column config).
 *
 * Usage:
 *   npx tsx scripts/wipe-operational-data.ts --confirm
 */
import fs from "node:fs";
import path from "node:path";
import { prismaPrimary } from "../src/modules/platform/db/prisma";
import { withSecondaryWriteClient } from "../src/modules/platform/db/prisma-secondary-write";

const confirm = process.argv.includes("--confirm");

function rmTreeIfExists(target: string): boolean {
  if (!fs.existsSync(target)) return false;
  fs.rmSync(target, { recursive: true, force: true });
  return true;
}

async function wipePrimary() {
  // Child rows first where cascade is incomplete / FKs need clear order.
  const chatReads = await prismaPrimary.chatMessageRead.deleteMany({});
  const chat = await prismaPrimary.chatMessage.deleteMany({});
  const feedback = await prismaPrimary.ticketFeedback.deleteMany({});
  const ticketMsgs = await prismaPrimary.ticketMessage.deleteMany({});
  const ticketActs = await prismaPrimary.ticketActivity.deleteMany({});
  const tickets = await prismaPrimary.ticket.deleteMany({});

  const travelLocs = await prismaPrimary.travelOrderLocation.deleteMany({});
  const travelOrders = await prismaPrimary.travelOrder.deleteMany({});

  const kpiActs = await prismaPrimary.kpiMaintenanceActivity.deleteMany({});
  const kpiSnaps = await prismaPrimary.kpiMaintenancePeriodSnapshot.deleteMany({});
  const kpis = await prismaPrimary.kpiMaintenance.deleteMany({});

  const taskActs = await prismaPrimary.taskActivity.deleteMany({});
  const tasks = await prismaPrimary.taskItem.deleteMany({});

  const projectAssignees = await prismaPrimary.projectItemAssignee.deleteMany({});
  const projectItems = await prismaPrimary.projectItem.deleteMany({});
  const projectPhases = await prismaPrimary.projectPhase.deleteMany({});
  const projectActs = await prismaPrimary.projectActivity.deleteMany({});
  const projects = await prismaPrimary.project.deleteMany({});

  const helpdesk = await prismaPrimary.helpdeskCsvTicket.deleteMany({});

  const caseEvents = await prismaPrimary.workforceCaseEvent.deleteMany({});
  const cases = await prismaPrimary.workforceCase.deleteMany({});

  return {
    chatReads: chatReads.count,
    chat: chat.count,
    feedback: feedback.count,
    ticketMsgs: ticketMsgs.count,
    ticketActs: ticketActs.count,
    tickets: tickets.count,
    travelLocs: travelLocs.count,
    travelOrders: travelOrders.count,
    kpiActs: kpiActs.count,
    kpiSnaps: kpiSnaps.count,
    kpis: kpis.count,
    taskActs: taskActs.count,
    tasks: tasks.count,
    projectAssignees: projectAssignees.count,
    projectItems: projectItems.count,
    projectPhases: projectPhases.count,
    projectActs: projectActs.count,
    projects: projects.count,
    helpdesk: helpdesk.count,
    caseEvents: caseEvents.count,
    cases: cases.count,
  };
}

async function wipeSecondary() {
  return withSecondaryWriteClient(async (db) => {
    const travelers = await db.mergedTravelOrderTraveler.deleteMany({});
    const locations = await db.mergedTravelOrderLocation.deleteMany({});
    const orders = await db.mergedTravelOrder.deleteMany({});

    const effDetails = await db.mergedUserEfficiencyTaskDetail.deleteMany({});
    const eff = await db.mergedUserEfficiencyBreakdown.deleteMany({});
    const averages = await db.mergedKpiUserAverage.deleteMany({});
    const taskActs = await db.mergedTaskActivity.deleteMany({});
    const tasks = await db.mergedTaskItem.deleteMany({});
    const snaps = await db.mergedKpiPeriodSnapshot.deleteMany({});
    const kpis = await db.mergedKpiMaintenance.deleteMany({});
    const attendance = await db.mergedAttendanceClockIn.deleteMany({});

    return {
      travelers: travelers.count,
      locations: locations.count,
      orders: orders.count,
      effDetails: effDetails.count,
      eff: eff.count,
      averages: averages.count,
      taskActs: taskActs.count,
      tasks: tasks.count,
      snaps: snaps.count,
      kpis: kpis.count,
      attendance: attendance.count,
    };
  });
}

function wipeUploads() {
  const root = path.join(process.cwd(), "uploads");
  const removed: string[] = [];
  for (const name of [
    "kpi-maintenance",
    "travel-orders",
    "tickets",
    "projects",
    "chat",
    "attachments",
  ]) {
    const target = path.join(root, name);
    if (rmTreeIfExists(target)) removed.push(name);
  }
  // Any leftover top-level upload trees that are clearly operational.
  if (fs.existsSync(root)) {
    for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      if (["avatars", "logos", "profile", "company-logos"].includes(ent.name)) {
        continue; // identity / branding assets
      }
      const target = path.join(root, ent.name);
      if (rmTreeIfExists(target)) removed.push(ent.name);
    }
  }
  return removed;
}

async function keptCounts() {
  const [
    portalAccounts,
    agents,
    companies,
    roles,
    permissions,
    orgNodes,
    departments,
    positions,
  ] = await Promise.all([
    prismaPrimary.portalAccount.count(),
    prismaPrimary.agent.count(),
    prismaPrimary.company.count(),
    prismaPrimary.role.count(),
    prismaPrimary.permission.count(),
    prismaPrimary.orgChartNode.count(),
    prismaPrimary.department.count(),
    prismaPrimary.position.count(),
  ]);
  return {
    portalAccounts,
    agents,
    companies,
    roles,
    permissions,
    orgNodes,
    departments,
    positions,
  };
}

async function main() {
  if (!confirm) {
    console.error(
      "Refusing to wipe. Re-run with --confirm after reviewing keep/wipe scope.",
    );
    process.exit(1);
  }

  console.log("[wipe] starting operational wipe (users/access preserved)…");
  const beforeKept = await keptCounts();
  console.log("[wipe] kept-before", beforeKept);

  const primary = await wipePrimary();
  console.log("[wipe] primary", primary);

  const secondary = await wipeSecondary();
  console.log("[wipe] secondary", secondary);

  const uploads = wipeUploads();
  console.log("[wipe] uploads-removed", uploads);

  const afterKept = await keptCounts();
  console.log("[wipe] kept-after", afterKept);
  console.log("[wipe] done");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prismaPrimary.$disconnect().catch(() => undefined);
  });
