-- ===========================================================================
-- Skills Intelligence Layer — schema (Skills Layer BRD v1.0).
--
-- Its own database (SP-01), reached only through the layer's API. One skill
-- list shared across tenants; roles, people and evidence carry a tenant
-- (SP-02). Evidence and audit rows are never deleted (SP-06): a correction
-- supersedes, and the triggers at the bottom refuse anything else.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS tenant (
  id            text PRIMARY KEY,                 -- 'jazz', 'jazzcash', …
  name          text NOT NULL,
  email_domains text[] NOT NULL DEFAULT '{}',     -- how a synced person lands here
  mobility      boolean NOT NULL DEFAULT true,    -- S-27: cross-tenant gap reads
  settings      jsonb NOT NULL DEFAULT '{}',      -- decay periods (S-22) and the like
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cluster (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  owner_email text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- S-01. Names change; ids never do.
CREATE TABLE IF NOT EXISTS skill (
  id              text PRIMARY KEY,
  name            text NOT NULL,
  aliases         text[] NOT NULL DEFAULT '{}',
  cluster_id      text REFERENCES cluster(id),
  type            text NOT NULL DEFAULT 'technical'
                  CHECK (type IN ('technical', 'functional', 'behavioural')),
  tenants         text[] NOT NULL DEFAULT '{}',   -- scope; empty = every tenant
  status          text NOT NULL DEFAULT 'active'
                  CHECK (status IN ('draft', 'active', 'retired', 'merged')),
  merged_into     text REFERENCES skill(id),
  owner_email     text,
  version         int NOT NULL DEFAULT 1,
  summary         text NOT NULL DEFAULT '',
  sub_skills      text[] NOT NULL DEFAULT '{}',   -- what an assessment reports on (C-40)
  hours_per_level int NOT NULL DEFAULT 12,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS skill_live_name_uq
  ON skill (lower(name)) WHERE status IN ('draft', 'active');

-- S-05 / S-12. Every edit is a new row with its own effective date.
CREATE TABLE IF NOT EXISTS skill_descriptor (
  skill_id       text NOT NULL REFERENCES skill(id),
  level          smallint NOT NULL CHECK (level BETWEEN 1 AND 5),
  text           text NOT NULL,
  effective_from timestamptz NOT NULL DEFAULT now(),
  actor          text NOT NULL DEFAULT 'system',
  PRIMARY KEY (skill_id, level, effective_from)
);

-- S-06.
CREATE TABLE IF NOT EXISTS role (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL REFERENCES tenant(id),
  name        text NOT NULL,
  department  text NOT NULL DEFAULT '',
  division    text NOT NULL DEFAULT '',
  job_family  text NOT NULL DEFAULT '',
  grade_band  text NOT NULL DEFAULT '',
  owner_email text,
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'retired')),
  titles      text[] NOT NULL DEFAULT '{}',       -- directory titles that land on this role
  description text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- S-07 / S-08 / S-12. A requirement is current while effective_to is null;
-- a change closes the old row and opens a new one, so any date replays.
CREATE TABLE IF NOT EXISTS role_requirement (
  id             bigserial PRIMARY KEY,
  role_id        text NOT NULL REFERENCES role(id),
  skill_id       text NOT NULL REFERENCES skill(id),
  target_level   smallint NOT NULL CHECK (target_level BETWEEN 1 AND 5),
  critical       boolean NOT NULL DEFAULT false,
  weight         numeric(4, 2) NOT NULL DEFAULT 1,
  effective_from timestamptz NOT NULL DEFAULT now(),
  effective_to   timestamptz,
  actor          text NOT NULL DEFAULT 'system',
  reason         text
);
CREATE UNIQUE INDEX IF NOT EXISTS role_requirement_current_uq
  ON role_requirement (role_id, skill_id) WHERE effective_to IS NULL;

-- Who exists. Written by the people record (the Teams sync in the pilot).
CREATE TABLE IF NOT EXISTS person (
  id                   text PRIMARY KEY,           -- the platform user id
  tenant_id            text NOT NULL REFERENCES tenant(id),
  email                text NOT NULL,
  name                 text NOT NULL,
  title                text NOT NULL DEFAULT '',
  department           text NOT NULL DEFAULT '',
  office               text NOT NULL DEFAULT '',
  manager_id           text,
  role_id              text REFERENCES role(id),
  role_since           date,
  active               boolean NOT NULL DEFAULT true,
  external_id          text,
  hired_at             date,
  profile_confirmed_at timestamptz,
  synced_at            timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS person_email_uq ON person (lower(email));
CREATE INDEX IF NOT EXISTS person_manager_idx ON person (manager_id) WHERE active;
CREATE INDEX IF NOT EXISTS person_tenant_idx ON person (tenant_id) WHERE active;

-- S-24. Append-only. `reference` makes every write idempotent (S-53).
CREATE TABLE IF NOT EXISTS evidence (
  id                bigserial PRIMARY KEY,
  tenant_id         text NOT NULL REFERENCES tenant(id),
  person_id         text NOT NULL REFERENCES person(id),
  skill_id          text NOT NULL REFERENCES skill(id),
  kind              text NOT NULL CHECK (kind IN (
                      'declared', 'peer', 'validated', 'verified_sitting', 'verified_checkpoint',
                      'verified_at_hire', 'certification', 'completion', 'tempo', 'kpi', 'time_in_role')),
  tier              text NOT NULL CHECK (tier IN ('declared', 'validated', 'verified', 'confidence')),
  level             smallint CHECK (level BETWEEN 1 AND 5),
  confidence_delta  smallint NOT NULL DEFAULT 0,
  source_system     text NOT NULL,
  actor             text NOT NULL,
  reference         text NOT NULL,
  reason            text,
  note              text,
  detail            jsonb NOT NULL DEFAULT '{}',
  observed_at       timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz,
  superseded_by     bigint REFERENCES evidence(id),
  superseded_reason text,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS evidence_idempotency_uq
  ON evidence (source_system, reference, skill_id, kind);
CREATE INDEX IF NOT EXISTS evidence_person_idx ON evidence (person_id, skill_id, observed_at DESC);

-- S-13. Derived from evidence, never written by a consumer.
CREATE TABLE IF NOT EXISTS profile (
  person_id        text NOT NULL REFERENCES person(id),
  skill_id         text NOT NULL REFERENCES skill(id),
  tenant_id        text NOT NULL REFERENCES tenant(id),
  level            smallint,
  tier             text CHECK (tier IN ('declared', 'validated', 'verified')),
  confidence       smallint NOT NULL DEFAULT 0,
  last_evidence_at timestamptz,
  decay_at         timestamptz,
  remeasure_due    boolean NOT NULL DEFAULT false,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (person_id, skill_id)
);

-- S-15 / S-32. A pre-filled declaration waiting for the person to confirm.
CREATE TABLE IF NOT EXISTS declaration_draft (
  person_id    text NOT NULL REFERENCES person(id),
  skill_id     text NOT NULL REFERENCES skill(id),
  level        smallint NOT NULL CHECK (level BETWEEN 1 AND 5),
  rationale    text NOT NULL DEFAULT '',
  source       text NOT NULL DEFAULT 'ai',
  generated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (person_id, skill_id)
);

-- S-10.
CREATE TABLE IF NOT EXISTS skill_request (
  id                 bigserial PRIMARY KEY,
  tenant_id          text NOT NULL REFERENCES tenant(id),
  requester_id       text NOT NULL,
  source_system      text NOT NULL DEFAULT 'ascend',
  name               text NOT NULL,
  reason             text NOT NULL,
  cluster_id         text REFERENCES cluster(id),
  suggested_skill_id text REFERENCES skill(id),
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'merged', 'declined')),
  decided_by         text,
  reply              text,
  resolved_skill_id  text REFERENCES skill(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  decided_at         timestamptz
);

-- S-19. The approved list a certification must be on to count.
CREATE TABLE IF NOT EXISTS certification (
  id           text PRIMARY KEY,
  name         text NOT NULL,
  issuer       text NOT NULL DEFAULT '',
  skill_id     text NOT NULL REFERENCES skill(id),
  level        smallint NOT NULL CHECK (level BETWEEN 1 AND 5),
  valid_months int NOT NULL DEFAULT 36
);

-- S-65.
CREATE TABLE IF NOT EXISTS audit_log (
  id        bigserial PRIMARY KEY,
  at        timestamptz NOT NULL DEFAULT now(),
  actor     text NOT NULL,
  tenant_id text,
  entity    text NOT NULL,
  entity_id text NOT NULL,
  action    text NOT NULL,
  before    jsonb,
  after     jsonb
);
CREATE INDEX IF NOT EXISTS audit_entity_idx ON audit_log (entity, entity_id, at DESC);

-- S-28 / S-55. An outbox: consumers read after an id, or are pushed to.
CREATE TABLE IF NOT EXISTS event (
  id        bigserial PRIMARY KEY,
  at        timestamptz NOT NULL DEFAULT now(),
  type      text NOT NULL,
  tenant_id text,
  payload   jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS event_type_idx ON event (type, id);

CREATE TABLE IF NOT EXISTS subscription (
  id         bigserial PRIMARY KEY,
  consumer   text NOT NULL,
  event_type text NOT NULL,
  tenant_id  text,
  url        text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (consumer, event_type, tenant_id)
);

-- S-37 to S-43. One cold start per tenant at a time; its working set is JSON.
CREATE TABLE IF NOT EXISTS coldstart_run (
  id         text PRIMARY KEY,
  tenant_id  text NOT NULL REFERENCES tenant(id),
  stage      text NOT NULL DEFAULT 'export',
  data       jsonb NOT NULL DEFAULT '{}',
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- SP-06: evidence and audit rows are permanent. The only change an
-- evidence row accepts is being superseded by a correction.
CREATE OR REPLACE FUNCTION evidence_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'evidence is append-only; supersede it instead';
  END IF;
  IF (to_jsonb(NEW) - 'superseded_by' - 'superseded_reason')
     IS DISTINCT FROM (to_jsonb(OLD) - 'superseded_by' - 'superseded_reason') THEN
    RAISE EXCEPTION 'evidence is append-only; only supersession may change a row';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS evidence_append_only ON evidence;
CREATE TRIGGER evidence_append_only BEFORE UPDATE OR DELETE ON evidence
  FOR EACH ROW EXECUTE FUNCTION evidence_append_only();

CREATE OR REPLACE FUNCTION audit_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit log is append-only';
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_append_only ON audit_log;
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
