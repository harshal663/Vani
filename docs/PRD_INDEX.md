# PRD, Funnel & Muse Requirement Index (v2)

| ID | Summary | Owner | Files | Status |
| --- | --- | --- | --- | --- |
| PI-1 | QR zero-install Next.js patient page with session token | fe-patient | `frontend/patient/app/**`, `frontend/patient/src/App.tsx` | verified |
| PI-2 | Consent screen (`mr/hi/en`, Meta + Google disclosure) before recording | fe-patient, api-agent | `frontend/patient/**`, `backend/workers/api/src/routes/sessions.ts` | verified |
| PI-3 | Single mic button, PCM16 WAV capture (`MU-9`) & silence stop | fe-patient, client-agent | `frontend/patient/src/lib/speechService.ts`, `backend/packages/api-client/src/wav.ts` | verified |
| PI-4 | Follow-ups mapped by deterministic keyword rules (`mr/hi/en`) | templates-agent, api-agent | `backend/packages/templates/src/**`, `backend/workers/api/src/routes/sessions.ts` | verified |
| PI-5 | Chip confirmation, edit & re-record (`<=2` retries) | fe-patient, funnel-agent | `backend/packages/funnel/src/chips.ts`, `frontend/patient/**` | verified |
| PI-6 | Translation port & status badge (`pending` / `ready` / `unavailable_mismatch`) | ports-agent, funnel-agent, api-agent | `backend/workers/api/src/providers/translate/**`, `backend/packages/funnel/src/translation-check.ts` | verified |
| PI-7 | Tap fallback when mic blocked or STT unavailable | fe-patient | `frontend/patient/src/**` | verified |
| DR-1 | Auto-focused dictation box + `<500ms` parse | fe-doctor, parser-agent | `frontend/doctor/app/patient/[id]/page.tsx`, `backend/packages/parser/src/index.ts` | verified |
| DR-2 | Extract drug, strength, form, freq, timing, food, duration | parser-agent | `backend/packages/parser/src/extractor.ts` | verified |
| DR-3 | Accept English & Hinglish (`1-0-1`, `BD`, `subah shaam`, `x5d`) | parser-agent | `backend/packages/parser/src/extractor.ts` | verified |
| DR-4 | Missing fields turn card red; lock disabled | fe-doctor, parser-agent, api-agent | `frontend/doctor/**`, `backend/workers/api/src/safety/validate.ts` | verified |
| DR-5 | Unknown drug hard stop + up to 3 nearest matches | parser-agent, fe-doctor | `backend/packages/parser/src/dictionary.ts`, `frontend/doctor/**` | verified |
| DR-6 | Spoken `"Vani"` edit commands with diff chip & undo | parser-agent, fe-doctor | `backend/packages/parser/src/edits.ts`, `frontend/doctor/**` | verified |
| DR-7 | Patient brief side panel updated via socket | fe-doctor, do-agent | `frontend/doctor/**`, `backend/workers/session-room/**` | verified |
| DR-8 | Duplicate drug & allergy amber warnings requiring ack | api-agent, fe-doctor | `backend/workers/api/src/safety/validate.ts`, `frontend/doctor/**` | verified |
| DR-9 | Manual Safety Lock (`tap`/`Ctrl+Enter`); voice prohibited | api-agent, fe-doctor | `backend/workers/api/src/routes/sessions.ts`, `frontend/doctor/**` | verified |
| DR-10 | Immutable locked Rx (`summary_400`, `dictation_raw`); version `N+1` on amend | db-agent, api-agent, funnel-agent | `backend/workers/api/src/db/**`, `backend/packages/funnel/src/rx-summary.ts` | verified |
| DR-11 | `DictationSource` interface (`TextAreaSource` now) | fe-doctor | `frontend/doctor/lib/dictationSource.ts` | verified |
| DR-12 | Doctor views per-medicine teach-back result | fe-doctor, api-agent | `frontend/doctor/**`, `backend/workers/api/src/routes/sessions.ts` | verified |
| CP-1 | Patient page updates `<3s` on lock via DO WebSocket | do-agent, client-agent, fe-patient | `backend/workers/session-room/**`, `backend/packages/api-client/src/socket.ts` | verified |
| CP-2 | Care plan cards with form icon, Sun/Moon strip, food, days | fe-patient | `frontend/patient/src/components/MedicineCard.tsx` | verified |
| CP-3 | Template sentences spoken via Chirp 3 HD TTS (`kind`-only `/v1/tts` + R2 cache + pre-rendered fallback) | tts-agent, templates-agent, fe-patient | `backend/workers/api/src/providers/tts/**`, `backend/workers/api/src/routes/tts.ts`, `frontend/patient/src/lib/ttsClient.ts` | verified |
| CP-4 | Offline replay via service worker cache | fe-patient | `frontend/patient/public/sw.js` | verified |
| CP-5 | Share with family WhatsApp deep link | fe-patient | `frontend/patient/**` | verified |
| CP-6 | Large-font high-contrast voice-first UI, no login | fe-patient | `frontend/patient/**` | verified |
| TB-1 | One question per medicine in patient language | templates-agent, fe-patient | `backend/packages/templates/**`, `frontend/patient/**` | verified |
| TB-2 | Voice or tap answer scored deterministically (`mr`/`hi`/`en` keyword packs) | templates-agent, api-agent | `backend/packages/templates/src/scorer.ts`, `backend/workers/api/src/routes/sessions.ts` | verified |
| TB-3 | Pass affirmation; miss replays & re-asks once | templates-agent, fe-patient | `backend/packages/templates/src/scorer.ts`, `frontend/patient/**` | verified |
| TB-4 | Second miss flags `needs_human` on doctor/clinic screen | api-agent, do-agent, fe-doctor | `backend/workers/api/src/routes/sessions.ts`, `frontend/doctor/app/page.tsx` | verified |
| TB-5 | Store each medicine teach-back result in D1 | db-agent, api-agent | `backend/migrations/**`, `backend/workers/api/src/db/repo.ts` | verified |
| CD-1 | Dashboard counts: visits, locked Rx, teach-back rates, brief badges | api-agent, fe-doctor | `backend/workers/api/src/routes/dashboard.ts`, `frontend/doctor/app/dashboard/page.tsx` | verified |
| CD-2 | Export CSV via `/v1/dashboard?format=csv` | api-agent | `backend/workers/api/src/routes/dashboard.ts` | verified |
| PR-1 | Consent version & timestamp stored per session | db-agent, api-agent | `backend/workers/api/src/routes/sessions.ts` | verified |
| PR-2 | Zero raw audio stored; raw transcripts audited & purged | muse-agent, db-agent, api-agent | `backend/workers/api/src/providers/stt/**`, `backend/workers/api/src/db/**` | verified |
| PR-3 | Scheduled retention purge Cron Trigger & DO alarms | db-agent, do-agent, api-agent | `backend/workers/api/src/index.ts`, `backend/workers/session-room/**` | verified |
| PR-4 | Patient/doctor `DELETE /v1/sessions/:id` | api-agent, fe-patient | `backend/workers/api/src/routes/sessions.ts`, `frontend/patient/**` | verified |
| FN-1 | Structured refine (`llm` / `rules` / `rules-short`) via Gemini 3.5 Flash-Lite or Rules | refine-agent | `backend/packages/refine/**`, `backend/workers/api/src/providers/refine/**` | verified |
| FN-2 | Deterministic fidelity checks (`NUM_*`, `DRUG_*`, `NEG_LOST`, `TOO_LONG`, `SCRIPT_MISMATCH`, `EMPTY`) | refine-agent, parser-agent | `backend/packages/refine/src/checks.ts`, `backend/packages/parser/**` | verified |
| FN-3 | Automatic deterministic `RulesRefine` fallback on error or failed check | refine-agent | `backend/packages/refine/src/rules-refine.ts` | verified |
| FN-4 | Short-input (`<=250` graphemes) skips LLM (`rules-short`) | refine-agent | `backend/packages/refine/**` | verified |
| FN-5 | Chip confirmation UI & API (`approve` / `edit` / `reject`) | funnel-agent, fe-patient, api-agent | `backend/packages/funnel/src/chips.ts`, `frontend/patient/**` | verified |
| FN-6 | Chip edit regenerates clean Marathi text via template (no LLM) | funnel-agent | `backend/packages/funnel/src/chips.ts` | verified |
| FN-7 | Reject limit (`<=2` retries) & timeout delivers brief with badge `unconfirmed` | funnel-agent, do-agent, api-agent | `backend/packages/funnel/src/intake-machine.ts`, `backend/workers/session-room/**` | verified |
| FN-8 | `TranslatePort` (`GoogleTranslate`/`PendingTranslate`/`FixtureTranslate`), speculative start, entity mismatch check | ports-agent, funnel-agent, api-agent | `backend/workers/api/src/providers/translate/**`, `backend/packages/funnel/src/translation-check.ts` | verified |
| FN-9 | Doctor brief badges, urgent flags first, audited `"show original"` raw transcript | api-agent, fe-doctor, db-agent | `backend/workers/api/src/routes/sessions.ts`, `frontend/doctor/**` | verified |
| FN-10 | Deterministic urgent attention flags (`mr`/`hi`/`en`, doctor-only, `NEEDS_CLINICAL_REVIEW`) | templates-agent | `backend/packages/templates/src/**` | verified |
| FN-11 | Deterministic `summary_400` (`<=400` chars) stored alongside `dictation_raw` on lock | funnel-agent, db-agent, api-agent | `backend/packages/funnel/src/rx-summary.ts`, `backend/workers/api/src/routes/sessions.ts` | verified |
| FN-12 | Intake, rx summary, and raw-transcript audit columns & retention purge in D1 | db-agent | `backend/migrations/**`, `backend/workers/api/src/db/**` | verified |
| FN-13 | Refine eval harness (`scripts/eval-refine.ts`, >=30 utterances) | refine-agent | `scripts/eval-refine.ts`, `tests/fixtures/refine-eval.json` | verified |
| FN-14 | Opt-in live scripts (`pnpm live:muse`, `pnpm live:gemini`) + runbook | muse-agent, refine-agent, orchestrator | `scripts/live-*.ts`, `docs/POST_BUILD_RUNBOOK.md` | verified |
| MU-1 | WAV header validation (`RIFF/WAVE`, PCM16, mono, `16kHz`/`24kHz`, chunk walk `<=4KB`) | muse-agent | `backend/workers/api/src/providers/stt/wav-validator.ts` | verified |
| MU-2 | Cap enforcement (`<=32MB`, `<=600s` Muse cap, endpoint max seconds, lying header check) | muse-agent | `backend/workers/api/src/providers/stt/**` | verified |
| MU-3 | True `ReadableStream` passthrough without `arrayBuffer`/`text`/`blob` buffering | muse-agent | `backend/workers/api/src/providers/stt/**` | verified |
| MU-4 | `STT_LANGUAGES` bias parameter per documented Meta Muse spec | muse-agent | `backend/workers/api/src/providers/stt/**`, `docs/PROVIDERS/meta-muse.md` | verified |
| MU-5 | Deterministic `buildKeywords(dictionary, mode)` biasing (Latin + Devanagari + time/food) | muse-agent | `backend/workers/api/src/providers/stt/**` | verified |
| MU-6 | `15s` abort timeout, 1 jittered retry on `5xx`/network, no retry on `4xx`, `429` `Retry-After` | muse-agent | `backend/workers/api/src/providers/stt/**` | verified |
| MU-7 | Canonical `problem+json` STT error mapping (`STT_*`) without upstream leak | muse-agent | `backend/workers/api/src/providers/stt/**` | verified |
| MU-8 | Race-safe per-session `MAX_STT_SECONDS_PER_SESSION` budget in `SessionRoom` DO | do-agent, muse-agent | `backend/workers/session-room/**` | verified |
| MU-9 | Browser `encodeWav16k` (mono, resample to 16kHz, RMS silence trim/auto-stop, Safari prefix) | client-agent | `backend/packages/api-client/src/wav.ts` | verified |
| MU-10 | Transcript normalization (NFC, zero-width strip, Devanagari->ASCII copy, `turns[]`, `detectedLanguage`) | muse-agent | `backend/workers/api/src/providers/stt/**` | verified |
| MU-11 | Opt-in live Muse accuracy & conformance suite (`pnpm live:muse`, `synthetic` 15-sample median CER 0.077; live 8-bit reject + bias accept; real human recordings pending) | muse-agent | `scripts/live-muse.ts`, `tests/live/report.md`, `docs/POST_BUILD_RUNBOOK.md` | verified-synthetic |
