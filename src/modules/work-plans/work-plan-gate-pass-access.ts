/**
 * Gate Pass RBAC for Work Plans / Travel Orders.
 *
 * Permission: `work_plans.gate_pass` (Employee Guard + Admin by default).
 * Legacy portal label `Personnel-Guard` remains the kiosk-only session marker.
 */

import type { Session } from "next-auth";
import { NextResponse } from "next/server";
import { prismaPrimary } from "@/modules/platform/db/prisma";
import { PERMISSION_CATALOG } from "@/modules/platform/rbac/permission-catalog";
import {
  hasPermission,
  permissionDenied,
  permissionSubjectFromSession,
  type PermissionSubject,
} from "@/modules/platform/rbac/permissions";
import {
  ADMIN_ROLE_KEY,
  EMPLOYEE_GUARD_ROLE_KEY,
  grantsForRoleDefinition,
  roleDefinitionForKey,
} from "@/modules/platform/rbac/rbac-seed";
import { isPersonnelGuardPortalRole } from "@/lib/staff-role";

export const GATE_PASS_PERMISSION = "work_plans.gate_pass" as const;

/** Portal accounts converted to Employee Guard when the seed runs. */
export const EMPLOYEE_GUARD_SEED_NAME_MATCHES = [
  "Jayson Kadil",
  "Rommick",
] as const;

let seedPromise: Promise<void> | null = null;

function accountMatchesGuardSeed(account: {
  name: string | null;
  email: string | null;
  username: string | null;
}): boolean {
  const hay = `${account.name ?? ""} ${account.email ?? ""} ${account.username ?? ""}`
    .trim()
    .toLowerCase();
  if (!hay) return false;
  // Full display names first, then distinctive last/token matches (Kadil / Rommick).
  return EMPLOYEE_GUARD_SEED_NAME_MATCHES.some((needle) => {
    const n = needle.toLowerCase();
    if (hay.includes(n)) return true;
    const token = n.split(/\s+/).pop() ?? n;
    return token.length >= 4 && hay.includes(token);
  });
}

/**
 * Idempotent: upsert Gate Pass permission, Employee Guard role + grants,
 * grant Admin `work_plans.gate_pass`, and convert seeded guard names.
 */
export function ensureEmployeeGuardSeeded(): Promise<void> {
  seedPromise ??= (async () => {
    const def = PERMISSION_CATALOG.find((p) => p.key === GATE_PASS_PERMISSION);
    if (!def) return;

    const permission = await prismaPrimary.permission.upsert({
      where: { key: GATE_PASS_PERMISSION },
      create: {
        key: def.key,
        resource: def.resource,
        action: def.action,
        description: def.description,
      },
      update: {
        resource: def.resource,
        action: def.action,
        description: def.description,
      },
    });

    const roleDef = roleDefinitionForKey(EMPLOYEE_GUARD_ROLE_KEY);
    if (!roleDef) return;

    const guardRole = await prismaPrimary.role.upsert({
      where: { key: EMPLOYEE_GUARD_ROLE_KEY },
      create: {
        key: roleDef.key,
        name: roleDef.name,
        description: roleDef.description,
        isSystem: true,
      },
      update: {
        name: roleDef.name,
        description: roleDef.description,
        isSystem: true,
        archivedAt: null,
      },
    });

    const grantKeys = grantsForRoleDefinition(roleDef);
    const permissionRows = await prismaPrimary.permission.findMany({
      where: { key: { in: grantKeys } },
      select: { id: true, key: true },
    });
    const permissionIdByKey = new Map(permissionRows.map((row) => [row.key, row.id]));

    for (const key of grantKeys) {
      const permissionId = permissionIdByKey.get(key);
      if (!permissionId) continue;
      await prismaPrimary.rolePermission.upsert({
        where: {
          roleId_permissionId: { roleId: guardRole.id, permissionId },
        },
        create: { roleId: guardRole.id, permissionId },
        update: {},
      });
    }

    // Drop stale grants if the catalog shrinks.
    await prismaPrimary.rolePermission.deleteMany({
      where: {
        roleId: guardRole.id,
        permissionId: { notIn: permissionRows.map((row) => row.id) },
      },
    });

    const admin = await prismaPrimary.role.findUnique({
      where: { key: ADMIN_ROLE_KEY },
      select: { id: true },
    });
    if (admin) {
      await prismaPrimary.rolePermission.upsert({
        where: {
          roleId_permissionId: { roleId: admin.id, permissionId: permission.id },
        },
        create: { roleId: admin.id, permissionId: permission.id },
        update: {},
      });
    }

    const tokens = [
      ...new Set(
        EMPLOYEE_GUARD_SEED_NAME_MATCHES.flatMap((needle) => {
          const parts = needle.trim().split(/\s+/);
          return [needle, parts[parts.length - 1]!].filter((t) => t.length >= 4);
        }),
      ),
    ];
    const candidates = await prismaPrimary.portalAccount.findMany({
      where: {
        OR: tokens.flatMap((token) => [
          { name: { contains: token, mode: "insensitive" as const } },
          { email: { contains: token, mode: "insensitive" as const } },
          { username: { contains: token, mode: "insensitive" as const } },
        ]),
      },
      select: { id: true, name: true, email: true, username: true, role: true, roleId: true },
    });

    for (const account of candidates) {
      if (!accountMatchesGuardSeed(account)) continue;
      if (account.roleId === guardRole.id && account.role === "Personnel-Guard") continue;
      await prismaPrimary.portalAccount.update({
        where: { id: account.id },
        data: {
          roleId: guardRole.id,
          role: "Personnel-Guard",
        },
      });
      console.info(
        `[employee-guard] converted ${account.name ?? account.email ?? account.id} → Employee Guard`,
      );
    }
  })().catch((error: unknown) => {
    seedPromise = null;
    console.warn(
      "[employee-guard] seed skipped:",
      error instanceof Error ? error.message.split("\n")[0] : error,
    );
  });
  return seedPromise;
}

export async function hasGatePassPermission(subject: PermissionSubject): Promise<boolean> {
  return hasPermission(subject, GATE_PASS_PERMISSION);
}

/** True when the session may capture Gate Pass Start/End. */
export async function sessionCanCaptureGatePass(
  session: Session | null | undefined,
): Promise<boolean> {
  if (!session?.user) return false;
  if (isPersonnelGuardPortalRole(session.user.role)) return true;
  return hasGatePassPermission(permissionSubjectFromSession(session));
}

/** Kiosk-only accounts: Travel Orders nav, Gate Pass Start/End only. */
export function isGatePassKioskSession(session: Session | null | undefined): boolean {
  return isPersonnelGuardPortalRole(session?.user?.role);
}

export async function gatePassPermissionDenied(
  session: Session,
): Promise<NextResponse | null> {
  if (isPersonnelGuardPortalRole(session.user.role)) return null;
  return permissionDenied(session, GATE_PASS_PERMISSION);
}
