#!/usr/bin/env bash
# purpose: Stop Vani Docker Compose containers while preserving the persisted Wrangler volume.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

if command -v docker >/dev/null 2>&1; then
  DOCKER_BIN="docker"
elif [[ -x "/Applications/Docker.app/Contents/Resources/bin/docker" ]]; then
  export PATH="/Applications/Docker.app/Contents/Resources/bin:${PATH}"
  DOCKER_BIN="docker"
else
  echo "Error: docker CLI not found." >&2
  exit 1
fi

"${DOCKER_BIN}" compose down
echo "Stopped Vani containers (persisted data volume vani_wrangler_data preserved)."
