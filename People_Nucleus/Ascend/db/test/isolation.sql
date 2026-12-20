\set ON_ERROR_STOP off
\pset pager off

-- Seed two tenants as the operator.
SET app.platform_admin = 'on';
INSERT INTO tenant (id, slug, name) VALUES
  ('11111111-1111-1111-1111-111111111111', 'jazz',  'JazzWorld'),
  ('22222222-2222-2222-2222-222222222222', 'acme',  'Acme Corp');

SET app.tenant_id = '11111111-1111-1111-1111-111111111111';
INSERT INTO app_user (id, tenant_id, email, name, role) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','a@jazz.com','Jazz Learner','learner');
INSERT INTO competency (id, tenant_id, kind, name) VALUES
  ('cccccccc-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','functional','Stakeholder Management');

SET app.tenant_id = '22222222-2222-2222-2222-222222222222';
INSERT INTO app_user (id, tenant_id, email, name, role) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000002','22222222-2222-2222-2222-222222222222','b@acme.com','Acme Learner','learner');

RESET app.platform_admin;

\echo ''
\echo '=== 1. No tenant context must FAIL, not return rows ==='
RESET app.tenant_id;
SELECT count(*) FROM app_user;

\echo ''
\echo '=== 2. Tenant isolation: Jazz sees only its own user (expect 1) ==='
SET app.tenant_id = '11111111-1111-1111-1111-111111111111';
SELECT count(*) AS jazz_sees FROM app_user;

\echo '--- Acme sees only its own user (expect 1) ---'
SET app.tenant_id = '22222222-2222-2222-2222-222222222222';
SELECT count(*) AS acme_sees FROM app_user;

\echo ''
\echo '=== 3. Cross-tenant write must be REJECTED by WITH CHECK ==='
SET app.tenant_id = '22222222-2222-2222-2222-222222222222';
INSERT INTO app_user (tenant_id, email, name)
VALUES ('11111111-1111-1111-1111-111111111111','sneak@acme.com','Cross Tenant Insert');

\echo ''
\echo '=== 4. Plan without a scored diagnostic must be REJECTED ==='
SET app.tenant_id = '11111111-1111-1111-1111-111111111111';
-- An unscored diagnostic.
INSERT INTO assessment_run (id, tenant_id, user_id, competency_id, kind, state)
VALUES ('bbbbbbbb-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111',
        'aaaaaaaa-0000-0000-0000-000000000001','cccccccc-0000-0000-0000-000000000001',
        'diagnostic','in_progress');
INSERT INTO plan (tenant_id, user_id, competency_id, diagnostic_run_id, title, intake)
VALUES ('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000001',
        'cccccccc-0000-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-000000000001',
        'Should fail — diagnostic not scored','{}');

\echo ''
\echo '--- Same plan, once the diagnostic is scored (expect INSERT 0 1) ---'
UPDATE assessment_run SET state='scored', measured_level='2'
  WHERE id='bbbbbbbb-0000-0000-0000-000000000001';
INSERT INTO plan (tenant_id, user_id, competency_id, diagnostic_run_id, title, intake)
VALUES ('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000001',
        'cccccccc-0000-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-000000000001',
        'Valid plan','{"weeks":4}');

\echo ''
\echo '=== 5. A checkpoint run cannot stand in for a diagnostic ==='
INSERT INTO assessment_run (id, tenant_id, user_id, competency_id, kind, state)
VALUES ('bbbbbbbb-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111',
        'aaaaaaaa-0000-0000-0000-000000000001','cccccccc-0000-0000-0000-000000000001',
        'checkpoint','scored');
INSERT INTO plan (tenant_id, user_id, competency_id, diagnostic_run_id, title, intake)
VALUES ('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000001',
        'cccccccc-0000-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-000000000002',
        'Should fail — checkpoint is not a diagnostic','{}');

\echo ''
\echo '=== 6. Another tenant''s diagnostic must not be usable ==='
SET app.tenant_id = '22222222-2222-2222-2222-222222222222';
INSERT INTO plan (tenant_id, user_id, competency_id, diagnostic_run_id, title, intake)
VALUES ('22222222-2222-2222-2222-222222222222','aaaaaaaa-0000-0000-0000-000000000002',
        'cccccccc-0000-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-000000000001',
        'Should fail — borrowed diagnostic','{}');

\echo ''
\echo '=== 7. An approved blueprint must carry an approver ==='
SET app.tenant_id = '11111111-1111-1111-1111-111111111111';
INSERT INTO assessment_blueprint (tenant_id, competency_id, status, spec, scoring_rubric)
VALUES ('11111111-1111-1111-1111-111111111111','cccccccc-0000-0000-0000-000000000001',
        'approved','{}','{}');

\echo ''
\echo '=== 8. Every tenant-scoped table has RLS forced (expect 0 rows) ==='
SELECT c.relname AS table_without_forced_rls
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r'
  AND NOT (c.relrowsecurity AND c.relforcerowsecurity);
