#!/usr/bin/env bash
# purpose: Build and start Vani Docker Compose stack (API + SessionRoom, Patient :3000, Doctor :3001).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

if command -v docker >/dev/null 2>&1; then
  DOCKER_BIN="docker"
elif [[ -x "/Applications/Docker.app/Contents/Resources/bin/docker" ]]; then
  export PATH="/Applications/Docker.app/Contents/Resources/bin:${PATH}"
  DOCKER_BIN="docker"
else
  echo "Error: docker CLI not found in PATH or /Applications/Docker.app/Contents/Resources/bin/docker." >&2
  exit 1
fi

if [[ ! -f "${ROOT_DIR}/.env" ]]; then
  echo "Warning: .env not found at ${ROOT_DIR}/.env. Copy .env.example -> .env and run scripts/set-keys.sh first." >&2
fi

echo "Starting Vani stack via ${DOCKER_BIN} compose..."
"${DOCKER_BIN}" compose up -d --build --wait
"${DOCKER_BIN}" compose ps

echo "Vani is running:"
echo "  Patient PWA:    http://localhost:3000"
echo "  Doctor Console: http://localhost:3001"
echo "  API Worker:     http://127.0.0.1:8787/v1/health"
