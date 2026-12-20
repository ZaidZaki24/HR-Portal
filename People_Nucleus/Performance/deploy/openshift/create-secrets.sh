#!/usr/bin/env bash
# Creates this system's two secrets in the current OpenShift project, with
# fresh random values (A-213, A-215):
#
#   perf-db   the database's three passwords
#   perf-app  the encryption key for check-in transcripts, the two voice
#             secrets, and (when given) the Anthropic and ElevenLabs keys
#
# Safe to run again: a secret that exists is never replaced, so running it
# twice cannot lock the application out of its database. The generated
# values go to the cluster on standard input and are not printed. Keys you
# export are sent in one `oc patch` argument (base64), so run this on your
# own machine.
#
# To add or change the voice keys later, export them and run the script
# again; only those keys are written into perf-app:
#
#   ANTHROPIC_API_KEY=... ELEVENLABS_API_KEY=... ELEVENLABS_AGENT_ID=... \
#     bash deploy/openshift/create-secrets.sh
#
# Then restart what reads them: oc rollout restart deployment/perf-api \
#   deployment/perf-worker deployment/perf-voice-brain
set -euo pipefail

command -v openssl >/dev/null || { echo "openssl is needed to make random values." >&2; exit 1; }

b64() { printf '%s' "$1" | base64 | tr -d '\n'; }
hex() { openssl rand -hex "$1"; }
exists() { oc get secret "$1" >/dev/null 2>&1; }

echo "Project: $(oc project -q)"

if exists perf-db; then
  echo "perf-db exists; left as it is."
else
  # Letters and digits only: these go into connection URLs.
  oc create -f - >/dev/null <<EOF
apiVersion: v1
kind: Secret
metadata:
  name: perf-db
  labels:
    app.kubernetes.io/part-of: perf
type: Opaque
data:
  admin-password: $(b64 "$(hex 24)")
  owner-password: $(b64 "$(hex 24)")
  app-password: $(b64 "$(hex 24)")
EOF
  echo "perf-db created."
fi

# The voice keys, when exported: written as base64 so no value needs quoting.
keys=""
add_key() {
  local name="$1" value="$2"
  [[ -n "$value" ]] || return 0
  keys="${keys:+$keys,}\"$name\":\"$(b64 "$value")\""
}
add_key PERF_ANTHROPIC_API_KEY "${ANTHROPIC_API_KEY:-}"
add_key PERF_ELEVENLABS_API_KEY "${ELEVENLABS_API_KEY:-}"
add_key PERF_ELEVENLABS_AGENT_ID "${ELEVENLABS_AGENT_ID:-}"

if exists perf-app; then
  echo "perf-app exists; left as it is."
else
  # Fresh values, never the published development ones: the backend refuses
  # to start with those outside a developer's machine.
  oc create -f - >/dev/null <<EOF
apiVersion: v1
kind: Secret
metadata:
  name: perf-app
  labels:
    app.kubernetes.io/part-of: perf
type: Opaque
data:
  PERF_TRANSCRIPT_MASTER_KEY: $(b64 "$(openssl rand -base64 32)")
  PERF_TRANSCRIPT_KEY_ID: $(b64 "test-1")
  PERF_VOICE_SESSION_SECRET: $(b64 "$(hex 32)")
  PERF_VOICE_LLM_SECRET: $(b64 "$(hex 32)")
EOF
  echo "perf-app created."
fi

if [[ -n "$keys" ]]; then
  oc patch secret perf-app --type=merge -p "{\"data\":{$keys}}" >/dev/null
  echo "Voice keys written into perf-app."
else
  echo "No voice keys given: Alex answers by written rules until they are added (see above)."
fi
