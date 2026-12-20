#!/usr/bin/env bash
# Deploys one commit to the OpenShift test environment (A-213, A-215).
#
#   deploy/openshift/deploy.sh <git sha>
#
# Run by the Deploy workflow on the runner inside Jazz, from a clean checkout
# of that commit, already logged in with `oc` and the project selected. Can be
# run by hand the same way (README). The secrets must exist first
# (create-secrets.sh). WEB_HOST and BRAIN_HOST are optional: by default the
# routes get OpenShift's own addresses, <name>-<project>.<apps domain>.
#
# Images (the cluster's builds cannot download packages, so they are built
# where there is internet):
#   IMAGE_REGISTRY=ghcr.io/<owner>  the Deploy workflow: GitHub's machines built
#       and pushed perf-backend and perf-web there, tagged with the commit;
#       they are imported into the project's registry, with
#       IMAGE_REGISTRY_USER and IMAGE_REGISTRY_TOKEN (the job's own token) as a
#       pull secret that exists only for this run.
#   PREBUILT_DIR=<folder>  by hand: the output of prebuild.sh; OpenShift only
#       finishes the images on the base image.
#   neither: OpenShift builds from backend/ and web/ (needs PyPI and npm).
#
# Steps: images (built in OpenShift unless this commit's already exist) ->
# database and its logins -> migrations and the made-up organisation ->
# the app, pinned to those images -> a smoke check. A failed step stops the
# deploy and leaves the running version as it was.
set -euo pipefail

SHA="${1:?usage: deploy.sh <git sha>}"

TAG="${SHA:0:12}"
RUN="${TAG}-$(date -u +%Y%m%d%H%M%S)"
# Native paths where the shell has them (Git Bash on Windows hands these to oc.exe).
native_dir() { (cd "$1" && { pwd -W 2>/dev/null || pwd; }); }
HERE="$(native_dir "$(dirname "${BASH_SOURCE[0]}")")"
ROOT="$(native_dir "$HERE/../..")"

say() { printf '\n== %s\n' "$*"; }

# Waits for a Job to finish and prints its log; fails if the Job fails.
wait_for_job() {
  local job="$1" deadline=$((SECONDS + 900)) succeeded failed
  while ((SECONDS < deadline)); do
    succeeded="$(oc get "job/$job" -o jsonpath='{.status.succeeded}')"
    failed="$(oc get "job/$job" -o jsonpath='{.status.conditions[?(@.type=="Failed")].status}')"
    if [[ "$succeeded" == "1" ]]; then
      oc logs "job/$job"
      return 0
    fi
    if [[ "$failed" == "True" ]]; then
      oc logs "job/$job" || true
      echo "Job $job failed." >&2
      return 1
    fi
    sleep 5
  done
  oc logs "job/$job" || true
  echo "Job $job did not finish in 15 minutes." >&2
  return 1
}

# Builds one image from a folder unless this commit's tag already exists
# (a rollback re-uses it), then tags the build's exact image with the commit.
build_image() {
  local name="$1" source="$2" build digest
  if oc get "istag/$name:$TAG" >/dev/null 2>&1; then
    echo "$name:$TAG already exists; not rebuilding."
    return 0
  fi
  echo "Building $name from $source"
  oc start-build "$name" --from-dir="$source" --follow --wait
  build="$(oc get builds -l "openshift.io/build-config.name=$name" \
    --sort-by=.metadata.creationTimestamp -o name | tail -n 1)"
  digest="$(oc get "$build" -o jsonpath='{.status.output.to.imageDigest}')"
  oc tag "$name@$digest" "$name:$TAG"
}

# The image in this project's registry, by digest, whatever its first source.
image_of() {
  local digest
  digest="$(oc get "istag/$1:$TAG" -o jsonpath='{.image.metadata.name}')"
  echo "image-registry.openshift-image-registry.svc:5000/$PROJECT/$1@$digest"
}

# Brings one image from GitHub's registry into the project's, unless this
# commit's tag already exists (a rollback re-uses it). The pull secret is for
# this run only and is removed at the end (the first start of the new pods
# still reads layers through it).
import_image() {
  local name="$1" host="${IMAGE_REGISTRY%%/*}" auth
  if oc get "istag/$name:$TAG" >/dev/null 2>&1; then
    echo "$name:$TAG already exists; not importing."
    return 0
  fi
  echo "Importing $IMAGE_REGISTRY/$name:$TAG"
  if [[ -n "${IMAGE_REGISTRY_TOKEN:-}" ]]; then
    auth="$(printf '%s:%s' "${IMAGE_REGISTRY_USER:-token}" "$IMAGE_REGISTRY_TOKEN" | base64 | tr -d '\n')"
    oc apply -f - >/dev/null <<EOSECRET
apiVersion: v1
kind: Secret
metadata:
  name: perf-ghcr-pull
type: kubernetes.io/dockerconfigjson
stringData:
  .dockerconfigjson: '{"auths":{"$host":{"auth":"$auth"}}}'
EOSECRET
    trap 'oc delete secret/perf-ghcr-pull --ignore-not-found >/dev/null 2>&1 || true' EXIT
  fi
  oc import-image "$name:$TAG" --from="$IMAGE_REGISTRY/$name:$TAG" --confirm --reference-policy=local
}

# From the sign-in file, not `oc project -q`: that asks the cluster for the
# project object, which the runner's narrow role may not read.
PROJECT="$(oc config view --minify -o jsonpath='{.contexts[0].context.namespace}' 2>/dev/null || true)"
PROJECT="${PROJECT:-$(oc project -q)}"
say "Project $PROJECT, commit $TAG"

# The routes' own hosts once they exist; before that, OpenShift's default.
WEB_HOST="${WEB_HOST:-$(oc get route/perf-web -o jsonpath='{.spec.host}' 2>/dev/null || true)}"
BRAIN_HOST="${BRAIN_HOST:-$(oc get route/perf-voice-brain -o jsonpath='{.spec.host}' 2>/dev/null || true)}"
if [[ -z "$WEB_HOST" || -z "$BRAIN_HOST" ]]; then
  console="$(oc whoami --show-console)"
  apps_domain="${console#*console-openshift-console.}"
  WEB_HOST="${WEB_HOST:-perf-web-$PROJECT.$apps_domain}"
  BRAIN_HOST="${BRAIN_HOST:-perf-voice-brain-$PROJECT.$apps_domain}"
fi
echo "web app:     https://$WEB_HOST"
echo "voice brain: https://$BRAIN_HOST"

for secret in perf-db perf-app; do
  if ! oc get "secret/$secret" >/dev/null 2>&1; then
    echo "Secret $secret is missing: run deploy/openshift/create-secrets.sh first." >&2
    exit 1
  fi
done

# Alex and the Goal Agent ask Claude only when the Anthropic key is in
# perf-app; otherwise they answer by written rules, so both still work.
if [[ -n "$(oc get secret/perf-app -o jsonpath='{.data.PERF_ANTHROPIC_API_KEY}')" ]]; then
  VOICE_PROVIDER=anthropic
else
  VOICE_PROVIDER=stand_in
fi
AI_PROVIDER="$VOICE_PROVIDER"
echo "Alex's brain and the Goal Agent: $VOICE_PROVIDER"

# 0. What is uploaded to the cluster's builds must be exactly the commit:
# no settings files, no real people data (backend/local/), nothing untracked.
say "Checking the folders to upload"
leftovers="$(git -C "$ROOT" status --porcelain --ignored --untracked-files=all -- backend web)"
if [[ -n "$leftovers" ]]; then
  echo "Refusing to deploy: backend/ or web/ holds files that are not in the commit:" >&2
  echo "$leftovers" | head -n 20 >&2
  echo "Deploy from a clean checkout (the Deploy workflow does)." >&2
  exit 1
fi

say "Images"
oc apply -k "$HERE/build"
if [[ -n "${IMAGE_REGISTRY:-}" ]]; then
  import_image perf-backend
  import_image perf-web
elif [[ -n "${PREBUILT_DIR:-}" ]]; then
  build_image perf-backend "$PREBUILT_DIR/backend"
  build_image perf-web "$PREBUILT_DIR/web"
else
  build_image perf-backend "$ROOT/backend"
  build_image perf-web "$ROOT/web"
fi
BACKEND_IMAGE="$(image_of perf-backend)"
WEB_IMAGE="$(image_of perf-web)"
echo "backend: $BACKEND_IMAGE"
echo "web:     $WEB_IMAGE"

say "Database"
oc apply -k "$HERE/db"
oc rollout status statefulset/perf-db --timeout=10m
oc create configmap perf-db-setup \
  --from-file=setup_database.sql="$ROOT/backend/db/setup_database.sql" \
  --dry-run=client -o yaml | oc apply -f -
oc process -f "$HERE/jobs/db-setup.yaml" -p RUN="$RUN" | oc create -f -
wait_for_job "perf-db-setup-$RUN"

say "Migrations and the made-up organisation"
oc process -f "$HERE/jobs/migrate.yaml" -p RUN="$RUN" -p BACKEND_IMAGE="$BACKEND_IMAGE" \
  | oc create -f -
wait_for_job "perf-migrate-$RUN"

say "The app"
OUT="$HERE/.deploy"
rm -rf "$OUT"
mkdir -p "$OUT"
cat >"$OUT/kustomization.yaml" <<EOF
# Written by deploy.sh for commit $TAG; not committed.
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - ../app
images:
  - name: perf-backend
    newName: ${BACKEND_IMAGE%@*}
    digest: ${BACKEND_IMAGE#*@}
  - name: perf-web
    newName: ${WEB_IMAGE%@*}
    digest: ${WEB_IMAGE#*@}
patches:
  - target: {kind: Route, name: perf-web}
    patch: |-
      - op: add
        path: /spec/host
        value: ${WEB_HOST}
  - target: {kind: Route, name: perf-voice-brain}
    patch: |-
      - op: add
        path: /spec/host
        value: ${BRAIN_HOST}
  - target: {kind: ConfigMap, name: perf-config}
    patch: |-
      - op: replace
        path: /data/PERF_CORS_ORIGINS
        value: '["https://${WEB_HOST}"]'
      - op: replace
        path: /data/PERF_VOICE_PROVIDER
        value: ${VOICE_PROVIDER}
      - op: replace
        path: /data/PERF_AI_PROVIDER
        value: ${AI_PROVIDER}
EOF
oc apply -k "$OUT"
for deployment in perf-api perf-worker perf-voice-brain perf-web; do
  oc rollout status "deployment/$deployment" --timeout=10m
done

say "Smoke check"
# Inside the pods, so the runner needs no route to the app: the API reaches
# its database, and the web app reaches the API.
oc exec deployment/perf-api -- python -c \
  "import urllib.request; urllib.request.urlopen('http://localhost:8000/api/v1/health/ready', timeout=10)"
oc exec deployment/perf-web -- node -e "
fetch('http://localhost:3000/status')
  .then((r) => r.text())
  .then((page) => {
    const bad = ['unreachable', 'degraded', '>error<'].filter((w) => page.includes(w));
    if (bad.length) { console.error('status page shows: ' + bad.join(', ')); process.exit(1); }
    console.log('status page: backend and database ok');
  })
  .catch((e) => { console.error(e.message); process.exit(1); });
"

say "Deployed $TAG: https://$WEB_HOST (voice brain: https://$BRAIN_HOST)"
