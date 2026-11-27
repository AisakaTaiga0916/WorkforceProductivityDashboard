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
  mergedUserHasCompanyMembership,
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

function listForCompany(companyId: string) {
  return prismaPrimary.orgChartPersonParent.findMany({
    where: { companyId },
    select: { companyId: true, mergedSourceUserId: true, parentMergedSourceUserId: true },
    orderBy: { createdAt: "asc" },
  });
}

/** GET — person → person links for the shell's current company. */
export async function GET() {
  const gate = await requireChartReader();
  if (!gate.ok) return gate.response;
  const access = await getCompanyAccess(gate.session);
  if (!access.currentCompanyId) return NextResponse.json([]);
  return NextResponse.json(await listForCompany(access.currentCompanyId));
}

/**
 * PUT — body `{ companyId, mergedSourceUserId, parentMergedSourceUserId | null }`.
 * Sets who a person reports to in that company's chart; null clears it.
 * Both people need a membership in the company. Display only.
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

  if (!parent) {
    await prismaPrimary.orgChartPersonParent.deleteMany({
      where: { companyId, mergedSourceUserId: child },
    });
    return NextResponse.json(await listForCompany(companyId));
  }

  const [childOk, parentOk] = await Promise.all([
    mergedUserHasCompanyMembership(child, companyId),
    mergedUserHasCompanyMembership(parent, companyId),
  ]);
  if (!childOk || !parentOk) {
    return NextResponse.json(
      {
        error:
          "Both people need access to this company to appear on its org chart. Give them a membership first.",
      },
      { status: 400 },
    );
  }

  const links = await listForCompany(companyId);
  const problem = personParentProblem(links, child, parent);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  await prismaPrimary.orgChartPersonParent.upsert({
    where: { companyId_mergedSourceUserId: { companyId, mergedSourceUserId: child } },
    create: { companyId, mergedSourceUserId: child, parentMergedSourceUserId: parent },
    update: { parentMergedSourceUserId: parent },
  });
  return NextResponse.json(await listForCompany(companyId));
}
