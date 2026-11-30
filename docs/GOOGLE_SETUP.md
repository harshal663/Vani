# Google Cloud Setup for Vani (TTS + Translation)

> **Security rule**: Never commit API key strings or paste them into docs, logs, or terminal output. Secrets live only in git-ignored `.env` (`chmod 600`) for local scripts and `wrangler secret` for Cloudflare Workers.

## 1. Project & Billing Verification

Verified against Google Cloud SDK `594.0.1`:

- **Project ID**: `vani-516121`
- **Active Account**: `nafisdevtale7@gmail.com`
- **Billing Account**: `billingAccounts/01B79C-C2EB22-B9174D` (`displayName: My Billing Account`, `currencyCode: INR`, `billingEnabled: true`)

Commands run:

```bash
export PATH="/opt/homebrew/share/google-cloud-sdk/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
gcloud --version
gcloud auth list
gcloud config set project vani-516121
gcloud billing projects describe vani-516121
gcloud billing accounts describe 01B79C-C2EB22-B9174D
```

## 2. Enabled APIs

Enabled and verified via `gcloud services list --enabled`:

- `texttospeech.googleapis.com` (`Cloud Text-to-Speech API`)
- `translate.googleapis.com` (`Cloud Translation API`)

Commands run:

```bash
gcloud services enable texttospeech.googleapis.com translate.googleapis.com --project=vani-516121
gcloud services list --enabled --project=vani-516121 \
  --filter="config.name:(texttospeech.googleapis.com OR translate.googleapis.com OR apikeys.googleapis.com)"
```

## 3. Restricted API Keys

Two separate API keys were created, each restricted to a single Google Cloud service via `--api-target`:

| Env Variable | Display Name | Resource Name | API Restriction | `.env` Length |
| --- | --- | --- | --- | --- |
| `GOOGLE_TTS_API_KEY` | `vani-tts-api-key` | `projects/155995227366/locations/global/keys/78d8ef46-6401-474a-aeff-2f86fb87fbc8` | `texttospeech.googleapis.com` | 39 chars |
| `GOOGLE_TRANSLATE_API_KEY` | `vani-translate-api-key` | `projects/155995227366/locations/global/keys/f83a58a8-67d3-4521-8060-6e66647398e3` | `translate.googleapis.com` | 39 chars |

Equivalent creation & redacted retrieval commands (values were piped directly into `.env` with `chmod 600` without printing to stdout):

```bash
gcloud services api-keys create \
  --project=vani-516121 \
  --display-name="vani-tts-api-key" \
  --api-target=service=texttospeech.googleapis.com

gcloud services api-keys create \
  --project=vani-516121 \
  --display-name="vani-translate-api-key" \
  --api-target=service=translate.googleapis.com

# Key string retrieval (pipe directly to .env; do NOT print to terminal)
gcloud services api-keys get-key-string <KEY_RESOURCE_NAME> --project=vani-516121 --format="value(keyString)" > /dev/null
```

## 4. Chirp 3 HD Voice Discovery & Selection

Discovered live via `GET https://texttospeech.googleapis.com/v1/voices?languageCode=<LOCALE>` using `X-Goog-Api-Key` (see helper `scripts/gcloud/check-voices.sh`):

| Locale | Total Voices Returned | `Chirp3-HD` Voices Returned | Selected `.env` Variable | Selected Voice Name | Gender & Sample Rate |
| --- | --- | --- | --- | --- | --- |
| `mr-IN` | 36 | 30 | `TTS_VOICE_MR` | `mr-IN-Chirp3-HD-Kore` | `FEMALE`, `24000 Hz` |
| `hi-IN` | 46 | 30 | `TTS_VOICE_HI` | `hi-IN-Chirp3-HD-Kore` | `FEMALE`, `24000 Hz` |
| `en-IN` | 49 | 30 | `TTS_VOICE_EN` | `en-IN-Chirp3-HD-Kore` | `FEMALE`, `24000 Hz` |

(`en-US` was also checked: 99 total voices, 30 `Chirp3-HD` voices; `en-IN` was selected for Indian English consistency.)

Re-run voice discovery without printing secrets:

```bash
./scripts/gcloud/check-voices.sh
```

## 5. Budget Alert & Spend Caps

### Local Hard Caps
Vani enforces local live-call caps via `.env` and `scripts/live-budget.ts` (`.live-budget.json`):
- `LIVE_MAX_TTS_CHARS=30000`
- `LIVE_MAX_TRANSLATE_CHARS=30000`

### Google Cloud Billing Budget Status
Attempted check via:

```bash
gcloud billing budgets list --billing-account=01B79C-C2EB22-B9174D --quiet
```

Result: `SERVICE_DISABLED` (`billingbudgets.googleapis.com` is not enabled on `vani-516121`, and billing budget access may require Billing Account Admin/User permissions). Because `billingbudgets.googleapis.com` was not enabled, no cloud budget alert was created automatically.

### Manual Steps to Create a Billing Budget Alert
**Option A — Google Cloud Console (recommended):**
1. Open **Billing -> Budgets & alerts** for billing account `My Billing Account` (`01B79C-C2EB22-B9174D`).
2. Click **Create budget**, name it e.g. `vani-dev-cap`, and scope Projects to `vani-516121`.
3. Set Target amount in **INR** (matching `currencyCode: INR`, e.g., `500 INR` monthly).
4. Configure threshold rules at `50%`, `90%`, and `100%` of actual spend (plus optional forecasted `100%`) with email notifications to billing admins.

**Option B — `gcloud` CLI (requires `billingbudgets.googleapis.com` enabled + Billing Admin role):**
```bash
gcloud services enable billingbudgets.googleapis.com --project=vani-516121
gcloud billing budgets create \
  --billing-account=01B79C-C2EB22-B9174D \
  --display-name="vani-dev-cap" \
  --budget-amount=500INR \
  --filter-projects=projects/vani-516121 \
  --threshold-rule=percent=0.50 \
  --threshold-rule=percent=0.90 \
  --threshold-rule=percent=1.00
```

## 6. Free Allowance & Quota Notes

- **Cloud Text-to-Speech (Chirp 3 HD) pricing & free tier**: `UNVERIFIED` — not queried from live pricing feeds in this session. Verify current Chirp 3 HD per-character pricing and whether Chirp 3 HD is excluded from or included in the monthly free tier at <https://cloud.google.com/text-to-speech/pricing> before bulk pre-rendering.
- **Cloud Translation pricing & free tier**: `UNVERIFIED` — not queried from live pricing feeds in this session. Verify current monthly free character allowance and per-million-character pricing at <https://cloud.google.com/translate/pricing>.
- **Project Quotas (`texttospeech.googleapis.com`, `translate.googleapis.com`)**: `UNVERIFIED` — inspect exact per-minute request/character quotas in Cloud Console under **IAM & Admin -> Quotas & System Limits** (project `vani-516121`).

## 7. Key Rotation, Deletion & API Teardown

### Rotate an API Key
Create a replacement restricted key, update `.env` (and `wrangler secret` if deployed), verify, then delete the old key:

```bash
# 1. Create replacement key (example for TTS)
gcloud services api-keys create \
  --project=vani-516121 \
  --display-name="vani-tts-api-key-v2" \
  --api-target=service=texttospeech.googleapis.com

# 2. Retrieve new key string directly into .env (never echo/log) and re-run env-check
pnpm tsx scripts/env-check.ts

# 3. Delete old key
gcloud services api-keys delete projects/155995227366/locations/global/keys/78d8ef46-6401-474a-aeff-2f86fb87fbc8 \
  --project=vani-516121
```

### Delete Both Keys
```bash
gcloud services api-keys delete projects/155995227366/locations/global/keys/78d8ef46-6401-474a-aeff-2f86fb87fbc8 --project=vani-516121
gcloud services api-keys delete projects/155995227366/locations/global/keys/f83a58a8-67d3-4521-8060-6e66647398e3 --project=vani-516121
```

### Disable APIs
```bash
gcloud services disable texttospeech.googleapis.com translate.googleapis.com --project=vani-516121
```
