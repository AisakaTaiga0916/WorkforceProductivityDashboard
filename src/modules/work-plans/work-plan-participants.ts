/** Persisted roster identities only: free-typed names never grant document access. */
export function collectWorkPlanParticipantAgentIds(
  rawMeta: unknown,
  creatorAgentId?: string | null,
  savedTravelerIds: readonly string[] = [],
): string[] {
  const ids = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === "string" && value.trim()) ids.add(value.trim());
  };
  savedTravelerIds.forEach(add);
  add(creatorAgentId);
  if (!rawMeta || typeof rawMeta !== "object" || Array.isArray(rawMeta))
    return [...ids];
  const meta = rawMeta as Record<string, unknown>;
  add(meta.personInChargeAgentId);
  if (Array.isArray(meta.personnel))
    for (const row of meta.personnel) {
      if (row && typeof row === "object")
        add((row as Record<string, unknown>).agentId);
    }
  if (
    meta.includesTravel === true &&
    meta.travel &&
    typeof meta.travel === "object"
  )
    add((meta.travel as Record<string, unknown>).driverAgentId);
  return [...ids];
}
