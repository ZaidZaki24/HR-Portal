#!/usr/bin/env bash
# Builds and deploys Jazzmin to OpenShift from a developer machine.
#
# The cluster can't reach npm, so packages are installed here (with Prisma's
# Linux engines for the Red Hat image) and the site is built here; OpenShift
# only assembles the images (BuildConfigs jazzmin-api / jazzmin-web, Binary
# source). A finished image rolls out on its own.
#
# Needs: Node 20+, `oc` logged in to the cluster (oc login ...), and the
# resources from openshift/*.yaml already applied.
#
#   bash openshift/deploy-from-laptop.sh            # backend + frontend
#   bash openshift/deploy-from-laptop.sh api        # backend only
#   bash openshift/deploy-from-laptop.sh web        # frontend only
set -euo pipefail

OC="${OC:-oc}"
PROJECT="${PROJECT:-people-org}"
WHAT="${1:-all}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/jazzmin-deploy.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT

"$OC" whoami >/dev/null || { echo "Log in first: oc login --server=... --token=..." >&2; exit 1; }
"$OC" project "$PROJECT" >/dev/null

deploy_api() {
  echo "==> backend: preparing $STAGE/api"
  mkdir -p "$STAGE/api"
  cp -r "$ROOT/backend/package.json" "$ROOT/backend/package-lock.json" \
        "$ROOT/backend/prisma" "$ROOT/backend/src" "$ROOT/backend/Dockerfile" "$STAGE/api/"
  rm -f "$STAGE/api/prisma/"*.db*
  # unlike backend/.dockerignore, node_modules must be uploaded here
  printf '.env\n.env.*\n' > "$STAGE/api/.dockerignore"
  # Normal install: the query engine for the Red Hat image comes from
  # schema.prisma's binaryTargets. Then fetch the matching CLI engine, which
  # `prisma migrate deploy` uses in the pod.
  ( cd "$STAGE/api" && npm ci --omit=optional --omit=dev --no-audit --no-fund --loglevel=error )
  ( cd "$STAGE/api/node_modules/@prisma/engines" && PRISMA_CLI_BINARY_TARGETS=rhel-openssl-3.0.x node scripts/postinstall.js )
  # download caches and this machine's own engines aren't needed in the image
  rm -rf "$STAGE/api/node_modules/.cache" "$STAGE/api/node_modules/@prisma/engines/node_modules/.cache"
  find "$STAGE/api/node_modules" -path '*prisma*' -type f \
    \( -name '*windows*' -o -name '*darwin*' -o -name '*debian*' \) -delete 2>/dev/null || true
  for f in .prisma/client/libquery_engine-rhel-openssl-3.0.x.so.node @prisma/engines/schema-engine-rhel-openssl-3.0.x; do
    test -f "$STAGE/api/node_modules/$f" || { echo "missing Linux Prisma engine: $f" >&2; exit 1; }
  done
  echo "==> backend: building image in OpenShift"
  "$OC" start-build jazzmin-api --from-dir="$STAGE/api" --follow --wait
}

deploy_web() {
  echo "==> frontend: building the site"
  ( cd "$ROOT/frontend" && npm ci --no-audit --no-fund --loglevel=error && npm run build )
  mkdir -p "$STAGE/web"
  cp -r "$ROOT/frontend/dist" "$ROOT/frontend/nginx" "$ROOT/frontend/Dockerfile" "$STAGE/web/"
  echo "==> frontend: building image in OpenShift"
  "$OC" start-build jazzmin-web --from-dir="$STAGE/web" --follow --wait
}

case "$WHAT" in
  api) deploy_api ;;
  web) deploy_web ;;
  all) deploy_api; deploy_web ;;
  *) echo "usage: $0 [all|api|web]" >&2; exit 2 ;;
esac

echo "==> waiting for the new pods"
[ "$WHAT" = web ] || "$OC" rollout status deploy/jazzmin-api --timeout=300s
[ "$WHAT" = api ] || "$OC" rollout status deploy/jazzmin-web --timeout=180s
echo "==> live at https://$("$OC" get route jazzmin -o jsonpath='{.spec.host}')"
