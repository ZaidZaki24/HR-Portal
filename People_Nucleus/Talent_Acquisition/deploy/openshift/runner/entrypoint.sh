#!/bin/bash
# Boot the self-hosted runner. Registration is written to the mounted volume,
# so a restart re-attaches with the credentials it already has and no new
# registration token is needed — those expire after an hour.
set -euo pipefail

RUNNER_HOME="${RUNNER_HOME:-/runner}"
mkdir -p "$RUNNER_HOME"

# The pod runs as an arbitrary UID with no /etc/passwd entry; the runner calls
# whoami during config, so give the UID a name.
if ! whoami >/dev/null 2>&1 && [ -w /etc/passwd ]; then
  echo "runner:x:$(id -u):0:runner:${RUNNER_HOME}:/bin/bash" >> /etc/passwd
fi

if [ ! -x "$RUNNER_HOME/config.sh" ]; then
  echo "first boot — copying runner into $RUNNER_HOME"
  cp -a /opt/actions-runner/. "$RUNNER_HOME/"
fi

cd "$RUNNER_HOME"

if [ ! -f .runner ]; then
  : "${GITHUB_URL:?GITHUB_URL is required}"
  : "${RUNNER_TOKEN:?RUNNER_TOKEN is required — mint one with: gh api -X POST repos/<owner>/<repo>/actions/runners/registration-token}"
  echo "registering with $GITHUB_URL"
  ./config.sh \
    --unattended \
    --replace \
    --url "$GITHUB_URL" \
    --token "$RUNNER_TOKEN" \
    --name "${RUNNER_NAME:-${HOSTNAME:-ocp-runner}}" \
    --labels "${RUNNER_LABELS:-ocpv2,linux,x64}" \
    --work _work
else
  echo "already registered — reusing stored credentials"
fi

# Deregister cleanly on shutdown so GitHub doesn't keep a dead runner listed.
cleanup() {
  if [ -f .runner ] && [ -n "${RUNNER_TOKEN:-}" ]; then
    ./config.sh remove --token "$RUNNER_TOKEN" || true
  fi
}
trap cleanup INT TERM

exec ./run.sh
