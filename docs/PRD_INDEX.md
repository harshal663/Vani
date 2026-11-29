# PRD, Funnel & Muse Requirement Index (v2)

| ID | Summary | Owner | Files | Status |
| --- | --- | --- | --- | --- |
| PI-1 | QR zero-install Next.js patient page with session token | fe-patient | `apps/patient/app/**`, `apps/patient/src/App.tsx` | in_progress |
| PI-2 | Consent screen (`mr/hi/en`, Meta + Google disclosure) before recording | fe-patient, api-agent | `apps/patient/**`, `workers/api/src/routes/sessions.ts` | in_progress |
| PI-3 | Single mic button, PCM16 WAV capture (`MU-9`) & silence stop | fe-patient, client-agent | `apps/patient/src/lib/speechService.ts`, `packages/api-client/src/wav.ts` | in_progress |
| PI-4 | Follow-ups mapped by deterministic keyword rules (`mr/hi/en`) | templates-agent, api-agent | `packages/templates/src/**`, `workers/api/src/routes/sessions.ts` | in_progress |
| PI-5 | Chip confirmation, edit & re-record (`<=2` retries) | fe-patient, funnel-agent | `packages/funnel/src/chips.ts`, `apps/patient/**` | todo |
| PI-6 | Translation port & status badge (`pending` / `ready` / `unavailable_mismatch`) | ports-agent, funnel-agent, api-agent | `workers/api/src/providers/translate/**`, `packages/funnel/src/translation-check.ts` | todo |
| PI-7 | Tap fallback when mic blocked or STT unavailable | fe-patient | `apps/patient/src/**` | done |
| DR-1 | Auto-focused dictation box + `<500ms` parse | fe-doctor, parser-agent | `apps/doctor/app/patient/[id]/page.tsx`, `packages/parser/src/index.ts` | done |
| DR-2 | Extract drug, strength, form, freq, timing, food, duration | parser-agent | `packages/parser/src/extractor.ts` | done |
| DR-3 | Accept English & Hinglish (`1-0-1`, `BD`, `subah shaam`, `x5d`) | parser-agent | `packages/parser/src/extractor.ts` | done |
| DR-4 | Missing fields turn card red; lock disabled | fe-doctor, parser-agent, api-agent | `apps/doctor/**`, `workers/api/src/safety/validate.ts` | done |
| DR-5 | Unknown drug hard stop + up to 3 nearest matches | parser-agent, fe-doctor | `packages/parser/src/dictionary.ts`, `apps/doctor/**` | done |
| DR-6 | Spoken `"Vani"` edit commands with diff chip & undo | parser-agent, fe-doctor | `packages/parser/src/edits.ts`, `apps/doctor/**` | done |
| DR-7 | Patient brief side panel updated via socket | fe-doctor, do-agent | `apps/doctor/**`, `workers/session-room/**` | in_progress |
| DR-8 | Duplicate drug & allergy amber warnings requiring ack | api-agent, fe-doctor | `workers/api/src/safety/validate.ts`, `apps/doctor/**` | done |
| DR-9 | Manual Safety Lock (`tap`/`Ctrl+Enter`); voice prohibited | api-agent, fe-doctor | `workers/api/src/routes/sessions.ts`, `apps/doctor/**` | done |
| DR-10 | Immutable locked Rx (`summary_400`, `dictation_raw`); version `N+1` on amend | db-agent, api-agent, funnel-agent | `workers/api/src/db/**`, `packages/funnel/src/rx-summary.ts` | todo |
| DR-11 | `DictationSource` interface (`TextAreaSource` now) | fe-doctor | `apps/doctor/lib/dictationSource.ts` | done |
| DR-12 | Doctor views per-medicine teach-back result | fe-doctor, api-agent | `apps/doctor/**`, `workers/api/src/routes/sessions.ts` | done |
| CP-1 | Patient page updates `<3s` on lock via DO WebSocket | do-agent, client-agent, fe-patient | `workers/session-room/**`, `packages/api-client/src/socket.ts` | done |
| CP-2 | Care plan cards with form icon, Sun/Moon strip, food, days | fe-patient | `apps/patient/src/components/MedicineCard.tsx` | done |
| CP-3 | Template sentences (TTS deferred with `"audio coming later"` badge) | templates-agent, fe-patient | `packages/templates/**`, `apps/patient/**` | in_progress |
| CP-4 | Offline replay via service worker cache | fe-patient | `apps/patient/public/sw.js` | done |
| CP-5 | Share with family WhatsApp deep link | fe-patient | `apps/patient/**` | done |
| CP-6 | Large-font high-contrast voice-first UI, no login | fe-patient | `apps/patient/**` | done |
| TB-1 | One question per medicine in patient language | templates-agent, fe-patient | `packages/templates/**`, `apps/patient/**` | in_progress |
| TB-2 | Voice or tap answer scored deterministically (`mr`/`hi`/`en` keyword packs) | templates-agent, api-agent | `packages/templates/src/scorer.ts`, `workers/api/src/routes/sessions.ts` | in_progress |
| TB-3 | Pass affirmation; miss replays & re-asks once | templates-agent, fe-patient | `packages/templates/src/scorer.ts`, `apps/patient/**` | done |
| TB-4 | Second miss flags `needs_human` on doctor/clinic screen | api-agent, do-agent, fe-doctor | `workers/api/src/routes/sessions.ts`, `apps/doctor/app/page.tsx` | done |
| TB-5 | Store each medicine teach-back result in D1 | db-agent, api-agent | `migrations/**`, `workers/api/src/db/repo.ts` | done |
| CD-1 | Dashboard counts: visits, locked Rx, teach-back rates, brief badges | api-agent, fe-doctor | `workers/api/src/routes/dashboard.ts`, `apps/doctor/app/dashboard/page.tsx` | in_progress |
| CD-2 | Export CSV via `/v1/dashboard?format=csv` | api-agent | `workers/api/src/routes/dashboard.ts` | done |
| PR-1 | Consent version & timestamp stored per session | db-agent, api-agent | `workers/api/src/routes/sessions.ts` | done |
| PR-2 | Zero raw audio stored; raw transcripts audited & purged | muse-agent, db-agent, api-agent | `workers/api/src/providers/stt/**`, `workers/api/src/db/**` | in_progress |
| PR-3 | Scheduled retention purge Cron Trigger & DO alarms | db-agent, do-agent, api-agent | `workers/api/src/index.ts`, `workers/session-room/**` | in_progress |
| PR-4 | Patient/doctor `DELETE /v1/sessions/:id` | api-agent, fe-patient | `workers/api/src/routes/sessions.ts`, `apps/patient/**` | done |
| FN-1 | Structured refine (`llm` / `rules` / `rules-short`) via Gemini 3.5 Flash-Lite or Rules | refine-agent | `packages/refine/**`, `workers/api/src/providers/refine/**` | todo |
| FN-2 | Deterministic fidelity checks (`NUM_*`, `DRUG_*`, `NEG_LOST`, `TOO_LONG`, `SCRIPT_MISMATCH`, `EMPTY`) | refine-agent, parser-agent | `packages/refine/src/checks.ts`, `packages/parser/**` | todo |
| FN-3 | Automatic deterministic `RulesRefine` fallback on error or failed check | refine-agent | `packages/refine/src/rules-refine.ts` | todo |
| FN-4 | Short-input (`<=250` graphemes) skips LLM (`rules-short`) | refine-agent | `packages/refine/**` | todo |
| FN-5 | Chip confirmation UI & API (`approve` / `edit` / `reject`) | funnel-agent, fe-patient, api-agent | `packages/funnel/src/chips.ts`, `apps/patient/**` | todo |
| FN-6 | Chip edit regenerates clean Marathi text via template (no LLM) | funnel-agent | `packages/funnel/src/chips.ts` | todo |
| FN-7 | Reject limit (`<=2` retries) & timeout delivers brief with badge `unconfirmed` | funnel-agent, do-agent, api-agent | `packages/funnel/src/intake-machine.ts`, `workers/session-room/**` | todo |
| FN-8 | `TranslatePort` (`PendingTranslate`/`FixtureTranslate`), speculative start, entity mismatch check | ports-agent, funnel-agent, api-agent | `workers/api/src/providers/translate/**`, `packages/funnel/src/translation-check.ts` | todo |
| FN-9 | Doctor brief badges, urgent flags first, audited `"show original"` raw transcript | api-agent, fe-doctor, db-agent | `workers/api/src/routes/sessions.ts`, `apps/doctor/**` | todo |
| FN-10 | Deterministic urgent attention flags (`mr`/`hi`/`en`, doctor-only, `NEEDS_CLINICAL_REVIEW`) | templates-agent | `packages/templates/src/**` | todo |
| FN-11 | Deterministic `summary_400` (`<=400` chars) stored alongside `dictation_raw` on lock | funnel-agent, db-agent, api-agent | `packages/funnel/src/rx-summary.ts`, `workers/api/src/routes/sessions.ts` | todo |
| FN-12 | Intake, rx summary, and raw-transcript audit columns & retention purge in D1 | db-agent | `migrations/**`, `workers/api/src/db/**` | todo |
| FN-13 | Refine eval harness (`scripts/eval-refine.ts`, >=30 utterances) | refine-agent | `scripts/eval-refine.ts`, `tests/fixtures/refine-eval.json` | todo |
| FN-14 | Opt-in live scripts (`pnpm live:muse`, `pnpm live:gemini`) + runbook | muse-agent, refine-agent, orchestrator | `scripts/live-*.ts`, `docs/POST_BUILD_RUNBOOK.md` | todo |
| MU-1 | WAV header validation (`RIFF/WAVE`, PCM16, mono, `16kHz`/`24kHz`, chunk walk `<=4KB`) | muse-agent | `workers/api/src/providers/stt/wav-validator.ts` | todo |
| MU-2 | Cap enforcement (`<=32MB`, `<=600s` Muse cap, endpoint max seconds, lying header check) | muse-agent | `workers/api/src/providers/stt/**` | todo |
| MU-3 | True `ReadableStream` passthrough without `arrayBuffer`/`text`/`blob` buffering | muse-agent | `workers/api/src/providers/stt/**` | todo |
| MU-4 | `STT_LANGUAGES` bias parameter per documented Meta Muse spec | muse-agent | `workers/api/src/providers/stt/**`, `docs/PROVIDERS/meta-muse.md` | todo |
| MU-5 | Deterministic `buildKeywords(dictionary, mode)` biasing (Latin + Devanagari + time/food) | muse-agent | `workers/api/src/providers/stt/**` | todo |
| MU-6 | `15s` abort timeout, 1 jittered retry on `5xx`/network, no retry on `4xx`, `429` `Retry-After` | muse-agent | `workers/api/src/providers/stt/**` | todo |
| MU-7 | Canonical `problem+json` STT error mapping (`STT_*`) without upstream leak | muse-agent | `workers/api/src/providers/stt/**` | todo |
| MU-8 | Race-safe per-session `MAX_STT_SECONDS_PER_SESSION` budget in `SessionRoom` DO | do-agent, muse-agent | `workers/session-room/**` | todo |
| MU-9 | Browser `encodeWav16k` (mono, resample to 16kHz, RMS silence trim/auto-stop, Safari prefix) | client-agent | `packages/api-client/src/wav.ts` | todo |
| MU-10 | Transcript normalization (NFC, zero-width strip, Devanagari->ASCII copy, `turns[]`, `detectedLanguage`) | muse-agent | `workers/api/src/providers/stt/**` | todo |
| MU-11 | Opt-in live Muse accuracy & conformance suite (`pnpm live:muse`) | muse-agent | `scripts/live-muse.ts`, `docs/POST_BUILD_RUNBOOK.md` | todo |
