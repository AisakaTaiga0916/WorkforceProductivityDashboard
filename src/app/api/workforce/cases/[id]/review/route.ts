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
  findWorkforceCaseById,
  markWorkforceCaseUnderReview,
} from "@/modules/workforce/cases/cases-db";
import { assertViewerCanAccessCase } from "@/modules/workforce/cases/case-scope";
import {
  casesPermissionDenied,
  hasCasesPermission,
} from "@/modules/workforce/cases/cases-permissions";

/**
 * POST /api/workforce/cases/:id/review — issuer only.
 * Permission: cases.review (or legacy cases.approve). Actor + team scope still apply.
 */
export async function POST(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  // Prefer cases.read; allow review/approve-only custom roles without read.
  const readGuard = await requirePermission("cases.read");
  let session = readGuard.session;
  if (!session?.user || readGuard.unauthorized) {
    const reviewGuard = await requirePermission("cases.review");
    if (reviewGuard.unauthorized || !reviewGuard.session) {
      const legacy = await requirePermission("cases.approve");
      if (legacy.unauthorized || !legacy.session) {
        return unauthorizedResponse(
          readGuard.unauthorized,
          reviewGuard.unauthorized,
          legacy.unauthorized,
        );
      }
      session = legacy.session;
    } else {
      session = reviewGuard.session;
    }
  }
  if (!session?.user) return unauthorizedResponse(readGuard.unauthorized);

  const moduleOff = await moduleDisabledResponse("cases");
  if (moduleOff) return moduleOff;

  const denied = await casesPermissionDenied(session, "review");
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

  try {
    const updated = await markWorkforceCaseUnderReview({
      caseId: id,
      actorAgentId: agentId,
    });
    return NextResponse.json({ case: updated });
  } catch (err) {
    return caseTransitionErrorResponse(err);
  }
}
