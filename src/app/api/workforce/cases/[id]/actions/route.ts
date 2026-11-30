import { NextResponse } from "next/server";
import { findSessionAgentId } from "@/lib/session-agent";
import {
  permissionSubjectFromSession,
  requirePermission,
} from "@/modules/platform/rbac/permissions";
import {
  casesTypeDisabledResponse,
  getCasesFeatureFlags,
} from "@/modules/platform/settings/cases-feature-flags-db";
import { moduleDisabledResponse } from "@/modules/platform/settings/system-modules-db";
import {
  buildCaseViewerFlags,
  canIssueWorkforceCase,
} from "@/modules/workforce/cases/case-access";
import {
  caseTransitionErrorResponse,
  unauthorizedResponse,
} from "@/modules/workforce/cases/case-http";
import {
  acknowledgeWorkforceCase,
  closeWorkforceCase,
  findWorkforceCaseById,
  issueWorkforceCase,
  markWorkforceCaseUnderReview,
  submitWorkforceCaseResponse,
} from "@/modules/workforce/cases/cases-db";
import { assertViewerCanAccessCase } from "@/modules/workforce/cases/case-scope";
import {
  casesPermissionDenied,
  hasCasesPermission,
} from "@/modules/workforce/cases/cases-permissions";

/**
 * POST /api/workforce/cases/:id/actions
 * Layering: permission → actor policy (in db) → team scope → feature flags.
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const readGuard = await requirePermission("cases.read");
  let session = readGuard.session;
  if (!session?.user || readGuard.unauthorized) {
    // Recipients may hold cases.respond without cases.read.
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

  const existing = await findWorkforceCaseById(id);
  if (!existing) return NextResponse.json({ error: "Case not found." }, { status: 404 });

  const subject = permissionSubjectFromSession(session);
  const canManage = await hasCasesPermission(subject, "manage");
  try {
    await assertViewerCanAccessCase(agentId, existing, { canManage });
  } catch (err) {
    return caseTransitionErrorResponse(err);
  }

  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    respondBy?: string | null;
    responseBody?: { narrative?: string; answers?: string };
    note?: string | null;
  };
  const action = String(body.action ?? "").trim().toLowerCase();

  try {
    if (action === "issue") {
      const denied = await casesPermissionDenied(session, "create");
      if (denied) return denied;
      if (!canIssueWorkforceCase(agentId, existing)) {
        return NextResponse.json({ error: "Only the issuer can issue this draft." }, { status: 403 });
      }
      const typeOff = await casesTypeDisabledResponse(existing.type);
      if (typeOff) return typeOff;
      const flags = await getCasesFeatureFlags();
      const updated = await issueWorkforceCase({
        caseId: id,
        actorAgentId: agentId,
        respondBy: body.respondBy,
        defaultRespondDays: flags.nteDefaultRespondDays,
      });
      return NextResponse.json({ case: updated, viewer: buildCaseViewerFlags(agentId, updated) });
    }

    if (action === "acknowledge") {
      const denied = await casesPermissionDenied(session, "respond");
      if (denied) return denied;
      const updated = await acknowledgeWorkforceCase({ caseId: id, actorAgentId: agentId });
      return NextResponse.json({ case: updated, viewer: buildCaseViewerFlags(agentId, updated) });
    }

    if (action === "submit_response" || action === "respond") {
      const denied = await casesPermissionDenied(session, "respond");
      if (denied) return denied;
      const updated = await submitWorkforceCaseResponse({
        caseId: id,
        actorAgentId: agentId,
        responseBody: body.responseBody ?? {},
      });
      return NextResponse.json({ case: updated, viewer: buildCaseViewerFlags(agentId, updated) });
    }

    if (action === "under_review" || action === "review") {
      const denied = await casesPermissionDenied(session, "review");
      if (denied) return denied;
      const updated = await markWorkforceCaseUnderReview({ caseId: id, actorAgentId: agentId });
      return NextResponse.json({ case: updated, viewer: buildCaseViewerFlags(agentId, updated) });
    }

    if (action === "close") {
      const denied = await casesPermissionDenied(session, "close");
      if (denied) return denied;
      const updated = await closeWorkforceCase({
        caseId: id,
        actorAgentId: agentId,
        note: body.note,
      });
      return NextResponse.json({ case: updated, viewer: buildCaseViewerFlags(agentId, updated) });
    }

    return NextResponse.json(
      {
        error:
          "Unknown action. Use issue, acknowledge, submit_response, under_review, or close.",
      },
      { status: 400 },
    );
  } catch (err) {
    return caseTransitionErrorResponse(err);
  }
}
