#!/usr/bin/env bash
# purpose: Prompt securely for Vani API keys with hidden input and write git-ignored .env (chmod 600).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env"
EXAMPLE_FILE="${ROOT_DIR}/.env.example"

if [[ ! -f "${ENV_FILE}" && -f "${EXAMPLE_FILE}" ]]; then
  cp "${EXAMPLE_FILE}" "${ENV_FILE}"
fi

touch "${ENV_FILE}"
chmod 600 "${ENV_FILE}"

upsert_env() {
  local key="$1"
  local val="$2"
  node -e '
const fs = require("node:fs");
const [filePath, key, val] = process.argv.slice(1);
const lines = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8").split(/\r?\n/) : [];
let updated = false;
const next = lines.map((line) => {
  if (line.startsWith(key + "=")) {
    updated = true;
    return `${key}=${val}`;
  }
  return line;
});
if (!updated) next.push(`${key}=${val}`);
fs.writeFileSync(filePath, next.join("\n").replace(/\n+$/, "\n"), { mode: 0o600 });
' "${ENV_FILE}" "${key}" "${val}"
}

prompt_secret() {
  local key="$1"
  local label="$2"
  local val=""
  read -r -s -p "Enter ${label} (${key}, leave blank to keep existing): " val
  echo ""
  if [[ -n "${val}" ]]; then
    upsert_env "${key}" "${val}"
    echo "${key}: updated (${#val} chars)"
  else
    echo "${key}: unchanged"
  fi
}

prompt_secret "META_API_KEY" "Meta Muse API key"
prompt_secret "GEMINI_API_KEY" "Gemini API key"
prompt_secret "GOOGLE_TTS_API_KEY" "Google Cloud TTS API key"
prompt_secret "GOOGLE_TRANSLATE_API_KEY" "Google Cloud Translation API key"
prompt_secret "CLINIC_DEV_PASSCODE" "Clinic dev passcode"

chmod 600 "${ENV_FILE}"
echo "Saved to .env (permissions 600). Run 'pnpm tsx scripts/env-check.ts' to verify."
