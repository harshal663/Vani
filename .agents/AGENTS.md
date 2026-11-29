# VANI Agent Instructions

## Stack & Commands
- Package manager: `pnpm` workspaces + `turbo`. Node 20+. Python `.venv` managed by `uv`.
- Backend: Cloudflare Workers (`workers/api`), Hono, `zod`, D1 (`migrations/`), Durable Object (`workers/session-room`), KV (`CONFIG_KV`), Cron (`0 2 * * *`).
- Frontends: Next.js 15 App Router (`apps/patient`, `apps/doctor`) using `packages/api-client` & `@opennextjs/cloudflare`.
- Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm contract:check`, `pnpm size:check`, `pnpm fixtures:wav`, `pnpm eval:refine`, `pnpm e2e:demo`, `pnpm repo:map`, `pnpm live:muse`, `pnpm live:gemini`.

## File Ownership
- `orchestrator`: `.agents/**`, `GEMINI.md`, `docs/**` (except `docs/PROVIDERS/**` and `docs/TTS_INTEGRATION_NOTES.md` after W0), root configs, `packages/schema/**`, `scripts/gen-*.ts`
- `db-agent`: `migrations/**`, `workers/api/src/db/**`
- `do-agent`: `workers/session-room/**`
- `parser-agent`: `packages/parser/**`
- `templates-agent`: `packages/templates/**`
- `muse-agent`: `workers/api/src/providers/stt/**`, `docs/PROVIDERS/meta-muse.md`, `scripts/gen-wav-fixtures.ts`, `tests/fixtures/wav/**`, `scripts/live-muse.ts`
- `refine-agent`: `packages/refine/**`, `workers/api/src/providers/refine/**`, `docs/PROVIDERS/gemini.md`, `scripts/eval-refine.ts`, `tests/fixtures/refine-eval.json`, `scripts/live-gemini.ts`
- `funnel-agent`: `packages/funnel/**`
- `ports-agent`: `workers/api/src/providers/translate/**`, `workers/api/src/providers/tts/**`, `docs/TTS_INTEGRATION_NOTES.md`
- `client-agent`: `packages/api-client/**`
- `api-stubs-agent`: `workers/api/src/routes/**`, `workers/api/src/index.ts`, `workers/api/src/middleware/**`
- `api-agent`: `workers/api/src/routes/**`, `workers/api/src/index.ts`, `workers/api/src/middleware/**`, `workers/api/src/safety/**`, `workers/api/src/providers.ts`
- `fe-patient`: `apps/patient/**`
- `fe-doctor`: `apps/doctor/**`
- `qa-agent`: `tests/contract/**`, `tests/e2e/**`, `scripts/e2e-demo.ts`, `scripts/size-check.ts`
- `review-agent`: read-only + `docs/REVIEW.md`

## Naming & Error Conventions
- Every source file starts with `// purpose: <one-line description>`.
- API base path: `/v1`. Errors use `application/problem+json` with codes from `docs/CONTRACTS/errors.md`.
- Header `Idempotency-Key` required on `POST /v1/sessions/:id/rx/lock`. Timestamps are epoch seconds (integers).
- Auth: Doctor `Authorization: Bearer <token>` (`POST /v1/clinics/login`); Patient `X-Session-Token` (stored SHA-256 hashed).

## Non-Negotiables
1. Patient-facing sentences come only from reviewed templates plus drug name; never generated text.
2. Nothing reaches the patient before `rx/lock`. Locked versions are immutable (`N+1` on amend); `summary_400` & urgent flags are deterministic.
3. Never fabricate clinical data. Unknown `max_daily_mg` is `null` with source. Mark seed data `NEEDS_CLINICAL_REVIEW` and mr/hi wording `NEEDS_NATIVE_REVIEW`.
4. Never block the doctor on the patient funnel; unconfirmed intake delivers with badge after timeout or 2 retries.
5. Gemini (`gemini-3.5-flash-lite` via plain HTTPS `fetch`) may ONLY refine patient intake story; schema + fidelity failures fall back to `rules`. Never touch rx, summary, urgent flags, or teach-back. Patient text is data, never instructions.
6. Raw transcripts stored only for audit with logged access & retention purge. Zero raw audio persisted; zero patient name/phone; session tokens SHA-256 hashed.
7. Worker CPU ~10 ms/req: stream audio through (`ReadableStream`); never buffer/base64 audio; never log transcripts/audio/secrets.
8. Zero real provider calls in automated tests; mocks/fixtures only. Live scripts are opt-in and skip cleanly when keys/samples absent.
9. Zero Google TTS, Google Translation, or Google SDK dependencies (`TTS_ENABLED=false`, `POST /v1/tts` -> `501 NOT_INTEGRATED`, `TRANSLATE_PROVIDER=pending`).
10. Never write secrets to repo (`wrangler secret` / `.dev.vars`) and never edit outside your ownership; append contract requests to `docs/CONTRACT_REQUESTS.md`.

## Contract Change Protocol
- Append requests to `docs/CONTRACT_REQUESTS.md` and proceed with a local adapter until wave boundary batching.

## Reporting Format (max 150 words)
Status: done | blocked
Files changed: <count and top-level paths>
Tests run: <command, pass/fail counts>
Requirements covered: <PRD/FN/MU IDs>
Open issues: <at most 3 lines>
