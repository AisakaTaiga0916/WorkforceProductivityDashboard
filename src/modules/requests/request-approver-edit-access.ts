/**
 * Authorization for changing saved request approval seats (RFP / IRS / FTR / JO).
 *
 * Callers must pass ticket-scope flags already computed on the ticket route
 * (`canStaffMutateTicket`, assignee / admin / company-coordinator). Services
 * re-check the same policy so a crafted call cannot bypass the route.
 */

import { NextResponse } from "next/server";
import type { Session } from "next-auth";
import { isElevatedUserRole } from "@/modules/platform/auth";
import {
  hasPermission,
  permissionSubjectFromSession,
} from "@/modules/platform/rbac/permissions";

export type SetRequestApprovalAssigneesAccess = {
  session: Session;
  /** Ticket is in the caller's mutate scope (GET-parity for Personnel). */
  canStaffMutateTicket: boolean;
  /** Board assignee for this ticket. */
  isAssignedOperator: boolean;
  /** JWT Admin or elevated (SuperAdmin / HighAdmin). */
  roleIsAdmin: boolean;
  /** Company coordinator privileges for the session email. */
  roleIsCompanyAdmin: boolean;
};

/**
 * Whether the session may change procedural approval seats on a ticket they
 * can already mutate. Assignees, admins, and company coordinators may; other
 * staff need `requests.assign`.
 */
export async function canSetRequestApprovalAssignees(
  access: SetRequestApprovalAssigneesAccess,
): Promise<boolean> {
  if (!access.canStaffMutateTicket) return false;
  if (access.roleIsAdmin || access.roleIsCompanyAdmin) return true;
  if (access.isAssignedOperator) return true;
  if (isElevatedUserRole(access.session.user.role)) return true;
  return hasPermission(
    permissionSubjectFromSession(access.session),
    "requests.assign",
  );
}

/** 403 when the caller may not adjust approval seats; otherwise `null`. */
export async function forbiddenUnlessCanSetRequestApprovalAssignees(
  access: SetRequestApprovalAssigneesAccess,
): Promise<NextResponse | null> {
  if (await canSetRequestApprovalAssignees(access)) return null;
  return NextResponse.json(
    {
      error:
        "Forbidden: you cannot change approval assignees on this request.",
      code: "APPROVER_EDIT_DENIED",
    },
    { status: 403 },
  );
}
