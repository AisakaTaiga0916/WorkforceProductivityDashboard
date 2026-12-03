import { NextResponse } from "next/server";
import type { Session } from "next-auth";
import { requireSession } from "@/lib/access";
import { prismaPrimary } from "@/modules/platform/db/prisma";
import { getCompanyAccess } from "@/modules/platform/scope/company-access";
import {
  denyUnlessCompanyMutable,
  hierarchyChartReadDenied,
  hierarchyManageDenied,
} from "@/modules/hierarchy/hierarchy-manage-access";
import {
  parseReportsToUserId,
  personParentProblem,
} from "@/modules/hierarchy/org-chart-reports-to";

async function requireChartReader(): Promise<
  { ok: true; session: Session } | { ok: false; response: NextResponse }
> {
  const session = await requireSession();
  if (!session?.user) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const denied = await hierarchyChartReadDenied(session);
  if (denied) return { ok: false, response: denied };
  return { ok: true, session };
}

async function requireChartManager(): Promise<
  { ok: true; session: Session } | { ok: false; response: NextResponse }
> {
  const session = await requireSession();
  if (!session?.user) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const denied = await hierarchyManageDenied(session);
  if (denied) return { ok: false, response: denied };
  return { ok: true, session };
}

async function listForAccess(session: Session) {
  const access = await getCompanyAccess(session);
  return prismaPrimary.orgChartPersonParent.findMany({
    where: access.global
      ? {}
      : { companyId: { in: access.companies.map((company) => company.id) } },
    select: { companyId: true, mergedSourceUserId: true, parentMergedSourceUserId: true },
    orderBy: { createdAt: "asc" },
  });
}

/** GET — person → person links for the group org chart (all accessible companies). */
export async function GET() {
  const gate = await requireChartReader();
  if (!gate.ok) return gate.response;
  return NextResponse.json(await listForAccess(gate.session));
}

/**
 * PUT — body `{ companyId, mergedSourceUserId, parentMergedSourceUserId | null }`.
 * Sets who a person reports to on the group chart; null = top of chain (kept on chart).
 * `companyId` is a storage tag (entity home), not a chart ACL filter.
 * Display only — does not decide approvers.
 */
export async function PUT(req: Request) {
  const gate = await requireChartManager();
  if (!gate.ok) return gate.response;

  const body = (await req.json()) as Record<string, unknown>;
  const companyId = String(body.companyId ?? "").trim();
  if (!companyId) {
    return NextResponse.json({ error: "Company is required." }, { status: 400 });
  }
  const denied = await denyUnlessCompanyMutable(gate.session, companyId);
  if (denied) return denied;

  const child = parseReportsToUserId(body.mergedSourceUserId);
  if (!child) {
    return NextResponse.json({ error: "Person not found." }, { status: 400 });
  }
  const parent = parseReportsToUserId(body.parentMergedSourceUserId);
  if (body.parentMergedSourceUserId && !parent) {
    return NextResponse.json({ error: "Reports-to person not found." }, { status: 400 });
  }

  if (parent) {
    const links = (await listForAccess(gate.session))
      .filter((link) => link.companyId === companyId && link.parentMergedSourceUserId)
      .map((link) => ({
        mergedSourceUserId: link.mergedSourceUserId,
        parentMergedSourceUserId: link.parentMergedSourceUserId as string,
      }));
    const problem = personParentProblem(links, child, parent);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  }

  // Null parent keeps the person on the chart as a root (top of chain).
  await prismaPrimary.orgChartPersonParent.upsert({
    where: { companyId_mergedSourceUserId: { companyId, mergedSourceUserId: child } },
    create: { companyId, mergedSourceUserId: child, parentMergedSourceUserId: parent },
    update: { parentMergedSourceUserId: parent },
  });
  return NextResponse.json(await listForAccess(gate.session));
}
