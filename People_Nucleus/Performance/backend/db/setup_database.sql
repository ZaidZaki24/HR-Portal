-- Creates this system's database and its two login roles on a PostgreSQL server.
-- The same script is used everywhere: local development (compose.yaml), CI, and
-- by the DBA on the dedicated PostgreSQL server that OpenShift connects to.
--
-- Run as an administrator, with psql (safe to run again; see below):
--   psql -h <host> -U <admin> -d postgres \
--     -v db_name=perf -v owner_role=perf_owner -v app_role=perf_app \
--     -v owner_password='...' -v app_password='...' \
--     -f setup_database.sql
--
-- Roles:
--   owner_role  owns the schema. Used only to run Alembic migrations (a separate
--               deployment step), never by the running application.
--   app_role    used by the backend and the worker. Can read and write rows, run
--               functions and use sequences; cannot create, alter or drop anything,
--               and cannot disable the triggers that keep the audit log append-only.

\set ON_ERROR_STOP on

-- Safe to run again: roles and the database are created only if missing, so the
-- same roles can serve a second database (e.g. perf_test for automated tests).
SELECT NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'owner_role') AS need_owner \gset
\if :need_owner
CREATE ROLE :"owner_role" LOGIN PASSWORD :'owner_password';
\endif
SELECT NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_role') AS need_app \gset
\if :need_app
CREATE ROLE :"app_role" LOGIN PASSWORD :'app_password';
\endif
SELECT NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db_name') AS need_db \gset
\if :need_db
CREATE DATABASE :"db_name" OWNER :"owner_role" ENCODING 'UTF8' TEMPLATE template0;
\endif

REVOKE ALL ON DATABASE :"db_name" FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE :"db_name" TO :"app_role";

\connect :"db_name"

ALTER SCHEMA public OWNER TO :"owner_role";
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO :"app_role";

-- Everything the owner creates later (by migration) is usable by the app role.
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app_role";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO :"app_role";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public
    GRANT EXECUTE ON FUNCTIONS TO :"app_role";
