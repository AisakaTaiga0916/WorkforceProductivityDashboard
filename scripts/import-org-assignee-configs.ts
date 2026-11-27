/**
 * Restore Org Chart / company assignees / platform configs from an export JSON.
 *
 * Usage:
 *   npx tsx scripts/import-org-assignee-configs.ts
 *   npx tsx scripts/import-org-assignee-configs.ts --file backups/org-config/org-assignee-configs-latest.json
 *   npx tsx scripts/import-org-assignee-configs.ts --dry-run
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PrismaClient, type Prisma } from "@prisma/client/primary";

const prisma = new PrismaClient();

type JsonRecord = Record<string, unknown>;

function argFlag(name: string): boolean {
  return process.argv.includes(name);
}

function argValue(name: string): string | undefined {
  const idx = process.argv.indexOf(name);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

function asString(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s : null;
}

function asDate(v: unknown): Date | undefined {
  if (v == null) return undefined;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function asBigInt(v: unknown): bigint | null {
  if (v == null || v === "") return null;
  try {
    return BigInt(String(v));
  } catch {
    return null;
  }
}

function stripRelations<T extends JsonRecord>(row: T, extraKeys: string[] = []): Omit<T, string> {
  const drop = new Set([
    "team",
    "companyTeam",
    "company",
    "staffDesignatedCompany",
    "assignedAgent",
    "verifierAgent",
    ...extraKeys,
  ]);
  const out: JsonRecord = {};
  for (const [k, v] of Object.entries(row)) {
    if (drop.has(k)) continue;
    out[k] = v;
  }
  return out as Omit<T, string>;
}

async function upsertCompanies(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  for (const raw of rows) {
    const id = asString(raw.id);
    const name = asString(raw.name);
    if (!id || !name) continue;
    const data = {
      name,
      description: asString(raw.description),
      logoPath: asString(raw.logoPath),
      hrisCompanyId: asBigInt(raw.hrisCompanyId),
      createdAt: asDate(raw.createdAt),
    };
    if (!dryRun) {
      await prisma.company.upsert({
        where: { id },
        create: { id, ...data, isActive: true, sortOrder: 0, aliases: [] },
        update: {
          name: data.name,
          description: data.description,
          logoPath: data.logoPath,
          hrisCompanyId: data.hrisCompanyId,
        },
      });
    }
    n += 1;
  }
  return n;
}

async function upsertDepartments(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  for (const raw of rows) {
    const id = asString(raw.id);
    const name = asString(raw.name);
    const companyTeamId = asString(raw.companyTeamId);
    if (!id || !name || !companyTeamId) continue;
    if (!dryRun) {
      await prisma.department.upsert({
        where: { id },
        create: {
          id,
          name,
          companyTeamId,
          isActive: raw.isActive !== false,
          logoPath: asString(raw.logoPath),
          createdAt: asDate(raw.createdAt),
        },
        update: {
          name,
          companyTeamId,
          isActive: raw.isActive !== false,
          logoPath: asString(raw.logoPath),
        },
      });
    }
    n += 1;
  }
  return n;
}

async function upsertAgents(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  for (const raw of rows) {
    const clean = stripRelations(raw);
    const id = asString(clean.id);
    const name = asString(clean.name);
    const email = asString(clean.email)?.toLowerCase();
    const teamId = asString(clean.teamId);
    if (!id || !name || !email || !teamId) continue;
    if (!dryRun) {
      const byEmail = await prisma.agent.findUnique({ where: { email } });
      if (byEmail && byEmail.id !== id) {
        await prisma.agent.update({
          where: { email },
          data: { name, teamId },
        });
      } else {
        await prisma.agent.upsert({
          where: { id },
          create: { id, name, email, teamId, createdAt: asDate(clean.createdAt) },
          update: { name, email, teamId },
        });
      }
    }
    n += 1;
  }
  return n;
}

async function upsertSectionsPass1(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  for (const raw of rows) {
    const clean = stripRelations(raw);
    const id = asString(clean.id);
    const name = asString(clean.name);
    if (!id || !name) continue;
    if (!dryRun) {
      await prisma.orgChartSection.upsert({
        where: { id },
        create: {
          id,
          name,
          description: asString(clean.description),
          sortOrder: Number(clean.sortOrder ?? 0) || 0,
          isActive: clean.isActive !== false,
          parentId: null,
          companyTeamId: asString(clean.companyTeamId),
          headNodeId: null,
          displayLeadNodeId: null,
          reportsToNodeId: null,
          reportsToUserId: asString(clean.reportsToUserId),
          createdAt: asDate(clean.createdAt),
        },
        update: {
          name,
          description: asString(clean.description),
          sortOrder: Number(clean.sortOrder ?? 0) || 0,
          isActive: clean.isActive !== false,
          companyTeamId: asString(clean.companyTeamId),
          reportsToUserId: asString(clean.reportsToUserId),
        },
      });
    }
    n += 1;
  }
  return n;
}

async function upsertNodesPass1(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  for (const raw of rows) {
    const id = asString(raw.id);
    const mergedSourceUserId = asString(raw.mergedSourceUserId);
    const personName = asString(raw.personName);
    if (!id || !mergedSourceUserId || !personName) continue;
    const primaryPositionId = asString(raw.primaryPositionId);
    if (!dryRun) {
      const byMerged = await prisma.orgChartNode.findUnique({
        where: { mergedSourceUserId },
      });
      const data = {
        personName,
        personRole: asString(raw.personRole),
        companyName: asString(raw.companyName),
        sortOrder: Number(raw.sortOrder ?? 0) || 0,
        parentLocked: Boolean(raw.parentLocked),
        parentId: null as string | null,
        sectionId: null as string | null,
        parentEitherOrLinkId: null as string | null,
        // Only set when Position row exists; otherwise leave null to avoid FK errors.
        primaryPositionId: null as string | null,
      };
      if (primaryPositionId) {
        const pos = await prisma.position.findUnique({ where: { id: primaryPositionId } });
        if (pos) data.primaryPositionId = primaryPositionId;
      }
      if (byMerged && byMerged.id !== id) {
        await prisma.orgChartNode.update({
          where: { mergedSourceUserId },
          data,
        });
      } else {
        await prisma.orgChartNode.upsert({
          where: { id },
          create: {
            id,
            mergedSourceUserId,
            ...data,
            createdAt: asDate(raw.createdAt),
          },
          update: data,
        });
      }
    }
    n += 1;
  }
  return n;
}

async function upsertEitherOrLinks(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  for (const raw of rows) {
    const id = asString(raw.id);
    const nodeAId = asString(raw.nodeAId);
    const nodeBId = asString(raw.nodeBId);
    if (!id || !nodeAId || !nodeBId) continue;
    if (!dryRun) {
      await prisma.orgChartEitherOrLink.upsert({
        where: { id },
        create: {
          id,
          nodeAId,
          nodeBId,
          createdAt: asDate(raw.createdAt),
        },
        update: { nodeAId, nodeBId },
      });
    }
    n += 1;
  }
  return n;
}

async function patchSectionsFks(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  for (const raw of rows) {
    const id = asString(raw.id);
    if (!id) continue;
    if (!dryRun) {
      await prisma.orgChartSection.update({
        where: { id },
        data: {
          parentId: asString(raw.parentId),
          headNodeId: asString(raw.headNodeId),
          displayLeadNodeId: asString(raw.displayLeadNodeId),
          reportsToNodeId: asString(raw.reportsToNodeId),
        },
      });
    }
    n += 1;
  }
  return n;
}

async function patchNodesFks(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  for (const raw of rows) {
    const id = asString(raw.id);
    const mergedSourceUserId = asString(raw.mergedSourceUserId);
    if (!id && !mergedSourceUserId) continue;
    if (!dryRun) {
      const existing =
        (id && (await prisma.orgChartNode.findUnique({ where: { id } }))) ||
        (mergedSourceUserId &&
          (await prisma.orgChartNode.findUnique({ where: { mergedSourceUserId } })));
      if (!existing) continue;
      await prisma.orgChartNode.update({
        where: { id: existing.id },
        data: {
          parentId: asString(raw.parentId),
          sectionId: asString(raw.sectionId),
          parentEitherOrLinkId: asString(raw.parentEitherOrLinkId),
        },
      });
    }
    n += 1;
  }
  return n;
}

async function upsertSectionRoles(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  for (const raw of rows) {
    const id = asString(raw.id);
    const sectionId = asString(raw.sectionId);
    const label = asString(raw.label);
    if (!id || !sectionId || !label) continue;
    if (!dryRun) {
      await prisma.orgChartSectionRole.upsert({
        where: { id },
        create: {
          id,
          sectionId,
          label,
          sortOrder: Number(raw.sortOrder ?? 0) || 0,
          createdAt: asDate(raw.createdAt),
        },
        update: {
          sectionId,
          label,
          sortOrder: Number(raw.sortOrder ?? 0) || 0,
        },
      });
    }
    n += 1;
  }
  return n;
}

async function upsertMemberships(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  for (const raw of rows) {
    const id = asString(raw.id);
    const nodeId = asString(raw.nodeId);
    const sectionId = asString(raw.sectionId);
    if (!id || !nodeId || !sectionId) continue;
    if (!dryRun) {
      await prisma.orgChartNodeSectionMembership.upsert({
        where: { id },
        create: {
          id,
          nodeId,
          sectionId,
          roleId: asString(raw.roleId),
          createdAt: asDate(raw.createdAt),
        },
        update: {
          nodeId,
          sectionId,
          roleId: asString(raw.roleId),
        },
      });
    }
    n += 1;
  }
  return n;
}

async function updatePortalAssignees(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  let missing = 0;
  for (const raw of rows) {
    const clean = stripRelations(raw);
    const id = asString(clean.id);
    const email = asString(clean.email)?.toLowerCase();
    if (!id && !email) continue;
    if (!dryRun) {
      const existing =
        (id && (await prisma.portalAccount.findUnique({ where: { id } }))) ||
        (email && (await prisma.portalAccount.findUnique({ where: { email } })));
      if (!existing) {
        missing += 1;
        continue;
      }
      await prisma.portalAccount.update({
        where: { id: existing.id },
        data: {
          staffDesignatedCompanyId: asString(clean.staffDesignatedCompanyId),
          companyId: asString(clean.companyId),
          departmentId: asString(clean.departmentId),
        },
      });
    }
    n += 1;
  }
  return { n, missing };
}

async function upsertPlatformSettings(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  for (const raw of rows) {
    const key = asString(raw.key);
    if (!key) continue;
    if (!dryRun) {
      await prisma.platformSetting.upsert({
        where: { key },
        create: {
          key,
          value: (raw.value ?? {}) as Prisma.InputJsonValue,
          createdAt: asDate(raw.created_at ?? raw.createdAt),
        },
        update: {
          value: (raw.value ?? {}) as Prisma.InputJsonValue,
        },
      });
    }
    n += 1;
  }
  return n;
}

async function upsertSlaPolicies(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  for (const raw of rows) {
    const id = asString(raw.id);
    const priority = asString(raw.priority);
    if (!id || !priority) continue;
    if (!dryRun) {
      const byPriority = await prisma.slaPolicy.findUnique({
        where: { priority: priority as never },
      });
      if (byPriority && byPriority.id !== id) {
        await prisma.slaPolicy.update({
          where: { priority: priority as never },
          data: {
            firstResponseHours: Number(raw.firstResponseHours),
            resolutionHours: Number(raw.resolutionHours),
          },
        });
      } else {
        await prisma.slaPolicy.upsert({
          where: { id },
          create: {
            id,
            priority: priority as never,
            firstResponseHours: Number(raw.firstResponseHours),
            resolutionHours: Number(raw.resolutionHours),
          },
          update: {
            firstResponseHours: Number(raw.firstResponseHours),
            resolutionHours: Number(raw.resolutionHours),
          },
        });
      }
    }
    n += 1;
  }
  return n;
}

async function upsertEscalationTriggers(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  for (const raw of rows) {
    const id = asString(raw.id);
    const priority = asString(raw.priority);
    if (!id || !priority) continue;
    if (!dryRun) {
      const byPriority = await prisma.escalationTrigger.findUnique({
        where: { priority: priority as never },
      });
      const data = {
        enabled: Boolean(raw.enabled),
        notifyAdmin: Boolean(raw.notifyAdmin),
        notifyTarget: asString(raw.notifyTarget) ?? "NONE",
      };
      if (byPriority && byPriority.id !== id) {
        await prisma.escalationTrigger.update({
          where: { priority: priority as never },
          data,
        });
      } else {
        await prisma.escalationTrigger.upsert({
          where: { id },
          create: {
            id,
            priority: priority as never,
            ...data,
            createdAt: asDate(raw.createdAt),
          },
          update: data,
        });
      }
    }
    n += 1;
  }
  return n;
}

async function upsertBoardColumns(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  for (const raw of rows) {
    const id = asString(raw.id);
    const name = asString(raw.name);
    const mappedStatus = asString(raw.mappedStatus);
    if (!id || !name || !mappedStatus) continue;
    if (!dryRun) {
      await prisma.requestBoardColumn.upsert({
        where: { id },
        create: {
          id,
          name,
          sortOrder: Number(raw.sortOrder ?? 0) || 0,
          isDefault: Boolean(raw.isDefault),
          mappedStatus: mappedStatus as never,
          mappingLabel: asString(raw.mappingLabel),
          acceptStatuses: (raw.acceptStatuses ?? []) as Prisma.InputJsonValue,
          allowDrop: raw.allowDrop !== false,
          createdAt: asDate(raw.createdAt),
        },
        update: {
          name,
          sortOrder: Number(raw.sortOrder ?? 0) || 0,
          isDefault: Boolean(raw.isDefault),
          mappedStatus: mappedStatus as never,
          mappingLabel: asString(raw.mappingLabel),
          acceptStatuses: (raw.acceptStatuses ?? []) as Prisma.InputJsonValue,
          allowDrop: raw.allowDrop !== false,
        },
      });
    }
    n += 1;
  }
  return n;
}

async function upsertBoardLayouts(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  for (const raw of rows) {
    const id = asString(raw.id);
    const ownerKey = asString(raw.ownerKey);
    if (!id || !ownerKey) continue;
    if (!dryRun) {
      const byOwner = await prisma.requestBoardUserLayout.findUnique({ where: { ownerKey } });
      if (byOwner && byOwner.id !== id) {
        await prisma.requestBoardUserLayout.update({
          where: { ownerKey },
          data: { columns: (raw.columns ?? []) as Prisma.InputJsonValue },
        });
      } else {
        await prisma.requestBoardUserLayout.upsert({
          where: { id },
          create: {
            id,
            ownerKey,
            columns: (raw.columns ?? []) as Prisma.InputJsonValue,
            createdAt: asDate(raw.createdAt),
          },
          update: {
            ownerKey,
            columns: (raw.columns ?? []) as Prisma.InputJsonValue,
          },
        });
      }
    }
    n += 1;
  }
  return n;
}

function applySubtaskAssignees(subKpis: unknown, assignees: JsonRecord[]): Prisma.InputJsonValue {
  if (!Array.isArray(assignees) || assignees.length === 0) {
    return (subKpis ?? []) as Prisma.InputJsonValue;
  }
  const byId = new Map(
    assignees
      .map((a) => [asString(a.subKpiId), a] as const)
      .filter((x): x is [string, JsonRecord] => Boolean(x[0])),
  );

  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== "object") return node;
    const obj = { ...(node as JsonRecord) };
    const id = asString(obj.id);
    if (id && byId.has(id)) {
      const a = byId.get(id)!;
      obj.assignedAgentId = asString(a.assignedAgentId);
      if (asString(a.assignedAgentName)) obj.assignedAgentName = asString(a.assignedAgentName);
    }
    if (Array.isArray(obj.items)) obj.items = walk(obj.items);
    if (Array.isArray(obj.children)) obj.children = walk(obj.children);
    if (Array.isArray(obj.subKpis)) obj.subKpis = walk(obj.subKpis);
    return obj;
  };

  return walk(subKpis ?? []) as Prisma.InputJsonValue;
}

/**
 * New Workforce chart requires companyTeamId on every team. Older exports left
 * many null — assign by section name match, else members' majority company,
 * else parent (docs/iam/companies-teams.md).
 */
async function backfillSectionCompanies(dryRun: boolean) {
  const [companies, sections, memberships, nodes] = await Promise.all([
    prisma.company.findMany({ select: { id: true, name: true, aliases: true } }),
    prisma.orgChartSection.findMany({
      select: { id: true, name: true, parentId: true, companyTeamId: true },
    }),
    prisma.orgChartNodeSectionMembership.findMany({
      select: { sectionId: true, nodeId: true },
    }),
    prisma.orgChartNode.findMany({
      select: { id: true, companyName: true },
    }),
  ]);

  const norm = (s: string | null | undefined) =>
    String(s || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");

  const companyByNorm = new Map<string, string>();
  for (const c of companies) {
    companyByNorm.set(norm(c.name), c.id);
    for (const a of c.aliases ?? []) {
      if (a) companyByNorm.set(norm(a), c.id);
    }
  }
  for (const [from, to] of Object.entries({
    "mchisi lpg": "MCHISI LPG",
    "mchisi fames": "MCHISI FAMES",
    industries: "INDUSTRIES",
  })) {
    const id = companyByNorm.get(norm(to));
    if (id) companyByNorm.set(from, id);
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const membersBySection = new Map<string, string[]>();
  for (const m of memberships) {
    const list = membersBySection.get(m.sectionId) ?? [];
    list.push(m.nodeId);
    membersBySection.set(m.sectionId, list);
  }

  const assigned = new Map(
    sections
      .filter((s) => s.companyTeamId)
      .map((s) => [s.id, s.companyTeamId as string]),
  );
  let n = 0;
  let changed = true;
  let pass = 0;
  while (changed && pass < 10) {
    changed = false;
    pass += 1;
    for (const section of sections) {
      if (assigned.has(section.id)) continue;

      const byName = companyByNorm.get(norm(section.name));
      if (byName) {
        assigned.set(section.id, byName);
        changed = true;
        continue;
      }

      const counts = new Map<string, number>();
      for (const nodeId of membersBySection.get(section.id) ?? []) {
        const cid = companyByNorm.get(norm(nodeById.get(nodeId)?.companyName));
        if (!cid) continue;
        counts.set(cid, (counts.get(cid) || 0) + 1);
      }
      if (counts.size > 0) {
        const ranked = [...counts.entries()].sort(
          (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
        );
        const top = ranked[0]!;
        const tie = ranked.length > 1 && ranked[1]![1] === top[1];
        if (!tie) {
          assigned.set(section.id, top[0]);
          changed = true;
          continue;
        }
        if (section.parentId && assigned.has(section.parentId)) {
          assigned.set(section.id, assigned.get(section.parentId)!);
          changed = true;
          continue;
        }
      }

      if (section.parentId && assigned.has(section.parentId)) {
        assigned.set(section.id, assigned.get(section.parentId)!);
        changed = true;
      }
    }
  }

  for (const section of sections) {
    const next = assigned.get(section.id);
    if (!next || section.companyTeamId === next) continue;
    if (!dryRun) {
      await prisma.orgChartSection.update({
        where: { id: section.id },
        data: { companyTeamId: next },
      });
    }
    n += 1;
  }
  return n;
}

async function updateTaskAssignees(rows: JsonRecord[], dryRun: boolean) {
  let n = 0;
  let missing = 0;
  for (const raw of rows) {
    const id = asString(raw.id);
    if (!id) continue;
    if (!dryRun) {
      const existing = await prisma.kpiMaintenance.findUnique({ where: { id } });
      if (!existing) {
        missing += 1;
        continue;
      }
      const subtaskAssignees = Array.isArray(raw.subtaskAssignees)
        ? (raw.subtaskAssignees as JsonRecord[])
        : [];
      await prisma.kpiMaintenance.update({
        where: { id },
        data: {
          assignedAgentId: asString(raw.assignedAgentId),
          assignedRole: asString(raw.assignedRole),
          verifierAgentId: asString(raw.verifierAgentId),
          scopedCompanyTeamId: asString(raw.scopedCompanyTeamId),
          enableSubtaskAssignees: raw.enableSubtaskAssignees !== false,
          itProjectName: asString(raw.itProjectName),
          itProjectPhase: asString(raw.itProjectPhase),
          subKpis: applySubtaskAssignees(existing.subKpis, subtaskAssignees),
        },
      });
    }
    n += 1;
  }
  return { n, missing };
}

async function main() {
  const dryRun = argFlag("--dry-run");
  const file = resolve(
    argValue("--file") ?? "backups/org-config/org-assignee-configs-latest.json",
  );
  const payload = JSON.parse(readFileSync(file, "utf8")) as {
    exportedAt?: string;
    summary?: JsonRecord;
    orgChart?: {
      nodes?: JsonRecord[];
      sections?: JsonRecord[];
      sectionRoles?: JsonRecord[];
      memberships?: JsonRecord[];
      eitherOrLinks?: JsonRecord[];
    };
    companies?: {
      teams?: JsonRecord[];
      departments?: JsonRecord[];
      agents?: JsonRecord[];
      portalCompanyAssignees?: JsonRecord[];
    };
    taskAndProjectAssignees?: JsonRecord[];
    configs?: {
      platformSettings?: JsonRecord[];
      escalationTriggers?: JsonRecord[];
      slaPolicies?: JsonRecord[];
      requestBoardColumns?: JsonRecord[];
      requestBoardLayouts?: JsonRecord[];
    };
  };

  console.log(
    JSON.stringify(
      {
        file,
        dryRun,
        exportedAt: payload.exportedAt ?? null,
        summary: payload.summary ?? null,
      },
      null,
      2,
    ),
  );

  const companies = payload.companies ?? {};
  const org = payload.orgChart ?? {};
  const configs = payload.configs ?? {};

  const counts: Record<string, number | { n: number; missing: number }> = {};
  counts.companies = await upsertCompanies(companies.teams ?? [], dryRun);
  counts.departments = await upsertDepartments(companies.departments ?? [], dryRun);
  counts.agents = await upsertAgents(companies.agents ?? [], dryRun);
  counts.sectionsPass1 = await upsertSectionsPass1(org.sections ?? [], dryRun);
  counts.nodesPass1 = await upsertNodesPass1(org.nodes ?? [], dryRun);
  counts.eitherOrLinks = await upsertEitherOrLinks(org.eitherOrLinks ?? [], dryRun);
  counts.sectionsFks = await patchSectionsFks(org.sections ?? [], dryRun);
  counts.nodesFks = await patchNodesFks(org.nodes ?? [], dryRun);
  counts.sectionRoles = await upsertSectionRoles(org.sectionRoles ?? [], dryRun);
  counts.memberships = await upsertMemberships(org.memberships ?? [], dryRun);
  counts.sectionCompanies = await backfillSectionCompanies(dryRun);
  counts.portalAssignees = await updatePortalAssignees(
    companies.portalCompanyAssignees ?? [],
    dryRun,
  );
  counts.platformSettings = await upsertPlatformSettings(
    configs.platformSettings ?? [],
    dryRun,
  );
  counts.slaPolicies = await upsertSlaPolicies(configs.slaPolicies ?? [], dryRun);
  counts.escalationTriggers = await upsertEscalationTriggers(
    configs.escalationTriggers ?? [],
    dryRun,
  );
  counts.requestBoardColumns = await upsertBoardColumns(
    configs.requestBoardColumns ?? [],
    dryRun,
  );
  counts.requestBoardLayouts = await upsertBoardLayouts(
    configs.requestBoardLayouts ?? [],
    dryRun,
  );
  counts.taskAssignees = await updateTaskAssignees(
    payload.taskAndProjectAssignees ?? [],
    dryRun,
  );

  console.log(JSON.stringify({ ok: true, dryRun, counts }, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
