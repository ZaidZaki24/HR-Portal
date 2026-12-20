-- ==========================================================================
-- Bootstrap. Runs once, on an empty data directory, as the superuser.
--
-- Two things happen here that the migrations cannot do for themselves:
-- installing extensions, and creating the least-privileged role the
-- application connects as.
--
-- That role matters more than it looks. Row-level security is the tenant
-- boundary, and Postgres exempts both superusers and table owners from RLS
-- unless the table is FORCEd. If the app connected as the owner, every
-- policy in 001_core.sql would be silently bypassed and one client would
-- read another's data with no error to notice. So: migrations run as the
-- owner, the app runs as `ascend_app`, and the two are never the same role.
-- ==========================================================================

-- Vector index for content embeddings (Titan, 1024 dims).
CREATE EXTENSION IF NOT EXISTS vector;

-- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Trigram indexes for the catalogue's title/provider search.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Case-insensitive email. Without it, alice@x.com and Alice@x.com are two
-- different people and the per-tenant unique index does not catch it.
CREATE EXTENSION IF NOT EXISTS citext;

-- The application role. No BYPASSRLS, no SUPERUSER, cannot create objects.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ascend_app') THEN
    CREATE ROLE ascend_app LOGIN PASSWORD 'ascend_app_dev_password';
  END IF;
END
$$;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO ascend_app;

-- Table grants are issued per table at the end of 001_core.sql, so a table
-- added without a grant fails loudly in development rather than silently
-- inheriting access.
