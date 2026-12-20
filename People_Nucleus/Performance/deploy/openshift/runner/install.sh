#!/usr/bin/env bash
# Installs this repository's GitHub Actions runner in the current OpenShift
# project (A-215): its service account and role, its volume, and the runner.
#
#   bash deploy/openshift/runner/build-image.sh     # once, and monthly after
#   RUNNER_TOKEN=<registration token> bash deploy/openshift/runner/install.sh
#
# A registration token comes from GitHub: the repository -> Settings ->
# Actions -> Runners -> "New self-hosted runner"; copy the token from the
# `./config.sh --url ... --token ...` command shown there. It lasts an hour and
# is used once: the runner keeps its login on its volume, so a restart needs no
# new token, and this script deletes the secret as soon as the runner listens.
#
# Run again with no token to apply a change to the manifests only.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && { pwd -W 2>/dev/null || pwd; })"
echo "Project: $(oc project -q)"

if ! oc get imagestreamtag/perf-actions-runner:latest >/dev/null 2>&1; then
  echo "The runner's image is not built yet. Run first:" >&2
  echo "  bash deploy/openshift/runner/build-image.sh" >&2
  exit 1
fi

if oc get deployment/perf-github-runner >/dev/null 2>&1 && [[ -z "${RUNNER_TOKEN:-}" ]]; then
  echo "The runner exists; applying the manifests only."
  oc apply -k "$HERE"
  exit 0
fi

: "${RUNNER_TOKEN:?set RUNNER_TOKEN to a registration token (see the top of this script)}"

# The token goes to the cluster on standard input, not onto a command line.
oc apply -f - >/dev/null <<EOSECRET
apiVersion: v1
kind: Secret
metadata:
  name: perf-runner
  labels:
    app.kubernetes.io/part-of: perf
type: Opaque
stringData:
  token: "$RUNNER_TOKEN"
EOSECRET
trap 'oc delete secret/perf-runner --ignore-not-found >/dev/null 2>&1 || true' EXIT

existed="$(oc get deployment/perf-github-runner -o name 2>/dev/null || true)"
oc apply -k "$HERE"
# A runner that started before the token was there must start again to read it.
[[ -n "$existed" ]] && oc rollout restart deployment/perf-github-runner
oc rollout status deployment/perf-github-runner --timeout=5m

echo "Waiting for the runner to register..."
for _ in $(seq 1 60); do
  if oc logs deployment/perf-github-runner 2>/dev/null | grep -q "Listening for Jobs"; then
    echo "The runner is registered and listening (label jazz-openshift)."
    exit 0
  fi
  sleep 5
done
echo "The runner did not start listening in 5 minutes. Its log:" >&2
oc logs deployment/perf-github-runner --tail=30 | sed -E 's/(token|TOKEN)[=: ]+[A-Za-z0-9]{10,}/\1 <hidden>/g' >&2
exit 1
