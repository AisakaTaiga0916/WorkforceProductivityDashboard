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
  return LIST_SCOPES.filter(
    (scope) => scope === "involved" || values.includes(scope),
  );
}
export function clampListScope(
  preference: unknown,
  allowed: readonly ListScope[],
): ListScope {
  return isListScope(preference) && allowed.includes(preference)
    ? preference
    : (allowed[0] ?? "involved");
}
export function seedListScopes(roleKey: string): ListScope[] {
  return ["admin", "super_admin"].includes(roleKey)
    ? [...LIST_SCOPES]
    : ["employee", "employee_guard"].includes(roleKey)
      ? ["involved", "team"]
      : ["involved"];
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
