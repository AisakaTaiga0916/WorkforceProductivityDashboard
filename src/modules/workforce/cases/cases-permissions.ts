/**
 * Cases permission helpers with legacy alias support.
 *
 * New keys: create | read | update | delete | respond | review | close | manage
 * Legacy:   submit → respond; approve → review|close; assign → manage
 */
import type { Session } from "next-auth";
import type { NextResponse } from "next/server";
import {
  hasPermission,
  getEffectivePermissions,
  permissionDenied,
  permissionSubjectFromSession,
  requirePermission,
  type PermissionSubject,
} from "@/modules/platform/rbac/permissions";
import type { PermissionKey } from "@/modules/platform/rbac/permission-catalog";

export type CasesOp =
  | "create"
  | "read"
  | "update"
  | "delete"
  | "respond"
  | "review"
  | "close"
  | "manage";

const OP_KEYS: Record<CasesOp, readonly PermissionKey[]> = {
  create: ["cases.create"],
  read: ["cases.read"],
  update: ["cases.update"],
  delete: ["cases.delete"],
  respond: ["cases.respond", "cases.submit"],
  review: ["cases.review", "cases.approve"],
  close: ["cases.close", "cases.approve"],
  manage: ["cases.manage", "cases.assign"],
};

export async function hasCasesPermission(
  subject: PermissionSubject,
  op: CasesOp,
): Promise<boolean> {
  for (const key of OP_KEYS[op]) {
    if (await hasPermission(subject, key)) return true;
  }
  return false;
}

/** Any granted Cases operation should let the user reach the Cases area. */
export async function hasCasesAccess(subject: PermissionSubject): Promise<boolean> {
  const granted = await getEffectivePermissions(subject);
  return Object.values(OP_KEYS).flat().some((key) => granted.has(key));
}

/** Permission guard for Cases pages and reads; action handlers still check their operation. */
export async function requireCasesAccess() {
  const guard = await requirePermission("cases.read");
  if (!guard.session || !guard.unauthorized) return guard;
  if (await hasCasesAccess(permissionSubjectFromSession(guard.session))) {
    return { ...guard, unauthorized: null };
  }
  return guard;
}

export async function casesPermissionDenied(
  session: Session,
  op: CasesOp,
): Promise<NextResponse | null> {
  const subject = permissionSubjectFromSession(session);
  if (await hasCasesPermission(subject, op)) return null;
  // Surface the primary (non-legacy) key in the error.
  return permissionDenied(session, OP_KEYS[op][0]!);
}
