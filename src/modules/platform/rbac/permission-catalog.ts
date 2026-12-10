/**
 * RBAC permission catalog.
 *
 * Stable, human-readable permission keys of the form `<resource>.<action>`.
 * This module is the single source of truth for permission identifiers and is
 * shared by the IAM seed, the authorization helpers, and the Roles matrix UI.
 *
 * Locked decisions:
 * - Actions are CRUD plus `assign`, `approve`, `verify`, and `submit`
 *   (plus `export`, `archive`, `manage_permissions` where a real operation exists).
 * - Only combinations that correspond to real business operations are defined.
 * - Permissions answer *what* a user may do. Company scope and workflow/seat
 *   eligibility are enforced by separate layers.
 */

export const PERMISSION_RESOURCES = [
  "dashboard",
  "requests",
  "tasks",
  "projects",
  "work_plans",
  "cases",
  "workforce",
  "hierarchy",
  "users",
  "companies",
  "settings",
  "reports",
  "rbac",
] as const;
export type PermissionResource = (typeof PERMISSION_RESOURCES)[number];

export const PERMISSION_RESOURCE_LABELS: Record<PermissionResource, string> = {
  dashboard: "Dashboard",
  requests: "Requests",
  tasks: "Tasks",
  projects: "Projects",
  work_plans: "Work Plans",
  cases: "Cases (IR / NTE)",
  workforce: "Workforce",
  hierarchy: "Hierarchy / Org Chart",
  users: "Users",
  companies: "Companies",
  settings: "System Settings",
  reports: "Reports",
  rbac: "Roles & Permissions",
};

export const PERMISSION_ACTIONS = [
  "create",
  "read",
  "update",
  "delete",
  "assign",
  "approve",
  "verify",
  "submit",
  /** Work Plans / Travel Orders: Gate Pass Start/End kiosk capture. */
  "gate_pass",
  /** Cases: recipient written response / acknowledge path. */
  "respond",
  /** Cases: issuer mark under review. */
  "review",
  /** Cases: issuer close. */
  "close",
  "export",
  "archive",
  "manage",
  "manage_permissions",
  // Dashboard tabs (one permission per home queue).
  "needs_action",
  "assigned_to_me",
  "tasks_assigned_to_me",
  "team_queue",
  "recent_activity",
  "multi_team_scope",
] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

export type PermissionDefinition = {
  key: string;
  resource: PermissionResource;
  action: PermissionAction;
  description: string;
};

const CATALOG = [
  // Dashboard home tabs (data scope and approval seats are enforced separately)
  {
    key: "dashboard.needs_action",
    resource: "dashboard",
    action: "needs_action",
    description:
      "Dashboard tab: approvals, confirmations, and verifications waiting on you.",
  },
  {
    key: "dashboard.assigned_to_me",
    resource: "dashboard",
    action: "assigned_to_me",
    description: "Dashboard tab: active requests assigned to you.",
  },
  {
    key: "dashboard.tasks_assigned_to_me",
    resource: "dashboard",
    action: "tasks_assigned_to_me",
    description: "Dashboard tab: unfinished tasks assigned to you.",
  },
  {
    key: "dashboard.team_queue",
    resource: "dashboard",
    action: "team_queue",
    description:
      "Dashboard tab: active requests across your company / team scope.",
  },
  {
    key: "dashboard.recent_activity",
    resource: "dashboard",
    action: "recent_activity",
    description:
      "Dashboard tab: recent request activity (your scope with the team queue, otherwise requests assigned to you).",
  },
  // Requests (tickets)
  {
    key: "requests.create",
    resource: "requests",
    action: "create",
    description: "Create a new request within the user's permitted scope.",
  },
  {
    key: "requests.read",
    resource: "requests",
    action: "read",
    description: "View requests the user is authorized to access.",
  },
  {
    key: "requests.update",
    resource: "requests",
    action: "update",
    description: "Update the details of an authorized request.",
  },
  {
    key: "requests.delete",
    resource: "requests",
    action: "delete",
    description:
      "Delete a request. Reserved; not granted by default templates.",
  },
  {
    key: "requests.assign",
    resource: "requests",
    action: "assign",
    description: "Assign or reassign a request to an eligible employee.",
  },
  {
    key: "requests.approve",
    resource: "requests",
    action: "approve",
    description:
      "Approve a request when the workflow authorizes the user (seat and company scope still apply).",
  },
  {
    key: "requests.submit",
    resource: "requests",
    action: "submit",
    description: "Submit a request or advance it to the next workflow step.",
  },

  // Tasks (Task Board / KPI work items)
  {
    key: "tasks.create",
    resource: "tasks",
    action: "create",
    description: "Create a task or KPI work item.",
  },
  {
    key: "tasks.read",
    resource: "tasks",
    action: "read",
    description: "View tasks the user is authorized to access.",
  },
  {
    key: "tasks.update",
    resource: "tasks",
    action: "update",
    description: "Update task details, schedule, or progress.",
  },
  {
    key: "tasks.delete",
    resource: "tasks",
    action: "delete",
    description: "Delete a task. Reserved; not granted by default templates.",
  },
  {
    key: "tasks.assign",
    resource: "tasks",
    action: "assign",
    description: "Assign or reassign a task to an eligible employee.",
  },
  {
    key: "tasks.verify",
    resource: "tasks",
    action: "verify",
    description:
      "Verify task completion when the workflow authorizes the user (verifier or org-chart head).",
  },
  {
    key: "tasks.submit",
    resource: "tasks",
    action: "submit",
    description:
      "Mark assigned task work complete and submit it for verification.",
  },

  // Projects (finite delivery with phases; no schedule, recurrence, or verification)
  {
    key: "projects.create",
    resource: "projects",
    action: "create",
    description: "Create a project.",
  },
  {
    key: "projects.read",
    resource: "projects",
    action: "read",
    description: "View projects the user is authorized to access.",
  },
  {
    key: "projects.update",
    resource: "projects",
    action: "update",
    description: "Update project details, phases, and item progress.",
  },
  {
    key: "projects.delete",
    resource: "projects",
    action: "delete",
    description:
      "Delete a project. Reserved; not granted by default templates.",
  },
  {
    key: "projects.assign",
    resource: "projects",
    action: "assign",
    description:
      "Assign or reassign a project, its phases, or items to an eligible employee.",
  },

  // Work Plans / Terms of Order
  {
    key: "work_plans.create",
    resource: "work_plans",
    action: "create",
    description: "Create a Work Plan or Travel Order.",
  },
  {
    key: "work_plans.read",
    resource: "work_plans",
    action: "read",
    description:
      "View Work Plans / Travel Orders the user is authorized to access.",
  },
  {
    key: "work_plans.update",
    resource: "work_plans",
    action: "update",
    description: "Update an authorized Work Plan / Travel Order.",
  },
  {
    key: "work_plans.delete",
    resource: "work_plans",
    action: "delete",
    description:
      "Delete a Work Plan. Reserved; not granted by default templates.",
  },
  {
    key: "work_plans.assign",
    resource: "work_plans",
    action: "assign",
    description: "Assign approvers or travelers to a Work Plan / Travel Order.",
  },
  {
    key: "work_plans.approve",
    resource: "work_plans",
    action: "approve",
    description:
      "Approve a Work Plan / Travel Order when the approval chain authorizes the user.",
  },
  {
    key: "work_plans.submit",
    resource: "work_plans",
    action: "submit",
    description:
      "Submit a Work Plan / Travel Order for approval or record field progress.",
  },
  {
    key: "work_plans.gate_pass",
    resource: "work_plans",
    action: "gate_pass",
    description:
      "Capture Gate Pass Start/End on running Work Plans / Travel Orders (guard kiosk).",
  },

  // Workforce Cases (Incident Report / Notice to Explain)
  // Layering: requirePermission(key) → actor policy → team scope → feature flags.
  {
    key: "cases.create",
    resource: "cases",
    action: "create",
    description:
      "Create and issue Incident Reports / Notices to Explain (feature flags still apply).",
  },
  {
    key: "cases.read",
    resource: "cases",
    action: "read",
    description:
      "View Cases in team scope (issuer, recipient, shared team, or manage).",
  },
  {
    key: "cases.update",
    resource: "cases",
    action: "update",
    description: "Update draft Cases only (issued body is immutable).",
  },
  {
    key: "cases.delete",
    resource: "cases",
    action: "delete",
    description: "Delete draft Cases (reserved / rare).",
  },
  {
    key: "cases.respond",
    resource: "cases",
    action: "respond",
    description:
      "Acknowledge an issued Case or submit a recipient response (actor must be recipient).",
  },
  {
    key: "cases.review",
    resource: "cases",
    action: "review",
    description: "Mark a Case under review (actor must be issuer).",
  },
  {
    key: "cases.close",
    resource: "cases",
    action: "close",
    description: "Close a Case (actor must be issuer).",
  },
  {
    key: "cases.manage",
    resource: "cases",
    action: "manage",
    description:
      "View/manage Cases across the team hierarchy (HR-wide / manage scope).",
  },
  // Legacy aliases — kept so existing role grants keep working until roles are re-seeded.
  {
    key: "cases.submit",
    resource: "cases",
    action: "submit",
    description:
      "Legacy alias of cases.respond (acknowledge / submit response).",
  },
  {
    key: "cases.approve",
    resource: "cases",
    action: "approve",
    description: "Legacy alias covering cases.review + cases.close.",
  },
  {
    key: "cases.assign",
    resource: "cases",
    action: "assign",
    description: "Legacy alias of cases.manage / create targeting.",
  },

  // Hierarchy / org chart
  {
    key: "workforce.multi_team_scope",
    resource: "workforce",
    action: "multi_team_scope",
    description:
      "Switch Workforce from the user's own team to folders for all teams in their authorized scope.",
  },
  {
    key: "hierarchy.read",
    resource: "hierarchy",
    action: "read",
    description:
      "Open Workforce and view the organization chart / reports-to relationships. Default Admin + Super Admin only.",
  },
  {
    key: "hierarchy.update",
    resource: "hierarchy",
    action: "update",
    description:
      "Edit organization-chart nodes, sections, and reporting lines.",
  },
  {
    key: "hierarchy.manage",
    resource: "hierarchy",
    action: "manage",
    description:
      "Create, rename, and archive teams, assign members, and set a display lead. Does not assign approvers. Company scope is enforced separately.",
  },

  // Users / portal accounts
  {
    key: "users.create",
    resource: "users",
    action: "create",
    description: "Create portal user accounts.",
  },
  {
    key: "users.read",
    resource: "users",
    action: "read",
    description: "View user accounts within the user's permitted scope.",
  },
  {
    key: "users.update",
    resource: "users",
    action: "update",
    description:
      "Update user information within the user's permitted scope. Target-user and company scope are enforced separately.",
  },
  {
    key: "users.delete",
    resource: "users",
    action: "delete",
    description: "Delete user accounts.",
  },
  {
    key: "users.assign",
    resource: "users",
    action: "assign",
    description:
      "Assign a primary role to a user within the user's permitted scope.",
  },

  // Company directory (SuperAdmin Settings → Companies)
  {
    key: "companies.read",
    resource: "companies",
    action: "read",
    description: "View the company directory, including archived companies.",
  },
  {
    key: "companies.create",
    resource: "companies",
    action: "create",
    description: "Create companies.",
  },
  {
    key: "companies.update",
    resource: "companies",
    action: "update",
    description: "Rename, re-code, and reorder companies.",
  },
  {
    key: "companies.archive",
    resource: "companies",
    action: "archive",
    description: "Archive or restore companies (history is retained).",
  },

  // Platform settings
  {
    key: "settings.read",
    resource: "settings",
    action: "read",
    description: "View platform settings.",
  },
  {
    key: "settings.update",
    resource: "settings",
    action: "update",
    description:
      "Change system settings (module visibility, feature flags), triggers, and global configuration.",
  },

  // Reports / metrics
  {
    key: "reports.read",
    resource: "reports",
    action: "read",
    description: "View metrics and reports within the user's permitted scope.",
  },
  {
    key: "reports.export",
    resource: "reports",
    action: "export",
    description: "Export metrics and reports.",
  },

  // RBAC / role management
  {
    key: "rbac.read",
    resource: "rbac",
    action: "read",
    description: "View roles and their permission grants.",
  },
  {
    key: "rbac.create",
    resource: "rbac",
    action: "create",
    description: "Create custom roles, including from a template.",
  },
  {
    key: "rbac.update",
    resource: "rbac",
    action: "update",
    description: "Rename or edit custom roles.",
  },
  {
    key: "rbac.archive",
    resource: "rbac",
    action: "archive",
    description: "Archive eligible (non-system) roles.",
  },
  {
    key: "rbac.manage_permissions",
    resource: "rbac",
    action: "manage_permissions",
    description: "Change role permission grants in the permission matrix.",
  },
] as const satisfies readonly PermissionDefinition[];

export type PermissionKey = (typeof CATALOG)[number]["key"];

/** Full permission catalog, in stable display order. */
export const PERMISSION_CATALOG: readonly PermissionDefinition[] = CATALOG;

const PERMISSION_KEYS = CATALOG.map((p) => p.key);
const PERMISSION_KEY_SET: ReadonlySet<string> = new Set(PERMISSION_KEYS);

/** Every known permission key. */
export const ALL_PERMISSION_KEYS: readonly PermissionKey[] = PERMISSION_KEYS;

export function permissionKeyIsKnown(key: string): key is PermissionKey {
  return PERMISSION_KEY_SET.has(key);
}

export function allPermissionKeys(): PermissionKey[] {
  return [...ALL_PERMISSION_KEYS];
}

/** Group the catalog by resource for the matrix UI. */
export function permissionCatalogByResource(): Array<{
  resource: PermissionResource;
  permissions: PermissionDefinition[];
}> {
  const byResource = new Map<PermissionResource, PermissionDefinition[]>();
  for (const permission of PERMISSION_CATALOG) {
    const list = byResource.get(permission.resource) ?? [];
    list.push(permission);
    byResource.set(permission.resource, list);
  }
  return PERMISSION_RESOURCES.filter((r) => byResource.has(r)).map(
    (resource) => ({
      resource,
      permissions: byResource.get(resource)!,
    }),
  );
}
