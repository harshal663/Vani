#!/usr/bin/env bash
# purpose: Write runtime .dev.vars from container env, run idempotent D1 migrations, and start wrangler dev with SessionRoom DO.
set -euo pipefail

APP_DIR="/app"
PERSIST_DIR="${WRANGLER_PERSIST_DIR:-/data/wrangler}"
DEV_VARS_FILE="${APP_DIR}/.dev.vars"
export PATH="${APP_DIR}/backend/workers/api/node_modules/.bin:${APP_DIR}/node_modules/.bin:${PATH}"

cd "${APP_DIR}"
mkdir -p "${PERSIST_DIR}" "${HOME}/.config"

# Write container runtime .dev.vars without logging or baking secrets into image layers.
node -e '
const fs = require("node:fs");
const path = process.argv[1];
const keys = [
  "ENVIRONMENT",
  "ALLOWED_ORIGINS",
  "STT_PROVIDER",
  "STT_LANGUAGES",
  "REFINE_PROVIDER",
  "REFINE_SKIP_MAX_GRAPHEMES",
  "DEBUG_TRACE",
  "GEMINI_MODEL",
  "TRANSLATE_PROVIDER",
  "TTS_ENABLED",
  "TTS_VOICE_MR",
  "TTS_VOICE_HI",
  "TTS_VOICE_EN",
  "GOOGLE_CLOUD_PROJECT",
  "DICTIONARY_VERSION",
  "TEMPLATE_VERSION",
  "SESSION_TTL_HOURS",
  "INTAKE_CONFIRM_TIMEOUT_S",
  "MAX_STT_SECONDS_PER_SESSION",
  "MAX_AUDIO_SECONDS",
  "MAX_AUDIO_SECONDS_INTAKE",
  "MAX_AUDIO_SECONDS_TEACHBACK",
  "META_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_TTS_API_KEY",
  "GOOGLE_TRANSLATE_API_KEY",
  "SESSION_SECRET",
  "CLINIC_PASSCODE_SALT",
  "CLINIC_DEV_PASSCODE",
  "CLINIC_DEMO_PASSCODE"
];
const lines = [];
for (const key of keys) {
  let val = process.env[key];
  if (key === "CLINIC_DEMO_PASSCODE" && (!val || val.trim() === "")) {
    val = process.env.CLINIC_DEV_PASSCODE;
  }
  if (typeof val === "string" && val.length > 0) {
    const sanitized = val.replace(/[\r\n]/g, "");
    const escaped = sanitized.replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
    lines.push(`${key}="${escaped}"`);
  }
}
fs.writeFileSync(path, lines.join("\n") + (lines.length ? "\n" : ""), { mode: 0o600 });
' "${DEV_VARS_FILE}"
chmod 600 "${DEV_VARS_FILE}"

echo "[api] Applying local D1 migrations (idempotent) to ${PERSIST_DIR}..."
CI=true WRANGLER_SEND_METRICS=false wrangler d1 migrations apply vani-db \
  --local \
  --persist-to "${PERSIST_DIR}" \
  --config "${APP_DIR}/wrangler.toml"

echo "[api] Starting wrangler dev (API + SessionRoom DO) on 0.0.0.0:8787..."
exec env WRANGLER_SEND_METRICS=false wrangler dev \
  --config "${APP_DIR}/wrangler.toml" \
  --ip 0.0.0.0 \
  --port 8787 \
  --persist-to "${PERSIST_DIR}" \
  --show-interactive-dev-session=false
