-- ==========================================================================
-- Ascend core schema — multi-tenant, row-level security.
--
-- TENANCY MODEL
--
-- One database, one schema, `tenant_id` on every tenant-scoped table, and a
-- row-level-security policy keyed off a per-connection setting:
--
--     SET LOCAL app.tenant_id = '<uuid>';
--
-- The alternative — a schema per client — gives harder isolation, but every
-- migration then has to run N times, the connection pool fragments per
-- tenant, and cross-tenant reporting for ourselves becomes a union over N
-- schemas. RLS keeps one migration path and one pool, at the cost of the
-- boundary living in policies rather than in the catalogue.
--
-- That cost is real, so three things guard it:
--   1. FORCE ROW LEVEL SECURITY, so even the table owner is subject to it.
--   2. The app connects as `ascend_app`, which is neither superuser nor
--      owner (see db/init/00-bootstrap.sql).
--   3. current_tenant() RAISES when the setting is missing, so a query that
--      forgot to open a tenant context returns an error, never a full table.
--
-- If a client ever requires physical separation for compliance, the exit is
-- to run a separate database per client with this same schema — not to
-- retrofit schema-per-tenant into this one.
-- ==========================================================================

BEGIN;

-- --------------------------------------------------------------------------
-- Tenant context
-- --------------------------------------------------------------------------

-- Fails closed. A policy calling this can never silently match every row.
CREATE OR REPLACE FUNCTION current_tenant() RETURNS uuid
LANGUAGE plpgsql STABLE AS $$
DECLARE v text;
BEGIN
  v := current_setting('app.tenant_id', true);
  IF v IS NULL OR v = '' THEN
    RAISE EXCEPTION 'app.tenant_id is not set: open a tenant context before querying'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN v::uuid;
END
$$;

-- The platform operator (us), for cross-tenant support and billing views.
-- Never set by a request handler — only by an operator tool.
CREATE OR REPLACE FUNCTION is_platform_admin() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.platform_admin', true), 'off') = 'on'
$$;

CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END
$$;

-- --------------------------------------------------------------------------
-- Enumerations
-- --------------------------------------------------------------------------

CREATE TYPE user_role         AS ENUM ('platform_admin', 'hr_admin', 'manager', 'learner');
CREATE TYPE competency_kind   AS ENUM ('functional', 'track');
CREATE TYPE proficiency       AS ENUM ('1', '2', '3', '4', '5');
CREATE TYPE blueprint_status  AS ENUM ('draft', 'pending_approval', 'approved', 'retired');
CREATE TYPE assessment_kind   AS ENUM ('diagnostic', 'checkpoint', 'final');
CREATE TYPE assessment_state  AS ENUM ('generating', 'ready', 'in_progress', 'scored', 'abandoned');
CREATE TYPE plan_state        AS ENUM ('generating', 'active', 'completed', 'abandoned');
CREATE TYPE activity_state    AS ENUM ('not_started', 'in_progress', 'complete', 'skipped');
CREATE TYPE enrolment_origin  AS ENUM ('role_inherited', 'self_enrolled', 'assigned');
CREATE TYPE source_kind       AS ENUM ('coursera', 'udemy', 'pluralsight', 'linkedin_learning',
                                       'youtube_edu', 'oer', 'scorm', 'manual');

-- ==========================================================================
-- 1. Tenancy and identity
-- ==========================================================================

-- The only table without a tenant_id: it IS the tenant.
CREATE TABLE tenant (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          text NOT NULL UNIQUE,
  name          text NOT NULL,
  branding      jsonb NOT NULL DEFAULT '{}'::jsonb,
  hris_config   jsonb NOT NULL DEFAULT '{}'::jsonb,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app_user (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  email          citext,
  name           text NOT NULL,
  role           user_role NOT NULL DEFAULT 'learner',
  password_hash  text,
  -- Stable id from the client's HRIS, so a re-sync updates rather than
  -- duplicates. Null for people created by hand in the console.
  external_id    text,
  department_id  uuid,
  job_role_id    uuid,
  manager_id     uuid REFERENCES app_user(id) ON DELETE SET NULL,
  location       text,
  avatar_initials text,
  active         boolean NOT NULL DEFAULT true,
  last_seen_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  -- Email is unique per tenant, not globally: the same person may exist at
  -- two client companies, and one client must never learn that.
  UNIQUE (tenant_id, email),
  UNIQUE (tenant_id, external_id)
);

CREATE INDEX app_user_tenant_role_idx ON app_user (tenant_id, role) WHERE active;

-- Append-only. Every governance-relevant action lands here.
CREATE TABLE audit_log (
  id           bigserial PRIMARY KEY,
  tenant_id    uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  actor_id     uuid REFERENCES app_user(id) ON DELETE SET NULL,
  action       text NOT NULL,
  entity       text NOT NULL,
  entity_id    uuid,
  detail       jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip           inet,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_log_tenant_time_idx ON audit_log (tenant_id, created_at DESC);

-- ==========================================================================
-- 2. Org and competency architecture
-- ==========================================================================

CREATE TABLE department (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  name        text NOT NULL,
  parent_id   uuid REFERENCES department(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE job_role (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  name        text NOT NULL,
  family      text,
  level       text,
  description text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

ALTER TABLE app_user
  ADD CONSTRAINT app_user_department_fk
    FOREIGN KEY (department_id) REFERENCES department(id) ON DELETE SET NULL,
  ADD CONSTRAINT app_user_job_role_fk
    FOREIGN KEY (job_role_id) REFERENCES job_role(id) ON DELETE SET NULL;

CREATE TABLE competency (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  -- `functional` competencies attach to job roles and are inherited.
  -- `track` competencies are open enrolment and belong to no role.
  kind        competency_kind NOT NULL,
  name        text NOT NULL,
  domain      text,
  summary     text,
  -- Hours the framework says a full 1→5 climb takes. The planner sizes
  -- against this rather than against how much content happens to exist.
  benchmark_hours numeric(6,2),
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

-- What each of the five levels means for this competency, in the client's
-- own words. Shown to the learner and given to the model when it writes an
-- assessment or scores one.
CREATE TABLE competency_level_descriptor (
  competency_id uuid NOT NULL REFERENCES competency(id) ON DELETE CASCADE,
  tenant_id     uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  level         proficiency NOT NULL,
  descriptor    text NOT NULL,
  behavioral_indicators text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (competency_id, level)
);

-- The unit a gap profile is expressed in. Scoring per sub-skill rather than
-- one overall percentage is what lets a plan target the 30% someone is
-- actually weak at instead of teaching the competency from scratch.
CREATE TABLE competency_subskill (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  competency_id uuid NOT NULL REFERENCES competency(id) ON DELETE CASCADE,
  name          text NOT NULL,
  description   text,
  weight        numeric(4,2) NOT NULL DEFAULT 1.0,
  sort_order    int NOT NULL DEFAULT 0,
  UNIQUE (competency_id, name)
);

CREATE TABLE job_role_competency (
  tenant_id     uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  job_role_id   uuid NOT NULL REFERENCES job_role(id) ON DELETE CASCADE,
  competency_id uuid NOT NULL REFERENCES competency(id) ON DELETE CASCADE,
  target_level  proficiency NOT NULL,
  critical      boolean NOT NULL DEFAULT false,
  PRIMARY KEY (job_role_id, competency_id)
);

-- What a given person is working on: functional competencies inherited from
-- their role, plus any tracks they enrolled in themselves.
CREATE TABLE person_competency (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  competency_id uuid NOT NULL REFERENCES competency(id) ON DELETE CASCADE,
  origin        enrolment_origin NOT NULL,
  target_level  proficiency,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, competency_id)
);

-- The official record. One row per measurement, never updated — the history
-- is what proves movement to a manager.
CREATE TABLE proficiency_record (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  competency_id    uuid NOT NULL REFERENCES competency(id) ON DELETE CASCADE,
  level            proficiency NOT NULL,
  -- Which assessment produced it. Null only for an HR override.
  assessment_run_id uuid,
  self_rating      proficiency,
  measured_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX proficiency_record_lookup_idx
  ON proficiency_record (tenant_id, user_id, competency_id, measured_at DESC);

-- ==========================================================================
-- 3. Content sources, crawler guardrails, catalogue
-- ==========================================================================

-- One row per client per licensed library. `credentials_encrypted` holds the
-- client's own API key, sealed with SECRETS_KEY (see lib/server/secrets.ts).
-- It is bytea, not text, so it cannot be read straight out of a dump.
CREATE TABLE content_source (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  kind                  source_kind NOT NULL,
  label                 text NOT NULL,
  enabled               boolean NOT NULL DEFAULT true,
  config                jsonb NOT NULL DEFAULT '{}'::jsonb,
  credentials_encrypted bytea,
  last_synced_at        timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind, label)
);

-- Guardrails the crawler agent must obey. Enforced in our tool functions,
-- not left to the model's judgement.
CREATE TABLE crawler_rule (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  domain_whitelist   text[] NOT NULL DEFAULT '{}',
  domain_blocklist   text[] NOT NULL DEFAULT '{}',
  min_quality        numeric(3,2) NOT NULL DEFAULT 0.6,
  allowed_licences   text[] NOT NULL DEFAULT '{}',
  max_items_per_run  int NOT NULL DEFAULT 200,
  require_human_review boolean NOT NULL DEFAULT true,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id)
);

CREATE TABLE content_item (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  source_id     uuid REFERENCES content_source(id) ON DELETE SET NULL,
  external_id   text,
  title         text NOT NULL,
  provider      text,
  url           text,
  modality      text,
  minutes       int,
  level_from    proficiency,
  level_to      proficiency,
  summary       text,
  licence       text,
  quality       numeric(3,2),
  -- Titan v2 at 1024 dimensions. Change BEDROCK_EMBED_DIMENSIONS and this
  -- together — a mismatch fails at insert, not at query time.
  embedding     vector(1024),
  approved      boolean NOT NULL DEFAULT false,
  approved_by   uuid REFERENCES app_user(id) ON DELETE SET NULL,
  approved_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source_id, external_id)
);

CREATE INDEX content_item_search_idx ON content_item USING gin (title gin_trgm_ops);
CREATE INDEX content_item_tenant_idx ON content_item (tenant_id) WHERE approved;

-- IVFFlat needs rows before it can be built usefully; created empty here and
-- reindexed by the crawler once the catalogue is populated.
CREATE INDEX content_item_embedding_idx ON content_item
  USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

CREATE TABLE content_item_competency (
  tenant_id     uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  content_id    uuid NOT NULL REFERENCES content_item(id) ON DELETE CASCADE,
  competency_id uuid NOT NULL REFERENCES competency(id) ON DELETE CASCADE,
  subskill_id   uuid REFERENCES competency_subskill(id) ON DELETE SET NULL,
  PRIMARY KEY (content_id, competency_id, subskill_id)
);

CREATE TABLE scorm_package (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  content_id    uuid REFERENCES content_item(id) ON DELETE SET NULL,
  title         text NOT NULL,
  version       text,
  -- Key in MinIO/S3, not a filesystem path, so any worker can serve it.
  object_key    text NOT NULL,
  entry_href    text NOT NULL,
  uploaded_by   uuid REFERENCES app_user(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ==========================================================================
-- 4. Assessment — blueprints, runs, generated items, gap profiles
-- ==========================================================================

-- HR authors a SPEC, not a question bank. The model generates fresh items
-- per candidate from this, so two attempts are never identical and the bank
-- cannot leak.
CREATE TABLE assessment_blueprint (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  competency_id  uuid NOT NULL REFERENCES competency(id) ON DELETE CASCADE,
  version        int NOT NULL DEFAULT 1,
  status         blueprint_status NOT NULL DEFAULT 'draft',
  -- Topic coverage, difficulty spread, question types, item count, time box.
  spec           jsonb NOT NULL,
  scoring_rubric jsonb NOT NULL,
  authored_by    uuid REFERENCES app_user(id) ON DELETE SET NULL,
  -- Governance: an AI-drafted blueprint cannot reach a learner until a human
  -- approves it. Enforced by the partial index below.
  approved_by    uuid REFERENCES app_user(id) ON DELETE SET NULL,
  approved_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (competency_id, version),
  CONSTRAINT blueprint_approved_has_approver
    CHECK (status <> 'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);

-- At most one live blueprint per competency.
CREATE UNIQUE INDEX assessment_blueprint_live_idx
  ON assessment_blueprint (competency_id) WHERE status = 'approved';

CREATE TABLE assessment_run (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  competency_id uuid NOT NULL REFERENCES competency(id) ON DELETE CASCADE,
  blueprint_id  uuid REFERENCES assessment_blueprint(id) ON DELETE SET NULL,
  kind          assessment_kind NOT NULL,
  state         assessment_state NOT NULL DEFAULT 'generating',
  -- Set only for checkpoint/final runs.
  plan_id       uuid,
  self_rating   proficiency,
  measured_level proficiency,
  overall_score numeric(5,2),
  started_at    timestamptz,
  completed_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX assessment_run_user_idx
  ON assessment_run (tenant_id, user_id, competency_id, created_at DESC);

-- Generated per run. Not a reusable bank — that is the point.
CREATE TABLE assessment_item (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  run_id        uuid NOT NULL REFERENCES assessment_run(id) ON DELETE CASCADE,
  subskill_id   uuid REFERENCES competency_subskill(id) ON DELETE SET NULL,
  sort_order    int NOT NULL,
  difficulty    int NOT NULL CHECK (difficulty BETWEEN 1 AND 5),
  question_type text NOT NULL,
  prompt        text NOT NULL,
  options       jsonb,
  correct_answer jsonb,
  rationale     text,
  UNIQUE (run_id, sort_order)
);

CREATE TABLE assessment_response (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  run_id        uuid NOT NULL REFERENCES assessment_run(id) ON DELETE CASCADE,
  item_id       uuid NOT NULL REFERENCES assessment_item(id) ON DELETE CASCADE,
  answer        jsonb,
  correct       boolean,
  score         numeric(5,2),
  answered_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, item_id)
);

-- The output of a run and the input to plan generation: per sub-skill, how
-- strong is this person? A plan is built only against the weak rows.
CREATE TABLE gap_profile_entry (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  run_id        uuid NOT NULL REFERENCES assessment_run(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  competency_id uuid NOT NULL REFERENCES competency(id) ON DELETE CASCADE,
  subskill_id   uuid NOT NULL REFERENCES competency_subskill(id) ON DELETE CASCADE,
  score         numeric(5,2) NOT NULL,
  -- true once score clears the blueprint's mastery bar; the planner skips
  -- these entirely rather than teaching what the person already knows.
  strong        boolean NOT NULL,
  evidence      text,
  UNIQUE (run_id, subskill_id)
);

CREATE INDEX gap_profile_user_idx
  ON gap_profile_entry (tenant_id, user_id, competency_id) WHERE NOT strong;

-- ==========================================================================
-- 5. Plans
-- ==========================================================================

CREATE TABLE plan (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  competency_id  uuid NOT NULL REFERENCES competency(id) ON DELETE CASCADE,
  -- The diagnostic this plan was built from. NOT NULL is the gate: there is
  -- no way to store a plan that was not preceded by a measurement.
  diagnostic_run_id uuid NOT NULL REFERENCES assessment_run(id) ON DELETE RESTRICT,
  state          plan_state NOT NULL DEFAULT 'generating',
  title          text NOT NULL,
  -- Only what the candidate is asked for: duration, hours/week, formats.
  intake         jsonb NOT NULL,
  feasibility    jsonb,
  rationale      text,
  baseline_level proficiency,
  target_level   proficiency,
  starts_on      date,
  deadline       date,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX plan_user_idx ON plan (tenant_id, user_id, state);

CREATE TABLE plan_module (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  plan_id     uuid NOT NULL REFERENCES plan(id) ON DELETE CASCADE,
  sort_order  int NOT NULL,
  title       text NOT NULL,
  phase       text,
  theme       text,
  milestone   text,
  -- The checkpoint taken at the end of this module, once it exists.
  checkpoint_run_id uuid REFERENCES assessment_run(id) ON DELETE SET NULL,
  UNIQUE (plan_id, sort_order)
);

CREATE TABLE plan_activity (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  module_id     uuid NOT NULL REFERENCES plan_module(id) ON DELETE CASCADE,
  content_id    uuid REFERENCES content_item(id) ON DELETE SET NULL,
  scorm_package_id uuid REFERENCES scorm_package(id) ON DELETE SET NULL,
  -- Which weakness this activity exists to close. The learner-facing "why
  -- this" is generated from it.
  subskill_id   uuid REFERENCES competency_subskill(id) ON DELETE SET NULL,
  sort_order    int NOT NULL,
  title         text NOT NULL,
  minutes       int,
  state         activity_state NOT NULL DEFAULT 'not_started',
  rationale     text,
  UNIQUE (module_id, sort_order)
);

-- Adaptations, so "the plan changed and here is why" is a record rather
-- than a regeneration that quietly loses the old shape.
CREATE TABLE plan_adaptation (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  plan_id     uuid NOT NULL REFERENCES plan(id) ON DELETE CASCADE,
  trigger     text NOT NULL,
  message     text NOT NULL,
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- SCORM run-time and xAPI land here. One row per event, never updated.
CREATE TABLE progress_event (
  id            bigserial PRIMARY KEY,
  tenant_id     uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  activity_id   uuid REFERENCES plan_activity(id) ON DELETE SET NULL,
  content_id    uuid REFERENCES content_item(id) ON DELETE SET NULL,
  verb          text NOT NULL,
  percent       int CHECK (percent BETWEEN 0 AND 100),
  seconds       int,
  score         numeric(5,2),
  -- Raw cmi/xAPI payload, kept whole so a later question about a course's
  -- own reporting can be answered without a re-run.
  raw           jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX progress_event_user_time_idx
  ON progress_event (tenant_id, user_id, occurred_at DESC);

-- ==========================================================================
-- 6. Model usage
-- ==========================================================================

-- Bedrock runs on our AWS account for every tenant, so cost has to be
-- attributed here rather than by reading an AWS bill.
CREATE TABLE llm_call_log (
  id             bigserial PRIMARY KEY,
  tenant_id      uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  user_id        uuid REFERENCES app_user(id) ON DELETE SET NULL,
  purpose        text NOT NULL,
  model_id       text NOT NULL,
  input_tokens   int,
  output_tokens  int,
  cache_read_tokens  int,
  cache_write_tokens int,
  tool_calls     int NOT NULL DEFAULT 0,
  latency_ms     int,
  ok             boolean NOT NULL DEFAULT true,
  error          text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX llm_call_log_tenant_time_idx ON llm_call_log (tenant_id, created_at DESC);

-- ==========================================================================
-- 7. The assessment-first gate, enforced in the database
-- ==========================================================================

-- The application checks this too, but a rule this central should not depend
-- on every future code path remembering it. A plan whose diagnostic belongs
-- to a different person, a different competency, or was never scored cannot
-- be written at all.
CREATE OR REPLACE FUNCTION assert_plan_has_diagnostic() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  SELECT user_id, competency_id, kind, state INTO r
    FROM assessment_run WHERE id = NEW.diagnostic_run_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'plan %: diagnostic run % does not exist', NEW.id, NEW.diagnostic_run_id;
  END IF;
  IF r.kind <> 'diagnostic' THEN
    RAISE EXCEPTION 'plan %: run % is a % run, not a diagnostic', NEW.id, NEW.diagnostic_run_id, r.kind;
  END IF;
  IF r.state <> 'scored' THEN
    RAISE EXCEPTION 'plan %: diagnostic % is % — a plan needs a scored baseline', NEW.id, NEW.diagnostic_run_id, r.state;
  END IF;
  IF r.user_id <> NEW.user_id OR r.competency_id <> NEW.competency_id THEN
    RAISE EXCEPTION 'plan %: diagnostic % belongs to a different person or competency', NEW.id, NEW.diagnostic_run_id;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER plan_requires_diagnostic
  BEFORE INSERT OR UPDATE OF diagnostic_run_id, user_id, competency_id ON plan
  FOR EACH ROW EXECUTE FUNCTION assert_plan_has_diagnostic();

-- ==========================================================================
-- 8. updated_at triggers
-- ==========================================================================

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'tenant','app_user','job_role','competency','content_source',
    'content_item','assessment_blueprint','plan'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER %I_touch BEFORE UPDATE ON %I
         FOR EACH ROW EXECUTE FUNCTION touch_updated_at()', t, t);
  END LOOP;
END
$$;

-- ==========================================================================
-- 9. Row-level security
--
-- Applied to every tenant-scoped table by name. The loop is deliberate: a
-- table added later without being listed here has NO policy, and because
-- ascend_app is granted nothing by default it fails on first access rather
-- than quietly serving every tenant's rows.
-- ==========================================================================

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'app_user','audit_log','department','job_role','competency',
    'competency_level_descriptor','competency_subskill','job_role_competency',
    'person_competency','proficiency_record','content_source','crawler_rule',
    'content_item','content_item_competency','scorm_package',
    'assessment_blueprint','assessment_run','assessment_item',
    'assessment_response','gap_profile_entry','plan','plan_module',
    'plan_activity','plan_adaptation','progress_event','llm_call_log'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    -- FORCE matters: without it the table owner bypasses every policy below,
    -- and a migration or a misconfigured pool would see all tenants.
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($f$
      CREATE POLICY tenant_isolation ON %I
        USING (tenant_id = current_tenant() OR is_platform_admin())
        WITH CHECK (tenant_id = current_tenant())
    $f$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO ascend_app', t);
  END LOOP;
END
$$;

-- The tenant table itself: a request may read only its own row.
ALTER TABLE tenant ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_self ON tenant
  USING (id = current_tenant() OR is_platform_admin())
  WITH CHECK (is_platform_admin());
-- INSERT is granted so that the POLICY is the control, not the grant. A
-- tenant-scoped request still cannot create a tenant: the WITH CHECK above
-- passes only while app.platform_admin is on, which onboarding sets
-- deliberately and a request handler never does. Withholding the grant
-- instead would make the policy dead code and the failure a confusing
-- "permission denied for table tenant".
GRANT SELECT, INSERT, UPDATE ON tenant TO ascend_app;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ascend_app;

COMMIT;
