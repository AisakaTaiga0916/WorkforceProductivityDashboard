import { prisma } from "@/modules/platform/db/prisma";
import {
  getEffectiveAccess,
  permissionSubjectFromSession,
} from "@/modules/platform/rbac/permissions";
import type { Session } from "next-auth";
import { clampListScope, normalizeAllowedListScopes } from "./list-scope-core";

export async function resolveListScopeSettings(
  session: Session,
  override?: unknown,
) {
  const access = await getEffectiveAccess(
    permissionSubjectFromSession(session),
  );
  const account = session.user.id
    ? await prisma.portalAccount.findUnique({
        where: { id: session.user.id },
        select: { id: true, preferredListScope: true },
      })
    : session.user.email
      ? await prisma.portalAccount.findUnique({
          where: { email: session.user.email.trim().toLowerCase() },
          select: { id: true, preferredListScope: true },
        })
      : null;
  const role = access.role
    ? await prisma.role.findUnique({
        where: { id: access.role.id },
        select: { allowedListScopes: true },
      })
    : null;
  const roleKey = access.role?.key ?? "";
  // SuperAdmin / HighAdmin always see every item in the current company,
  // even if a stored preference or role row still says "team".
  const allowedListScopes =
    roleKey === "super_admin" || roleKey === "high_admin"
      ? (["company"] as const)
      : normalizeAllowedListScopes(role?.allowedListScopes);
  const preferredListScope = clampListScope(
    account?.preferredListScope,
    allowedListScopes,
  );
  return {
    role: access.role,
    readableModules: ["requests", "tasks", "projects", "work_plans"].filter(
      (module) => access.permissions.has(`${module}.read` as never),
    ),
    accountId: account?.id ?? null,
    allowedListScopes,
    preferredListScope,
    effectiveListScope: clampListScope(
      override ?? preferredListScope,
      allowedListScopes,
    ),
  };
}
