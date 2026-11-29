# Vani Wave 3 Security, Safety, Conformance & Contract Review (Phase P3 Post-Fix)

**Summary:** `Blocking: 0` | `Non-blocking: 6`

---

## Resolved Phase P2 Blocking Findings (Verified in Phase P3)

- **`B-1` (`fe-patient`) — RESOLVED**: `apps/patient/src/lib/demoMode.ts:3-30` (`hasSessionQueryParam`, `isStandaloneDemoMode`, `shouldShowDemoLockButton`), `apps/patient/src/App.tsx:73-78,128-130,271-288,928-947,1086-1102,1157-1169`, and `apps/patient/src/screens/WaitingScreen.tsx:58-62,207-219` initialize `rx` to `EMPTY_RX` and gate `demo-lock-btn`, `handleJumpStage`, and `DemoDrawer` off whenever `liveSync`, `isTokenRoute`, or session query params (`/s/...`, `?s=`, `?token=`, `?sessionId=`, `?sid=`, `?sync=1`) are active. Verified by `apps/patient/src/lib/__tests__/patientModules.test.ts:187-235`.
- **`B-2` (`api-agent`, `db-agent`) — RESOLVED**: `workers/api/src/routes/sessions.ts:1223-1476` and `workers/api/src/providers.ts:42,55` update legacy `POST /v1/sessions/:id/intake` to reject already-delivered intakes with `409 INVALID_STATE`, execute deterministic `rules` refine (`deterministicRefine: true`), run `detectUrgentFlags`, transition through `transitionIntake` (`REFINE_OK` -> `saveRefinedIntake` -> `CONFIRM_APPROVE` -> `repo.updateIntakeWithRevCheck`), and emit `intake.refine` + `intake.submitted` audit rows. Verified by `workers/api/src/routes/__tests__/legacy-intake.test.ts:137-220` (`2 passed`).

---

## Prioritized Findings

| Severity | Finding | File & Line Range | Owner |
| --- | --- | --- | --- |
| `NON-BLOCKING` | **`N-1` — Stale Wave 1 legacy provider files still present and referenced in tests**: `workers/api/src/providers/{factory,index,meta-muse-stt,mock-stt,passthrough-translate,null-tts}.ts` remain alongside modular `providers/{stt,refine,translate,tts}/`. Production routes safely import `../providers.js`, while `tests/negative/non-negotiables.test.ts` and `providers.test.ts` still import `providers/factory.js`. | `workers/api/src/providers/factory.ts:1-75`; `tests/negative/non-negotiables.test.ts:13` | `muse-agent`, `ports-agent`, `qa-agent` |
| `NON-BLOCKING` | **`N-2` — DPDP disclosure text names `"Google Cloud Translation"` while `TRANSLATE_PROVIDER="pending"`**: Patient consent copy and schema default `disclosedProviders` mention Google Cloud Translation although zero Google translation/TTS SDKs or API calls exist in this build. | `apps/patient/src/lib/i18n.ts:201,360,519`; `apps/patient/src/lib/speechService.ts:110`; `packages/schema/src/requests.ts:22` | `fe-patient`, `orchestrator` |
| `NON-BLOCKING` | **`N-3` — Unauthenticated Next.js bridge routes & hardcoded demo passcode auto-login**: `apps/doctor/app/api/*` expose unauthenticated in-memory session/consent/intake/teachback endpoints with `'http://localhost:5173'` fallback CORS, and `ensureDoctorAuth` auto-authenticates with `'vani-demo-2026'` whenever `NEXT_PUBLIC_API_BASE` is set without stored auth. Gate both behind an explicit dev/demo flag outside local development. | `apps/doctor/app/api/sessions/route.ts:1-11`; `apps/doctor/app/api/sessions/[id]/route.ts:18-157`; `apps/doctor/app/api/consent/route.ts:1-54`; `apps/doctor/app/api/intake/route.ts:1-38`; `apps/doctor/app/api/teachback/route.ts:1-124`; `apps/doctor/lib/cors.ts:14-25`; `apps/doctor/lib/backendTransport.ts:28-29,183-199`; `apps/doctor/app/login/page.tsx:22` | `fe-doctor` |
| `NON-BLOCKING` | **`N-4` — Unused `CLINIC_PASSCODE_SALT` & WebSocket query-string token hygiene**: `CLINIC_PASSCODE_SALT` is declared in Worker `Env` but unused in `clinics.ts` (unsalted SHA-256 comparison). WebSocket upgrades carry `token`/`sessionToken` in URL query parameters; ensure Cloudflare access logs redact query strings. | `workers/api/src/middleware/context.ts:20`; `workers/api/src/routes/clinics.ts:37-38`; `workers/api/src/middleware/auth.ts:152-158`; `packages/api-client/src/socket.ts:177`; `apps/patient/src/lib/speechService.ts:321-329` | `api-agent`, `client-agent` |
| `NON-BLOCKING` | **`N-5` — Reload during `awaiting_confirm` hydrates partial `funnelDraft.fields` locally**: `hydrateBridgeSession` reconstructs `funnelDraft.fields` from `GET /v1/sessions/:id/intake` with empty `associated`/`negatives`/`allergies`/`current_meds` because `GetIntakeResponseSchema` omits `fields`. Local `applyChipEdits` before confirm can temporarily drop non-complaint chips in UI (server D1 `POST /intake/confirm` still uses full `existing.fields`). | `apps/patient/src/App.tsx:207-234,702-721` | `fe-patient` |
| `NON-BLOCKING` | **`N-6` — Unescaped closing XML tag in Gemini user prompt**: `formatPatientIntakeUserMessage` interpolates `transcript` and `followupAnswers` directly between `<patient_transcript>` / `<followup_answers>` tags without escaping literal `</patient_transcript>` strings (mitigated by system instruction, `responseSchema`, `checkRefine`, and strict LLM boundary isolation). | `packages/refine/src/prompt.ts:80-96` | `refine-agent` |

---

## 9-Point Safety, Privacy & Architecture Audit Summary

1. **Safety Lock & Server-Side Revalidation**:
   - `POST /v1/sessions/:id/rx/lock` (`workers/api/src/routes/rx.ts:20-173`) enforces doctor auth, `Idempotency-Key` (`409 IDEMPOTENCY_CONFLICT`), and `validateLockedPrescription` (`workers/api/src/safety/validate.ts:78-232`): `403 VOICE_LOCK_PROHIBITED` for `triggerSource === 'voice'`, dictionary `drugId` + `drugName` verification (`422 RX_UNKNOWN_DRUG`), `allowedForms`, `allowedStrengths` (`422 RX_INVALID_STRENGTH`), `maxDailyMg` with `Math.max(1, item.slots.length)` for PRN (`422 RX_DOSE_EXCEEDS_LIMIT`), and duplicate/allergy acknowledgements (`422 RX_WARNING_UNACKNOWLEDGED`).
   - Doctor UI (`apps/doctor/app/patient/[id]/page.tsx:577-614,784-794,949-1012` & `apps/doctor/lib/dictationSource.ts:22-32,125-164`) blocks voice-lock phrases locally (`VOICE_LOCK_PROHIBITED`) and maps `ClinicalBrief` allergies via `buildAllergyAlertsFromBrief` (`page.tsx:142-192,402`).
2. **Rx Immutability & Version Isolation**:
   - D1 `rx_version` and `rx_item` `BEFORE UPDATE` triggers (`migrations/0001_init.sql:173-183`), atomic `N+1` locking (`workers/api/src/db/repo.ts:887-1004`), and `GET /rx/latest` (`ORDER BY version DESC LIMIT 1`) enforce immutability on the backend. On the frontend, `demoMode.ts` + `App.tsx` + `WaitingScreen.tsx` ensure live/token sessions initialize `rx` to `EMPTY_RX` and hide `demo-lock-btn` and `DemoDrawer` (`B-1` resolved).
3. **Funnel State Machine**:
   - `packages/funnel/src/intake-machine.ts:140-387` enforces `recorded -> transcribed -> awaiting_confirm -> delivered`, `INTAKE_STALE` (`409`) on older `rev`, idempotent `(rev, decision)` replay, 2-retry cap, and `120s` timeout. `workers/api/src/routes/sessions.ts:867-1148` + `repo.updateIntakeWithRevCheck` (`repo.ts:670-797`) enforce optimistic `WHERE session_id = ? AND rev = ?`. Legacy `POST /v1/sessions/:id/intake` (`sessions.ts:1223-1476`) now routes through deterministic `rules` refine, `detectUrgentFlags`, `transitionIntake`, and `updateIntakeWithRevCheck`, blocking overwrite of delivered intakes (`B-2` resolved). `TeachBackScreen.tsx:242-258,320-371` + `teachbackState.ts:178-373` guard against stale `rxVersion` and duplicate submits.
4. **LLM Boundary Isolation & Prompt Injection**:
   - **Zero imports** of `@vani/refine` or `providers/refine` in `packages/parser/**`, `packages/templates/**`, `packages/funnel/**`, `workers/api/src/safety/**`, `workers/api/src/routes/rx.ts`, or `/teachback`.
   - `workers/api/src/providers/refine/gemini-refine.ts:15-199` uses plain HTTPS `fetch` (`gemini-3.5-flash-lite`), `responseSchema`, `checkRefine` (8 deterministic checks), and falls back to `rulesRefine` (`source = 'rules'`). Patient text is tagged as untrusted data (`packages/refine/src/prompt.ts:7,80-96`; **see `N-6`**).
5. **Fallback Information Preservation**:
   - `RulesRefine` (`packages/refine/src/rules-refine.ts:281-307`) preserves lost numbers, drugs, and negations on `300`-grapheme compaction. `PendingTranslate` (`workers/api/src/providers/translate/pending-translate.ts`) and `unconfirmed` timeout (`sessions.ts:236-307`) preserve full Marathi brief, chips, and urgent flags. (**See `N-5`** for patient reload hydration.)
6. **PII, Auth, Logging & Legacy Routes**:
   - Zero raw audio, patient name, or phone stored (`migrations/0001_init.sql`); patient tokens SHA-256 hashed (`token_hash`); `intake.original_access` audited (`repo.ts:845-885`); only `console.error('Unhandled API error:', ...)` in `workers/api/src/middleware/error.ts:140`. (**See `N-3`** for `apps/doctor/app/api/*` and demo passcode fallback.)
7. **Worker CPU (~10 ms) & Streaming**:
   - `validateWavStream` (`workers/api/src/providers/stt/wav-validator.ts:239-372`) peeks `<=4 KB` via `ReadableStreamDefaultReader`; `MetaMuseStt` (`workers/api/src/providers/stt/meta-muse-stt.ts:59-155,434`) streams multipart `ReadableStream` with `duplex: 'half'`. Zero `arrayBuffer()`, `text()`, `blob()`, or base64 buffering on audio in `workers/api/src` or `workers/session-room/src`.
8. **KV, CORS & Tokens**:
   - `CONFIG_KV` (`workers/api/src/routes/catalog.ts`) caches only versioned catalog/templates with `ETag`/`304`; `corsMiddleware` (`workers/api/src/middleware/cors.ts`) enforces strict `ALLOWED_ORIGINS` (`403 FORBIDDEN`). (**See `N-4`** for `CLINIC_PASSCODE_SALT` & WS query token.)
9. **TTS & Google Deferral**:
   - `TTS_ENABLED="false"`, `TRANSLATE_PROVIDER="pending"` (`wrangler.toml:12-13`), `POST /v1/tts` -> `501 NOT_INTEGRATED` (`workers/api/src/routes/tts.ts:8-15`), `createTtsProvider` rejects `TTS_ENABLED=true`, and zero Google SDKs exist in any `package.json`. (**See `N-2`** for DPDP copy.)

---

## Verification Snapshot (Phase P3 Post-Fix)

- `pnpm --filter @vani/api test`: **PASSED** (`8` test files, `79 passed | 1 skipped (80)`, including `legacy-intake.test.ts` `2 passed`; `stt.test.ts` live `MetaMuseStt` smoke skipped without `META_API_KEY`)
- `pnpm --filter @vani/patient test` (`test:logic`): **PASSED** (3 test scripts passed: `marathiTemplates.test.ts`, `patientModules.test.ts`, `teachbackReducer.test.ts`)
- `pnpm --filter @vani/api typecheck` & `pnpm --filter @vani/patient typecheck`: **PASSED**
- `pnpm vitest run --config tests/vitest.config.ts`: **PASSED** (`3` test files, `17 passed (17)`)
- Phase P2 full suite baseline (`pnpm test`, `pnpm --filter @vani/doctor test` `3/3`, `pnpm -r --parallel typecheck`, `pnpm -r --parallel lint`, `pnpm contract:check`, `pnpm size:check`, `pnpm eval:refine`, `pnpm e2e:demo`) **PASSED**; `pnpm live:muse` & `pnpm live:gemini` skipped cleanly without API keys.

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
| `MU-11` | Opt-in live Meta Muse conformance suite (`pnpm live:muse`) | `scripts/live-muse.ts` — skipped cleanly (`META_API_KEY` absent) | **UNVERIFIED-LIVE** |
