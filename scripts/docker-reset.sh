#!/usr/bin/env bash
# purpose: Stop Vani Docker Compose containers and delete persisted D1/KV/R2/DO volume after explicit confirmation.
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

echo "WARNING: This will stop Vani and permanently delete the persisted volume 'vani_wrangler_data' (D1, KV, R2, DO state)."
read -r -p "Type 'RESET' to confirm: " confirm
if [[ "${confirm}" != "RESET" ]]; then
  echo "Aborted. No containers or volumes were removed."
  exit 1
fi

"${DOCKER_BIN}" compose down -v --remove-orphans
"${DOCKER_BIN}" volume rm -f vani_wrangler_data >/dev/null 2>&1 || true
echo "Reset complete: containers stopped and vani_wrangler_data removed."
