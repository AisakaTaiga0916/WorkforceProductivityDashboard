/** Client-safe policy: preferences select within role metadata, never widen it. */
export const LIST_SCOPES = ["involved", "team", "company"] as const;
export type ListScope = (typeof LIST_SCOPES)[number];
export const LIST_SCOPE_LABELS: Record<ListScope, string> = {
  involved: "Involved",
  team: "My teams",
  company: "Company",
};
export function isListScope(value: unknown): value is ListScope {
  return (
    typeof value === "string" &&
    (LIST_SCOPES as readonly string[]).includes(value)
  );
}
export function normalizeAllowedListScopes(value: unknown): ListScope[] {
  const values = Array.isArray(value) ? value : [];
  const normalized = LIST_SCOPES.filter((scope) => values.includes(scope));
  // Never force Involved — Admin / SuperAdmin / Employee seed without it.
  return normalized.length > 0 ? normalized : ["team"];
}
export function clampListScope(
  preference: unknown,
  allowed: readonly ListScope[],
): ListScope {
  return isListScope(preference) && allowed.includes(preference)
    ? preference
    : (allowed[0] ?? "team");
}
/**
 * System defaults: SuperAdmin and HighAdmin see every item in the company.
 * Involved is disabled for Admin and Employee so boards use team (send-to
 * inbox) or company instead of personal-only seats. Employee Guard keeps
 * Involved for kiosk-style personal work.
 */
export function seedListScopes(roleKey: string): ListScope[] {
  return roleKey === "super_admin" || roleKey === "high_admin"
    ? ["company"]
    : roleKey === "admin"
      ? ["team", "company"]
      : roleKey === "employee"
        ? ["team"]
        : roleKey === "employee_guard"
          ? ["involved", "team"]
          : ["team"];
}
/** Tenant boundary encloses involvement as well as optional wider scope. */
export function composeListWhere<T>(
  company: T,
  involvement: T,
  team: T,
  scope: ListScope,
): { AND: Array<T | { OR: T[] }> } {
  return {
    AND: [
      company,
      scope === "company"
        ? company
        : scope === "team"
          ? { OR: [involvement, team] }
          : involvement,
    ],
  };
}
