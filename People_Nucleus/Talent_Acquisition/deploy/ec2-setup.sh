#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# IntelligentHr / Moxiv — backend deploy on the AK-Talent Portal-Dev EC2 box.
# Run this ON the instance (after: ssh -i your-key.pem ec2-user@3.107.76.0).
# It installs deps, pulls the repo, writes .env, and runs the API + worker +
# agent runtime under systemd so they survive reboots and restarts.
#
# Usage:
#   export GH_TOKEN=<a fresh github PAT>        # NOT the leaked one
#   export APP_PORT=8080
#   bash ec2-setup.sh
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

APP_DIR=/opt/intelligenthr
APP_PORT="${APP_PORT:-8080}"
REPO="https://github.com/AI-HR-JAZZWORLD/Moxiv_Frontend.git"

echo "==> installing system packages"
if command -v dnf >/dev/null; then
  sudo dnf -y install git python3.11 python3.11-pip || sudo dnf -y install git python3 python3-pip
elif command -v apt >/dev/null; then
  sudo apt update -y && sudo apt install -y git python3 python3-venv python3-pip
fi

echo "==> fetching code into $APP_DIR"
sudo mkdir -p "$APP_DIR" && sudo chown "$USER" "$APP_DIR"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" pull "https://x-access-token:${GH_TOKEN}@github.com/AI-HR-JAZZWORLD/Moxiv_Frontend.git" main
else
  git clone "https://x-access-token:${GH_TOKEN}@github.com/AI-HR-JAZZWORLD/Moxiv_Frontend.git" "$APP_DIR"
fi

echo "==> python venv + deps"
cd "$APP_DIR/backend"
python3.11 -m venv .venv || python3 -m venv .venv
./.venv/bin/pip install -U pip
./.venv/bin/pip install -r requirements.txt

echo "==> writing .env (edit this file to paste your real, ROTATED secrets)"
if [ ! -f .env ]; then
  cp .env.example .env 2>/dev/null || true
  cat >> .env <<'ENV'

# --- fill these in with ROTATED values, then: sudo systemctl restart moxiv-* ---
ENABLE_DEV_LOGIN=true
REQUISITION_WEBHOOK_KEY=CHANGE_ME_LONG_RANDOM
ENV
  echo "   >>> EDIT $APP_DIR/backend/.env before the services will work <<<"
fi

echo "==> AWS credentials"
# BEST: attach an IAM role to this instance (no keys on disk). If you can't,
# run 'aws configure' with a ROTATED key, or add creds to backend/.env.
mkdir -p "$HOME/.aws"

echo "==> systemd services (api + worker + agents)"
VENV="$APP_DIR/backend/.venv/bin"
make_unit () {  # name  command
  sudo tee "/etc/systemd/system/$1.service" >/dev/null <<UNIT
[Unit]
Description=$1
After=network.target
[Service]
WorkingDirectory=$APP_DIR/backend
ExecStart=$2
Restart=always
RestartSec=3
User=$USER
[Install]
WantedBy=multi-user.target
UNIT
}
make_unit moxiv-api    "$VENV/uvicorn app.main:app --host 0.0.0.0 --port $APP_PORT"
make_unit moxiv-worker "$VENV/python -m app.worker"
make_unit moxiv-agents "$VENV/python -m app.modules.agents.runtime"

sudo systemctl daemon-reload
sudo systemctl enable --now moxiv-api moxiv-worker moxiv-agents
sleep 3
echo "==> status"
systemctl --no-pager --lines=0 status moxiv-api moxiv-worker moxiv-agents || true
echo
echo "DONE. Health check:  curl http://localhost:$APP_PORT/health"
echo "Public endpoint:     http://$(curl -s http://169.254.169.254/latest/meta-data/public-ipv4):$APP_PORT/webhooks/requisition"
