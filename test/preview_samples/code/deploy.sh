#!/usr/bin/env bash
# Deploy script - Bash sample
set -euo pipefail

ENV="${1:-staging}"
BUILD_DIR="./dist"

log() { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*"; }

if [[ ! -d "$BUILD_DIR" ]]; then
  log "Build directory missing, building..."
  npm ci && npm run build
fi

for file in "$BUILD_DIR"/*.js; do
  log "Uploading $(basename "$file") to $ENV"
done

log "Done."
