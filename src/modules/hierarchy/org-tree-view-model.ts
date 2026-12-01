/**
 * Read-only view model for Workforce → Org Chart → View Chart.
 * Teams nest under parents in the same company; people hang off the teams they
 * belong to; anyone in the company with no team is Unassigned. Structure only.
 */

export type OrgTreeSectionInput = {
  id: string;
  name: string;
  parentId: string | null;
  companyTeamId: string | null;
  isActive?: boolean;
  sortOrder?: number;
  displayLeadNodeId?: string | null;
  displayLeadName?: string | null;
  /** Officer-in-Charge node ids for this team. */
  oicNodeIds?: string[] | null;
  oicNames?: string[] | null;
  reportsToUserId?: string | null;
};

export type OrgTreeNodeInput = {
  id: string;
  mergedSourceUserId: string;
  personName: string;
  personRole: string | null;
  sectionMemberships?: Array<{ sectionId: string }> | null;
};

export type OrgTreeRosterInput = {
  mergedSourceUserId: string;
  name: string;
  email: string;
  staffRole: string;
  teamId: string;
  companyIds: string[];
  /** Stored memberships only. A reports-to person must hold one for the team's company. */
  membershipCompanyIds?: string[];
};

export type OrgTreeLabelInput = {
  id: string;
  companyId: string;
  title: string;
  body: string | null;
};

export type OrgTreePerson = {
  key: string;
  mergedSourceUserId: string;
  name: string;
  role: string | null;
  isLead: boolean;
  isOic: boolean;
};

/**
 * A tree node: a team, or a person that teams report to (`kind: "person"`,
 * id `person:<mergedSourceUserId>`, no members of its own).
 */
export type OrgTreeTeam = {
  kind: "team" | "person";
  id: string;
  name: string;
  depth: number;
  leadName: string | null;
  oicNames: string[];
  /** Person nodes only. */
  mergedSourceUserId?: string;
  role?: string | null;
  members: OrgTreePerson[];
  children: OrgTreeTeam[];
  /** People in this node and every team below it (counted once). */
  totalPeople: number;
};

export function personNodeId(mergedSourceUserId: string) {
  return `person:${mergedSourceUserId}`;
}

export type OrgTreeViewModel = {
  roots: OrgTreeTeam[];
  unassigned: OrgTreePerson[];
  labels: OrgTreeLabelInput[];
  teamCount: number;
};

function byName<T extends { name: string }>(a: T, b: T) {
  return a.name.localeCompare(b.name);
}

export function buildOrgTreeViewModel(input: {
  companyIds: string[];
  sections: OrgTreeSectionInput[];
  nodes: OrgTreeNodeInput[];
  roster: OrgTreeRosterInput[];
  labels: OrgTreeLabelInput[];
  /** Leader chain (person → person) for the company. */
  personParents?: Array<{
    companyId: string;
    mergedSourceUserId: string;
    parentMergedSourceUserId: string | null;
  }>;
}): OrgTreeViewModel {
  const companyIds = new Set(input.companyIds);
  const inCompany = input.sections.filter(
    (section) => section.companyTeamId != null && companyIds.has(section.companyTeamId),
  );
  const companyTeamIds = new Set(inCompany.map((section) => section.id));
  const active = inCompany.filter((section) => section.isActive !== false);
  const activeById = new Map(active.map((section) => [section.id, section]));
  const activeIds = new Set(activeById.keys());

  const membersByTeam = new Map<string, OrgTreePerson[]>();
  const assigned = new Set<string>();
  for (const node of input.nodes) {
    const seen = new Set<string>();
    for (const membership of node.sectionMemberships ?? []) {
      const teamId = membership.sectionId;
      if (!companyTeamIds.has(teamId)) continue;
      assigned.add(node.mergedSourceUserId);
      if (!activeIds.has(teamId) || seen.has(teamId)) continue;
      seen.add(teamId);
      const team = activeById.get(teamId);
      const oicIds = new Set(team?.oicNodeIds ?? []);
      const list = membersByTeam.get(teamId) ?? [];
      list.push({
        key: `${teamId}:${node.id}`,
        mergedSourceUserId: node.mergedSourceUserId,
        name: node.personName,
        role: node.personRole,
        isLead: team?.displayLeadNodeId === node.id,
        isOic: oicIds.has(node.id),
      });
      membersByTeam.set(teamId, list);
    }
  }

  const rosterById = new Map(input.roster.map((person) => [person.mergedSourceUserId, person]));
  function reportsToPerson(section: OrgTreeSectionInput) {
    const id = section.reportsToUserId?.trim();
    if (!id) return null;
    // Company on the team is designation only; hang the team under the person
    // whenever they exist on the group roster.
    return rosterById.get(id) ?? null;
  }

  const childrenOf = new Map<string | null, OrgTreeSectionInput[]>();
  const teamsByPerson = new Map<string, OrgTreeSectionInput[]>();
  for (const section of active) {
    const parent = section.parentId && activeIds.has(section.parentId) ? section.parentId : null;
    const person = parent ? null : reportsToPerson(section);
    if (person) {
      const list = teamsByPerson.get(person.mergedSourceUserId) ?? [];
      list.push(section);
      teamsByPerson.set(person.mergedSourceUserId, list);
      continue;
    }
    const list = childrenOf.get(parent) ?? [];
    list.push(section);
    childrenOf.set(parent, list);
  }
  const bySortThenName = (a: OrgTreeSectionInput, b: OrgTreeSectionInput) =>
    (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name);
  for (const list of childrenOf.values()) list.sort(bySortThenName);
  for (const list of teamsByPerson.values()) list.sort(bySortThenName);

  const visited = new Set<string>();
  function build(section: OrgTreeSectionInput, depth: number): OrgTreeTeam {
    visited.add(section.id);
    const members = [...(membersByTeam.get(section.id) ?? [])].sort(
      (a, b) =>
        Number(b.isLead) - Number(a.isLead) ||
        Number(b.isOic) - Number(a.isOic) ||
        a.name.localeCompare(b.name),
    );
    const children = (childrenOf.get(section.id) ?? [])
      .filter((child) => !visited.has(child.id))
      .map((child) => build(child, depth + 1));
    const people = new Set(members.map((member) => member.mergedSourceUserId));
    for (const child of children) collectPeople(child, people);
    const oicNames =
      (section.oicNames ?? []).map((name) => name.trim()).filter(Boolean).length > 0
        ? (section.oicNames ?? []).map((name) => name.trim()).filter(Boolean)
        : members.filter((member) => member.isOic).map((member) => member.name);
    return {
      kind: "team",
      id: section.id,
      name: section.name,
      depth,
      leadName: section.displayLeadName?.trim() || null,
      oicNames,
      members,
      children,
      totalPeople: people.size,
    };
  }

  // Company on a person-parent row is designation/storage only. Do not require
  // user_companies membership in that company — both people just need to exist
  // on the roster so the group chart can render the leader chain.
  const personParentOf = new Map<string, string | null>();
  for (const link of input.personParents ?? []) {
    if (!companyIds.has(link.companyId)) continue;
    if (!rosterById.has(link.mergedSourceUserId)) continue;
    const parentId = link.parentMergedSourceUserId?.trim() || null;
    if (parentId && !rosterById.has(parentId)) continue;
    personParentOf.set(link.mergedSourceUserId, parentId);
  }
  const personIds = new Set([
    ...teamsByPerson.keys(),
    ...personParentOf.keys(),
    ...[...personParentOf.values()].filter((id): id is string => Boolean(id)),
  ]);
  const childPersonsOf = new Map<string, string[]>();
  for (const [child, parent] of personParentOf) {
    if (!parent) continue;
    const list = childPersonsOf.get(parent) ?? [];
    list.push(child);
    childPersonsOf.set(parent, list);
  }
  const personName = (mergedId: string) => rosterById.get(mergedId)?.name ?? mergedId;

  const visitedPersons = new Set<string>();
  function buildPerson(mergedId: string, depth: number): OrgTreeTeam {
    visitedPersons.add(mergedId);
    const person = rosterById.get(mergedId)!;
    const childPersons = (childPersonsOf.get(mergedId) ?? [])
      .filter((child) => !visitedPersons.has(child))
      .sort((a, b) => personName(a).localeCompare(personName(b)))
      .map((child) => buildPerson(child, depth + 1));
    const teams = (teamsByPerson.get(mergedId) ?? []).map((section) => build(section, depth + 1));
    const children = [...childPersons, ...teams];
    const people = new Set<string>([mergedId]);
    for (const child of children) collectPeople(child, people);
    return {
      kind: "person",
      id: personNodeId(mergedId),
      name: person.name,
      depth,
      leadName: null,
      oicNames: [],
      mergedSourceUserId: mergedId,
      role: person.staffRole || null,
      members: [],
      children,
      totalPeople: people.size,
    };
  }

  const topPersons = [...personIds]
    .filter((id) => {
      const parent = personParentOf.get(id);
      return !parent || !personIds.has(parent);
    })
    .sort((a, b) => personName(a).localeCompare(personName(b)));
  const personRoots = topPersons.map((id) => buildPerson(id, 0));
  // A person loop leaves people unreachable from any root; show them as roots.
  for (const id of personIds) {
    if (!visitedPersons.has(id)) personRoots.push(buildPerson(id, 0));
  }

  const teamRoots = (childrenOf.get(null) ?? []).map((section) => build(section, 0));
  // A parent cycle leaves teams unreachable from any root; show them as roots.
  for (const section of active) {
    if (!visited.has(section.id)) teamRoots.push(build(section, 0));
  }
  const roots = [...personRoots, ...teamRoots];
  for (const mergedId of personIds) assigned.add(mergedId);

  const unassigned: OrgTreePerson[] = [];
  const listed = new Set<string>();
  for (const person of input.roster) {
    const inScope =
      person.companyIds.some((id) => companyIds.has(id)) || companyIds.has(person.teamId);
    if (!inScope || assigned.has(person.mergedSourceUserId)) continue;
    if (listed.has(person.mergedSourceUserId)) continue;
    listed.add(person.mergedSourceUserId);
    unassigned.push({
      key: `unassigned:${person.mergedSourceUserId}`,
      mergedSourceUserId: person.mergedSourceUserId,
      name: person.name,
      role: person.staffRole || null,
      isLead: false,
      isOic: false,
    });
  }
  for (const node of input.nodes) {
    const hasAnyTeam = (node.sectionMemberships ?? []).length > 0;
    if (hasAnyTeam || assigned.has(node.mergedSourceUserId) || listed.has(node.mergedSourceUserId)) {
      continue;
    }
    listed.add(node.mergedSourceUserId);
    unassigned.push({
      key: `unassigned:${node.mergedSourceUserId}`,
      mergedSourceUserId: node.mergedSourceUserId,
      name: node.personName,
      role: node.personRole,
      isLead: false,
      isOic: false,
    });
  }
  unassigned.sort(byName);

  return {
    roots,
    unassigned,
    labels: input.labels
      .filter((label) => companyIds.has(label.companyId))
      .sort((a, b) => a.title.localeCompare(b.title)),
    teamCount: active.length,
  };
}

function collectPeople(team: OrgTreeTeam, into: Set<string>) {
  if (team.kind === "person" && team.mergedSourceUserId) into.add(team.mergedSourceUserId);
  for (const member of team.members) into.add(member.mergedSourceUserId);
  for (const child of team.children) collectPeople(child, into);
}

/** Team ids from the root down to (and including) each team. */
export function orgTreeAncestors(roots: OrgTreeTeam[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  function walk(team: OrgTreeTeam, path: string[]) {
    const next = [...path, team.id];
    out.set(team.id, next);
    for (const child of team.children) walk(child, next);
  }
  for (const root of roots) walk(root, []);
  return out;
}

export function allOrgTreeTeamIds(roots: OrgTreeTeam[]): string[] {
  return [...orgTreeAncestors(roots).keys()];
}

/** Teams shallower than `depth` start expanded. */
export function defaultExpandedTeamIds(roots: OrgTreeTeam[], depth: number): Set<string> {
  const out = new Set<string>();
  function walk(team: OrgTreeTeam) {
    if (team.depth >= depth) return;
    out.add(team.id);
    team.children.forEach(walk);
  }
  roots.forEach(walk);
  return out;
}

function personMatches(person: OrgTreePerson, query: string) {
  return (
    person.name.toLowerCase().includes(query) || (person.role ?? "").toLowerCase().includes(query)
  );
}

/**
 * Prune the tree to search hits. A team that matches by name keeps all of its
 * members and sub-teams; otherwise only matching members and branches that
 * contain a hit survive. Every surviving team is reported in `expandIds` so
 * the path to each hit is open.
 */
export function filterOrgTree(
  model: OrgTreeViewModel,
  rawQuery: string,
): OrgTreeViewModel & { expandIds: Set<string>; matchCount: number } {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return { ...model, expandIds: new Set(), matchCount: 0 };

  const expandIds = new Set<string>();
  let matchCount = 0;

  function prune(team: OrgTreeTeam): OrgTreeTeam | null {
    if (team.name.toLowerCase().includes(query)) {
      matchCount += 1;
      expandIds.add(team.id);
      return team;
    }
    const members = team.members.filter((member) => personMatches(member, query));
    matchCount += members.length;
    const children = team.children
      .map(prune)
      .filter((child): child is OrgTreeTeam => child != null);
    if (members.length === 0 && children.length === 0) return null;
    expandIds.add(team.id);
    return { ...team, members, children };
  }

  const roots = model.roots.map(prune).filter((team): team is OrgTreeTeam => team != null);
  const unassigned = model.unassigned.filter((person) => personMatches(person, query));
  const labels = model.labels.filter(
    (label) =>
      label.title.toLowerCase().includes(query) || (label.body ?? "").toLowerCase().includes(query),
  );
  matchCount += unassigned.length + labels.length;

  return { ...model, roots, unassigned, labels, expandIds, matchCount };
}
