# Vani Phase P7 Go-Live Security & Readiness Review

- **Reviewer**: `review-agent` (Phase P7 Go-Live Audit)
- **Overall Verdict**: **APPROVED** (0 `BLOCKING` findings; 9 `ADVISORY` items for production hardening and post-go-live hygiene)

---

## Audit Checklist

| # | Audit Area | Status | Evidence Summary |
| --- | --- | --- | --- |
| 1 | Secret handling (repo, compose, Dockerfiles, `.gitignore`, logs, reports) | **ADVISORY** | Zero tracked `.env`/`.dev.vars`/`.live-budget.json` files; zero `AIza`/`LLM_`/`AQ.`/`sk-` in source; non-root `uid=1000(node)`; `CLEAN_IMAGE_ENV`; `127.0.0.1` ports. Advisories: key rotation post-go-live, prod demo passcode hardening, tracked `.next/` cleanup. |
| 2 | TTS abuse guard (`POST /v1/tts` & `GET /v1/tts/audio/:key`) | **ADVISORY** | Raw `text` rejected (`422 TTS_TEXT_NOT_ALLOWED`); strict `rx_item` / `prompt` allowlist; session/role auth; R2 SHA-256 cache (`X-Cache: HIT/MISS`); per-session rate limit (`429 TTS_QUOTA`). Advisories: isolate-local rate-limit map; optional `voice` field lacks server allowlist. |
| 3 | CORS / `ALLOWED_ORIGINS` enforcement | **ADVISORY** | Exact-match `Set` allowlist (`403 FORBIDDEN` `problem+json` on mismatch, `Vary: Origin`, no `*`). Advisory: replace localhost origins in `wrangler.toml` before prod deploy; first-entry `ALLOWED_ORIGINS` order affects `patientUrl`. |
| 4 | LLM boundary & zero `@google/*` SDKs | **ADVISORY** | Zero `@google*` SDKs in workspace `package.json` files; plain HTTPS `fetch` to `gemini-3.5-flash-lite` (`x-goog-api-key` header, `8s` timeout, intake story only, schema + fidelity `rules` fallback). Advisory: L3 live probe saw 40% `http_429` rate-limit fallbacks (all fell back safely to `rules`). |
| 5 | Translation entity-check coverage | **ADVISORY** | `verifyTranslationEntities` validates Devanagari/ASCII digits, `NUMBER_WORDS`, and dictionary drug names (incl. `<=3` char aliases) before `ready`, invalidating speculative cache on `cleanMr` edits. Advisories: isolate-local speculative map; case-sensitive `<=3` char Latin aliases. |
| 6 | Upstream error mapping & privacy | **ADVISORY** | `problem+json` mapping and safe fallbacks (`rules` / `unavailable`) across STT, Refine, Translate, TTS; upstream bodies canceled and redacted; API keys never leaked. Advisory: no standalone Playwright outage-injection spec committed in `tests/`. |
| 7 | Budget enforcement & browser isolation | **ADVISORY** | `scripts/live-budget.ts` caps enforced in CLI live scripts; zero provider keys or upstream provider hosts in frontend/client code (`b-no-secret-leaks: PASS`). Advisory: Playwright live suite relies on Worker session/rate caps rather than `.live-budget.json` writes. |

---

## BLOCKING Findings

None.

---

## ADVISORY Findings

### 1. Operator Key Rotation Post-Go-Live (Area 1 — Secrets)
- **Files**: `.env` (gitignored), `.env.example:7-13`, `scripts/set-keys.sh:50-56`
- **Observation**: `META_API_KEY` and `GEMINI_API_KEY` were supplied in operator chat/prompt context earlier and stored in local `.env` (verified gitignored by `.gitignore:49-50` and excluded by `.dockerignore:11`).
- **Recommendation**: Rotate `META_API_KEY` and `GEMINI_API_KEY` (and regenerate `SESSION_SECRET` / `CLINIC_PASSCODE_SALT` via `openssl rand -hex 32`) after Phase P7 Go-Live verification and before production deployment.

### 2. Demo Passcode Override & Auto-Login in Production (Area 1 — Secrets / Auth)
- **Files**: `backend/workers/api/src/routes/clinics.ts:39-43`, `backend/migrations/0002_seed.sql:2-20`, `frontend/doctor/lib/backendTransport.ts:28-29,183-193`
- **Observation**: `clinics.ts:39-43` allows `CLINIC_DEMO_PASSCODE` override when `clinic.id.startsWith('clinic_demo_')`, and `backendTransport.ts:29,183-193` auto-authenticates against `clinic_demo_pune` using `DEFAULT_DEMO_PASSCODE = 'vani-demo-2026'` when `NEXT_PUBLIC_API_BASE` is set.
- **Recommendation**: Do not seed `clinic_demo_*` rows or set `CLINIC_DEMO_PASSCODE` / `NEXT_PUBLIC_CLINIC_DEMO_PASSCODE` in production, and disable the automatic demo login fallback for production builds.

### 3. Pre-existing Next.js Build Artifacts Tracked in Git (Area 1 — Repo Hygiene)
- **Files**: `.gitignore:21`, `frontend/doctor/.next/*`, `frontend/patient/.next/*`
- **Observation**: Although `frontend/*/.next/` is listed in `.gitignore:21`, `git ls-files frontend/doctor/.next frontend/patient/.next` shows pre-existing `.next/` build files remain tracked in git (including `frontend/doctor/.next` and `frontend/patient/.next` entries in `git status`).
- **Recommendation**: Run `git rm -r --cached frontend/doctor/.next frontend/patient/.next` so `.gitignore` takes effect and build-time artifacts are not committed.

### 4. Isolate-Local TTS Rate Limit & Unconstrained `voice` Parameter (Area 2 — TTS Guard)
- **Files**: `backend/workers/api/src/routes/tts.ts:87,171-196,306-320,340`, `backend/packages/schema/src/requests.ts:91,100`
- **Observation**: `sessionRateLimits` (`tts.ts:87`) is an isolate-local `Map` (`60` req / `600`s) rather than a distributed Durable Object / KV counter, so limits reset across isolates or restarts. Additionally, optional `voice` (`requests.ts:91,100`) is passed to `ChirpHdTts` without a server-side allowlist (invalid voices still fail safely as `502 TTS_UPSTREAM_ERROR`).
- **Recommendation**: Restrict `voice` to configured `TTS_VOICE_*` / `DEFAULT_CHIRP_VOICES` values (or drop client-supplied `voice`) and back rate limits with DO/KV for multi-isolate production.

### 5. `wrangler.toml` `ALLOWED_ORIGINS` & `patientUrl` Origin Selection (Area 3 — CORS)
- **Files**: `wrangler.toml:8`, `docker-compose.yml:15`, `backend/workers/api/src/routes/sessions.ts:162-169,477-478`
- **Observation**: `wrangler.toml:8` defaults `ALLOWED_ORIGINS` to local dev origins starting with `http://localhost:5173`. `resolvePatientAppOrigin` (`sessions.ts:162-169`) uses the first entry in `ALLOWED_ORIGINS` to construct `patientUrl` / `qrPayload` (which works in Docker Compose because `docker-compose.yml:15` puts `http://localhost:3000` first, but defaults to `:5173` if Compose override is absent).
- **Recommendation**: Override `ALLOWED_ORIGINS` per production environment with `https://` patient origin listed first and localhost entries removed.

### 6. Gemini L3 Free-Tier `429` Fallback Rate (Area 4 — LLM Boundary)
- **Files**: `tests/live/gemini-report.md:6,10,48-60`, `backend/workers/api/src/providers/refine/gemini-refine.ts:244-254`
- **Observation**: In the 30-utterance live Gemini probe (`tests/live/gemini-report.md`), 12/30 calls hit upstream `http_429` (`REFINE_BLOCKED`, 40% fallback vs `<10%` target, yielding 87% fact recall). All 12 fell back cleanly to `rulesRefine` with `0` hallucinated facts (`NUM_INVENTED`/`DRUG_INVENTED = 0`) and `100%` fidelity pass rate.
- **Recommendation**: Pace batch evaluation requests or ensure production Gemini tier quota matches expected OPD concurrency.

### 7. Isolate-Local Speculative Translation Map & Short Latin Alias Case-Sensitivity (Area 5 — Translation Check)
- **Files**: `backend/workers/api/src/routes/sessions.ts:91-154`, `backend/packages/funnel/src/translation-check.ts:53-104,152-158`
- **Observation**: `speculativeTranslationTasks` (`sessions.ts:91`) is an in-memory `Map` (safe across isolate switches because `takeOrRunVerifiedTranslation` recomputes on miss, though it may incur a duplicate translate call). In `translation-check.ts:153-156`, `<=3` char Latin drug aliases (`ORS`, `PCM`, `Pan`, `CTZ`, `LCZ`, `GTN`, `GP`, `O2`, `KZ`) match case-sensitively (`'u'`) to avoid false positives on words like `"pan"`, meaning lowercase `"ors"`/`"pcm"` would not match unless paired with a generic/Devanagari term; `NUMBER_WORDS` covers `1..15, 20, 30` (digits cover all numbers).
- **Recommendation**: Acceptable as designed; keep `ORS`/`PCM` uppercase in templates/prompts or consider uppercasing known abbreviations selectively if lowercase prose mentions arise.

### 8. Outage Probe Coverage Scope (Area 6 — Error Mapping & Privacy)
- **Files**: `tests/contract/contract.test.ts:471-564,784-860`, `tests/negative/non-negotiables.test.ts:588-650`, `backend/workers/api/src/providers/refine/__tests__/refine.test.ts:152-244`, `backend/workers/api/src/providers/translate/__tests__/google-translate.test.ts:152-264`, `backend/workers/api/src/routes/__tests__/tts-route.test.ts:358-421`
- **Observation**: Caller-reported Playwright outage probe results (`502`/`503` mapped cleanly, `rules` fallback, `unavailable`, `rx/lock` `201` unblocked) match the verified error-handling paths and Vitest contract/unit suites, though no dedicated Playwright outage-injection `.spec.ts` file is committed in `tests/`.
- **Recommendation**: Optionally commit an automated Playwright route-abort/502 outage spec in `tests/e2e/` for regression coverage.

### 9. CLI-Only `.live-budget.json` Accounting (Area 7 — Budget Enforcement)
- **Files**: `scripts/live-budget.ts:68-98`, `scripts/live-muse.ts:133-317`, `scripts/live-gemini.ts:122-141`, `scripts/tts-prerender.ts:130-167`, `tests/live/report-metrics.ts:5`
- **Observation**: `assertWithinLiveBudget` / `consumeLiveBudget` enforce hard caps in CLI live scripts, while browser-driven tests (`tests/live/golive.spec.ts`) read `.live-budget.json` for reporting (`report-metrics.ts`) and rely on Worker-side `MAX_STT_SECONDS_PER_SESSION=240` (DO) and `TTS_RATE_LIMIT_MAX=60` during test runs.
- **Recommendation**: Keep `.live-budget.json` monitored alongside provider billing alerts during manual or CI live runs.

---

## Detailed Verification Notes

### 1. Secret Handling & Container Hardening
- **Ignore rules**: `.gitignore:30-34,49-52` and `.dockerignore:11-20` exclude `.env*` (except `.env.example`), `.dev.vars*`, `.live-budget.json`, `tests/live/samples`, `test-results`, `playwright-report`, and `frontend/patient/public/tts`.
- **Example & Compose & Dockerfiles**: `.env.example:7-13` lists secret names only (`META_API_KEY=`, `GEMINI_API_KEY=`, `GOOGLE_TTS_API_KEY=`, `GOOGLE_TRANSLATE_API_KEY=`, `SESSION_SECRET=`, `CLINIC_PASSCODE_SALT=`, `CLINIC_DEV_PASSCODE=`). `docker-compose.yml:8-73` binds ports strictly to `127.0.0.1:{8787,3000,3001}`, passes `.env` (`env_file`, `required: false`) only to `api`, and passes only `NEXT_PUBLIC_API_BASE` / `NEXT_PUBLIC_PATIENT_APP_URL` to `patient` and `doctor`. `docker/api.Dockerfile:54`, `docker/patient.Dockerfile:57`, and `docker/doctor.Dockerfile:58` run as `USER node`. `docker/api-entrypoint.sh:14-61` writes `/app/.dev.vars` (`0600`) at runtime without echoing secret values.
- **Scripts & Reports**: `scripts/env-check.ts:84-93` outputs only key names and character counts; `scripts/set-keys.sh:40-56` uses `read -r -s` and `chmod 600 .env`; `tests/live/report.md`, `tests/live/gemini-report.md`, and `tests/live/e2e-report.md` contain zero API keys or bearer/session tokens.
- **Repo scan & runtime checks**: `git ls-files` shows zero `.env`, `.dev.vars`, or `.live-budget` files tracked. Grep across tracked source files (`:(exclude)frontend/*/.next/**`, `:(exclude)pnpm-lock.yaml`, `:(exclude)backend-reference/**`) found zero `AIza`, `LLM_`, `AQ.`, or `sk-` strings. Caller-verified Docker runtime checks confirmed all 3 containers run as `uid=1000(node)`, Docker image `.Config.Env` returned `CLEAN_IMAGE_ENV`, Compose ports are bound to `127.0.0.1:{8787,3000,3001}`, and `git ls-files` tracks zero secrets.

### 2. TTS Abuse Guard (`POST /v1/tts` & `GET /v1/tts/audio/:key`)
- **Schema & raw text rejection**: `backend/packages/schema/src/requests.ts:68-107` and `backend/workers/api/src/routes/tts.ts:39-62` define `.strict()` schemas for `kind: 'rx_item'` and `kind: 'prompt'`. `tts.ts:228-236` explicitly rejects any payload containing `'text' in rawBody` with `422 TTS_TEXT_NOT_ALLOWED`.
- **Auth, isolation, and allowlist**: `rx_item` (`tts.ts:258-286`) enforces `requireAuth(['doctor', 'patient'])` + `loadAuthorizedSession(c, body.sessionId, { allowClosed: true })`, requires an existing locked Rx (`repo.getLatestRx`) and valid `itemIndex`, and composes text exclusively via `@vani/templates` (`composeTeachbackQuestion` / `composePrescriptionSentence`). `prompt` (`tts.ts:99-129,287-304`) resolves only the 12 server-owned `ALLOWED_PROMPT_IDS` templates and validates auth headers when supplied.
- **Rate limit & R2 cache**: `tts.ts:171-196,306-320` enforces `60` req / `600`s (`429 TTS_QUOTA` + `Retry-After`). `chirp-hd-tts.ts:89-100,198-214,333-400` keys R2 objects by SHA-256 of `voice|templateVersion|encoding|text`, coalesces in-flight requests (`sharedInFlightByBucket`), and sets `X-Cache: HIT|MISS`. `GET /v1/tts/audio/:key` (`tts.ts:399-447`) validates `CACHE_KEY_RE = /^[a-f0-9]{64}\.(mp3|ogg|wav)$/` and streams bytes with `Cache-Control: public, max-age=31536000, immutable`.

### 3. CORS / `ALLOWED_ORIGINS`
- `backend/workers/api/src/routes/index.ts:17` applies `corsMiddleware()` globally.
- `backend/workers/api/src/middleware/cors.ts:6-62` parses `c.env?.ALLOWED_ORIGINS` into an exact-match `Set<string>`, returns `403 FORBIDDEN` (`application/problem+json`) whenever a request `Origin` is not in the set (including `OPTIONS`), and sets exact `Access-Control-Allow-Origin` + `Vary: Origin` + `Access-Control-Allow-Credentials: true` on allowed origins.

### 4. LLM Boundary & Zero `@google/*` SDKs
- **Zero SDKs**: `grep` across root, `backend/packages/*/package.json`, `backend/workers/*/package.json`, and `frontend/*/package.json` confirmed zero `@google-cloud/*`, `@google/generative-ai`, or `@google/genai` dependencies.
- **Plain HTTPS `fetch` & isolation**: `gemini-refine.ts:15-17,162,210,222-254` calls `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent` with `x-goog-api-key` header (never query param), `8_000` ms timeout, and 1 retry on `429`/`5xx`. `prompt.ts:7,80-96` wraps patient text in `<patient_transcript>` / `<followup_answers>` as untrusted data and enforces `thinkingLevel: 'minimal'` + `responseSchema`. `extractValidatedCandidate` (`gemini-refine.ts:266-327`) + `checkRefine` (`checks.ts:194-269`) validate schema and fidelity, falling back silently to `rulesRefine` (`gemini-refine.ts:129-136`). `GeminiRefine` is invoked only in `POST /v1/sessions/:id/intake/refine` (`sessions.ts:806-818`), never touching `/rx/lock`, `summary400`, `detectUrgentFlags`, or `scoreTeachbackAnswer`.

### 5. Translation Entity-Check Coverage
- `backend/packages/funnel/src/translation-check.ts:110-268` converts Devanagari digits `[०-९]` to ASCII, extracts integers/decimals and `mr`/`hi`/`en` `NUMBER_WORDS`, matches dictionary drug names/brand aliases/Devanagari aliases (including Marathi suffixes and case-sensitive matching for `<=3` char Latin aliases), and returns `'unavailable_mismatch'` on any missing/added number or drug or blank translation.
- `backend/workers/api/src/routes/sessions.ts:93-154,219-262,962-972,1188-1258` runs `verifyTranslationEntities` inside `runVerifiedTranslation` before accepting `'ready'`, caches speculative translations by `(sessionId, cleanMr, provider)` so `cleanMr` edits invalidate stale speculative results, and emits `intake.translation_ready` with verified status.

### 6. Upstream Error Mapping & Privacy
- `backend/workers/api/src/middleware/error.ts:48-146` formats all API errors as RFC 9457 `application/problem+json` and strips unhandled internal errors to `'An unexpected server error occurred.'`.
- `meta-muse-stt.ts:204-253,438-443` cancels non-OK bodies and maps `401`/`403` -> `502 STT_UNAUTHORIZED`, `429` -> `429 STT_RATE_LIMITED`, `400` -> `400 STT_BAD_AUDIO`, `413` -> `413 STT_TOO_LONG`, `5xx`/network/timeout -> `502 STT_UPSTREAM_ERROR`, missing key -> `503 STT_NOT_CONFIGURED`.
- `gemini-refine.ts:129-136,243-254` cancels non-OK bodies and falls back to `rules` without forwarding upstream text or raw transcript.
- `google-translate.ts:99-105,186-193` cancels non-OK bodies and returns `{ translateStatus: 'unavailable', briefEn: null }`.
- `chirp-hd-tts.ts:69-75,262-286` & `tts.ts:322-396` cancel non-OK bodies and map missing key -> `503 TTS_NOT_CONFIGURED`, `429` -> `429 TTS_QUOTA`, other failures -> `502 TTS_UPSTREAM_ERROR` with fixed detail strings.

### 7. Budget Enforcement & Browser Isolation
- `scripts/live-budget.ts:36-98` enforces `stt_seconds` (`900`), `gemini_calls` (`100`), `tts_chars` (`30000`), and `translate_chars` (`30000`) in `.live-budget.json` (`0600`) across `live-muse.ts`, `live-gemini.ts`, and `tts-prerender.ts`.
- Grep across `frontend/patient/src/`, `frontend/doctor/{app,components,lib,hooks}/`, and `backend/packages/api-client/src/` confirmed zero provider API keys and zero direct calls to `api.meta.ai`, `generativelanguage.googleapis.com`, `texttospeech.googleapis.com`, or `translation.googleapis.com`.
- `tests/live/golive.spec.ts:37-50,126-201,606-609` and `tests/live/e2e-report.md:31` verify `b-no-secret-leaks` (`PASS`: 0 upstream calls or secret leaks from browser).

---

## Automated Checks Run During Review
- `pnpm --filter @vani/funnel test`: **1 file, 80/80 tests passed**.
- `pnpm --filter @vani/api test`: **11 files, 99 passed | 1 skipped** (`providers.test.ts` live opt-in test skipped when `META_API_KEY` absent in test env).
- `pnpm vitest run --config tests/vitest.config.ts tests/contract/contract.test.ts tests/negative/non-negotiables.test.ts`: **2 files, 14/14 tests passed**.
- `pnpm contract:check`: **PASSED** (zero OpenAPI drift, all endpoints have examples).
- `pnpm size:check`: **PASSED** (`api_gzip_kib=99.15`, `parser_gzip_kb=41.31`, `patient_gzip_kib=232.4`, `doctor_gzip_kib=361.13` — all within Cloudflare Worker limits).
