import { NextResponse } from "next/server";
import { findSessionAgentId } from "@/lib/session-agent";
import {
  permissionSubjectFromSession,
  requirePermission,
} from "@/modules/platform/rbac/permissions";
import { moduleDisabledResponse } from "@/modules/platform/settings/system-modules-db";
import {
  buildCaseViewerFlags,
  canEditWorkforceCaseDraft,
} from "@/modules/workforce/cases/case-access";
import {
  caseTransitionErrorResponse,
  unauthorizedResponse,
} from "@/modules/workforce/cases/case-http";
import {
  findWorkforceCaseById,
  updateWorkforceCaseDraft,
} from "@/modules/workforce/cases/cases-db";
import { assertViewerCanAccessCase } from "@/modules/workforce/cases/case-scope";
import { hasCasesPermission } from "@/modules/workforce/cases/cases-permissions";

/**
 * GET /api/workforce/cases/:id
 * PATCH /api/workforce/cases/:id — update draft only
 *
 * Layering: requirePermission → actor (draft edit) → team scope.
 */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  // Recipients may hold cases.respond / cases.submit without cases.read.
  const readGuard = await requirePermission("cases.read");
  let session = readGuard.session;
  if (!session?.user || readGuard.unauthorized) {
    const respondGuard = await requirePermission("cases.respond");
    if (respondGuard.unauthorized || !respondGuard.session) {
      const legacy = await requirePermission("cases.submit");
      if (legacy.unauthorized || !legacy.session) {
        return unauthorizedResponse(
          readGuard.unauthorized,
          respondGuard.unauthorized,
          legacy.unauthorized,
        );
      }
      session = legacy.session;
    } else {
      session = respondGuard.session;
    }
  }
  if (!session?.user) return unauthorizedResponse(readGuard.unauthorized);

  const moduleOff = await moduleDisabledResponse("cases");
  if (moduleOff) return moduleOff;

  const { id } = await ctx.params;
  const sessionAgent = await findSessionAgentId({
    email: session.user.email,
    name: session.user.name,
  });
  const agentId = sessionAgent?.id ?? null;
  if (!agentId) {
    return NextResponse.json(
      { error: "No staff agent profile linked to this account." },
      { status: 400 },
    );
  }

  const row = await findWorkforceCaseById(id, { withEvents: true });
  if (!row) return NextResponse.json({ error: "Case not found." }, { status: 404 });

  const canManage = await hasCasesPermission(
    permissionSubjectFromSession(session),
    "manage",
  );
  try {
    await assertViewerCanAccessCase(agentId, row, { canManage });
  } catch (err) {
    return caseTransitionErrorResponse(err);
  }

  // Recipients should not see issuer drafts.
  if (row.status === "DRAFT" && row.issuerAgentId !== agentId && !canManage) {
    return NextResponse.json({ error: "Case not found." }, { status: 404 });
  }

  return NextResponse.json({
    case: row,
    activities: row.events ?? [],
    viewer: buildCaseViewerFlags(agentId, row),
  });
}

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { session, unauthorized } = await requirePermission("cases.update");
  if (unauthorized || !session) return unauthorizedResponse(unauthorized);
  const moduleOff = await moduleDisabledResponse("cases");
  if (moduleOff) return moduleOff;

  const { id } = await ctx.params;
  const sessionAgent = await findSessionAgentId({
    email: session.user.email,
    name: session.user.name,
  });
  const agentId = sessionAgent?.id ?? null;
  if (!agentId) {
    return NextResponse.json(
      { error: "No staff agent profile linked to this account." },
      { status: 400 },
    );
  }

  const existing = await findWorkforceCaseById(id);
  if (!existing) return NextResponse.json({ error: "Case not found." }, { status: 404 });
  if (!canEditWorkforceCaseDraft(agentId, existing)) {
    return NextResponse.json(
      { error: "Only the issuer can edit a draft case. Issued content is locked." },
      { status: 403 },
    );
  }

  const canManage = await hasCasesPermission(
    permissionSubjectFromSession(session),
    "manage",
  );
  try {
    await assertViewerCanAccessCase(agentId, existing, { canManage });
  } catch (err) {
    return caseTransitionErrorResponse(err);
  }

  const body = (await req.json().catch(() => ({}))) as {
    title?: string;
    caseBody?: unknown;
    attachments?: unknown;
    linkedIrCaseId?: string | null;
    respondBy?: string | null;
  };

  try {
    const updated = await updateWorkforceCaseDraft({
      caseId: id,
      actorAgentId: agentId,
      title: body.title,
      body: body.caseBody as never,
      attachments: body.attachments,
      linkedIrCaseId: body.linkedIrCaseId,
      respondBy: body.respondBy,
    });
    return NextResponse.json({ case: updated });
  } catch (err) {
    return caseTransitionErrorResponse(err);
  }
}
