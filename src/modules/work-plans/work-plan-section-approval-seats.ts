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

function isSameApprovalPerson(
  a: SectionApprovalPerson,
  b: SectionApprovalPerson,
): boolean {
  const aAgentId = a.agentId?.trim() || "";
  const bAgentId = b.agentId?.trim() || "";
  if (aAgentId && bAgentId && aAgentId === bAgentId) return true;
  const aMergedId = a.mergedSourceUserId.trim();
  const bMergedId = b.mergedSourceUserId.trim();
  return Boolean(aMergedId && bMergedId && aMergedId === bMergedId);
}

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

  function push(person: SectionApprovalPerson | null | undefined) {
    if (!person) return;
    const agentId = person.agentId?.trim() || null;
    if (agentId && agentId === requestor) return;
    if (out.some((existing) => isSameApprovalPerson(existing, person))) return;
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

  function push(person: SectionApprovalPerson | null | undefined) {
    if (!person) return;
    const agentId = person.agentId?.trim() || null;
    if (agentId && agentId === requestor) return;
    if (out.some((existing) => isSameApprovalPerson(existing, person))) return;
    out.push(person);
  }

  const selectedTeam = input.teamChain[0];
  const requestorIsOic = Boolean(
    selectedTeam?.oics.some((oic) => oic.agentId?.trim() === requestor),
  );
  const requestorIsLead = Boolean(
    selectedTeam?.lead?.agentId?.trim() === requestor,
  );

  for (const [index, team] of input.teamChain.entries()) {
    // A requester cannot approve their own work. When they are an OIC, start
    // with the selected team's Lead; when they are the Lead, start at the
    // parent team. Other requesters follow the full OIC → Lead sequence.
    if (index === 0 && requestorIsLead) continue;
    if (index === 0 && requestorIsOic) {
      push(team.lead);
      continue;
    }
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
