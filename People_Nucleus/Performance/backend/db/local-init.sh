#!/bin/sh
# Runs once when the local PostgreSQL container is first created (compose.yaml).
# Sets up the databases exactly as on the dedicated server, with development
# passwords: perf for running the app, perf_test for automated tests, and
# perf_demo for a local demo kept apart from both (A-103).
set -e
for db in perf perf_test perf_demo; do
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres \
    -v db_name="$db" -v owner_role=perf_owner -v app_role=perf_app \
    -v owner_password=perf_owner -v app_password=perf_app \
    -f /setup/setup_database.sql
done
