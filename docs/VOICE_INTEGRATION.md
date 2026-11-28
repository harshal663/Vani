# VANI Live Voice Intelligence Integration Guide

Finalized speech provider architecture for VANI (Marathi-first healthcare communication & teach-back platform).  
All live metered APIs remain **disabled by default** (`ENABLE_LIVE_STT=false`, `ENABLE_LIVE_TTS=false`, `QUOTA_MUSE_MONTHLY_SECONDS=0`).

---

## 1. Finalized Model Configuration

| Role | Provider | Model / Voice | Language & Format |
| --- | --- | --- | --- |
| **Speech-to-Text (Patient intake, Improve, Teach-back)** | Meta Muse | `muse-voice-transcribe-1.0` | Marathi (`languageBias: ["Marathi"]`), Mono 16-bit PCM WAV (24 kHz preferred, 16 kHz supported, ≤ 55s) |
| **Text-to-Speech (Patient Listen, Approved Rx, Teach-back)** | Google Cloud Text-to-Speech | `mr-IN-Chirp3-HD-Kore` (Chirp 3 HD) | `mr-IN`, MP3 (`audio/mpeg`) |
| **Doctor Dictation** | Wispr Flow (desktop textarea) | Preserved `WisprFlowTextareaSource` | English / Hinglish → deterministic `@vani/parser` |
| **Clinical Brief Translation** | Google Cloud Translation | NMT (`mr` → `en`) | Preserved; degrades to `UNAVAILABLE` without inventing text |
| **Core Intelligence** | Deterministic TypeScript Engines | No runtime LLM / no custom training | `@vani/patient-intelligence`, `@vani/parser`, `@vani/teachback` |

---

## 2. Official API References & Request Schemas

### 2.1 Meta Muse STT (`workers/api/src/providers/muse-stt.ts`)
- **Endpoint**: `POST https://api.meta.ai/v1/asr/transcribe`
- **Authentication**: `Authorization: Bearer <MUSE_API_KEY>`, `Accept: application/json`
- **Request**: Native Cloudflare Workers `FormData` (never manually constructed boundaries):
  - `request` (`application/json` Blob):
    ```json
    {
      "model": "muse-voice-transcribe-1.0",
      "mode": "PUSH_TO_TALK",
      "audioEncoding": "WAV",
      "languageBias": ["Marathi"]
    }
    ```
  - `audio` (`audio/wav` Blob): server-validated mono 16-bit signed PCM WAV at 24 kHz or 16 kHz.
- **Confidence Scores**: Meta Muse does **not** return conventional transcription confidence scores. VANI explicitly sets `confidence: null` and `confidenceAvailable: false` (never fabricated). In teach-back, unrecognized low-information transcripts without confidence trigger `UNCERTAIN_RECOGNITION` rather than counting as a clinical misunderstanding.
- **Privacy**: Raw audio is validated and streamed in memory only (`STORE_RAW_AUDIO=false`) and never written to D1, R2, or logs. No patient identifiers or medical histories are transmitted as vocabulary hints.

### 2.2 Google Cloud TTS Chirp 3 HD (`workers/api/src/providers/tts.ts` + `google-auth.ts`)
Supports two authentication modes selected via `GOOGLE_AUTH_MODE`:
1. **`local_access_token` (Keyless Local Development — Default for `iam.disableServiceAccountKeyCreation`)**:
   - Uses a short-lived OAuth 2.0 access token obtained from authorized Google Cloud Application Default Credentials (`gcloud auth application-default login`) via `node scripts/refresh-google-local-token.mjs` (never prints or commits the token; writes silently to `.dev.vars` mode `0600`).
   - Enforces explicit local expiry checks (`GOOGLE_ACCESS_TOKEN_EXPIRES_AT`) and upstream `HTTP 401` expiry detection with refresh guidance.
   - **Strictly rejected when `ENVIRONMENT="production"`**.
2. **`service_account` (Preserved OAuth 2.0 Service Account JWT)**:
   - Signs RS256 JWT via Web Crypto (`RSASSA-PKCS1-v1_5` + `SHA-256`) and exchanges at `POST https://oauth2.googleapis.com/token` (`scope: https://www.googleapis.com/auth/cloud-platform`). Access tokens are cached in memory until 60s before expiry.
- **Endpoint**: `POST https://texttospeech.googleapis.com/v1/text:synthesize`
- **Headers**: `Authorization: Bearer <access_token>`, `x-goog-user-project: <GOOGLE_CLOUD_PROJECT_ID>` (required for ADC quota attribution)
- **Request Body**:
  ```json
  {
    "input": { "text": "Marathi source text" },
    "voice": { "languageCode": "mr-IN", "name": "mr-IN-Chirp3-HD-Kore" },
    "audioConfig": { "audioEncoding": "MP3" }
  }
  ```
- **Validation**: Base64 `audioContent` is decoded and validated for MPEG frame sync (`0xFF 0xE0`) or `ID3` header; empty or malformed payloads fail with `INVALID_PROVIDER_RESPONSE`.

### 2.3 Keyless Production Authentication (Administrator-Approved)
When the Google Cloud organization policy `iam.disableServiceAccountKeyCreation` is enforced in production, **never** use `GOOGLE_AUTH_MODE=local_access_token` (the Worker explicitly rejects it in production) and **never** weaken the organization policy to export static JSON keys.

Recommended administrator-approved keyless production architecture for Cloudflare Workers → Google Cloud Text-to-Speech:
1. **OIDC Workload Identity Federation (WIF)**:
   - Configure a Google Cloud **Workload Identity Pool & OIDC Provider** trusting an administrator-controlled OIDC issuer (e.g., Cloudflare Access / custom short-lived OIDC token issuer or an authorized Google Cloud Run token-broker proxy with attached service account).
   - Grant the federated identity `roles/iam.workloadIdentityUser` on a dedicated least-privilege service account (e.g., `vani-tts-prod@<PROJECT_ID>.iam.gserviceaccount.com`) with **only** the required Text-to-Speech usage permissions (and quota project access).
2. **Runtime Token Exchange (Zero Static Keys)**:
   - Exchange the short-lived OIDC assertion at `POST https://sts.googleapis.com/v1/token` (`grant_type=urn:ietf:params:oauth:grant-type:token-exchange`) for a federated token.
   - Exchange the federated token at `POST https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/<SA_EMAIL>:generateAccessToken` for a short-lived Google OAuth 2.0 access token scoped strictly to `https://www.googleapis.com/auth/cloud-platform`.
   - Cache the short-lived access token in memory until 60 seconds prior to expiry and pass `Authorization: Bearer <access_token>` + `x-goog-user-project: <GOOGLE_CLOUD_PROJECT_ID>` to `POST https://texttospeech.googleapis.com/v1/text:synthesize`.
3. **Alternative Administrator-Approved Option**: Deploy a minimal authenticated **Cloud Run** TTS proxy in the same Google Cloud project using Cloud Run's native attached service account identity (Google Metadata Server short-lived tokens), callable only via mTLS / signed Cloudflare Worker-to-Cloud-Run OIDC identity tokens.

---

## 3. Audio Recording & Validation Requirements

Server-side validator ([workers/api/src/utils/wav.ts](file:///Users/nafisdevtale/Documents/GitHub/Vani/workers/api/src/utils/wav.ts)) inspects binary `RIFF`/`WAVE`/`fmt `/`data` chunks directly (never trusting filename extensions or client metadata):
- Container: `RIFF` / `WAVE`
- Encoding: uncompressed signed 16-bit PCM (`audioFormat = 1`, `bitsPerSample = 16`)
- Channels: Mono (`1`)
- Sample rate: `24000 Hz` (preferred) or `16000 Hz`
- Max duration: `55 seconds` (`AUDIO_TOO_LONG` if exceeded)

Browser conversion utility in `@vani/api-client` ([packages/api-client/src/wav-encoder.ts](file:///Users/nafisdevtale/Documents/GitHub/Vani/packages/api-client/src/wav-encoder.ts)):
- `convertAudioBlobToPcmWav(recordedBlob, { targetSampleRate: 24000, maxDurationSeconds: 55 })` decodes browser `MediaRecorder` blobs (WebM/OGG/M4A) via Web Audio API, mixes to mono, resamples cleanly to 24 kHz, and encodes genuine 16-bit PCM WAV (zero FFmpeg/server dependencies).

---

## 4. Environment Variables & Local Credential Setup

Copy [.dev.vars.example](file:///Users/nafisdevtale/Documents/GitHub/Vani/.dev.vars.example) to `.dev.vars` (confirmed excluded by `.gitignore`):

```env
STT_PROVIDER="muse"
TTS_PROVIDER="google"

MUSE_API_KEY=""
MUSE_STT_MODEL="muse-voice-transcribe-1.0"
MUSE_STT_ENDPOINT="https://api.meta.ai/v1/asr/transcribe"
MUSE_STT_LANGUAGE="Marathi"
MUSE_STT_SAMPLE_RATE="24000"

GOOGLE_AUTH_MODE="local_access_token"
GOOGLE_CLOUD_PROJECT_ID=""
GOOGLE_ACCESS_TOKEN=""
GOOGLE_ACCESS_TOKEN_EXPIRES_AT=""
GOOGLE_SERVICE_ACCOUNT_EMAIL=""
GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY=""

TTS_PRIMARY_VOICE="mr-IN-Chirp3-HD-Kore"
TTS_LANGUAGE="mr-IN"
TTS_AUDIO_ENCODING="MP3"

ENABLE_LIVE_STT="false"
ENABLE_LIVE_TTS="false"

QUOTA_MUSE_MONTHLY_SECONDS="0"
QUOTA_TTS_MONTHLY_CHARS="500000"
STT_MAX_DURATION_SECONDS="55"
STORE_RAW_AUDIO="false"
```

For Cloudflare Workers production secrets (when approved):
```bash
npx wrangler secret put MUSE_API_KEY
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_EMAIL
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY
npx wrangler secret put TOKEN_PEPPER
```

---

## 5. Quota Controls & Live Activation Procedure

- **Atomic Pre-Flight Reservation**: `QuotaService` atomically reserves units in D1 `api_usage` BEFORE calling Meta Muse or Google TTS.
- **No Auto-Retries / No Silent Paid Fallback**: Failed external provider calls are never automatically retried or routed to another metered provider.
- **Muse Cap (`QUOTA_MUSE_MONTHLY_SECONDS=0`)**: Meta Muse is metered without a guaranteed recurring free allowance. Even if `ENABLE_LIVE_STT=true`, requests fail closed with `429 SPEECH_QUOTA_EXHAUSTED` until a positive cap is explicitly configured after confirming credits/budget.
- **Audio Caching & Deduplication**: `AudioService` keys caches by `(sessionId, scope, draft/rx version, voice, templateVersion, textHash)` and deduplicates concurrent identical synthesis calls in flight; outdated audio is invalidated on `IMPROVE` or prescription amendment.

To activate live providers after explicit approval:
1. Populate `MUSE_API_KEY` and/or Google service account credentials in `.dev.vars` (never commit).
2. Set explicit authorized monthly limits (`QUOTA_MUSE_MONTHLY_SECONDS`, `QUOTA_TTS_MONTHLY_CHARS`).
3. Flip `ENABLE_LIVE_STT="true"` and/or `ENABLE_LIVE_TTS="true"`.
4. Restart `npm run dev` and verify `GET /api/v1/health` and `GET /api/v1/usage`.

---

## 6. Executable Live Smoke-Test Procedure & Verified Standalone Result

Prepared in [scripts/smoke-test-voice.mjs](file:///Users/nafisdevtale/Documents/GitHub/Vani/scripts/smoke-test-voice.mjs) (with mandatory atomic local D1 `api_usage` quota reservation) using the non-clinical Marathi test sentence:
`"नमस्कार, आज आपण वाणी प्रणालीची चाचणी करत आहोत."` (`46` characters).

```bash
# 1. Dry-run preflight (zero external API calls, read-only local D1 usage check)
node scripts/smoke-test-voice.mjs

# 2. Authorized Google Chirp 3 HD TTS live smoke test (outputs /tmp/vani-chirp3-smoke.mp3)
ENABLE_LIVE_TTS=true node scripts/smoke-test-voice.mjs --authorize-live --tts

# 3. Authorized Meta Muse STT live smoke test (disabled by default; requires ENABLE_LIVE_STT=true & QUOTA_MUSE_MONTHLY_SECONDS>0)
node scripts/smoke-test-voice.mjs --authorize-live --stt --wav /path/to/marathi-test.wav
```

### Verified Standalone Live Chirp 3 HD Result
- **Status**: **LIVE-VERIFIED (Standalone)**
- **Provider / Voice / Format**: `google_chirp3_hd` / `mr-IN-Chirp3-HD-Kore` / `mr-IN` / `MP3`
- **Authentication / Project**: `local_access_token` (ADC) / `vani-516121` (`x-goog-user-project`)
- **Latency / Size**: `983 ms` / `12,576 bytes` (`/tmp/vani-chirp3-smoke.mp3`, verified valid MPEG-2 Layer 3 header `fff344c4...`, 300 MPEG sync frames)
- **Quota Accounting**: `46` characters reserved atomically in local D1 `api_usage` (`1638 / 500000` monthly characters)

### Minimal Separately Authorized Live Worker Verification Procedure (Optional — Do Not Run Unapproved)
1. Refresh the short-lived ADC token if expired: `node scripts/refresh-google-local-token.mjs`
2. Confirm `ENABLE_LIVE_STT="false"` and `QUOTA_MUSE_MONTHLY_SECONDS="0"` in `.dev.vars`.
3. Temporarily set `ENABLE_LIVE_TTS="true"` in `.dev.vars` and start `npm run dev`.
4. Run one synthetic session (`login → createSession → consent → patientInterpret → POST /patient/listen` twice), verifying:
   - First `POST /patient/listen` returns `providerMode: "live"`, `cacheHit: false`, `audioAvailable: true`, and valid MP3 bytes via `GET <authorizedAudioUrl>`.
   - Second `POST /patient/listen` returns `cacheHit: true` with zero additional characters added to `GET /api/v1/usage`.
5. Immediately restore `ENABLE_LIVE_TTS="false"` in `.dev.vars` to preserve zero-cost default operation.

---

## 7. Remaining Limitations & Verification Distinctions

- **Standalone Live Verification**: **PASSED** for Google Cloud TTS Chirp 3 HD (`mr-IN-Chirp3-HD-Kore`). **NOT executed** for Meta Muse STT (remains disabled with zero quota).
- **Worker Runtime Verification**: **PASSED (Mocked HTTP / Local D1)** across all 6 TTS workflows (`tests/integration/tts-workflow-verification.test.ts`). Live Worker-to-Google synthesis with `ENABLE_LIVE_TTS=true` awaits separate authorization.
- **Actual Frontend Verification**: Pending integration in the React/Next.js frontend workspaces (`origin/main`) using `@vani/api-client`.
- **Clinical Safety Gate**: Real clinical use remains blocked pending curated formulary replacement, native Marathi speaker & pharmacist review of templates/pronunciation, and legal/privacy/provider data-handling review.
