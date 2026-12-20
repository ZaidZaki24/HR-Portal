#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Moxiv — per-deploy release step. Runs ON the instance, against a tree that CI
# has already rsynced into $APP_DIR.
#
#   bash /opt/moxiv/deploy/ec2-release.sh
#
# This box has NO outbound internet (CrowdStrike network containment), so the
# release never fetches anything:
#   • frontend  — node_modules/ and .next/ are built on the CI runner and shipped.
#   • backend   — wheels are downloaded on the runner into wheelhouse/ and
#                 installed here with --no-index.
# Safe to re-run.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/moxiv}"
API_PORT="${API_PORT:-8001}"
# Internal port. Public 3000 belongs to nginx, which 301s it to https.
WEB_PORT="${WEB_PORT:-3001}"
SERVICES="moxiv-api moxiv-worker moxiv-agents moxiv-web"

cd "$APP_DIR"

# ── backend ────────────────────────────────────────────────────────────────
echo "==> backend venv"
if [ ! -x backend/.venv/bin/python ]; then
  # python3.11 -m venv bootstraps pip from the bundled ensurepip wheel, so this
  # works with no network.
  python3.11 -m venv backend/.venv
fi

if [ -d wheelhouse ] && [ -n "$(ls -A wheelhouse 2>/dev/null)" ]; then
  echo "==> backend deps (offline, from wheelhouse)"
  backend/.venv/bin/pip install -q --no-index --find-links=wheelhouse \
    -r backend/requirements.txt
else
  echo "!! wheelhouse/ is empty — falling back to PyPI (will fail if this box"
  echo "   still has no egress)."
  backend/.venv/bin/pip install -q -r backend/requirements.txt
fi

[ -f backend/.env ] || {
  echo "!! backend/.env is missing — services will start but not work."
  echo "   Copy it up once:  scp backend/.env ec2-user@<host>:$APP_DIR/backend/.env"
}

# ── frontend ───────────────────────────────────────────────────────────────
echo "==> frontend artifacts"
[ -d frontend/node_modules ] || { echo "FATAL: frontend/node_modules not shipped"; exit 1; }
[ -d frontend/.next ]        || { echo "FATAL: frontend/.next not shipped (build missing)"; exit 1; }

# ── restart ────────────────────────────────────────────────────────────────
echo "==> restarting services"
# shellcheck disable=SC2086
sudo systemctl restart $SERVICES

# ── verify ─────────────────────────────────────────────────────────────────
wait_for () {  # url  label  unit
  for _ in $(seq 1 30); do
    curl -fs --max-time 3 -o /dev/null "$1" && { echo "   $2 OK"; return 0; }
    sleep 2
  done
  echo "   $2 FAILED"
  systemctl status "$3" --no-pager --lines=30 || true
  return 1
}

echo "==> health"
wait_for "http://127.0.0.1:${API_PORT}/health" "api  :${API_PORT}" moxiv-api
wait_for "http://127.0.0.1:${WEB_PORT}/"       "web  :${WEB_PORT}" moxiv-web

for s in $SERVICES; do printf '   %-14s %s\n' "$s" "$(systemctl is-active "$s")"; done
echo "Release OK."
