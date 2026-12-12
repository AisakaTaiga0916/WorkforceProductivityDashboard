import { requireSession } from "@/lib/access";
import { prisma } from "@/modules/platform/db/prisma";
import { getCompanyAccess } from "@/modules/platform/scope/company-access";
import { isListScope } from "@/modules/platform/scope/list-scope-core";
import { resolveListScopeSettings } from "@/modules/platform/scope/list-scope-settings";
import { NextResponse } from "next/server";
export async function GET() {
  const session = await requireSession();
  if (!session?.user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const [settings, company] = await Promise.all([
    resolveListScopeSettings(session),
    getCompanyAccess(session),
  ]);
  return NextResponse.json({
    ...settings,
    accountId: undefined,
    currentCompanyId: company.currentCompanyId,
    companyName:
      company.companies.find((row) => row.id === company.currentCompanyId)
        ?.name ?? (company.global ? "All accessible companies" : "No company"),
  });
}
export async function PATCH(req: Request) {
  const session = await requireSession();
  if (!session?.user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  const settings = await resolveListScopeSettings(session);
  if (!settings.accountId || !settings.role)
    return NextResponse.json({ error: "No active role" }, { status: 403 });
  if (
    !isListScope(body?.preferredListScope) ||
    !settings.allowedListScopes.includes(body.preferredListScope)
  )
    return NextResponse.json(
      { error: "List scope is not allowed by your role" },
      { status: 403 },
    );
  await prisma.portalAccount.update({
    where: { id: settings.accountId },
    data: { preferredListScope: body.preferredListScope },
  });
  return NextResponse.json({ preferredListScope: body.preferredListScope });
}
