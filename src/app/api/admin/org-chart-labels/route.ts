import { NextResponse } from "next/server";
import type { Session } from "next-auth";
import { requireSession } from "@/lib/access";
import { prismaPrimary } from "@/modules/platform/db/prisma";
import { isActiveCompanyId } from "@/modules/platform/companies/company-directory";
import { getCompanyAccess } from "@/modules/platform/scope/company-access";
import { clampLabelPercent, type OrgChartLabelRow } from "@/modules/hierarchy/org-chart-label";
import {
  denyUnlessCompanyMutable,
  hierarchyChartReadDenied,
  hierarchyManageDenied,
} from "@/modules/hierarchy/hierarchy-manage-access";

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

function serialize(row: {
  id: string;
  companyId: string;
  title: string;
  body: string | null;
  posX: number;
  posY: number;
  company?: { name: string } | null;
}): OrgChartLabelRow {
  return {
    id: row.id,
    companyId: row.companyId,
    companyName: row.company?.name ?? null,
    title: row.title,
    body: row.body,
    posX: row.posX,
    posY: row.posY,
  };
}

export async function GET() {
  const gate = await requireChartReader();
  if (!gate.ok) return gate.response;

  const access = await getCompanyAccess(gate.session);
  const where = access.currentCompanyId
    ? { companyId: access.currentCompanyId }
    : access.global
      ? {}
      : { companyId: { in: access.companies.map((company) => company.id) } };

  const labels = await prismaPrimary.orgChartLabel.findMany({
    where,
    orderBy: [{ title: "asc" }],
    include: { company: { select: { name: true } } },
  });
  return NextResponse.json(labels.map(serialize));
}

export async function POST(req: Request) {
  const gate = await requireChartManager();
  if (!gate.ok) return gate.response;

  const body = (await req.json()) as Record<string, unknown>;
  const title = String(body.title ?? "").trim();
  if (!title) {
    return NextResponse.json({ error: "Label title is required." }, { status: 400 });
  }
  const companyId = String(body.companyId ?? "").trim();
  if (!companyId) {
    return NextResponse.json({ error: "Choose the company this label belongs to." }, { status: 400 });
  }
  if (!(await isActiveCompanyId(companyId))) {
    return NextResponse.json({ error: "Company not found or archived." }, { status: 400 });
  }
  const denied = await denyUnlessCompanyMutable(gate.session, companyId);
  if (denied) return denied;

  const note = String(body.body ?? "").trim();
  const created = await prismaPrimary.orgChartLabel.create({
    data: {
      companyId,
      title: title.slice(0, 120),
      body: note ? note.slice(0, 500) : null,
      posX: clampLabelPercent(body.posX, 8),
      posY: clampLabelPercent(body.posY, 8),
    },
    include: { company: { select: { name: true } } },
  });
  return NextResponse.json(serialize(created), { status: 201 });
}

export async function PATCH(req: Request) {
  const gate = await requireChartManager();
  if (!gate.ok) return gate.response;

  const body = (await req.json()) as Record<string, unknown>;
  const id = String(body.id ?? "").trim();
  if (!id) {
    return NextResponse.json({ error: "Label id is required." }, { status: 400 });
  }
  const existing = await prismaPrimary.orgChartLabel.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "Label not found." }, { status: 404 });
  }
  const denied = await denyUnlessCompanyMutable(gate.session, existing.companyId);
  if (denied) return denied;

  const data: { title?: string; body?: string | null; posX?: number; posY?: number } = {};
  if (body.title !== undefined) {
    const title = String(body.title ?? "").trim();
    if (!title) {
      return NextResponse.json({ error: "Label title is required." }, { status: 400 });
    }
    data.title = title.slice(0, 120);
  }
  if (body.body !== undefined) {
    const note = String(body.body ?? "").trim();
    data.body = note ? note.slice(0, 500) : null;
  }
  if (body.posX !== undefined) data.posX = clampLabelPercent(body.posX, existing.posX);
  if (body.posY !== undefined) data.posY = clampLabelPercent(body.posY, existing.posY);
  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "Nothing to update." }, { status: 400 });
  }

  const updated = await prismaPrimary.orgChartLabel.update({
    where: { id },
    data,
    include: { company: { select: { name: true } } },
  });
  return NextResponse.json(serialize(updated));
}

export async function DELETE(req: Request) {
  const gate = await requireChartManager();
  if (!gate.ok) return gate.response;

  const id = new URL(req.url).searchParams.get("id")?.trim();
  if (!id) {
    return NextResponse.json({ error: "Label id is required." }, { status: 400 });
  }
  const existing = await prismaPrimary.orgChartLabel.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "Label not found." }, { status: 404 });
  }
  const denied = await denyUnlessCompanyMutable(gate.session, existing.companyId);
  if (denied) return denied;

  await prismaPrimary.orgChartLabel.delete({ where: { id } });
  return NextResponse.json({ removed: id });
}
