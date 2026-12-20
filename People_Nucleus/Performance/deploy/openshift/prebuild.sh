#!/usr/bin/env bash
# Builds both images on a machine with internet and Docker, and packs each
# into a folder that OpenShift turns into the image without downloading any
# package (this cluster's builds cannot reach PyPI or npm):
#
#   deploy/openshift/prebuild.sh <output folder>
#   PREBUILT_DIR=<output folder> deploy/openshift/deploy.sh <git sha>
#
# Each folder holds a Containerfile (from prebuilt/) and one tar: the backend's
# whole /opt/app-root, the web app's /opt/app-root/src. Run it from a clean
# checkout of the commit you deploy; deploy.sh checks that checkout.
set -euo pipefail

OUT="${1:?usage: prebuild.sh <output folder>}"
# Native paths where the shell has them (Git Bash on Windows hands these to docker.exe).
native_dir() { (cd "$1" && { pwd -W 2>/dev/null || pwd; }); }
HERE="$(native_dir "$(dirname "${BASH_SOURCE[0]}")")"
ROOT="$(native_dir "$HERE/../..")"

pack() {
  local name="$1" dir="$2" from="$3" tar="$4" image cid
  image="perf-$name:prebuild"
  echo "== $name: building with $dir/Containerfile"
  docker build -f "$ROOT/$dir/Containerfile" -t "$image" "$ROOT/$dir"
  mkdir -p "$OUT/$name"
  cid="$(docker create "$image")"
  docker cp "$cid:$from" - >"$OUT/$name/$tar"
  docker rm "$cid" >/dev/null
  cp "$HERE/prebuilt/$name.Containerfile" "$OUT/$name/Containerfile"
  echo "$name: $(du -h "$OUT/$name/$tar" | cut -f1) in $OUT/$name"
}

rm -rf "$OUT"
pack backend backend /opt/app-root app-root.tar
pack web web /opt/app-root/src src.tar
