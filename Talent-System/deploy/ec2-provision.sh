#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Moxiv — ONE-TIME provisioning for the AK-Moxiv-Dev EC2 box (i-0f57b2fb0037ba7fa).
#
# Installs system packages, creates /opt/moxiv, and registers the four systemd
# units. It does NOT fetch code or install app deps — ec2-release.sh does that
# on every deploy, including the first one.
#
# Run ON the instance:
#   bash ec2-provision.sh
#
# Ports are chosen to match the instance security group (launch-wizard-38),
# which allows 22, 3000, 5173, 8000, 8001, 8888 from anywhere:
#   443   nginx TLS  -> Next.js on 3001, FastAPI under /api
#   80    nginx      -> 301 to https
#   3000  nginx      -> 301 to https (old interview links keep working)
#   8001  FastAPI    (direct, kept for server-side checks)
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/moxiv}"
API_PORT="${API_PORT:-8001}"
# Next.js binds an INTERNAL port; nginx owns the public 3000 and 301s it to
# https, so old http interview links keep working instead of dead-ending on a
# device check that can never pass.
WEB_PORT="${WEB_PORT:-3001}"
RUN_USER="${RUN_USER:-ec2-user}"

echo "==> system packages"
# Best-effort only. This box currently has no outbound internet (CrowdStrike
# network containment), so dnf cannot reach the AL2023 mirrors. Everything the
# deploy actually needs — python3.11, node, npm, rsync, tar — is already on the
# AMI, and CI ships prebuilt artifacts in, so a dnf failure is not fatal.
# Hard timeout: with no egress, dnf sits on 30s mirror-list retries for minutes.
sudo timeout 60 dnf -y --setopt=timeout=5 --setopt=retries=1 \
  install git python3.11 python3.11-pip rsync >/dev/null 2>&1 \
  || echo "   (dnf unreachable — continuing; the deploy does not require it)"

for bin in python3.11 node npm rsync tar; do
  command -v "$bin" >/dev/null || { echo "FATAL: $bin missing and dnf cannot install it"; exit 1; }
done

echo "==> $APP_DIR"
sudo mkdir -p "$APP_DIR"
sudo chown -R "$RUN_USER:$RUN_USER" "$APP_DIR"

echo "==> systemd units"
make_unit () {  # name  description  workdir  command
  sudo tee "/etc/systemd/system/$1.service" >/dev/null <<UNIT
[Unit]
Description=$2
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$RUN_USER
WorkingDirectory=$3
ExecStart=$4
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal
# Give the app its own env; the processes also load $APP_DIR/backend/.env
# themselves via python-dotenv, so secrets live in that one file.
Environment=PYTHONUNBUFFERED=1
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
UNIT
}

VENV="$APP_DIR/backend/.venv/bin"
make_unit moxiv-api    "Moxiv FastAPI"          "$APP_DIR/backend" \
  "$VENV/uvicorn app.main:app --host 0.0.0.0 --port $API_PORT --proxy-headers"
make_unit moxiv-worker "Moxiv SQS worker"       "$APP_DIR/backend" \
  "$VENV/python -m app.worker"
make_unit moxiv-agents "Moxiv autonomous agents" "$APP_DIR/backend" \
  "$VENV/python -m app.modules.agents.runtime"
make_unit moxiv-web    "Moxiv Next.js frontend" "$APP_DIR/frontend" \
  "/usr/bin/npm run start -- --port $WEB_PORT"

# Let the deploy user restart the services without a TTY password prompt, so CI
# can do it non-interactively. Only `restart` needs privileges — `status` and
# `is-active` already work unprivileged, so they stay out of sudoers.
sudo tee /etc/sudoers.d/moxiv-deploy >/dev/null <<SUDO
$RUN_USER ALL=(root) NOPASSWD: /usr/bin/systemctl restart moxiv-api moxiv-worker moxiv-agents moxiv-web, /usr/bin/systemctl restart moxiv-api, /usr/bin/systemctl restart moxiv-worker, /usr/bin/systemctl restart moxiv-agents, /usr/bin/systemctl restart moxiv-web
SUDO
sudo chmod 440 /etc/sudoers.d/moxiv-deploy

echo "==> nginx (TLS + http->https redirect)"
# Without these the app is reachable over plain http, where getUserMedia and
# SpeechRecognition simply do not exist — the interview cannot run at all.
if [ -d "$(dirname "$0")/nginx" ] && command -v nginx >/dev/null; then
  if [ ! -f /etc/nginx/tls/moxiv.crt ]; then
    sudo mkdir -p /etc/nginx/tls
    # The IP must be in subjectAltName; a certificate carrying it only in CN is
    # rejected outright by modern browsers.
    sudo openssl req -x509 -nodes -newkey rsa:2048 -days 825 \
      -keyout /etc/nginx/tls/moxiv.key -out /etc/nginx/tls/moxiv.crt \
      -subj "/C=PK/O=JazzWorld/CN=${PUBLIC_IP:-52.63.65.140}" \
      -addext "subjectAltName=IP:${PUBLIC_IP:-52.63.65.140},DNS:localhost" >/dev/null 2>&1
    sudo chmod 600 /etc/nginx/tls/moxiv.key
  fi
  sudo cp "$(dirname "$0")"/nginx/*.conf /etc/nginx/conf.d/
  sudo nginx -t >/dev/null 2>&1 && sudo nginx -s reload 2>/dev/null || true
fi

sudo systemctl daemon-reload
sudo systemctl enable moxiv-api moxiv-worker moxiv-agents moxiv-web >/dev/null 2>&1

echo
echo "Provisioned. Units are enabled but not started — run ec2-release.sh to"
echo "install dependencies, build, and start them."
