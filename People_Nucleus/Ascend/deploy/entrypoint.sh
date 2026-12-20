#!/bin/sh
# Starts Ascend. On a fresh volume, lays down the catalogue (competencies,
# roles, question bank, Tempo titles) that ships in the image; files already
# on the volume are never overwritten, so admin edits survive a redeploy.
set -e

mkdir -p /app/storage/data /app/storage/scorm-packages

for f in $(cd /app/data-seed && find . -type f); do
  if [ ! -e "/app/data/$f" ]; then
    mkdir -p "/app/data/$(dirname "$f")"
    cp "/app/data-seed/$f" "/app/data/$f"
  fi
done

# The standalone server reads PORT and HOSTNAME from the environment.
exec node server.js
