# Vani Bugfix Review (`vani-bugfix-1`)

**Verdict:** `PASS` (`0 BLOCKING`, `0 HIGH`, `0 CONTRACT_DRIFT`)  
**Scope:** Phases P0–P4 covering B1 (`consent` audio & punctuation), B2 (`STT` capture, `languageBias`, `U+200D` ZWJ preservation), B3 (`intake_confirm` auto-speech removal, state freshness, & `REFINE_SKIP_MAX_GRAPHEMES`), and B4 (opt-in dev observability & telemetry).

---

## 1. Security, Secrets & Dev-Flag Defaults Audit

| Check | Expected | Verified Result | Evidence |
| --- | --- | --- | --- |
| Built `vani-api` default `DEBUG_TRACE` | `false`, `/dev/trace/:sessionId` returns `404` | `PASS` (`404`) | `curl -s -o /dev/null -w "status=%{http_code}" http://127.0.0.1:8787/dev/trace/sess_check` -> `status=404`; route guarded by `env.DEBUG_TRACE === 'true'` + `requireDoctorAuth` in `backend/workers/api/src/debug/routes.ts` & `backend/workers/api/src/debug/__tests__/trace.test.ts` (`4/4` pass). |
| Built `vani-patient` & `vani-doctor` dev UI flags | `NEXT_PUBLIC_DEBUG_AUDIO=false`, `NEXT_PUBLIC_SHOW_PROVIDER_BANNER=false` | `PASS` (`0` matches) | `curl -s http://127.0.0.1:3000/` & `http://127.0.0.1:3001/` return `0` matches for `debug-audio-panel` / `provider-banner`; `docker-compose.yml` defaults all three flags to `false`. |
| Repo & container log secret scan | `0` real keys, `0` raw transcripts in logs | `PASS` (`0` leaks) | Pattern scan (`LLM_2392`, `AQ.Ab8`, `AIza*`) across `backend/`, `frontend/`, `scripts/`, `tests/`, `docs/`, `docker/`, `wrangler.toml`, `docker-compose.yml`, `.env.example` matched only explicit synthetic test constants `FAKE_TTS_API_KEY` / `FAKE_GEMINI_API_KEY` in `trace.test.ts`; `docker logs vani-api` scan returned `0` secret or transcript hits. |
| Git & Docker ignore hygiene | Captures, samples, and `.env` files ignored | `PASS` | `git check-ignore .debug-captures .env .dev.vars tests/live/samples` exits `0` for all four paths; `.gitignore` and `.dockerignore` exclude `.debug-captures`. Note: `.dockerignore` previously excluded `frontend/patient/public/tts`, causing container `404`s on prerendered MP3s until removed in P4. |

---

## 2. Non-Negotiables & Bugfix Invariant Audit

1. **Consent Audio (`B1`) & TTS Abuse Guard:**
   - Canonical consent strings in `backend/packages/templates/src/library.ts` (`mr`, `hi`, `en`) and `frontend/patient/src/lib/i18n.ts` match byte-for-byte with zero `/` slashes and zero ASCII `.` periods inside Devanagari text (`@vani/templates test`: `148` pass; `bugfixModules.test.ts`: pass).
   - `frontend/patient/src/screens/ConsentScreen.tsx` never calls `onSpeak(t.spokenText)` (`speechSynthesis`) automatically or on click; `frontend/patient/src/App.tsx` sets `preferPrerendered: promptId === "consent"` and uses `templateLibrary.version` matching active `toLangCode(lang)` (eliminating a cross-language `1.0.0-mr/hi-IN` race discovered during live testing).
   - `POST /v1/tts` free-text abuse guard still rejects arbitrary `text` with `422 TTS_TEXT_NOT_ALLOWED` (verified live in `tests/live/bugfix.spec.ts` R1 and unit tests).
   - `scripts/tts-prerender.ts` regenerated `mr/hi/en` `consent.mp3` (`418` charged chars) and `pnpm tts:verify --roundtrip` passed (`24/24` static checks; live STT roundtrip CER: `mr-IN=0.000`, `hi-IN=0.007`, `en-IN=0.000`).

2. **STT Pipeline & Honest Meta Muse Reporting (`B2`):**
   - `backend/packages/api-client/src/wav.ts` sets `autoGainControl: false`, `echoCancellation: false`, `noiseSuppression: false`, `DEFAULT_NOISE_CALIBRATION_MS = 300`, `DEFAULT_MIN_SPEECH_MS = 1000`, `DEFAULT_SILENCE_STOP_MS = 3000`, and `trimSilence` `padMs = 200` (`@vani/api-client test`: `12/12` pass). Live fake-mic captures dropped hard PCM16 clipping from `5/6` captures (`BEFORE`) to `0/6` (`AFTER`).
   - `backend/workers/api/src/routes/sessions.ts` & `keywords.ts` pass `session.lang`-scoped `languageBias` (`['Marathi']` | `['Hindi']` | `['English']`) and suppress Devanagari/drug keywords where unsafe (`synth-tb-en-01` CER improved `0.8929 -> 0.0000` live).
   - `backend/workers/api/src/providers/stt/normalize.ts` retains `U+200D` ZWJ in raw `text` while `frontend/patient/src/lib/speechService.ts` returns raw `res.text || res.normalizedText` (`stt.test.ts`: `42/42` pass).
   - `docs/PROVIDERS/meta-muse.md` and `docs/REVIEW-MUSE.md` honestly report Muse limits on code-switched synthetic audio (`synth-mix-02` CER `0.5490` app / `0.3922` direct) and mark real-mic clinic accuracy unverified pending 5 real user WAVs (`pnpm stt:lab`).

3. **Confirmation Screen Silence, State Freshness & Fidelity (`B3` & `B4`):**
   - `frontend/patient/src/screens/IntakeScreen.tsx` omits any auto-speech on `intake_confirm`, cancels speaking on entry, and omits `onReplay` on `ChipConfirmCard`, while `TranscriptConfirmCard.tsx` adds a polite visual `confirm-ready-notice`. Live spy tests confirmed `0` `speechSynthesis.speak` and `0` `HTMLAudioElement.play` calls across `intake_confirm` mount and chip edits.
   - `App.tsx` synchronously sets `setFunnelDraft(null)`, resets `setIntake({ ...INITIAL_INTAKE })`, increments `intakeResetKey`, and cancels `resultTimerRef` on `reject` (`R2` verified `rev 1 -> 4` with zero stale symptom/duration leakage).
   - `backend/packages/refine/src/checks.ts` relaxed `DRUG_LOST` solely for negated drugs explicitly present in both `fields.negatives` and `clean_mr` when `hasNegationMarker(raw)` is true, backed by paired good/bad tests in `checks.test.ts` (`73/73` pass). `rules-refine.ts` `buildCompactSummary` was hardened so compacted fallback summaries preserve `missingNums`, `missingDrugs`, and negation markers cleanly even below `REFINE_HARD_CAP_GRAPHEMES` (`eval:refine`: `100%` fidelity pass across 30 utterances).
   - `REFINE_SHORT_SKIP_GRAPHEMES` remains `250` default (`wrangler.toml` / `checks`) with `REFINE_SKIP_MAX_GRAPHEMES` configurable via `env` (`25` in `.env` during live dev verification).

---

## 3. Live Verification Non-Flakiness & Contract Check

- `tests/live/bugfix.spec.ts` (`R1`–`R4`) executed twice consecutively against the rebuilt Docker stack: **Run 1 (`4/4` pass)** and **Run 2 (`4/4` pass)**, `0` skips, `0` retries.
- `pnpm contract:check`, `pnpm size:check`, `pnpm e2e:demo`, `pnpm typecheck`, `pnpm lint`, and `pnpm test` all pass with zero contract or OpenAPI schema changes (`docs/CONTRACTS/` unchanged).
