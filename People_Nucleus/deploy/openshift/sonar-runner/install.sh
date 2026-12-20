#!/usr/bin/env bash
# Installs the Sonar runner in OpenShift project people-org: its service
# account (no rights), its volume and the runner, registered to
# AI-HR-JAZZWORLD/People_Nucleus with label people-nucleus-sonar. It runs only
# .github/workflows/sonar.yml.
#
# Run from Git Bash (or any bash) where `oc` is logged in to people-org:
#
#   RUNNER_TOKEN=<registration token> bash deploy/openshift/sonar-runner/install.sh
#   bash deploy/openshift/sonar-runner/install.sh      # later: apply manifest changes only
#
# The registration token comes from GitHub: People_Nucleus -> Settings ->
# Actions -> Runners -> New self-hosted runner, the --token value of the
# ./config.sh command shown there. A repository admin can also mint one
# straight into the variable, so it is never shown or saved:
#
#   RUNNER_TOKEN="$(gh api -X POST repos/AI-HR-JAZZWORLD/People_Nucleus/actions/runners/registration-token --jq .token)" \
#     bash deploy/openshift/sonar-runner/install.sh
#
# A token lasts an hour and works once. The runner keeps its login on its
# volume, so a restart needs no new token. The token reaches the cluster only
# as a secret sent on standard input, and that secret is deleted when this
# script exits, whatever the outcome.
#
# The image belongs to Perf_Mng_L, which rebuilds it monthly. Afterwards, run:
#   oc rollout restart deployment/people-nucleus-sonar-runner
#
# To register again (for example after removing the runner in GitHub), clear
# the stored login first, then run with a new token:
#   oc exec deploy/people-nucleus-sonar-runner -- rm -f /runner/.runner /runner/.credentials /runner/.credentials_rsaparams
set -euo pipefail

NAME=people-nucleus-sonar-runner
SECRET=people-nucleus-sonar-runner-token
PROJECT=people-org
IMAGE_TAG=perf-actions-runner:latest

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && { pwd -W 2>/dev/null || pwd; })"

project="$(oc project -q)"
if [[ "$project" != "$PROJECT" ]]; then
  echo "oc points at project '$project'; switch first: oc project $PROJECT" >&2
  exit 1
fi
echo "Project: $project"

if ! oc get "imagestreamtag/$IMAGE_TAG" >/dev/null 2>&1; then
  echo "Image $IMAGE_TAG is missing. Perf_Mng_L builds it; this script does not." >&2
  exit 1
fi

if [[ -z "${RUNNER_TOKEN:-}" ]]; then
  if ! oc get "deployment/$NAME" >/dev/null 2>&1; then
    echo "The runner is not installed yet: the first install needs RUNNER_TOKEN (see the top of this script)." >&2
    exit 1
  fi
  echo "No token given: applying the manifests only."
  oc apply -k "$HERE"
  exit 0
fi

# Set before the secret exists, so it is removed even if a later step fails.
trap 'oc delete "secret/$SECRET" --ignore-not-found >/dev/null 2>&1 || true' EXIT
trap 'exit 130' INT TERM

# The token goes to the cluster on standard input, never on a command line.
oc apply -f - >/dev/null <<EOSECRET
apiVersion: v1
kind: Secret
metadata:
  name: $SECRET
  labels:
    app.kubernetes.io/name: $NAME
    app.kubernetes.io/part-of: people-nucleus-sonar
type: Opaque
stringData:
  token: "$RUNNER_TOKEN"
EOSECRET

existed="$(oc get "deployment/$NAME" -o name 2>/dev/null || true)"
oc apply -k "$HERE"
# A runner that started before the secret existed must start again to read it.
if [[ -n "$existed" ]]; then
  oc rollout restart "deployment/$NAME"
fi

deadline=$((SECONDS + 300))
echo "Waiting up to 5 minutes for the runner to register..."
if ! oc rollout status "deployment/$NAME" --timeout="$((deadline - SECONDS))s"; then
  echo "The pod did not start. Its state:" >&2
  oc get pods -l "app.kubernetes.io/name=$NAME" -o wide >&2 || true
  exit 1
fi
while ((SECONDS < deadline)); do
  log="$(oc logs "deployment/$NAME" 2>/dev/null || true)"
  if grep -q "Listening for Jobs" <<<"$log"; then
    echo "The runner is registered and listening (label people-nucleus-sonar)."
    exit 0
  fi
  sleep 5
done

echo "The runner did not start listening within 5 minutes. Its log:" >&2
oc logs "deployment/$NAME" --tail=30 2>&1 |
  sed -E 's/(token|TOKEN)[=: ]+[A-Za-z0-9]{10,}/\1 <hidden>/g' >&2 || true
exit 1
