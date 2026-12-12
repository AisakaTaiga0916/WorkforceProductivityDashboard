ALTER TABLE roles ADD COLUMN IF NOT EXISTS allowed_list_scopes TEXT[] NOT NULL DEFAULT ARRAY['involved']::TEXT[];
ALTER TABLE portal_accounts ADD COLUMN IF NOT EXISTS preferred_list_scope TEXT NOT NULL DEFAULT 'involved';
UPDATE roles SET allowed_list_scopes = ARRAY['involved','team','company'] WHERE key IN ('admin','super_admin');
UPDATE roles SET allowed_list_scopes = ARRAY['involved','team'] WHERE key IN ('employee','employee_guard');
ALTER TABLE roles ADD CONSTRAINT roles_list_scopes_valid CHECK (allowed_list_scopes <@ ARRAY['involved','team','company']::TEXT[] AND 'involved' = ANY(allowed_list_scopes));
ALTER TABLE portal_accounts ADD CONSTRAINT portal_list_scope_valid CHECK (preferred_list_scope IN ('involved','team','company'));
