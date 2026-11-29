# Vani Wave 3 Security, Safety, Conformance & Contract Review

Blocking findings: 0

## Verification Snapshot (Round 2 Post-Fix)
- `pnpm test`: **PASSED** (exit 0 across all 10 suites):
  - `@vani/schema`: `2 passed (2)`
  - `@vani/parser`: `8 passed (8)`
  - `@vani/templates`: `148 passed (148)`
  - `@vani/refine`: `72 passed (72)`
  - `@vani/funnel`: `80 passed (80)`
  - `@vani/api-client`: `11 passed (11)`
  - `@vani/session-room`: `8 passed (8)`
  - `@vani/api`: `77 passed | 1 skipped (78)` (`stt.test.ts`: 41 passed; 1 skipped opt-in live `MetaMuseStt` smoke because `META_API_KEY` is unset)
  - `@vani/patient` (`test:logic`): `marathiTemplates.test.ts` & `patientModules.test.ts` passed
  - Root `tests/`: `12 passed (12)` (`tests/negative/non-negotiables.test.ts` `9 passed`, `tests/contract/contract.test.ts` `3 passed`)
- `pnpm -r --parallel typecheck`: **PASSED** across all 10 workspace projects (note: root `turbo` wrapper hits host `EPERM` reading `AppData\Roaming\turborepo\config.json`).
- `pnpm -r --parallel lint`: **PASSED** across all 10 workspace projects (`next lint` zero warnings/errors + `tsc --noEmit`).
- `pnpm contract:check`: **PASSED** (`OpenAPI contract verified: zero drift, all endpoints have examples.`).
- `pnpm size:check`: **PASSED** (`api_gzip_kib=94.16`, `parser_gzip_kib=40.37`, `patient_gzip_kib=227.69`, `doctor_gzip_kib=359.98`).
- `pnpm eval:refine`: **PASSED** (30 utterances: `RulesRefine` `factRecallPct=94`, `hallucinatedFactsCount=0`, `fidelityPassPct=100`, `fallbackRatePct=3.3`; `MockRefine` `factRecallPct=94`, `hallucinatedFactsCount=0`, `fidelityPassPct=100`, `fallbackRatePct=36.7`).
- `pnpm e2e:demo`: **PASSED** (`E2E_DEMO_SUMMARY status=PASS transport=in-process-fetch-ws runs=2 lock_to_push_ms=16.91 refine_fallback_rate_mock=0.3333`).
- `pnpm live:muse` & `pnpm live:gemini`: skipped cleanly (exit 0) with no `META_API_KEY` / `GEMINI_API_KEY`.

---

## Resolved Findings (Verified in Round 2)

- **`B-1` (`qa-agent`) — RESOLVED**: `tests/contract/contract.test.ts`, `tests/negative/non-negotiables.test.ts`, and `tests/helpers/worker-harness.ts` updated for 18 OpenAPI paths, 25 error codes, `Content-Length` on WAV `streamStt` requests, `503 STT_NOT_CONFIGURED`, and runbook checks. Root `tests/` now pass `12/12`.
- **`B-2` (`qa-agent`) — RESOLVED**: `scripts/e2e-demo.ts:221-224` sets `content-length` on `Blob` bodies in `createInProcessTransport`, and lines `498`, `654`, `750` pass `Content-Length` to `patClient.streamStt`. `pnpm e2e:demo` Run A + Run B pass cleanly.
- **`B-3` (`fe-patient`) — RESOLVED**: `apps/patient/src/lib/intakeConfirmState.ts:13-27` (`getChipConfirmControlsState`) disables only `isReRecordDisabled` (`retries >= maxRetries`) while keeping `isFallbackLocked: timedOutFallback`, so the 3rd recording (`retries === 2`) stays confirmable/editable (`apps/patient/src/components/TranscriptConfirmCard.tsx:139-144, 391-409`). `handleContinueUnconfirmed` (`apps/patient/src/App.tsx:799-849`) calls `speechService.confirmIntake` (`apps/patient/src/lib/speechService.ts:1022-1053`) to sync confirmation to D1. Unit assertions pass in `apps/patient/src/lib/__tests__/patientModules.test.ts:140-180`.
- **`N-1` (`api-agent`) — RESOLVED**: `workers/api/src/safety/validate.ts:131-138` now enforces `getDrugTermsLower(drug).has(nameKey)` and throws `422 RX_UNKNOWN_DRUG` for arbitrary unrecognized `drugName` strings paired with a valid `drugId`. Covered by `workers/api/src/__tests__/api.test.ts:588-599`.
- **`N-3` (`fe-doctor`) — RESOLVED**: `apps/doctor/app/patient/[id]/page.tsx:133-183, 392` (`buildAllergyAlertsFromBrief`) maps live `ClinicalBrief` (`fields.allergies` and `allergy`) into `patient.allergies` so intake-reported allergy conflicts surface in the Doctor override UI.
- **`N-7` (`muse-agent`) — RESOLVED**: `workers/api/src/providers/stt/__tests__/stt.test.ts:278-309` adds explicit `OVER_32_MB_BYTES = 33_554_433` test verifying `413 STT_TOO_LONG` without invoking `fetch` in both `MockStt` and `MetaMuseStt`.

---

## Remaining Findings Ranked by Severity

### BLOCKING

None (`Blocking findings: 0`).

### NON-BLOCKING

1. **`N-2` (`muse-agent`, `ports-agent`, `qa-agent`) — Stale Wave 1 legacy provider files still present and wired in negative test**
   - `workers/api/src/providers/factory.ts`, `workers/api/src/providers/index.ts`, `workers/api/src/providers/meta-muse-stt.ts`, `workers/api/src/providers/mock-stt.ts`, `workers/api/src/providers/passthrough-translate.ts`, and `workers/api/src/providers/null-tts.ts` are legacy Wave 1 copies superseded by `workers/api/src/providers.ts` + `providers/{stt,refine,translate,tts}/`.
   - Production routes (`workers/api/src/routes/sessions.ts`) use `../providers.js` (safe), while `tests/negative/non-negotiables.test.ts` and `workers/api/src/providers/__tests__/providers.test.ts` still exercise legacy files. Remove legacy duplicates once tests migrate to `../providers.js`.

2. **`N-4` (`fe-patient`, `orchestrator`) — DPDP disclosure text names `"Google Cloud Translation"` while `TRANSLATE_PROVIDER="pending"`**
   - `apps/patient/src/lib/i18n.ts`, `apps/patient/src/lib/speechService.ts`, and `packages/schema/src/requests.ts` disclose `"Google Cloud Translation"` as a potential processor. Zero Google SDKs/calls exist in this build (`TRANSLATE_PROVIDER="pending"`), so align disclosure copy if translation stays non-Google or deferred.

3. **`N-5` (`fe-doctor`) — Unauthenticated Next.js legacy bridge routes & hardcoded demo passcode fallback**
   - `apps/doctor/app/api/sessions/route.ts`, `apps/doctor/app/api/sessions/[id]/route.ts`, `apps/doctor/app/api/consent/route.ts`, `apps/doctor/app/api/intake/route.ts`, `apps/doctor/app/api/teachback/route.ts`, and `apps/doctor/lib/cors.ts` expose unauthenticated in-memory endpoints with a fallback `Access-Control-Allow-Origin: http://localhost:5173`.
   - `apps/doctor/lib/backendTransport.ts` auto-authenticates using `DEFAULT_DEMO_PASSCODE = 'vani-demo-2026'` whenever `NEXT_PUBLIC_API_BASE` is set. Gate both behind an explicit dev/demo flag outside local dev.

4. **`N-6` (`api-agent`, `client-agent`) — Unused `CLINIC_PASSCODE_SALT` & WebSocket query-param token hygiene**
   - `CLINIC_PASSCODE_SALT` (`workers/api/src/middleware/context.ts`) is unused in `workers/api/src/routes/clinics.ts` (unsalted SHA-256 comparison).
   - WebSocket upgrade (`packages/api-client/src/client.ts`, `apps/patient/src/lib/speechService.ts`, `workers/api/src/middleware/auth.ts`) passes `token`/`sessionToken` in URL query parameters; ensure Cloudflare edge/access logs redact query strings.

---

## Security, Safety, LLM & Architecture Audit Summary

- **Safety (`rx/lock` & intake funnel)**:
  - `VOICE_LOCK_PROHIBITED` (`403`) enforced at `workers/api/src/safety/validate.ts` and `apps/doctor/lib/dictationSource.ts`.
  - `drugId` + `drugName` dictionary validation (`422 RX_UNKNOWN_DRUG`), `prn: true` + `slots` multiplier (`Math.max(1, item.slots.length)`), `rx_version`/`rx_item` `BEFORE UPDATE` immutability triggers (`migrations/0001_init.sql`), atomic `N+1` `Idempotency-Key` locking (`workers/api/src/db/repo.ts`), and deterministic `summary_400` (`packages/funnel/src/rx-summary.ts`).
  - `INTAKE_STALE` (`409`), idempotent `(rev, decision, edits)` replay, 2-retry cap with confirmable 3rd attempt, and `120s` lazy `unconfirmed` timeout delivery (`maybeDeliverTimedOutIntake`) all verified end-to-end.
- **LLM Boundary Isolation (`gemini-3.5-flash-lite`)**:
  - **ZERO imports** of `@vani/refine` or `workers/api/src/providers/refine` from `rx.ts`, `safety/validate.ts`, `templates/composer.ts`, `templates/scorer.ts`, `templates/intake-mapper.ts`, `funnel/rx-summary.ts`, or `packages/parser/**`.
  - `workers/api/src/providers/refine/gemini-refine.ts` uses plain HTTPS `fetch`, isolates patient text inside `<patient_transcript>`/`<followup_answers>` tags, enforces schema + 8 deterministic `checkRefine` checks, and falls back to `rulesRefine` (`source = 'rules'`) without logging raw text.
- **PII, Auth, Logging & Retention**:
  - Zero raw audio persistence, zero patient name/phone, SHA-256 `token_hash`, audited `intake.original_access`, `0 2 * * *` D1 + DO retention purge, and zero transcript/audio/secret logging.
- **Worker CPU (~10 ms) & Streaming**:
  - `validateWavStream` peeks `<=4 KB` via `ReadableStreamDefaultReader`; `MetaMuseStt` streams multipart bodies with `duplex: 'half'`. Zero `arrayBuffer()`, `text()`, `blob()`, or base64 buffering on audio in `workers/api/src` or `workers/session-room/src`.
- **KV, CORS, HMAC & Google Deferral**:
  - `CONFIG_KV` holds only versioned catalog/template payloads (`ETag`/`304`); strict `ALLOWED_ORIGINS` CORS (`403 FORBIDDEN`); `TTS_ENABLED="false"`, `TRANSLATE_PROVIDER="pending"`, `POST /v1/tts` -> `501 NOT_INTEGRATED`, zero Google SDKs/dependencies.

---

## MUSE CONFORMANCE MATRIX

Source specs and test suites checked directly: `docs/PROVIDERS/meta-muse.md`, `workers/api/src/providers/stt/__tests__/stt.test.ts`, `workers/session-room/src/__tests__/session-room.test.ts`, `workers/api/src/__tests__/api.test.ts`, `packages/api-client/src/__tests__/client.test.ts`, `tests/contract/contract.test.ts`, and `tests/negative/non-negotiables.test.ts`.

| ID / Constraint | Specification / Requirement | Evidence (Test File + Exact Test Name) | Status |
| --- | --- | --- | --- |
| `MU-1` | WAV header validation (`RIFF/WAVE`, PCM16, mono, `16kHz`/`24kHz`, chunk walk `<=4 KB`) | `workers/api/src/providers/stt/__tests__/stt.test.ts` — `[MockStt] handles fixture "*"`, `[MetaMuseStt] handles fixture "*"`, `reconstructs full stream when WAV header arrives in tiny 10-byte chunks`, `rejects WAV whose metadata chunks push data beyond 4 KB peek limit` | **PASS** |
| `MU-2` | Cap enforcement (`<=32 MB`, `<=600 s`, endpoint `maxAudioSeconds`, lying header) | `workers/api/src/providers/stt/__tests__/stt.test.ts` — `[MockStt]`/`[MetaMuseStt]` fixtures `11-minutes`, `lying-header`, `31-MB-boundary`; `enforces maxAudioSeconds cap and required Content-Length`; `rejects Content-Length = 33_554_433 (1 byte over 32 MB) with 413 STT_TOO_LONG in MockStt and MetaMuseStt without calling fetch` | **PASS** |
| `MU-3` | True `ReadableStream` passthrough (`<=4 KB` peek, zero `arrayBuffer`/`text`/`blob`) | `workers/api/src/providers/stt/__tests__/stt.test.ts` — all 13 `[MockStt]` & `[MetaMuseStt]` fixture tests (`installBufferTraps` asserts `arrayBufferTrap`/`textTrap`/`blobTrap` never called) | **PASS** |
| `MU-4` | `STT_LANGUAGES` -> `languageBias` (`["Marathi","Hindi","English"]`) | `workers/api/src/providers/stt/__tests__/stt.test.ts` — `sends STT_LANGUAGES and deterministic keywords in multipart request JSON` | **PASS** |
| `MU-5` | Deterministic `buildKeywords(dictionary, mode)` (Latin + Devanagari + clinical terms, `<=50`) | `workers/api/src/providers/stt/__tests__/stt.test.ts` — `buildKeywords is deterministic across shuffled dictionaries and capped at MAX_MUSE_KEYWORDS` | **PASS** |
| `MU-6` | `15 s` abort timeout, 1 jittered `5xx`/network retry (`<=4 MB`), 0 retries on `4xx`, `429` `Retry-After` | `workers/api/src/providers/stt/__tests__/stt.test.ts` — `maps 401/403 to STT_UNAUTHORIZED (502) with zero retries`, `maps 429 to STT_RATE_LIMITED (429), preserves Retry-After, and does not retry`, `performs 1 jittered retry on 5xx and network error, replaying the full WAV stream`, `never leaks upstream body on repeated 500 and honors AbortController timeout` | **PASS** |
| `MU-7` | Canonical `problem+json` `STT_*` error mapping without leaking upstream body | `workers/api/src/providers/stt/__tests__/stt.test.ts` (`throws STT_NOT_CONFIGURED (503) when META_API_KEY is missing`, `never leaks upstream body on repeated 500...`); `workers/api/src/__tests__/api.test.ts` (`enforces consent before STT/intake...`); `tests/contract/contract.test.ts` (`produces valid application/problem+json for every error code in docs/CONTRACTS/errors.md`) | **PASS** |
| `MU-8` | Race-safe per-session `MAX_STT_SECONDS_PER_SESSION` DO budget | `workers/session-room/src/__tests__/session-room.test.ts` — `enforces race-safe STT audio budget under concurrent /stt-budget calls and persists across hibernation`; `workers/api/src/__tests__/api.test.ts` — `enforces DO STT_BUDGET_EXCEEDED...` | **PASS** |
| `MU-9` | Browser `encodeWav16k` & `startWavCapture` (mono, 16 kHz resample, RMS silence trim, Safari prefix) | `packages/api-client/src/__tests__/client.test.ts` — `produces golden 44-byte RIFF/WAVE header with little-endian PCM16 clamping`, `downmixes stereo and resamples synthetic 44.1 kHz and 48 kHz sine waves to 16 kHz`, `captures with recommended constraints, trims silence, and auto-stops after 2s trailing RMS silence` | **PASS** |
| `MU-10` | Normalization (NFC, zero-width strip, Devanagari->ASCII digits, `turns[]`, `detectedLanguage`) | `workers/api/src/providers/stt/__tests__/stt.test.ts` — `normalizes NFC, strips zero-width chars, maps Devanagari digits, and preserves raw text/turns`, `MockStt resolves all utterances.json keys plus mr/hi/en/mixed/Devanagari drug built-ins` | **PASS** |
| Constraint: `rate` | Accepts `16000 Hz` & `24000 Hz`; rejects `44100 Hz` (`STT_BAD_AUDIO:rate`) | `workers/api/src/providers/stt/__tests__/stt.test.ts` — fixtures `valid-16k-mono-pcm16`, `valid-24k-mono-pcm16`, `44100hz` | **PASS** |
| Constraint: `channels` | Accepts mono (`1`); rejects stereo (`2`, `STT_BAD_AUDIO:channels`) | `workers/api/src/providers/stt/__tests__/stt.test.ts` — fixture `stereo` | **PASS** |
| Constraint: `bit depth` | Accepts `16`-bit PCM; rejects `8`-bit (`STT_BAD_AUDIO:bit_depth`) | `workers/api/src/providers/stt/__tests__/stt.test.ts` — fixture `pcm8` | **PASS** |
| Constraint: `container` | Accepts `RIFF/WAVE` `audioFormat=1` + `LIST`/`JUNK` `<=4 KB`; rejects `float32`, truncated, WebM, `>4 KB` headers, missing `Content-Length` | `workers/api/src/providers/stt/__tests__/stt.test.ts` — fixtures `valid-with-LIST-chunk`, `float32`, `truncated-header`, `webm-bytes-named-wav`, `rejects WAV whose metadata chunks push data beyond 4 KB peek limit`, `enforces maxAudioSeconds cap and required Content-Length` | **PASS** |
| Constraint: `32 MB` | Max `32 MB` (`33,554,432` bytes); `31-MB-boundary` accepted; `33,554,433` bytes -> `413 STT_TOO_LONG` | `workers/api/src/providers/stt/__tests__/stt.test.ts` — fixture `31-MB-boundary`; `rejects Content-Length = 33_554_433 (1 byte over 32 MB) with 413 STT_TOO_LONG in MockStt and MetaMuseStt without calling fetch` | **PASS** |
| Constraint: `10 minutes` | Max `600 s` Muse cap (`11-minutes` 660 s -> `413 STT_TOO_LONG`), plus `90 s`/`20 s` endpoint caps | `workers/api/src/providers/stt/__tests__/stt.test.ts` — fixture `11-minutes`, `enforces maxAudioSeconds cap and required Content-Length`; `workers/api/src/__tests__/api.test.ts` — `enforces DO STT_BUDGET_EXCEEDED...` (25s teachback -> 413) | **PASS** |
| Constraint: `auth` | `Authorization: Bearer <META_API_KEY>`; missing -> `503`; `401`/`403` -> `502 STT_UNAUTHORIZED` | `workers/api/src/providers/stt/__tests__/stt.test.ts` — `throws STT_NOT_CONFIGURED (503) when META_API_KEY is missing`, `maps 401/403 to STT_UNAUTHORIZED (502) with zero retries` | **PASS** |
| Constraint: `endpoint` | `POST https://api.meta.ai/v1/asr/transcribe`, model `muse-voice-transcribe-1.0` | `workers/api/src/providers/stt/__tests__/stt.test.ts` — `sends STT_LANGUAGES and deterministic keywords in multipart request JSON` | **PASS** |
| Constraint: `language bias` | `request.languageBias` sent as English language names; unrecognized name fallback behavior on live API | `workers/api/src/providers/stt/__tests__/stt.test.ts` — `sends STT_LANGUAGES and deterministic keywords in multipart request JSON` (unit); live unrecognized-name probe in `scripts/live-muse.ts` | **UNVERIFIED-LIVE** *(unit wiring PASS; live fallback unverified without `META_API_KEY`)* |
| Constraint: `keyword bias` | `request.keywords` sorted, capped at `50` / `64` chars; live upstream hard limit probe | `workers/api/src/providers/stt/__tests__/stt.test.ts` — `buildKeywords is deterministic...`, `sends STT_LANGUAGES...` (unit); live probe in `scripts/live-muse.ts` | **UNVERIFIED-LIVE** *(unit wiring PASS; upstream hard cap unverified without `META_API_KEY`)* |
| Constraint: `streaming` | Multipart `ReadableStream` (`duplex: 'half'`), zero audio buffering | `workers/api/src/providers/stt/__tests__/stt.test.ts` — all 13 `[MetaMuseStt] handles fixture "*" with streaming fetch` tests (`expect(init?.body).toBeInstanceOf(ReadableStream)` + buffer traps); `scripts/e2e-demo.ts` Run A+B pass | **PASS** |
| Constraint: `timeouts` | `15 s` (`DEFAULT_MUSE_TIMEOUT_MS = 15_000`) `AbortController` timeout | `workers/api/src/providers/stt/__tests__/stt.test.ts` — `never leaks upstream body on repeated 500 and honors AbortController timeout` | **PASS** |
| Constraint: `errors` | `STT_*` `problem+json` alignment across `errors.md`, `MetaMuseStt`, and contract tests | `workers/api/src/providers/stt/__tests__/stt.test.ts`, `workers/api/src/__tests__/api.test.ts`, `tests/contract/contract.test.ts` (`produces valid application/problem+json for every error code in docs/CONTRACTS/errors.md`), `tests/negative/non-negotiables.test.ts` | **PASS** |
| `MU-11` | Opt-in live Meta Muse conformance suite (`pnpm live:muse`) | `scripts/live-muse.ts` — skipped cleanly (`META_API_KEY` absent, no real samples in `tests/live/samples/`) | **UNVERIFIED-LIVE** |
| Marathi accuracy | Median normalized Devanagari CER `<= 0.15` on real `mr-IN` / code-switched clinic audio (`tests/live/report.md`) | `scripts/live-muse.ts` — not run (`META_API_KEY` and clinic WAV recordings absent per `docs/PROVIDERS/meta-muse.md`) | **UNVERIFIED-LIVE** |
