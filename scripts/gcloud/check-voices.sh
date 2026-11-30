#!/usr/bin/env bash
# purpose: Query Google Cloud Text-to-Speech Chirp 3 HD voices using GOOGLE_TTS_API_KEY from .env without printing secrets.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env"

if [[ -z "${GOOGLE_TTS_API_KEY:-}" && -f "${ENV_FILE}" ]]; then
  GOOGLE_TTS_API_KEY="$(node -e '
const fs = require("node:fs");
const raw = fs.readFileSync(process.argv[1], "utf8");
const line = raw.split(/\r?\n/).find((l) => l.startsWith("GOOGLE_TTS_API_KEY="));
const val = line ? line.slice("GOOGLE_TTS_API_KEY=".length).trim().replace(/^["'\'']|["'\'']$/g, "") : "";
process.stdout.write(val);
' "${ENV_FILE}")"
fi

if [[ -z "${GOOGLE_TTS_API_KEY:-}" ]]; then
  echo "Error: GOOGLE_TTS_API_KEY is not set in environment or .env" >&2
  exit 1
fi

LANGS=("$@")
if [[ ${#LANGS[@]} -eq 0 ]]; then
  LANGS=("mr-IN" "hi-IN" "en-IN")
fi

for lang in "${LANGS[@]}"; do
  echo "=== ${lang} (Chirp3-HD) ==="
  curl -sS --fail-with-body \
    -H "X-Goog-Api-Key: ${GOOGLE_TTS_API_KEY}" \
    "https://texttospeech.googleapis.com/v1/voices?languageCode=${lang}" \
  | node -e '
const fs = require("node:fs");
const data = JSON.parse(fs.readFileSync(0, "utf8"));
const voices = (data.voices || []).filter((v) => v.name && v.name.includes("Chirp3-HD"));
console.log(`Found ${voices.length} Chirp3-HD voices (out of ${(data.voices || []).length} total):`);
for (const v of voices) {
  console.log(`  ${v.name} (${v.ssmlGender}, ${v.naturalSampleRateHertz} Hz)`);
}
'
done
