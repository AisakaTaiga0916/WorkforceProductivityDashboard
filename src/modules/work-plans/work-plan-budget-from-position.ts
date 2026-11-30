/**
 * Configurable Work Plan budget line defaults keyed by position code / title.
 * Admin UI for editing rates can come later; this module is the single mapping source.
 * Does not create Request for Payment tickets.
 */

import { prisma } from "@/modules/platform/db/prisma";
import { resolveMergedSourceUserIdForAgent } from "@/modules/platform/approvals/approval-position-resolver";
import {
  emptyBudgetLine,
  formatWorkPlanAmount,
  sumWorkPlanBudgetLines,
  type WorkPlanBudgetLine,
} from "@/modules/work-plans/work-plan";

export type WorkPlanPositionBudgetTemplateLine = {
  particulars: string;
  basisQuantity: string;
  /** Numeric amount; formatted when applied. */
  amount: number;
};

export type WorkPlanPositionBudgetTemplate = {
  id: string;
  label: string;
  /** Match position.code or position.name (case-insensitive). */
  match: (opts: { code: string; name: string }) => boolean;
  lines: WorkPlanPositionBudgetTemplateLine[];
  /**
   * Optional per-company amount multipliers (1 = unchanged).
   * Keyed by company team id; missing key → 1.
   */
  companyAmountMultiplier?: Record<string, number>;
};

/** Default templates — start simple; extend codes as catalog grows. */
export const WORK_PLAN_POSITION_BUDGET_TEMPLATES: WorkPlanPositionBudgetTemplate[] = [
  {
    id: "executive",
    label: "Executive / C-suite",
    match: ({ code, name }) =>
      // Normalize underscores so codes like WPMA_CEO still match word boundaries.
      /\b(CEO|COO|CFO|CTO|PRESIDENT|VP|EXECOM)\b/i.test(
        `${code.replace(/_/g, " ")} ${name}`,
      ),
    lines: [
      { particulars: "Transportation / Fuel", basisQuantity: "1 trip", amount: 5_000 },
      { particulars: "Meals / Per Diem", basisQuantity: "1 day", amount: 2_500 },
      { particulars: "Accommodation", basisQuantity: "1 night", amount: 4_000 },
      { particulars: "Miscellaneous", basisQuantity: "1", amount: 1_000 },
    ],
  },
  {
    id: "manager",
    label: "Manager / Director",
    match: ({ code, name }) =>
      /\b(MANAGER|DIRECTOR|HEAD|CHIEF)\b/i.test(`${code.replace(/_/g, " ")} ${name}`),
    lines: [
      { particulars: "Transportation / Fuel", basisQuantity: "1 trip", amount: 3_000 },
      { particulars: "Meals / Per Diem", basisQuantity: "1 day", amount: 1_500 },
      { particulars: "Miscellaneous", basisQuantity: "1", amount: 500 },
    ],
  },
  {
    id: "supervisor",
    label: "Supervisor / Lead / Coordinator",
    match: ({ code, name }) =>
      /\b(SUPERVISOR|LEAD|COORDINATOR|OFFICER)\b/i.test(
        `${code.replace(/_/g, " ")} ${name}`,
      ),
    lines: [
      { particulars: "Transportation / Fuel", basisQuantity: "1 trip", amount: 2_000 },
      { particulars: "Meals / Per Diem", basisQuantity: "1 day", amount: 1_000 },
    ],
  },
  {
    id: "default",
    label: "Default staff",
    match: () => true,
    lines: [
      { particulars: "Transportation / Fuel", basisQuantity: "1 trip", amount: 1_500 },
      { particulars: "Meals / Per Diem", basisQuantity: "1 day", amount: 800 },
    ],
  },
];

export function findWorkPlanBudgetTemplateForPosition(opts: {
  code: string;
  name: string;
}): WorkPlanPositionBudgetTemplate {
  const code = (opts.code ?? "").trim();
  const name = (opts.name ?? "").trim();
  for (const template of WORK_PLAN_POSITION_BUDGET_TEMPLATES) {
    if (template.id === "default") continue;
    if (template.match({ code, name })) return template;
  }
  return (
    WORK_PLAN_POSITION_BUDGET_TEMPLATES.find((t) => t.id === "default") ??
    WORK_PLAN_POSITION_BUDGET_TEMPLATES[WORK_PLAN_POSITION_BUDGET_TEMPLATES.length - 1]!
  );
}

export function budgetLinesFromPositionTemplate(
  template: WorkPlanPositionBudgetTemplate,
  companyTeamId?: string | null,
): WorkPlanBudgetLine[] {
  const companyId = (companyTeamId ?? "").trim();
  const multiplier =
    companyId && template.companyAmountMultiplier?.[companyId] != null
      ? template.companyAmountMultiplier[companyId]!
      : 1;
  return template.lines.map((line) =>
    emptyBudgetLine({
      particulars: line.particulars,
      basisQuantity: line.basisQuantity,
      amount: formatWorkPlanAmount(line.amount * multiplier),
    }),
  );
}

export function applyPositionBudgetLines(opts: {
  lines: WorkPlanBudgetLine[];
}): { budgetLines: WorkPlanBudgetLine[]; totalEstimatedBudget: string } {
  const budgetLines =
    opts.lines.length > 0 ? opts.lines : [emptyBudgetLine()];
  return {
    budgetLines,
    totalEstimatedBudget: formatWorkPlanAmount(sumWorkPlanBudgetLines(budgetLines)),
  };
}

export type ResolvedAgentPosition = {
  code: string;
  name: string;
  source: "portal_primary" | "org_chart_primary" | "position_assignment";
};

/**
 * Resolve the agent's primary / assigned position for Work Plan budget defaults.
 * Prefer portal primary → org-chart primary → any active position assignment.
 */
export async function resolveAgentWorkPlanPosition(opts: {
  agentId: string;
  companyTeamId?: string | null;
}): Promise<ResolvedAgentPosition | null> {
  const agentId = opts.agentId.trim();
  if (!agentId) return null;

  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    select: { id: true, email: true },
  });
  if (!agent) return null;

  const email = (agent.email ?? "").trim().toLowerCase();
  if (email) {
    const portal = await prisma.portalAccount.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: {
        primaryPosition: { select: { code: true, name: true, isActive: true } },
      },
    });
    if (portal?.primaryPosition?.isActive) {
      return {
        code: portal.primaryPosition.code,
        name: portal.primaryPosition.name,
        source: "portal_primary",
      };
    }
  }

  const mergedId = await resolveMergedSourceUserIdForAgent(agentId);
  if (mergedId) {
    const node = await prisma.orgChartNode.findUnique({
      where: { mergedSourceUserId: mergedId },
      select: {
        primaryPosition: { select: { code: true, name: true, isActive: true } },
      },
    });
    if (node?.primaryPosition?.isActive) {
      return {
        code: node.primaryPosition.code,
        name: node.primaryPosition.name,
        source: "org_chart_primary",
      };
    }

    const now = new Date();
    const companyTeamId = (opts.companyTeamId ?? "").trim() || null;
    const assignments = await prisma.positionAssignment.findMany({
      where: {
        mergedSourceUserId: mergedId,
        position: { isActive: true },
        ...(companyTeamId
          ? { OR: [{ companyTeamId }, { companyTeamId: null }] }
          : {}),
      },
      include: { position: { select: { code: true, name: true } } },
      orderBy: [{ companyTeamId: "desc" }, { updatedAt: "desc" }],
      take: 8,
    });
    const active = assignments.find((row) => {
      if (row.effectiveFrom && row.effectiveFrom.getTime() > now.getTime()) return false;
      if (row.effectiveTo && row.effectiveTo.getTime() < now.getTime()) return false;
      return true;
    });
    if (active?.position) {
      return {
        code: active.position.code,
        name: active.position.name,
        source: "position_assignment",
      };
    }
  }

  return null;
}

export async function resolveWorkPlanBudgetFromAgentPosition(opts: {
  agentId: string;
  companyTeamId?: string | null;
}): Promise<{
  position: ResolvedAgentPosition | null;
  templateId: string | null;
  templateLabel: string | null;
  lines: WorkPlanBudgetLine[];
  totalEstimatedBudget: string;
}> {
  const position = await resolveAgentWorkPlanPosition(opts);
  if (!position) {
    const fallback = findWorkPlanBudgetTemplateForPosition({ code: "", name: "" });
    const lines = budgetLinesFromPositionTemplate(fallback, opts.companyTeamId);
    const applied = applyPositionBudgetLines({ lines });
    return {
      position: null,
      templateId: fallback.id,
      templateLabel: fallback.label,
      lines: applied.budgetLines,
      totalEstimatedBudget: applied.totalEstimatedBudget,
    };
  }

  const template = findWorkPlanBudgetTemplateForPosition(position);
  const lines = budgetLinesFromPositionTemplate(template, opts.companyTeamId);
  const applied = applyPositionBudgetLines({ lines });
  return {
    position,
    templateId: template.id,
    templateLabel: template.label,
    lines: applied.budgetLines,
    totalEstimatedBudget: applied.totalEstimatedBudget,
  };
}
