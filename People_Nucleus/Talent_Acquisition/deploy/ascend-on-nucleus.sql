-- ============================================================================
-- Ascend (L&D) on the Nucleus database — one-time setup, run by the DB admin.
--
-- What it creates in people_nucleus (nothing existing is changed or deleted):
--
--   nucleus_link    read-only views Ascend uses for Nucleus data
--     .people       who can learn in Ascend: CURRENT employees from the HR copy
--                   (hrsrc_ihrms__dbo__empbase, ex-employees excluded) plus
--                   candidates hired in Nucleus (mv_moxivcandidates, HIRED);
--                   one row per email, the HR record wins
--     .skill        Nucleus skills taxonomy (skills_taxonomy_skill), levels 1–7
--     .role         roles (skills_taxonomy_role)
--     .role_skill   which skills a role needs, at which level 1–7
--                   (skills_taxonomy_role_skill)
--
--   ascend_store    Ascend's records (ASCEND_STORE_URL)        — starts EMPTY
--   ascend_skills   Ascend's skills layer (SKILLS_DATABASE_URL) — starts EMPTY
--
--   logins          ascend_store, ascend_skills: each owns only its own schema,
--                   can read only the nucleus_link views, and can't see any
--                   Nucleus table directly.
--
-- How to run (on the Patroni LEADER, through PAM):
--   sudo -iu postgres psql -d people_nucleus -f ascend-on-nucleus.sql
-- It asks for the two new passwords (letters and digits only — they go into a
-- connection URL). Nothing secret is stored in this file. Safe to run again:
-- it only (re)creates the views and keeps existing schemas and data.
--
-- Needs, already in people_nucleus: the skills taxonomy tables (loaded by
-- Talent_Acquisition/backend/app/tools/load_skills_taxonomy.py), the HR copy of
-- iHRMS EmpBase (the daily HR sync), and Nucleus's candidates and jobs tables.
-- ============================================================================
\set ON_ERROR_STOP on

\prompt 'New password for login ascend_store (letters and digits): ' ascend_store_pw
\prompt 'New password for login ascend_skills (letters and digits): ' ascend_skills_pw

-- Refuse to run in the wrong database, or before the data it links to exists.
DO $check$
DECLARE missing text;
BEGIN
  IF current_database() <> 'people_nucleus' THEN
    RAISE EXCEPTION 'Run this in people_nucleus (now in %).', current_database();
  END IF;
  SELECT string_agg(t, ', ') INTO missing
  FROM unnest(ARRAY['skills_taxonomy_skill', 'skills_taxonomy_role', 'skills_taxonomy_role_skill',
                    'hrsrc_ihrms__dbo__empbase', 'mv_moxivcandidates', 'mv_jobs']) AS t
  WHERE to_regclass('public.' || t) IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'These Nucleus tables are missing: %. Load the skills taxonomy / run the HR sync first.', missing;
  END IF;
END
$check$;

BEGIN;

-- ── logins ──────────────────────────────────────────────────────────────────
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ascend_store') THEN
    CREATE ROLE ascend_store LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT 20;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ascend_skills') THEN
    CREATE ROLE ascend_skills LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT 20;
  END IF;
END
$roles$;
ALTER ROLE ascend_store  PASSWORD :'ascend_store_pw';
ALTER ROLE ascend_skills PASSWORD :'ascend_skills_pw';
GRANT CONNECT ON DATABASE people_nucleus TO ascend_store, ascend_skills;

-- ── Ascend's own (empty) areas ─────────────────────────────────────────────
CREATE SCHEMA IF NOT EXISTS ascend_store  AUTHORIZATION ascend_store;
CREATE SCHEMA IF NOT EXISTS ascend_skills AUTHORIZATION ascend_skills;
-- Unqualified table names land in the login's own schema (PgBouncer passes no
-- startup options, so the search path is set on the login itself).
ALTER ROLE ascend_store  IN DATABASE people_nucleus SET search_path = ascend_store, nucleus_link;
ALTER ROLE ascend_skills IN DATABASE people_nucleus SET search_path = ascend_skills, nucleus_link;
-- Neither may create anything in Nucleus's own schema.
REVOKE CREATE ON SCHEMA public FROM ascend_store, ascend_skills;

-- ── the read-only link to Nucleus data ─────────────────────────────────────
CREATE SCHEMA IF NOT EXISTS nucleus_link;

-- Who can learn in Ascend: current employees + people hired through Nucleus.
-- HR copy column names are iHRMS EmpBase's (see Admin Console → HR data sync).
CREATE OR REPLACE VIEW nucleus_link.people AS
WITH hr AS (
  SELECT lower(btrim(e.data->>'Email ID'))                AS email,
         NULLIF(btrim(e.data->>'Employee Name'), '')       AS name,
         NULLIF(btrim(e.data->>'emp_id'), '')              AS employee_code,
         NULLIF(btrim(e.data->>'Job title'), '')           AS title,
         NULLIF(btrim(e.data->>'Department'), '')          AS department,
         NULLIF(btrim(e.data->>'Division'), '')            AS division,
         NULLIF(btrim(e.data->>'Grade'), '')               AS grade,
         NULLIF(btrim(e.data->>'City'), '')                AS location,
         'hr'::text                                        AS source,
         1                                                 AS priority
  FROM public.hrsrc_ihrms__dbo__empbase e
  WHERE e.removed_at IS NULL
    AND COALESCE(e.data->>'Email ID', '') LIKE '%@%'
    -- an ex-employee: a real termination date (not the 1900 placeholder) that has passed
    AND NOT (COALESCE(e.data->>'TerminationDate', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
             AND left(e.data->>'TerminationDate', 4) <> '1900'
             AND left(e.data->>'TerminationDate', 10)::date <= current_date)
),
hired AS (
  SELECT lower(btrim(c.item->>'email'))                    AS email,
         NULLIF(btrim(c.item->>'name'), '')                AS name,
         NULL::text                                        AS employee_code,
         NULLIF(btrim(j.item->>'title'), '')               AS title,
         NULLIF(btrim(j.item->>'department'), '')          AS department,
         NULLIF(btrim(j.item->>'division'), '')            AS division,
         NULLIF(btrim(j.item->>'grade'), '')               AS grade,
         NULLIF(btrim(j.item->>'location'), '')            AS location,
         'nucleus_hire'::text                              AS source,
         2                                                 AS priority
  FROM public.mv_moxivcandidates c
  LEFT JOIN public.mv_jobs j ON j.pk = c.pk AND j.sk = c.item->>'job_id'
  WHERE upper(COALESCE(c.item->>'hiring_decision', '')) = 'HIRED'
    AND COALESCE(c.item->>'email', '') LIKE '%@%'
)
SELECT DISTINCT ON (email)
       email, name, employee_code, title, department, division, grade, location, source
FROM (SELECT * FROM hr UNION ALL SELECT * FROM hired) p
ORDER BY email, priority;

-- Skills, roles and role requirements: exactly the Nucleus taxonomy, levels 1–7.
-- Ids are prefixed "nx-" so they can't collide with anything Ascend made itself.
CREATE OR REPLACE VIEW nucleus_link.skill AS
SELECT 'nx-' || s.skill_id                       AS id,
       s.skill_id                                AS nucleus_skill_id,
       s.skill_name                              AS name,
       s.version,
       ARRAY[s.level_1, s.level_2, s.level_3, s.level_4,
             s.level_5, s.level_6, s.level_7]    AS level_descriptions,  -- index 1..7
       s.updated_at
FROM public.skills_taxonomy_skill s;

CREATE OR REPLACE VIEW nucleus_link.role AS
SELECT 'nx-' || r.role_id AS id,
       r.role_id          AS nucleus_role_id,
       r.role_title       AS name,
       r.division,
       r.job_family,
       r.grade,
       r.updated_at
FROM public.skills_taxonomy_role r;

CREATE OR REPLACE VIEW nucleus_link.role_skill AS
SELECT 'nx-' || rs.role_id  AS role_id,
       'nx-' || rs.skill_id AS skill_id,
       rs.assigned_level    AS level,          -- 1..7
       rs.definition,
       rs.updated_at
FROM public.skills_taxonomy_role_skill rs;

-- Ascend reads the views, never the tables behind them.
GRANT USAGE ON SCHEMA nucleus_link TO ascend_store, ascend_skills;
GRANT SELECT ON nucleus_link.people, nucleus_link.skill, nucleus_link.role, nucleus_link.role_skill
  TO ascend_store, ascend_skills;

COMMIT;

\echo ''
\echo 'Done. Counts Ascend will see:'
SELECT (SELECT count(*) FROM nucleus_link.people)     AS people,
       (SELECT count(*) FROM nucleus_link.skill)      AS skills,
       (SELECT count(*) FROM nucleus_link.role)       AS roles,
       (SELECT count(*) FROM nucleus_link.role_skill) AS role_skills;
