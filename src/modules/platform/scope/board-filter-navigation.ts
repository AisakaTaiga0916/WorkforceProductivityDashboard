/** Context changes start with the role-scoped list, free of stale narrowing filters. */
export function resetBoardContextFilters(url: URL): URL {
  const next = new URL(url);
  for (const key of [
    "scope", "company", "section", "department", "assigned", "assignee",
    "sentBy", "received", "page", "logsPage", "ticket", "task", "plan", "project",
  ]) next.searchParams.delete(key);
  next.hash = "";
  return next;
}
/** An explicit ALL choice opts out of the designated-team default. */
export function resolveDepartmentFilter(
  raw: string | undefined,
  designatedId: string | null,
  allowedIds: readonly string[],
): string | null {
  if (raw?.trim().toUpperCase() === "ALL") return null;
  if (raw && allowedIds.includes(raw.trim())) return raw.trim();
  return designatedId && allowedIds.includes(designatedId) ? designatedId : null;
}
