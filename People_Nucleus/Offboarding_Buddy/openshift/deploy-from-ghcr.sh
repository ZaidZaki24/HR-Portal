#!/usr/bin/env bash
# Puts a GitHub-built release live, or rolls it back. For when the cluster's own
# image registry can't take an upload (deploy-from-laptop.sh needs it).
#
# CI publishes ghcr.io/ai-hr-jazzworld/jazzmin-{api,web}:sha-<commit> for every push
# to main or a feat/** branch, after its smoke test passes. This points the cluster
# at them: the pods pull straight from GHCR (reference-policy source), the API
# applies database migrations first, then the site follows. Before switching, it
# records the images it replaces on the image streams themselves, so a rollback
# works from any laptop.
#
# Needs: `oc` logged in, and the image pull secret "ghcr-pull" (openshift/README.md).
#
#   bash Offboarding_Buddy/openshift/deploy-from-ghcr.sh sha-fafa711           # go live
#   bash Offboarding_Buddy/openshift/deploy-from-ghcr.sh rollback              # back to the images before it
#   DRY_RUN=1 bash Offboarding_Buddy/openshift/deploy-from-ghcr.sh sha-fafa711 # print, change nothing
#
# The monorepo's deploy workflow (.github/workflows/ob-deploy.yml) runs this with
#   PULL_SECRET=jazzmin-ghcr-pull REFERENCE_POLICY=local
# The pull secret then holds the job's own short-lived GitHub token and is
# deleted after the run. With reference policy "local", the cluster's registry
# pulls the image once and the pods pull from the cluster, so they never need
# the GitHub token after the run. A laptop run keeps the defaults: the long-lived
# "ghcr-pull" secret, and pods pulling straight from GHCR.
set -euo pipefail

OC="${OC:-oc}"
PROJECT="${PROJECT:-people-org}"
OWNER="${GHCR_OWNER:-ai-hr-jazzworld}"
PULL_SECRET="${PULL_SECRET:-ghcr-pull}"
REFERENCE_POLICY="${REFERENCE_POLICY:-source}"
WHAT="${1:?usage: $0 sha-<commit> | rollback}"
NOTE="jazzmin.jazz.com.pk/previous-image"

run() {
  echo "+ $*"
  [ -n "${DRY_RUN:-}" ] || "$@"
}
oc_() { "$OC" -n "$PROJECT" "$@"; }

"$OC" whoami >/dev/null || { echo "Log in first: oc login --server=... --token=..." >&2; exit 1; }

current() { oc_ get istag "jazzmin-$1:latest" -o jsonpath='{.image.dockerImageReference}'; }
digest()  { oc_ get istag "jazzmin-$1:latest" -o jsonpath='{.image.metadata.name}' 2>/dev/null || true; }
source_of() { oc_ get istag "jazzmin-$1:latest" -o jsonpath='{.tag.from.name}' 2>/dev/null || true; }

# Point jazzmin-<app>:latest at an image; the Deployment's trigger rolls it out.
point() {
  local app=$1 ref=$2
  case "$ref" in
    image-registry.openshift-image-registry.svc:5000/*@sha256:*)
      # an image this cluster built: tag it from the image stream, nothing to import
      run oc_ tag "$PROJECT/jazzmin-$app@${ref##*@}" "jazzmin-$app:latest" ;;
    *)
      run oc_ tag "$ref" "jazzmin-$app:latest" --source=docker --reference-policy="$REFERENCE_POLICY" ;;
  esac
}

# Waits until jazzmin-<app>:latest holds the new image (its reference names
# $want, or its digest moved off $before), then for the rollout. Pointing at the
# image that is already live (a re-run) changes nothing and is not an error.
wait_for() {
  local app=$1 want=$2 before=${3:-}
  [ -n "${DRY_RUN:-}" ] && return 0
  changed() {
    case "$(current "$app")" in *"$want"*) return 0 ;; esac
    [ -n "$before" ] && [ "$(digest "$app")" != "$before" ]
  }
  for _ in $(seq 1 60); do
    changed && break
    sleep 2
  done
  if ! changed; then
    case "$(source_of "$app")" in
      *"$want"*) echo "jazzmin-$app:latest already holds $want; nothing to roll out" ;;
      *) echo "jazzmin-$app:latest didn't change; see: oc describe is jazzmin-$app" >&2; exit 1 ;;
    esac
  fi
  # The image trigger updates the Deployment a moment later; until it has, a
  # rollout status would report the old rollout as done.
  local now
  now=$(digest "$app")
  for _ in $(seq 1 30); do
    case "$(oc_ get deploy "jazzmin-$app" -o jsonpath='{.spec.template.spec.containers[*].image}')" in *"$now"*) break ;; esac
    sleep 2
  done
  oc_ rollout status "deploy/jazzmin-$app" --timeout=300s
}

health() {
  [ -n "${DRY_RUN:-}" ] && return 0
  local host
  host=$(oc_ get route jazzmin -o jsonpath='{.spec.host}')
  curl -sfk "https://$host/api/health" >/dev/null && echo "==> https://$host is up" || { echo "health check failed: https://$host/api/health" >&2; exit 1; }
}

if [ "$WHAT" = rollback ]; then
  for app in api web; do
    prev=$(oc_ get is "jazzmin-$app" -o jsonpath="{.metadata.annotations.jazzmin\.jazz\.com\.pk/previous-image}")
    [ -n "$prev" ] || { echo "no recorded previous image for jazzmin-$app" >&2; exit 1; }
    echo "==> jazzmin-$app back to $prev"
    before=$(digest "$app")
    point "$app" "$prev"
    wait_for "$app" "${prev##*@}" "$before"
  done
  health
  exit 0
fi

case "$WHAT" in sha-*) ;; *) echo "expected sha-<commit>, got $WHAT" >&2; exit 2 ;; esac
oc_ get secret "$PULL_SECRET" >/dev/null 2>&1 || {
  echo "Create the image pull secret $PULL_SECRET first (openshift/README.md, 'From a GitHub-built image')." >&2
  [ -n "${DRY_RUN:-}" ] || exit 1
}
# Image imports find the pull secret in the project by themselves. Pods pulling
# straight from GHCR (reference policy "source") also need it on the default
# service account; safe to repeat.
if [ "$REFERENCE_POLICY" = source ]; then
  run oc_ secrets link default "$PULL_SECRET" --for=pull
fi

# API first: it migrates the database, and the new site needs the new API.
for app in api web; do
  prev=$(current "$app")
  before=$(digest "$app")
  echo "==> jazzmin-$app: $prev -> ghcr.io/$OWNER/jazzmin-$app:$WHAT"
  # Not when re-running the release that is already live: that would record it
  # as its own "previous" and lose the real rollback target.
  case "$(source_of "$app")" in
    "ghcr.io/$OWNER/jazzmin-$app:$WHAT") echo "    (already this release; keeping the recorded previous image)" ;;
    *) run oc_ annotate is "jazzmin-$app" "$NOTE=$prev" --overwrite ;;
  esac
  point "$app" "ghcr.io/$OWNER/jazzmin-$app:$WHAT"
  wait_for "$app" "ghcr.io/$OWNER/jazzmin-$app:$WHAT" "$before"
done
health
echo "==> to undo: bash Offboarding_Buddy/openshift/deploy-from-ghcr.sh rollback"
