import { NextResponse } from "next/server";
import { findSessionAgentId } from "@/lib/session-agent";
import {
  permissionSubjectFromSession,
  requirePermission,
} from "@/modules/platform/rbac/permissions";
import { moduleDisabledResponse } from "@/modules/platform/settings/system-modules-db";
import {
  casesTypeDisabledResponse,
  getCasesFeatureFlags,
} from "@/modules/platform/settings/cases-feature-flags-db";
import { prismaPrimary } from "@/modules/platform/db/prisma";
import {
  createWorkforceCaseDraft,
  listWorkforceCases,
} from "@/modules/workforce/cases/cases-db";
import {
  caseTransitionErrorResponse,
  unauthorizedResponse,
} from "@/modules/workforce/cases/case-http";
import { assertIssuerMayTarget } from "@/modules/workforce/cases/case-scope";
import {
  hasCasesPermission,
  requireCasesAccess,
} from "@/modules/workforce/cases/cases-permissions";
import { isWorkforceCaseStatus, isWorkforceCaseType } from "@/modules/workforce/cases/types";

/**
 * GET /api/workforce/cases?scope=mine|issued|scoped&type=&status=&recipientAgentId=
 * POST /api/workforce/cases — create draft
 *
 * Layering: requirePermission → (create) team target scope → feature flags.
 */
export async function GET(req: Request) {
  const { session, unauthorized } = await requireCasesAccess();
  if (unauthorized || !session) return unauthorizedResponse(unauthorized);
  const moduleOff = await moduleDisabledResponse("cases");
  if (moduleOff) return moduleOff;

  const sessionAgent = await findSessionAgentId({
    email: session.user.email,
    name: session.user.name,
  });
  const agentId = sessionAgent?.id ?? null;
  if (!agentId) {
    return NextResponse.json({ error: "No staff agent profile linked to this account." }, { status: 400 });
  }

  const url = new URL(req.url);
  const scopeRaw = (url.searchParams.get("scope") ?? "mine").trim().toLowerCase();
  const scope =
    scopeRaw === "issued" || scopeRaw === "scoped" || scopeRaw === "mine" ? scopeRaw : "mine";
  const typeRaw = url.searchParams.get("type");
  const statusRaw = url.searchParams.get("status");
  const recipientAgentId = url.searchParams.get("recipientAgentId")?.trim() || undefined;

  const subject = permissionSubjectFromSession(session);
  if (scope === "scoped") {
    const canScoped =
      (await hasCasesPermission(subject, "manage")) ||
      (await hasCasesPermission(subject, "create")) ||
      (await hasCasesPermission(subject, "review"));
    if (!canScoped) {
      return NextResponse.json(
        { error: "Scoped case list requires cases.manage, cases.create, or cases.review." },
        { status: 403 },
      );
    }
  }

  const canManage = await hasCasesPermission(subject, "manage");
  let companyTeamIds: string[] = [];
  if (scope === "scoped" && !canManage) {
    const viewer = await prismaPrimary.agent.findUnique({
      where: { id: agentId },
      select: { teamId: true },
    });
    if (viewer?.teamId) companyTeamIds = [viewer.teamId];
  }

  const cases = await listWorkforceCases({
    scope,
    agentId,
    companyTeamIds,
    unrestrictedScoped: scope === "scoped" && canManage,
    type: isWorkforceCaseType(typeRaw) ? typeRaw : undefined,
    status: isWorkforceCaseStatus(statusRaw) ? statusRaw : undefined,
    recipientAgentId,
  });
  return NextResponse.json({ cases });
}

export async function POST(req: Request) {
  const { session, unauthorized } = await requirePermission("cases.create");
  if (unauthorized || !session) return unauthorizedResponse(unauthorized);
  const moduleOff = await moduleDisabledResponse("cases");
  if (moduleOff) return moduleOff;

  const sessionAgent = await findSessionAgentId({
    email: session.user.email,
    name: session.user.name,
  });
  const agentId = sessionAgent?.id ?? null;
  if (!agentId) {
    return NextResponse.json({ error: "No staff agent profile linked to this account." }, { status: 400 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    type?: string;
    title?: string;
    recipientAgentId?: string;
    companyTeamId?: string | null;
    linkedIrCaseId?: string | null;
    caseBody?: unknown;
  };

  if (!isWorkforceCaseType(body.type)) {
    return NextResponse.json({ error: "type must be IR or NTE." }, { status: 400 });
  }
  const typeOff = await casesTypeDisabledResponse(body.type);
  if (typeOff) return typeOff;

  const recipientAgentId = String(body.recipientAgentId ?? "").trim();
  if (!recipientAgentId) {
    return NextResponse.json({ error: "recipientAgentId is required." }, { status: 400 });
  }

  const recipient = await prismaPrimary.agent.findUnique({
    where: { id: recipientAgentId },
    select: { id: true, teamId: true },
  });
  if (!recipient) {
    return NextResponse.json({ error: "Recipient not found." }, { status: 404 });
  }

  const canManage = await hasCasesPermission(permissionSubjectFromSession(session), "manage");
  try {
    await assertIssuerMayTarget(agentId, recipient.id, { canManage });
  } catch (err) {
    return caseTransitionErrorResponse(err);
  }

  await getCasesFeatureFlags();

  try {
    const draft = await createWorkforceCaseDraft({
      type: body.type,
      title: String(body.title ?? "").trim(),
      body: body.caseBody as never,
      recipientAgentId: recipient.id,
      issuerAgentId: agentId,
      companyTeamId: body.companyTeamId?.trim() || recipient.teamId,
      linkedIrCaseId: body.linkedIrCaseId,
      createdBy: session.user.email?.trim() || session.user.name?.trim() || agentId,
    });
    return NextResponse.json({ case: draft }, { status: 201 });
  } catch (err) {
    return caseTransitionErrorResponse(err);
  }
}
