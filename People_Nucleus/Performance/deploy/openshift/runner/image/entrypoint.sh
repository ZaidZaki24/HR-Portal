#!/bin/bash
# Boots this repository's self-hosted runner (A-215).
#
# The runner program lives in the image (/opt/actions-runner) and is copied onto
# the volume, where the runner also keeps its login. Registration happens once,
# with a token that lasts an hour; a restart re-attaches with the stored login.
# When the image holds a different runner version than the volume, the program
# is replaced and the login is kept, so refreshing the runner is a rebuild of
# the image and a restart (build-image.sh).
set -euo pipefail

RUNNER_HOME="${RUNNER_HOME:-/runner}"
mkdir -p "$RUNNER_HOME"

# The pod runs as an arbitrary UID with no /etc/passwd entry; the runner calls
# whoami during config, so give the UID a name.
if ! whoami >/dev/null 2>&1 && [ -w /etc/passwd ]; then
  echo "runner:x:$(id -u):0:runner:${RUNNER_HOME}:/bin/bash" >> /etc/passwd
fi

image_version="$(cat /opt/runner-image-version)"
volume_version="$(cat "$RUNNER_HOME/.image-version" 2>/dev/null || true)"
if [ ! -x "$RUNNER_HOME/config.sh" ] || [ "$volume_version" != "$image_version" ]; then
  echo "installing runner $image_version into $RUNNER_HOME (the volume held: ${volume_version:-nothing})"
  rm -f "$RUNNER_HOME/.image-version"
  rm -rf "$RUNNER_HOME/bin" "$RUNNER_HOME/externals"
  # Not cp -a: it would try to set the times and owner of the volume's own
  # folder, which this user may not do, and the script would stop here.
  cp -rf /opt/actions-runner/. "$RUNNER_HOME/"
  # Written last, so an interrupted copy is repeated at the next start.
  echo "$image_version" > "$RUNNER_HOME/.image-version"
fi

cd "$RUNNER_HOME"

if [ ! -f .runner ]; then
  : "${GITHUB_URL:?GITHUB_URL is required}"
  : "${RUNNER_TOKEN:?RUNNER_TOKEN is required: a registration token from Settings - Actions - Runners - New self-hosted runner}"
  echo "registering with $GITHUB_URL"
  # --disableupdate: the runner would update itself from GitHub's release
  # storage, which the cluster cannot reach. The version comes from the image
  # instead (build-image.sh).
  ./config.sh \
    --unattended \
    --replace \
    --disableupdate \
    --url "$GITHUB_URL" \
    --token "$RUNNER_TOKEN" \
    --name "${RUNNER_NAME:-${HOSTNAME:-ocp-runner}}" \
    --labels "${RUNNER_LABELS:-ocpv2,linux,x64}" \
    --work _work
else
  echo "already registered; reusing the stored login"
fi

exec ./run.sh
