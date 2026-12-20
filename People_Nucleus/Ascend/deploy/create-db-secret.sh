#!/bin/sh
# Creates the `ascend-db` Secret once: a generated database password, and the
# two connection strings the app reads. Re-running keeps the existing secret.
set -e
if oc get secret ascend-db >/dev/null 2>&1; then
  echo "ascend-db already exists; leaving it alone."
  exit 0
fi
PW=$(openssl rand -hex 24)
oc create secret generic ascend-db \
  --from-literal=POSTGRESQL_USER=ascend \
  --from-literal=POSTGRESQL_PASSWORD="$PW" \
  --from-literal=ASCEND_STORE_URL="postgresql://ascend:$PW@ascend-postgres:5432/ascend_store" \
  --from-literal=SKILLS_DATABASE_URL="postgresql://ascend:$PW@ascend-postgres:5432/skills_layer" \
  --from-literal=ANTHROPIC_LIGHT_MODEL=claude-haiku-5-5
oc label secret ascend-db app=ascend-postgres
echo "ascend-db created."
