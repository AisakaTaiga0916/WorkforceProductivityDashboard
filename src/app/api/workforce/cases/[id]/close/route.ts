import { NextResponse } from "next/server";
import { findSessionAgentId } from "@/lib/session-agent";
import {
  permissionSubjectFromSession,
  requirePermission,
} from "@/modules/platform/rbac/permissions";
import { moduleDisabledResponse } from "@/modules/platform/settings/system-modules-db";
import {
  caseTransitionErrorResponse,
  unauthorizedResponse,
} from "@/modules/workforce/cases/case-http";
import {
  closeWorkforceCase,
  findWorkforceCaseById,
} from "@/modules/workforce/cases/cases-db";
import { assertViewerCanAccessCase } from "@/modules/workforce/cases/case-scope";
import {
  casesPermissionDenied,
  hasCasesPermission,
} from "@/modules/workforce/cases/cases-permissions";

/**
 * POST /api/workforce/cases/:id/close — issuer only.
 * Permission: cases.close (or legacy cases.approve). Actor + team scope still apply.
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  // Prefer cases.read; allow close/approve-only custom roles without read.
  const readGuard = await requirePermission("cases.read");
  let session = readGuard.session;
  if (!session?.user || readGuard.unauthorized) {
    const closeGuard = await requirePermission("cases.close");
    if (closeGuard.unauthorized || !closeGuard.session) {
      const legacy = await requirePermission("cases.approve");
      if (legacy.unauthorized || !legacy.session) {
        return unauthorizedResponse(
          readGuard.unauthorized,
          closeGuard.unauthorized,
          legacy.unauthorized,
        );
      }
      session = legacy.session;
    } else {
      session = closeGuard.session;
    }
  }
  if (!session?.user) return unauthorizedResponse(readGuard.unauthorized);

  const moduleOff = await moduleDisabledResponse("cases");
  if (moduleOff) return moduleOff;

  const denied = await casesPermissionDenied(session, "close");
  if (denied) return denied;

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

  const canManage = await hasCasesPermission(
    permissionSubjectFromSession(session),
    "manage",
  );
  try {
    await assertViewerCanAccessCase(agentId, existing, { canManage });
  } catch (err) {
    return caseTransitionErrorResponse(err);
  }

  const body = (await req.json().catch(() => ({}))) as { note?: string | null };

  try {
    const updated = await closeWorkforceCase({
      caseId: id,
      actorAgentId: agentId,
      note: body.note,
    });
    return NextResponse.json({ case: updated });
  } catch (err) {
    return caseTransitionErrorResponse(err);
  }
}
