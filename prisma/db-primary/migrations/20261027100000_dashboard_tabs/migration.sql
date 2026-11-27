-- Dashboard tabs: one permission per home queue, granted to existing roles in the
-- same deploy (so nobody's dashboard goes blank), plus per-user tab "last seen" times.

INSERT INTO "permissions" ("id", "key", "resource", "action", "description", "created_at") VALUES
  (gen_random_uuid()::text, 'dashboard.needs_action', 'dashboard', 'needs_action', 'Dashboard tab: approvals, confirmations, and verifications waiting on you.', CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'dashboard.assigned_to_me', 'dashboard', 'assigned_to_me', 'Dashboard tab: active requests assigned to you.', CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'dashboard.tasks_assigned_to_me', 'dashboard', 'tasks_assigned_to_me', 'Dashboard tab: unfinished tasks assigned to you.', CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'dashboard.team_queue', 'dashboard', 'team_queue', 'Dashboard tab: active requests across your company / team scope.', CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'dashboard.recent_activity', 'dashboard', 'recent_activity', 'Dashboard tab: recent request activity (your scope with the team queue, otherwise requests assigned to you).', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

-- Personal tabs: every existing role (system and custom). Super Admin holds all keys implicitly.
INSERT INTO "role_permissions" ("role_id", "permission_id", "created_at")
SELECT r."id", p."id", CURRENT_TIMESTAMP
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."key" <> 'super_admin'
  AND p."key" IN (
    'dashboard.needs_action',
    'dashboard.assigned_to_me',
    'dashboard.tasks_assigned_to_me',
    'dashboard.recent_activity'
  )
ON CONFLICT DO NOTHING;

-- Team / company queue: the Admin role and admin-style custom roles (those that assign requests).
INSERT INTO "role_permissions" ("role_id", "permission_id", "created_at")
SELECT r."id", p."id", CURRENT_TIMESTAMP
FROM "roles" r
CROSS JOIN "permissions" p
WHERE p."key" = 'dashboard.team_queue'
  AND r."key" <> 'super_admin'
  AND (
    r."key" = 'admin'
    OR EXISTS (
      SELECT 1
      FROM "role_permissions" rp
      JOIN "permissions" ap ON ap."id" = rp."permission_id"
      WHERE rp."role_id" = r."id" AND ap."key" = 'requests.assign'
    )
  )
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS "dashboard_tab_views" (
  "portal_account_id" TEXT NOT NULL,
  "tab" TEXT NOT NULL,
  "seen_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "dashboard_tab_views_pkey" PRIMARY KEY ("portal_account_id", "tab"),
  CONSTRAINT "dashboard_tab_views_portal_account_id_fkey"
    FOREIGN KEY ("portal_account_id") REFERENCES "portal_accounts"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
