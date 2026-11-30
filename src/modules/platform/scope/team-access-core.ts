/**
 * Pure team-context rules (no I/O).
 *
 * Leads / parents who own multiple org-chart teams can switch which team
 * scopes boards and the sidebar label. `"all"` means the full union (default).
 */

export const CURRENT_TEAM_COOKIE = "wpd_team";
/** Switcher value meaning "no team filter" (union of all switchable teams). */
export const ALL_TEAMS_VALUE = "all";

export type AccessibleTeam = {
  id: string;
  name: string;
  companyId: string | null;
  companyName: string | null;
  /** Head of this team, parent via reports-to, or Super Admin catalog. */
  reason: "head" | "parent" | "both" | "admin";
};

export type TeamAccess = {
  portalAccountId: string | null;
  /** Super Admin / elevated: full org-chart team catalog in the switcher. */
  global: boolean;
  /** Teams the user may focus (lead/parent, or all teams when global). */
  teams: AccessibleTeam[];
  /** Current switcher context. `null` = all switchable teams (union). */
  currentTeamId: string | null;
};

export function canAccessTeam(
  access: Pick<TeamAccess, "teams">,
  teamId: string | null | undefined,
): boolean {
  if (!teamId) return false;
  return access.teams.some((t) => t.id === teamId);
}

export function encodeTeamContextCookie(portalAccountId: string, teamId: string | null): string {
  return `${portalAccountId}:${teamId ?? ALL_TEAMS_VALUE}`;
}

export function decodeTeamContextCookie(
  raw: string | null | undefined,
): { portalAccountId: string; teamId: string | null } | null {
  const value = (raw ?? "").trim();
  const sep = value.indexOf(":");
  if (sep <= 0 || sep === value.length - 1) return null;
  const portalAccountId = value.slice(0, sep);
  const team = value.slice(sep + 1);
  return { portalAccountId, teamId: team === ALL_TEAMS_VALUE ? null : team };
}

/**
 * Current team: remembered switcher choice when still allowed, else "all teams".
 * Unlike company context, multi-team users default to the union (`null`).
 */
export function pickCurrentTeamId(input: {
  portalAccountId: string | null;
  teams: readonly AccessibleTeam[];
  cookieValue: string | null | undefined;
}): string | null {
  const remembered = decodeTeamContextCookie(input.cookieValue);
  if (remembered && input.portalAccountId && remembered.portalAccountId === input.portalAccountId) {
    if (remembered.teamId === null) return null;
    if (input.teams.some((t) => t.id === remembered.teamId)) return remembered.teamId;
  }
  return null;
}
