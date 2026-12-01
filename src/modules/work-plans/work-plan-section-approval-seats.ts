/**
 * Per-team Work Plan approval seats: OICs (not the requestor) then Lead.
 * If the requestor is an OIC, their OIC seat is skipped so Lead comes first.
 */

export type SectionApprovalPerson = {
  nodeId: string;
  agentId: string | null;
  agentName: string | null;
  mergedSourceUserId: string;
  orgChartLayer: number;
};

export type SectionApprovalTeamInput = {
  /** Ordered OIC seats for this team. */
  oics: SectionApprovalPerson[];
  /** Lead badge person, else department head. */
  lead: SectionApprovalPerson | null;
};

/**
 * Build ordered ancestors for one team: every non-requestor OIC, then Lead
 * (unless Lead is the requestor). Dedupes by agentId / merged id.
 */
export function buildTeamApprovalSeatsBeforeParents(
  team: SectionApprovalTeamInput,
  requestorAgentId: string,
): SectionApprovalPerson[] {
  const requestor = requestorAgentId.trim();
  const out: SectionApprovalPerson[] = [];
  const seen = new Set<string>();

  function push(person: SectionApprovalPerson | null | undefined) {
    if (!person) return;
    const agentId = person.agentId?.trim() || null;
    if (agentId && agentId === requestor) return;
    const key = agentId || `m:${person.mergedSourceUserId}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(person);
  }

  for (const oic of team.oics) push(oic);
  push(team.lead);
  return out;
}
