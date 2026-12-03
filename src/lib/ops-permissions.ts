import { findSessionAgentWithTeam } from "@/lib/session-agent";
import { portalCompanyAdminPrivilegesForEmail } from "@/lib/portal-staff";
import { isElevatedPlatformRole } from "@/lib/staff-role";

export async function resolveOpsPermissions(session: {
  user: { role: string; email?: string | null; name?: string | null };
}) {
  const role = session.user.role;
  const isAdminRole = isElevatedPlatformRole(role) || role === "Admin";
  const shouldResolveManagerScope =
    !isElevatedPlatformRole(role) && (role === "Admin" || role === "Personnel");
  const [operator, isCompanyAdminRole, managerScope] = await Promise.all([
    findSessionAgentWithTeam({
      email: session.user.email,
      name: session.user.name,
    }),
    portalCompanyAdminPrivilegesForEmail(session.user.email),
    shouldResolveManagerScope
      ? import("@/modules/platform/scope/org-chart-section-scope").then((m) =>
          m.resolveManagerScopeForSessionEmail(session.user.email),
        )
      : Promise.resolve(null),
  ]);
  const isManagerScope = managerScope?.isManager === true;
  const canAssignWork = isAdminRole || isCompanyAdminRole || isManagerScope;
  return {
    operator,
    isAdminRole,
    /** Company-level coordinator (portal Admin tier; replaces legacy Head). */
    isCompanyAdminRole,
    /** @deprecated use isCompanyAdminRole */
    isHeadRole: isCompanyAdminRole,
    /** Anyone with an org-chart downline may assign work to their reports. */
    isManagerScope,
    /** Null outside Admin/Personnel or when the person has no reports. */
    managerScope,
    canAssignWork,
  };
}
