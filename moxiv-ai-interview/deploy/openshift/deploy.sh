#!/usr/bin/env bash
# Build and deploy AI Interview to OpenShift, from this checkout.
#
#   oc login … && oc project people-org
#   ANTHROPIC_API_KEY=… ./deploy/openshift/deploy.sh
#   (or LLM_PROVIDER=groq GROQ_API_KEY=… to run on Groq instead)
#
# Re-run it any time to ship changes: it rebuilds the images and OpenShift
# rolls the pods. Data (database, CVs, recordings) lives on a volume and is
# left alone, and the signing key is reused so existing sessions and invite
# links keep working.
set -euo pipefail

cd "$(dirname "$0")/../.."

NAMESPACE="${NAMESPACE:-$(oc project -q)}"
STORAGE_SIZE="${STORAGE_SIZE:-10Gi}"
COMPANY_NAME="${COMPANY_NAME:-Jazz}"
PUBLIC_REGISTRATION="${PUBLIC_REGISTRATION:-true}"
LLM_PROVIDER="${LLM_PROVIDER:-anthropic}"

if [[ -z "${HOST:-}" ]]; then
  DOMAIN="$(oc get ingresses.config/cluster -o jsonpath='{.spec.domain}' 2>/dev/null || true)"
  # Reading the cluster config needs privileges a project user often lacks.
  # Any existing route in the project carries the same domain, so borrow it.
  if [[ -z "${DOMAIN}" ]]; then
    DOMAIN="$(oc get route -o jsonpath='{range .items[*]}{.spec.host}{"\n"}{end}' 2>/dev/null \
      | grep -m1 "^[^.]*\.apps\." | cut -d. -f2- || true)"
  fi
  if [[ -z "${DOMAIN}" ]]; then
    echo "Can't read the cluster's app domain — set HOST yourself, e.g." >&2
    echo "  HOST=ai-interview.apps.ocpv2.jazz.com.pk $0" >&2
    exit 1
  fi
  HOST="ai-interview-${NAMESPACE}.${DOMAIN}"
fi

if [[ "${LLM_PROVIDER}" == "anthropic" && -z "${ANTHROPIC_API_KEY:-}" ]]; then
  echo "ANTHROPIC_API_KEY is not set — get one at https://console.anthropic.com" >&2
  exit 1
fi
if [[ "${LLM_PROVIDER}" == "groq" && -z "${GROQ_API_KEY:-}" ]]; then
  echo "GROQ_API_KEY is not set — get one at https://console.groq.com/keys" >&2
  exit 1
fi

# Keep the existing signing key on a redeploy: changing it would sign everyone
# out and break invite and media links already sent.
if [[ -z "${JWT_SECRET_KEY:-}" ]]; then
  JWT_SECRET_KEY="$(oc get secret ai-interview -o jsonpath='{.data.JWT_SECRET_KEY}' 2>/dev/null | base64 -d 2>/dev/null || true)"
  [[ -n "${JWT_SECRET_KEY}" ]] || JWT_SECRET_KEY="$(openssl rand -hex 32)"
fi

# The volume has to arrive as a filesystem the pod can write to. Only a storage
# class that formats one (it declares an fsType) gets handed over with the pod's
# group; a raw one stays owned by root and the app dies on startup. Prefer such
# a class over the cluster default, which may well not be one.
if [[ -z "${STORAGE_CLASS:-}" ]]; then
  STORAGE_CLASS="$(oc get sc -o jsonpath='{range .items[?(@.parameters.fsType)]}{.metadata.name}{"\n"}{end}' 2>/dev/null | head -1)"
fi

# A fresh volume is owned by root, and OpenShift runs the pod as an arbitrary
# user, so the app can only write to it if the volume is handed over as a group
# the pod belongs to. The project names the range it allows.
if [[ -z "${FSGROUP:-}" ]]; then
  FSGROUP="$(oc get project "${NAMESPACE}" \
    -o jsonpath='{.metadata.annotations.openshift\.io/sa\.scc\.supplemental-groups}' 2>/dev/null \
    | cut -d/ -f1)"
  [[ -n "${FSGROUP}" ]] || FSGROUP=0
fi

echo "→ project ${NAMESPACE}, host ${HOST}"

# ── dependencies, fetched here rather than in the cluster ─────────────────
# Build nodes on a corporate cluster usually can't reach PyPI or the npm
# registry, so the packages travel with the build context and the Dockerfiles
# install them offline. Your machine needs internet for this part.
#
# Set SKIP_VENDOR=1 to reuse what's already there and skip the download.
if [[ "${SKIP_VENDOR:-0}" != "1" ]]; then
  echo "→ collecting Python packages (linux x86-64)"
  rm -rf backend/wheels
  PIP="python3 -m pip"
  [[ -x backend/.venv/bin/pip ]] && PIP="backend/.venv/bin/pip"
  ${PIP} download -r backend/requirements.txt -d backend/wheels -q \
    --only-binary=:all: --platform manylinux2014_x86_64 \
    --python-version 3.12 --implementation cp --abi cp312

  # Installed inside a linux/amd64 container, not on this machine: several
  # packages ship a native binary that a postinstall script picks by reading the
  # platform it is running on, so npm's --os/--cpu flags aren't enough — on a Mac
  # you get macOS binaries that the cluster can't run. Needs Docker running.
  #
  # The staging directory lives under $HOME because Docker Desktop only shares
  # certain paths with containers, and /tmp isn't one of them.
  echo "→ collecting npm packages (linux x86-64) — this takes a few minutes"
  command -v docker >/dev/null || { echo "Docker is needed to build the npm packages for Linux" >&2; exit 1; }
  docker info >/dev/null 2>&1 || { echo "Docker isn't running — start it and try again" >&2; exit 1; }
  rm -rf frontend/vendor
  NM_DIR="${HOME}/.cache/ai-interview-node-modules"
  rm -rf "${NM_DIR}" && mkdir -p "${NM_DIR}"
  cp frontend/package.json frontend/package-lock.json "${NM_DIR}/"
  docker run --rm --platform linux/amd64 -v "${NM_DIR}:/w" -w /w --user 0 \
    registry.access.redhat.com/ubi9/nodejs-22:1 npm ci --no-audit --no-fund
  mkdir -p frontend/vendor
  mv "${NM_DIR}/node_modules" frontend/vendor/node_modules
  rm -rf "${NM_DIR}"
fi

[[ -d backend/wheels && -d frontend/vendor/node_modules ]] || {
  echo "Dependencies are missing — run without SKIP_VENDOR=1 to fetch them." >&2
  exit 1
}

# ── images: binary builds straight from this directory ────────────────────
for name in api web; do
  oc get bc "ai-interview-${name}" >/dev/null 2>&1 || \
    oc new-build --name "ai-interview-${name}" --binary --strategy=docker >/dev/null
  # Build from the offline Dockerfile, which expects the vendored packages.
  oc patch bc "ai-interview-${name}" --type=merge \
    -p '{"spec":{"strategy":{"dockerStrategy":{"dockerfilePath":"Dockerfile.offline"}}}}' >/dev/null
done

echo "→ building the API image"
oc start-build ai-interview-api --from-dir=backend --follow --wait

# The web bundle needs to know where the API is when it is COMPILED. "/" means
# "the same host as the page", which is how the route serves it. It goes on the
# build config rather than `oc start-build --build-arg`, which is quietly
# ignored and leaves the bundle calling localhost.
oc patch bc ai-interview-web --type=merge -p \
  '{"spec":{"strategy":{"dockerStrategy":{"buildArgs":[{"name":"NEXT_PUBLIC_API_BASE","value":"/"}]}}}}' >/dev/null

echo "→ building the web image (uploading node_modules, be patient)"
oc start-build ai-interview-web --from-dir=frontend --follow --wait

# ── deploy ────────────────────────────────────────────────────────────────
echo "→ applying the template"
oc process -f deploy/openshift/template.yaml \
  -p HOST="${HOST}" \
  -p NAMESPACE="${NAMESPACE}" \
  -p LLM_PROVIDER="${LLM_PROVIDER}" \
  -p ANTHROPIC_API_KEY="${ANTHROPIC_API_KEY:-}" \
  -p GROQ_API_KEY="${GROQ_API_KEY:-}" \
  -p JWT_SECRET_KEY="${JWT_SECRET_KEY}" \
  -p COMPANY_NAME="${COMPANY_NAME}" \
  -p PUBLIC_REGISTRATION="${PUBLIC_REGISTRATION}" \
  -p STORAGE_SIZE="${STORAGE_SIZE}" \
  -p FSGROUP="${FSGROUP}" \
  -p STORAGE_CLASS="${STORAGE_CLASS}" \
  | sed '/storageClassName: ""/d' \
  | oc apply -f -

oc rollout status deployment/ai-interview-api --timeout=300s
oc rollout status deployment/ai-interview-web --timeout=300s

echo
echo "Candidate page: https://${HOST}"
