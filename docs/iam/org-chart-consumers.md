# Org chart readers: scope vs approval

Interim inventory (locked before the chart simplification work). The chart is a
single source of truth for **structure** — teams (`org_chart_sections`), people
(`org_chart_nodes`), memberships, and reports-to. Two very different kinds of
code read it, and they must not be conflated while the chart is simplified.

## 1. Scope readers (who you can see / act on)

Company access is **not** derived from the chart anymore (memberships in
`user_companies` are the boundary). The chart is only used to scope *views* and
*team trees*:

| Reader | Used by | Purpose |
|---|---|---|
| `src/modules/hierarchy/org-chart-company-scope.ts` (`scopeOrgChartToCompany`, `loadMergedIdsWithCompanyMembership`) | `src/app/admin/workforce/page.tsx` | Workforce Org. Chart + Activity: current company's teams plus the parent chain; people in those teams or with company membership. |
| `src/modules/platform/scope/org-chart-section-scope.ts` (`resolveViewerOrgChartSectionScope`) | other team-tree readers | Not used to clip Workforce Org Chart. Workforce shows the current company's teams (plus parent chain) for anyone with `hierarchy.read`. |
| `src/modules/hierarchy/hris-staff-roster.ts` (`loadHrisAssignableStaff`) | assignee pickers, global search, `org-chart-section-roster` | Non-admin people discovery; resolved from the HRIS snapshot, not the chart. |

Rules kept in Phase 1/2 (do not regress while simplifying the chart):

- Teams never grant company access (a team is a workflow seat / structure only).
- Activity and Org. Chart stay **current-company scoped**.
- The chart does not edit portal roles or company access; both live in
  Settings → User Management.

## 2. Approval readers (Option A: seats on the document decide)

Who may approve is decided by the **approver seats stored on each document**
plus the matching RBAC permission — never by walking the chart at approve time.
Editing the chart does not change seats on existing documents.

| Document | Seats stored on the document | Approve-time check |
|---|---|---|
| RFP | `payment_approval_meta` agent ids | seat + board assignee, `requests.approve` |
| IRS | `item_requisition_approval_meta` agent ids | seat (board assignee), `requests.approve` |
| FTR | `fund_transfer_approval_meta` agent ids | seat (board assignee), `requests.approve` |
| Job Order | `job_order_approval_meta` agent ids | seat (board assignee), `requests.approve`; assistance team = assignee, Noted By / Approved By seat holders, or Admin |
| Work Plan / Travel Order | `approval_levels`, `confirmation_by_agent_id` | seat only (frozen at create), `work_plans.approve` |

The chart is read only to **suggest** seats when a document is created; the
suggestion is copied onto the document and can be edited:

| Reader | Used by | Purpose |
|---|---|---|
| `src/modules/platform/approvals/approval-position-resolver.ts` | `src/app/api/tickets/route.ts` (FTR), `item-requisition-service.ts` (IRS Approved By) | Create-time default: active position assignment, else the requestor's org-chart manager. |
| `src/modules/requests/intake-approval-recommendations.ts` | ticket intake | Suggested approvers for new requests. |
| `src/modules/work-plans/work-plan-org-chart-path.ts` | Work Plan wizard | Suggested approval chain and confirmer. |

**Exception — task completion verification** (kept on the chart by decision):
`src/modules/tasks/task-completion-verification-access.ts` allows the task's
designated verifier or the org-chart team head of the assignee (live). There is
no role bypass; a Super Admin may override with a required reason, logged as a
"Super Admin override" in the task activity.

`src/modules/tasks/department-task-metrics.ts` groups task metrics by team
(reporting only).

Guard added in Phase 2: deleting a team (or any nested team) that still has
members is rejected (`409`) by `DELETE /api/admin/org-chart-sections` — members
must be moved to another team first. Memberships cascade on delete, so the API
counts the whole subtree before allowing it.

## 3. Interim dependencies to keep stable

Until the chart simplification lands, treat these as contracts:

1. `OrgChartSection.parentId` is structural nesting; `org_chart_nodes.parent_id`
   (reports-to) feeds only create-time approver suggestions.
2. `org_chart_node_section_memberships` is the single source of truth for team
   membership; `org_chart_nodes.section_id` is a primary-team mirror.
3. `OrgChartSection.headNodeId` still decides task completion verification.
   Manage Chart Lead (`displayLeadNodeId`) also writes `headNodeId` so Lead and
   verification stay aligned.    Work Plan recommendations follow org-chart order:
   team OICs → Lead → team `reportsToUserId` → that person's leader-chain parent
   (e.g. Sherryl → Rocelyn; org tops like Manuel are skipped) → HUMAN RESOURCE
   Lead. Audit Team ends with Rocelyn Cortez instead of HR. Requestor OIC/Lead
   seats are skipped.
4. Either/or links were removed from the UI and API; the
   `org_chart_either_or_links` table and `parent_either_or_link_id` column are
   unused and can be dropped in a later migration.
5. Edit rights: `hierarchy.manage` (Super Admin and Admin by seed) may mutate
   teams, membership, the display lead, and label cards for any company the
   editor can access. Company on a team / leader link is designation only; the
   shell company switcher is a display lens and does not gate edits. Workflow
   (requests, work plans, tasks) stays team-driven. `hierarchy.update` stays
   off the Admin template. Employees hold `hierarchy.read` only. The display
   lead, OIC badges, and label cards are edited from Manage Chart. Removing a
   team clears that team's memberships (those people become Unassigned) and
   deletes the team.
   Child teams block removal until they are re-parented or removed. Company
   membership is unchanged.
6. Workforce Org Chart uses the sidebar company switcher as a view lens. A
   team's parent is another team **or** a person
   (`OrgChartSection.reportsToUserId`, a merged source user id), never both.
   Company on the team is designation only; the reports-to person does not need
   membership in that designation company. When a membership is removed, teams
   that reported to the person in companies they no longer belong to become top
   level. `reportsToUserId` is display only; work-plan paths still read
   `reportsToNodeId` and are unchanged.
7. Leader chain: `org_chart_person_parents` stores person → person links with a
   company designation tag (e.g. GM reports to COO). Self-links and loops are
   rejected. Removing a membership drops that person's links in that company.
   Display only; approval paths keep reading `org_chart_nodes.parent_id`.
