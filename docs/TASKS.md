# Vani Tasks Plan (v2 — Frozen at Wave 0)

| Wave | Agent | Task | Owned Paths | Verification |
| --- | --- | --- | --- | --- |
| W0 | orchestrator | Docs, workspace, `packages/schema`, OpenAPI, `funnel.md`, `POST_BUILD_RUNBOOK`, scaffolds | `.agents/**`, `docs/**`, `packages/schema/**`, `scripts/gen-*.ts` | `pnpm typecheck && pnpm contract:check` |
| W1 | db-agent | D1 funnel columns, `summary_400`, `dictation_raw`, optimistic `rev`, audit log, purge | `migrations/**`, `workers/api/src/db/**` | `pnpm --filter @vani/api test:db` |
| W1 | do-agent | `SessionRoom` SQLite DO, 7 WS events, `MAX_STT_SECONDS_PER_SESSION` budget, confirm alarm | `workers/session-room/**` | `pnpm --filter @vani/session-room test` |
| W1 | parser-agent | `devanagariAliases`, >=150 drugs, `findDrugMentions(text)`, 60 cases + 15 seeded errors | `packages/parser/**` | `pnpm --filter @vani/parser test` |
| W1 | templates-agent | `mr-IN`/`hi-IN`/`en-IN` templates & teach-back keywords, chip labels, urgent flags | `packages/templates/**` | `pnpm --filter @vani/templates test` |
| W1 | muse-agent | Meta Muse docs digest, WAV parser/caps/stream (`MU-1..10`), fixtures, `MockStt`, `live:muse` | `workers/api/src/providers/stt/**`, `docs/PROVIDERS/meta-muse.md`, `scripts/gen-wav-fixtures.ts`, `tests/fixtures/wav/**`, `scripts/live-muse.ts` | `pnpm fixtures:wav && pnpm live:muse` |
| W1 | refine-agent | Gemini docs digest, `refine.v1`, `GeminiRefine`, `RulesRefine`, `MockRefine`, 60 checks, eval, `live:gemini` | `packages/refine/**`, `workers/api/src/providers/refine/**`, `docs/PROVIDERS/gemini.md`, `scripts/eval-refine.ts`, `tests/fixtures/refine-eval.json`, `scripts/live-gemini.ts` | `pnpm --filter @vani/refine test && pnpm eval:refine && pnpm live:gemini` |
| W1 | funnel-agent | Pure `intake-machine`, `chips`, template edit regeneration, `rx-summary` <=400 chars, `translation-check` | `packages/funnel/**` | `pnpm --filter @vani/funnel test` |
| W1 | ports-agent | `PendingTranslate` + `FixtureTranslate`, `NullTts`, factories, TTS integration notes | `workers/api/src/providers/translate/**`, `workers/api/src/providers/tts/**`, `docs/TTS_INTEGRATION_NOTES.md` | `pnpm --filter @vani/api test:ports` |
| W1 | client-agent | Typed OpenAPI client (`intake/refine`, `intake/confirm`, `intake/original`), socket events, `encodeWav16k` (`MU-9`) | `packages/api-client/**` | `pnpm --filter @vani/api-client test` |
| W1 | api-stubs-agent | `/v1/*` stub endpoints + real auth/CORS/`problem+json` | `workers/api/src/routes/**`, `workers/api/src/index.ts`, `workers/api/src/middleware/**` | `pnpm contract:check` |
| W2 | api-agent | Wire `providers.ts`, full funnel, `rx/lock` (`summary_400`, `dictation_raw`), audited `/intake/original`, KV, cron, `501` `/tts` | `workers/api/src/**` | `pnpm --filter @vani/api test` |
| W2 | fe-patient | Consent (`mr/hi/en`), WAV capture, follow-ups, chip confirm/edit/retry, socket wait, plan, teach-back, Playwright smoke | `apps/patient/**` | `pnpm --filter @vani/patient build` |
| W2 | fe-doctor | Focused dictation (`DictationSource`), parser cards, `"Vani"` edits, brief card badges/urgent flags/show-original, lock, Playwright smoke | `apps/doctor/**` | `pnpm --filter @vani/doctor build` |
| W3 | qa-agent | Contract suite, E2E runs A & B (`e2e:demo`), size gate (`size:check`), negative non-negotiables, Playwright UI smoke, runbook cmd check | `tests/contract/**`, `tests/e2e/**`, `scripts/e2e-demo.ts`, `scripts/size-check.ts` | `pnpm test && pnpm size:check && pnpm e2e:demo` |
| W3 | review-agent | Audit safety, LLM boundary, PII/log hygiene, CPU/KV/CORS & complete `MUSE CONFORMANCE MATRIX` in `docs/REVIEW.md` | `docs/REVIEW.md` | Blocking findings = 0 |
