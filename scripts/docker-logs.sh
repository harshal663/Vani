#!/usr/bin/env bash
# purpose: Stream logs from Vani Docker Compose services.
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

exec "${DOCKER_BIN}" compose logs -f --tail=100 "$@"
