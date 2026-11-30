#!/usr/bin/env bash
# purpose: Verify local Vani Docker Compose health, provider flags, CORS, clinic login, and SessionRoom WS upgrade.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
API_BASE="${API_BASE:-http://127.0.0.1:8787}"
PATIENT_URL="${PATIENT_URL:-http://127.0.0.1:3000}"
DOCTOR_URL="${DOCTOR_URL:-http://127.0.0.1:3001}"

echo "[1/5] Checking Patient (:3000) and Doctor (:3001) HTTP 200..."
curl -fsS -o /dev/null "${PATIENT_URL}/"
curl -fsS -o /dev/null "${DOCTOR_URL}/"
echo "  OK: frontends serving HTTP 200 on 127.0.0.1:3000 and 127.0.0.1:3001"

echo "[2/5] Checking API /v1/health and provider flags..."
HEALTH_JSON="$(curl -fsS "${API_BASE}/v1/health")"
node -e '
const data = JSON.parse(process.argv[1]);
const checks = [
  ["ok", data.ok === true, data.ok],
  ["sttProvider", data.sttProvider === "meta-muse", data.sttProvider],
  ["refineProvider", data.refineProvider === "gemini", data.refineProvider],
  ["translateProvider", data.translateProvider === "google", data.translateProvider],
  ["ttsEnabled", data.ttsEnabled === true, data.ttsEnabled],
];
const failed = checks.filter(([, ok]) => !ok);
if (failed.length > 0) {
  for (const [k, , actual] of failed) {
    console.error(`  FAIL: health.${k} = ${JSON.stringify(actual)}`);
  }
  process.exit(1);
}
console.log(`  OK: health flags verified (stt=${data.sttProvider}, refine=${data.refineProvider}, translate=${data.translateProvider}, ttsEnabled=${data.ttsEnabled})`);
' "${HEALTH_JSON}"

echo "[3/5] Checking CORS preflight for localhost:3000 and localhost:3001..."
for origin in "http://localhost:3000" "http://localhost:3001"; do
  CORS_HEADERS="$(curl -fsS -D - -o /dev/null -X OPTIONS "${API_BASE}/v1/health" \
    -H "Origin: ${origin}" \
    -H "Access-Control-Request-Method: POST")"
  echo "${CORS_HEADERS}" | grep -qi "^access-control-allow-origin: ${origin}" || {
    echo "  FAIL: Missing Access-Control-Allow-Origin for ${origin}" >&2
    exit 1
  }
done
echo "  OK: CORS preflight passed for localhost:3000 and localhost:3001"

echo "[4/5] Checking seeded clinic login and [5/5] SessionRoom WS upgrade..."
node -e '
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const crypto = require("node:crypto");

const rootDir = process.argv[1];
const apiBase = process.argv[2];

function readDotEnvKey(key) {
  const envPath = path.join(rootDir, ".env");
  if (!fs.existsSync(envPath)) return "";
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq).trim() === key) {
      return trimmed.slice(eq + 1).split(" #")[0].trim().replace(/^["'\'']|["'\'']$/g, "");
    }
  }
  return "";
}

async function run() {
  const passcode = process.env.CLINIC_DEV_PASSCODE || readDotEnvKey("CLINIC_DEV_PASSCODE") || "vani-demo-2026";
  const loginRes = await fetch(`${apiBase}/v1/clinics/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clinicId: "clinic_demo_pune", passcode }),
  });
  if (!loginRes.ok) {
    throw new Error(`Clinic login failed with HTTP ${loginRes.status}`);
  }
  const loginData = await loginRes.json();
  if (!loginData.token) {
    throw new Error("Clinic login response missing token");
  }
  console.log("  OK: clinic_demo_pune login succeeded");

  const sessRes = await fetch(`${apiBase}/v1/sessions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${loginData.token}`,
    },
    body: JSON.stringify({ patientLabel: "Docker Smoke Check", lang: "mr-IN" }),
  });
  if (!sessRes.ok) {
    throw new Error(`Session create failed with HTTP ${sessRes.status}`);
  }
  const sessData = await sessRes.json();
  const sessionId = sessData.sessionId;

  const url = new URL(apiBase);
  const wsKey = crypto.randomBytes(16).toString("base64");
  const statusLine = await new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: url.hostname, port: Number(url.port || 80) }, () => {
      const req = [
        `GET /v1/sessions/${encodeURIComponent(sessionId)}/ws?token=${encodeURIComponent(loginData.token)} HTTP/1.1`,
        `Host: ${url.host}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Key: ${wsKey}`,
        "Sec-WebSocket-Version: 13",
        "",
        "",
      ].join("\r\n");
      socket.write(req);
    });
    socket.setTimeout(5000);
    socket.once("data", (chunk) => {
      const head = chunk.toString("utf8").split("\r\n")[0] || "";
      socket.destroy();
      resolve(head);
    });
    socket.once("timeout", () => {
      socket.destroy();
      reject(new Error("WebSocket upgrade timed out"));
    });
    socket.once("error", reject);
  });

  if (!statusLine.includes("101")) {
    throw new Error(`Expected 101 Switching Protocols, got: ${statusLine}`);
  }
  console.log("  OK: SessionRoom WebSocket upgrade returned 101 Switching Protocols");

  await fetch(`${apiBase}/v1/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${loginData.token}` },
  });
}

run().catch((err) => {
  console.error("  FAIL:", err.message);
  process.exit(1);
});
' "${ROOT_DIR}" "${API_BASE}"

echo "Docker smoke verification passed."
