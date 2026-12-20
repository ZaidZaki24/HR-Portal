#!/usr/bin/env bash
# Builds (or rebuilds) the runner's image in the current OpenShift project with
# a current GitHub Actions runner, then restarts the runner if it is running.
#
#   bash deploy/openshift/runner/build-image.sh            # the newest runner
#   bash deploy/openshift/runner/build-image.sh 2.338.2    # a named version
#
# It runs on your machine because the cluster cannot download the runner:
# GitHub's release storage (release-assets.githubusercontent.com) is blocked
# from it. The script downloads the runner here, checks its SHA-256 against the
# one GitHub publishes, and uploads it with the build. Needs: oc (signed in to
# the project), curl, internet.
#
# Run it again at least once a month. GitHub stops sending jobs to a runner more
# than 30 days behind its newest release, and this runner cannot update itself
# (the same blocked download), so it does not try (--disableupdate). The runner
# keeps its login across a rebuild. Watch https://github.com/actions/runner
# (Watch -> Custom -> Releases) to know when.
set -euo pipefail

native_dir() { (cd "$1" && { pwd -W 2>/dev/null || pwd; }); }
HERE="$(native_dir "$(dirname "${BASH_SOURCE[0]}")")"
export MSYS_NO_PATHCONV=1

# Windows' curl cannot check certificate revocation behind Jazz's network; the
# checksum below protects the download.
curl_opts=(-fsSL)
[[ "${OS:-}" == "Windows_NT" ]] && curl_opts+=(--ssl-no-revoke)

requested="${1:-}"
if [[ -n "$requested" ]]; then api="tags/v${requested#v}"; else api="latest"; fi
release="$(curl "${curl_opts[@]}" "https://api.github.com/repos/actions/runner/releases/$api")"
version="$(sed -nE 's/^[[:space:]]*"tag_name": *"v?([0-9.]+)".*/\1/p' <<<"$release" | head -1)"
file="actions-runner-linux-x64-$version.tar.gz"
sha="$(awk -v n="$file" '
  $0 ~ "\"name\": *\"" n "\"" { found = 1 }
  found && /"digest"/ { gsub(/.*sha256:|".*/, ""); print; exit }' <<<"$release")"
if [[ -z "$version" || -z "$sha" ]]; then
  echo "Could not read the version or its checksum from GitHub's release (rate limit?)." >&2
  exit 1
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

echo "Project: $(oc project -q)"
echo "Downloading runner $version..."
# From inside the folder, so a Windows curl never sees a /tmp path.
(cd "$work" && curl "${curl_opts[@]}" -o actions-runner.tar.gz \
  "https://github.com/actions/runner/releases/download/v$version/$file")
got="$(sha256sum "$work/actions-runner.tar.gz" | cut -d' ' -f1)"
if [[ "$got" != "$sha" ]]; then
  echo "Checksum mismatch: downloaded $got, GitHub says $sha. Nothing was built." >&2
  exit 1
fi
echo "Checksum ok ($sha)."

cp "$HERE/image/Containerfile" "$HERE/image/entrypoint.sh" "$work/"
echo "$version" > "$work/runner-version"

oc apply -f "$HERE/image.yaml"
oc start-build perf-actions-runner --from-dir="$(native_dir "$work")" --follow --wait

if oc get deployment/perf-github-runner >/dev/null 2>&1; then
  replicas="$(oc get deployment/perf-github-runner -o jsonpath='{.spec.replicas}')"
  if [[ "$replicas" != "0" ]]; then
    oc rollout restart deployment/perf-github-runner
    oc rollout status deployment/perf-github-runner --timeout=5m
  else
    echo "The runner is stopped (0 replicas); it will use this image when it starts."
  fi
fi
echo "Runner image $version is ready (perf-actions-runner:latest)."
