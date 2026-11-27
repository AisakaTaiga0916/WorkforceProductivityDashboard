/**
 * Workforce chart: a team's parent is either another team in the same company
 * or a person who holds a membership (`user_companies`) in that company. The
 * person parent is display only; approvals keep reading `reports_to_node_id`.
 */

import { prisma } from "@/modules/platform/db/prisma";

export type TeamParentInput = {
  parentId?: unknown;
  reportsToUserId?: unknown;
};

function present(value: unknown) {
  return value !== undefined && value !== null && String(value).trim() !== "";
}

/** A team cannot nest under a team and report to a person at the same time. */
export function teamParentConflict(input: TeamParentInput): string | null {
  if (present(input.parentId) && present(input.reportsToUserId)) {
    return "Choose a parent team or a reports-to person, not both.";
  }
  return null;
}

/** Normalize a merged source user id from a request body; null clears it. */
export function parseReportsToUserId(raw: unknown): string | null {
  if (!present(raw)) return null;
  const id = String(raw).trim();
  return /^\d+$/.test(id) ? id : null;
}

export type PersonParentLink = {
  mergedSourceUserId: string;
  parentMergedSourceUserId: string;
};

/**
 * Why `child` cannot report to `parent` in this company's leader chain, or null.
 * `links` are the company's current person → person links.
 */
export function personParentProblem(
  links: readonly PersonParentLink[],
  child: string,
  parent: string,
): string | null {
  if (child === parent) return "A person cannot report to themselves.";
  const parentOf = new Map(links.map((link) => [link.mergedSourceUserId, link.parentMergedSourceUserId]));
  parentOf.set(child, parent);
  const seen = new Set<string>();
  let current: string | undefined = parent;
  while (current && !seen.has(current)) {
    if (current === child) return "That would make a reporting loop. Pick someone higher up the chain.";
    seen.add(current);
    current = parentOf.get(current);
  }
  return null;
}

/** True when the person holds a stored membership in `companyId`. */
export async function mergedUserHasCompanyMembership(
  mergedSourceUserId: string,
  companyId: string,
): Promise<boolean> {
  if (!/^\d+$/.test(mergedSourceUserId)) return false;
  const count = await prisma.userCompany.count({
    where: {
      companyId,
      portalAccount: { mergedSourceUserId: BigInt(mergedSourceUserId) },
    },
  });
  return count > 0;
}

/**
 * After a person's memberships change, detach every team that reports to them
 * in a company they no longer belong to (those teams become roots of that
 * chart), and drop their person → person links in those companies.
 */
export async function releaseReportsToForAccount(portalAccountId: string): Promise<number> {
  const account = await prisma.portalAccount.findUnique({
    where: { id: portalAccountId },
    select: {
      mergedSourceUserId: true,
      companyMemberships: { select: { companyId: true } },
    },
  });
  const mergedId = account?.mergedSourceUserId?.toString();
  if (!mergedId) return 0;
  const keep = account!.companyMemberships.map((row) => row.companyId);
  const result = await prisma.orgChartSection.updateMany({
    where: {
      reportsToUserId: mergedId,
      OR: [{ companyTeamId: null }, { companyTeamId: { notIn: keep } }],
    },
    data: { reportsToUserId: null },
  });
  const links = await prisma.orgChartPersonParent.deleteMany({
    where: {
      companyId: { notIn: keep },
      OR: [{ mergedSourceUserId: mergedId }, { parentMergedSourceUserId: mergedId }],
    },
  });
  return result.count + links.count;
}
