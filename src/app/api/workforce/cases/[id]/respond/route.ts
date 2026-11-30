import { NextResponse } from "next/server";
import { findSessionAgentId } from "@/lib/session-agent";
import {
  permissionSubjectFromSession,
  requirePermission,
} from "@/modules/platform/rbac/permissions";
import { moduleDisabledResponse } from "@/modules/platform/settings/system-modules-db";
import { buildCaseViewerFlags } from "@/modules/workforce/cases/case-access";
import {
  caseTransitionErrorResponse,
  unauthorizedResponse,
} from "@/modules/workforce/cases/case-http";
import {
  findWorkforceCaseById,
  submitWorkforceCaseResponse,
} from "@/modules/workforce/cases/cases-db";
import { assertViewerCanAccessCase } from "@/modules/workforce/cases/case-scope";
import {
  casesPermissionDenied,
  hasCasesPermission,
} from "@/modules/workforce/cases/cases-permissions";

/**
 * POST /api/workforce/cases/:id/respond — recipient only.
 * Permission: cases.respond (or legacy cases.submit). Actor + team scope still apply.
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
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

  const denied = await casesPermissionDenied(session, "respond");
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

  const body = (await req.json().catch(() => ({}))) as {
    responseBody?: { narrative?: string; answers?: string };
    narrative?: string;
    answers?: string;
  };

  try {
    const updated = await submitWorkforceCaseResponse({
      caseId: id,
      actorAgentId: agentId,
      responseBody: body.responseBody ?? {
        narrative: body.narrative,
        answers: body.answers,
      },
    });
    return NextResponse.json({
      case: updated,
      viewer: buildCaseViewerFlags(agentId, updated),
    });
  } catch (err) {
    return caseTransitionErrorResponse(err);
  }
}
