/**
 * Work Plan approval seats from org-chart team structure:
 *   OICs → Lead → reports-to → leader-chain parent(s) → terminal
 *   (HR Head, or Rocelyn for Audit Team)
 *
 * If the requestor is an OIC, that OIC seat is skipped so Lead comes first.
 */

import { isHrSectionName } from "@/modules/hierarchy/hr-section-name";

export type SectionApprovalPerson = {
  nodeId: string | null;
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

export type WorkPlanOrgSequenceInput = {
  /** Selected Requesting Party team; legacy callers may provide parent teams. */
  teamChain: SectionApprovalTeamInput[];
  /** Lead of the team containing the Party lead's direct manager. */
  leadReportsToTeamLead?: SectionApprovalPerson | null;
  /** Team `reportsToUserId` person (may have no org-chart node). */
  reportsTo: SectionApprovalPerson | null;
  /**
   * Leader-chain parents of the reports-to person (e.g. Sherryl → Rocelyn),
   * excluding the top-of-chain root when that root has no parent.
   */
  afterReportsTo?: SectionApprovalPerson[];
  /**
   * Last seat: HUMAN RESOURCE Lead for most teams; Rocelyn Cortez for Audit Team.
   */
  terminal: SectionApprovalPerson | null;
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

/**
 * Party-rooted sequence:
 * OICs → Party lead → parent-team lead → parent/Party Reports-to person → HR.
 * Legacy sequence keeps its configured reports-to and terminal seats.
 */
export function buildWorkPlanOrgSequenceSeats(
  input: WorkPlanOrgSequenceInput,
  requestorAgentId: string,
): SectionApprovalPerson[] {
  const requestor = requestorAgentId.trim();
  const out: SectionApprovalPerson[] = [];
  const seen = new Set<string>();

  function push(person: SectionApprovalPerson | null | undefined) {
    if (!person) return;
    const agentId = person.agentId?.trim() || null;
    if (agentId && agentId === requestor) return;
    const key = agentId || `m:${person.mergedSourceUserId.trim()}`;
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(person);
  }

  for (const team of input.teamChain) {
    for (const seat of buildTeamApprovalSeatsBeforeParents(team, requestor)) {
      push(seat);
    }
  }
  push(input.leadReportsToTeamLead);
  push(input.reportsTo);
  for (const person of input.afterReportsTo ?? []) push(person);
  push(input.terminal);
  return out;
}

export function isAuditTeamName(name: string | null | undefined): boolean {
  return /^audit\s*team$/i.test((name ?? "").trim());
}

export function isHumanResourceTeamName(
  name: string | null | undefined,
): boolean {
  return isHrSectionName(name);
}
