# Vani Post-Build Runbook (Live Keys, Voices & Google Cloud)

> [!IMPORTANT]
> Automated builds and CI never execute live upstream calls. Run the steps below **only** after receiving `META_API_KEY`, a **paid-tier** `GEMINI_API_KEY`, and real patient audio samples.

---

## Step 1: Configure Secrets (Local `.dev.vars` & Cloudflare Wrangler)

1. For local `wrangler dev`, copy `.dev.vars.example` to `.dev.vars` (git-ignored) and fill:
   - `META_API_KEY="<your-meta-api-key>"`
   - `GEMINI_API_KEY="<your-paid-tier-gemini-api-key>"`
   - `SESSION_SECRET` / `CLINIC_PASSCODE_SALT`: replace with generated 32-byte random strings.
2. For Cloudflare Workers deployment, store secrets via Wrangler CLI (verify `wrangler` login with `pnpm exec wrangler whoami`):
```powershell
pnpm exec wrangler secret put META_API_KEY
pnpm exec wrangler secret put GEMINI_API_KEY
pnpm exec wrangler secret put SESSION_SECRET
pnpm exec wrangler secret put CLINIC_PASSCODE_SALT
```
3. **DPDP & Paid-Tier Requirement**: `GEMINI_API_KEY` **must** come from a paid-tier Google Cloud / Gemini API billing project (never free tier, where inputs may be used to improve Google products). Record the billing project ID and tier confirmation in `docs/DECISIONS.md`.

---

## Step 2: Live Meta Muse STT Verification (`pnpm live:muse`)

1. Place real `.wav` recordings (mono, 16 kHz or 24 kHz, 16-bit PCM) under `tests/live/samples/` (export directly from `apps/patient` recorder or convert with `ffmpeg`):
   ```powershell
   ffmpeg -i input.m4a -ac 1 -ar 16000 -c:a pcm_s16le tests/live/samples/marathi_plain.wav
   ```
2. Cover all 7 buckets in `tests/live/samples/expected.json`:
   - `marathi_plain.wav` (plain Marathi)
   - `hindi_plain.wav` (plain Hindi)
   - `english_plain.wav` (plain English)
   - `marathi_hindi_mix.wav` (Marathi with Hindi words)
   - `marathi_drug_names.wav` (Marathi with English drug names)
   - `noisy_clinic.wav` (noisy clinic background)
   - `elderly_speaker.wav` (elderly speaker)
3. Run:
   ```powershell
   $env:META_API_KEY="<your-key>"
   pnpm live:muse
   ```
4. Inspect `tests/live/report.md`:
   - Per-file transcript, normalized Devanagari CER, detected language, latency, and Go/No-Go suggestion (default threshold: median CER `<= 0.15`; clinician/user makes the final call).
   - Live conformance probe outcomes (`16kHz` accepted, `24kHz` accepted, `8-bit` rejected cleanly, and whether the language-bias parameter was accepted by `POST https://api.meta.ai/v1/asr/transcribe`).

---

## Step 3: Live Gemini 3.5 Flash-Lite Smoke & Eval (`pnpm live:gemini`)

1. Optional: store anonymized real transcripts in `tests/live/transcripts/*.json`.
2. Run:
   ```powershell
   $env:GEMINI_API_KEY="<your-paid-tier-key>"
   pnpm live:gemini
   ```
3. Inspect `tests/live/gemini-report.md`:
   - Fact recall (`>= 98%` target), hallucinated facts (`0` target), grapheme length compliance (`<= 300`), rules-fallback rate, `p50`/`p95` latency, input/output tokens, estimated cost, and any `SAFETY`/`MAX_TOKENS` blocks.

---

## Step 4: Post-Build Google Cloud TTS & Translation Integration (`gcloud`)

> Commands below follow Google Cloud CLI conventions (`gcloud` docs UNVERIFIED locally at run time — verify with `gcloud --help` before production).

1. Authenticate, select the billed project, and inspect quotas/billing:
```powershell
gcloud auth login
gcloud config set project YOUR_PAID_PROJECT_ID
gcloud billing projects describe YOUR_PAID_PROJECT_ID
```
2. Enable Cloud Text-to-Speech and Cloud Translation APIs:
```powershell
gcloud services enable texttospeech.googleapis.com translate.googleapis.com
```
3. Create a restricted API key or service account for server-side Worker calls and upload to Cloudflare:
```powershell
gcloud alpha services api-keys create --display-name="vani-google-runtime" --api-target=service=texttospeech.googleapis.com --api-target=service=translate.googleapis.com
pnpm exec wrangler secret put GOOGLE_CLOUD_API_KEY
```
   *(If `gcloud alpha services api-keys` is unavailable in your `gcloud` version, create a restricted key in Cloud Console or use Workload Identity / service account credentials.)*
4. Implement the two adapter files cleanly behind existing ports (zero route edits required):
   - `workers/api/src/providers/tts/chirp-tts.ts` (`ChirpHdTts` implementing `TtsPort`, voice `mr-IN-Chirp3-HD-Kore`, R2 cache key `sha256(voice + "|" + text + "|" + template_version)`).
   - `workers/api/src/providers/translate/google-translate.ts` (`GoogleTranslate` implementing `TranslatePort`).
   - Wire `[[r2_buckets]]` (`AUDIO_BUCKET`) in `wrangler.toml`, add pre-render script for fixed prompts, flip `TTS_ENABLED="true"` and `TRANSLATE_PROVIDER="google"` in `wrangler.toml`, then re-run `pnpm test`, entity mismatch verification, and E2E Run A.

---

## Step 5: Release Go / No-Go Checklist

| Gate | Target / Threshold | Measured Value | Verdict |
| --- | --- | --- | --- |
| Muse Marathi Accuracy | Median normalized Devanagari CER `<= 0.15` | `_fill from tests/live/report.md_` | `PENDING` |
| Muse Code-Switching (`mr`+`en`/`hi`) | Drug names & numbers preserved | `_fill from tests/live/report.md_` | `PENDING` |
| Gemini Eval Fidelity | `>= 98%` fact recall, `0` hallucinated facts | `_fill from tests/live/gemini-report.md_` | `PENDING` |
| Gemini Fallback Rate | `< 10%` fallback to `RulesRefine` | `_fill from tests/live/gemini-report.md_` | `PENDING` |
| Measured Cost per OPD Visit | Budget approved | `_compute Muse + Gemini + Google_` | `PENDING` |
| Open Blockers | `0` unresolved security/safety issues | `_confirm before go-live_` | `PENDING` |
