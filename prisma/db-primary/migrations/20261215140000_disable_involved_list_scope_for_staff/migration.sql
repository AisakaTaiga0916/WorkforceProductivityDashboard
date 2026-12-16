-- Allow roles without Involved (Admin / SuperAdmin / Employee use team/company).
ALTER TABLE roles DROP CONSTRAINT IF EXISTS roles_list_scopes_valid;
ALTER TABLE roles
  ADD CONSTRAINT roles_list_scopes_valid
  CHECK (
    allowed_list_scopes <@ ARRAY['involved','team','company']::TEXT[]
    AND cardinality(allowed_list_scopes) >= 1
  );

ALTER TABLE roles ALTER COLUMN allowed_list_scopes SET DEFAULT ARRAY['team']::TEXT[];
ALTER TABLE portal_accounts ALTER COLUMN preferred_list_scope SET DEFAULT 'team';

UPDATE roles
SET allowed_list_scopes = ARRAY['team','company']::TEXT[]
WHERE key IN ('admin', 'super_admin', 'high_admin');

UPDATE roles
SET allowed_list_scopes = ARRAY['team']::TEXT[]
WHERE key = 'employee';

UPDATE roles
SET allowed_list_scopes = ARRAY['involved','team']::TEXT[]
WHERE key = 'employee_guard';

-- Clamp stale Involved preferences for staff who can no longer select it.
UPDATE portal_accounts AS p
SET preferred_list_scope = 'team'
FROM roles AS r
WHERE p.role_id = r.id
  AND p.preferred_list_scope = 'involved'
  AND r.key IN ('admin', 'super_admin', 'high_admin', 'employee');

-- Legacy role label fallback when role_id is null.
UPDATE portal_accounts
SET preferred_list_scope = 'team'
WHERE preferred_list_scope = 'involved'
  AND lower(role) IN ('admin', 'superadmin', 'highadmin', 'personnel');
