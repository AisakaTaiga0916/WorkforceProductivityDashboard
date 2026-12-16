# List scope inventory

Role metadata is the ceiling; preference only chooses an allowed mode. Company access and the selected company enclose involvement and wider visibility. Team scope means all org-chart memberships (including headed teams) in the current company, with inherited company IDs. Missing team IDs fall back to company or involvement within the existing tenant boundary.

## Shared list entry points

| Surface                              | Entry point                                    |
| ------------------------------------ | ---------------------------------------------- |
| Assign Requests board | src/app/admin/manual-assignment/page.tsx |
| Requests board/table                 | src/app/agent/page.tsx                         |
| Requests API                         | src/app/api/tickets/route.ts GET               |
| Company/department boards and counts | src/modules/requests/company-board.ts          |
| Request activity                     | src/lib/staff-notifications.ts                 |
| Global search                        | src/lib/global-search-server.ts                |
| Dashboard/report request scope       | src/lib/dashboard-home.ts                      |
| Dashboard tabs                       | src/modules/dashboard/dashboard-tabs-server.ts |
| Sidebar counters                     | src/app/api/dashboard/sidebar-summary/route.ts |
| Task lists/recurrence reload         | src/app/api/kpi-maintenance/route.ts           |
| Task counters/reports                | src/modules/tasks/task-board-lane-counts.ts    |
| Project lists/reports                | src/modules/projects/project-service.ts        |
| Work plan lists                      | src/app/api/travel-orders/route.ts             |
| Work plan SQL serialization          | src/modules/work-plans/travel-order-db.ts      |
| Request reports/exports              | src/modules/requests/request-report-scope.ts   |
| Work reports/exports                 | src/modules/reports/work-reports.ts            |

- Legacy TaskItem list: `src/app/api/task-management/route.ts`; tracker choices: `src/app/api/kpis/task-project-tracker-options/route.ts`. Both use the task_items adapter of the same resolver. Background efficiency/sync readers are not user-facing lists.

## Stored identity and company/team fields

- Requests: legacy company `teamId`, send-to `orgChartSectionId`, requesting `requestorOrgChartSectionId`, requestor/contact email, assigned agent, JSON approval/execution seats, transfer target. **Involved** for requests also includes the send-to department inbox (`orgChartSectionId` in the viewer’s org-chart team sections) so AGC→FAMES style inbound work appears. System defaults: SuperAdmin/Admin → team+company; Employee → team only; Employee Guard → involved+team. Involved is no longer forced into every role.
- Tasks: `scopedCompanyTeamId`; legacy rows without it use assignee company. Creator, primary/subtask assignees, verifier, linked plan participants provide involvement.
- Work plans: `companyTeamId`; legacy fallback to linked task company. Creator, travelers, driver, approvers and confirmer provide involvement.
- Projects: `scopedCompanyTeamId`; legacy fallback to lead company. Creator, lead, phase/item assignments provide involvement.
- Company access is resolved independently by `getCompanyAccess`; team membership never adds a company.

## Separate policies

Document mutations, file access and approval-seat eligibility retain their action/document checks. Gate kiosks and location photos are out of scope. Personal decision/action tabs stay personal but company-bounded; a company preference does not make others' approvals actionable.

## Rollout

Apply migration `20261211170000_configurable_list_scopes` (and `20261215140000_disable_involved_list_scope_for_staff`) and regenerate the primary Prisma client before starting the updated application. System roles: Employee → team; Admin/Super Admin → team+company; Employee Guard → involved+team. Stale Involved preferences clamp to team on read for staff roles that no longer allow it.

## Query call-site inventory

This appendix inventories list/count query sites and raw SQL list readers for migration review; document mutations and background jobs are separate policies.

- `src/app/admin/manual-assignment/page.tsx`
- `src/app/admin/ticket-requests/page.tsx`
- `src/app/agent/page.tsx`
- `src/app/api/dashboard/sidebar-summary/route.ts`
- `src/app/api/kpi-maintenance/phase-delay-alerts/route.ts`
- `src/app/api/kpi-maintenance/route.ts`
- `src/app/api/kpis/task-project-tracker-options/route.ts`
- `src/app/api/me/account-details/route.ts`
- `src/app/api/projects/route.ts`
- `src/app/api/tickets/route.ts`
- `src/app/api/travel-orders/guard-board/route.ts`
- `src/app/api/travel-orders/route.ts`
- `src/app/my-tickets/page.tsx`
- `src/components/my-requests/MyRequestsBoard.tsx`
- `src/components/portal/CustomerHomeDashboard.tsx`
- `src/components/portal/StaffHomeDashboard.tsx`
- `src/lib/dashboard-home.ts`
- `src/lib/global-search-server.ts`
- `src/lib/reconcile-duplicate-agents.ts`
- `src/lib/staff-notifications.ts`
- `src/lib/sync/merge-legacy-conflict-portals.ts`
- `src/lib/sync/portal-work-to-merged.ts`
- `src/modules/dashboard/dashboard-tabs-server.ts`
- `src/modules/platform/scope/list-scope.ts`
- `src/modules/projects/project-service.ts`
- `src/modules/reports/work-reports.ts`
- `src/modules/requests/company-board.ts`
- `src/modules/requests/confirmation-reminders.ts`
- `src/modules/requests/customer-pending-resolution.ts`
- `src/modules/requests/irs-ftr-role-kpis.ts`
- `src/modules/requests/job-order-workers-server.ts`
- `src/modules/requests/request-reports.ts`
- `src/modules/requests/rfp-request-board.ts`
- `src/modules/requests/rfp-role-kpis.ts`
- `src/modules/requests/sla.ts`
- `src/modules/tasks/efficiency/migrate-kpi-to-efficiency.ts`
- `src/modules/tasks/efficiency/user-efficiency-breakdown.ts`
- `src/modules/tasks/kpi-daily-csv-import.ts`
- `src/modules/tasks/kpi-period-snapshots.ts`
- `src/modules/tasks/kpi-sheet-import-snapshots.ts`
- `src/modules/tasks/kpis.ts`
- `src/modules/tasks/task-board-lane-counts.ts`
- `src/modules/tasks/task-completion-verification-access.ts`
- `src/modules/work-plans/travel-order-db.ts`
- `src/modules/workforce/personnel-kpi-server.ts`
