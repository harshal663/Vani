# Contract Change Requests (Append-Only)

<!-- Subagents append contract change requests below; orchestrator batches them at wave boundaries. -->

## 2026-11-30 — `tts-agent`: Kind-Based `POST /v1/tts` Abuse Guard, `GET /v1/tts/audio/:key`, and TTS Error Codes

- **Requested by:** `tts-agent`
- **Target files:** `backend/packages/schema/src/requests.ts`, `backend/packages/schema/src/errors.ts`, `docs/CONTRACTS/errors.md`, `backend/workers/api/src/middleware/context.ts`, `backend/workers/api/src/providers.ts`
- **Changes requested:**
  1. Replace free-form `TtsRequestSchema` (`{ text, voice }`) in `backend/packages/schema/src/requests.ts` with discriminated union:
     - `{ kind: 'rx_item', sessionId: string, itemIndex: number, lang?: LangCode | ShortLangCode, purpose?: 'instruction' | 'teachback', voice?: string }`
     - `{ kind: 'prompt', promptId: 'consent' | 'q_duration' | 'q_fever' | 'q_allergy' | 'q_meds' | 'affirmation_pass' | 'affirmation_retry' | 'affirmation_retry_once' | 'affirmation_needs_human', lang?: LangCode | ShortLangCode, voice?: string }`
  2. Add error codes to `ErrorCodeSchema` / `ERROR_HTTP_STATUS` and `docs/CONTRACTS/errors.md`:
     - `TTS_TEXT_NOT_ALLOWED` (`422`)
     - `TTS_QUOTA` (`429`)
     - `TTS_UPSTREAM_ERROR` (`502`)
     - `TTS_NOT_CONFIGURED` (`503`)
  3. Document `GET /v1/tts/audio/:key` (`[a-f0-9]{64}\.(mp3|ogg|wav)`, `Cache-Control: public, max-age=31536000, immutable`, `X-Cache: HIT`) and `X-Cache: HIT | MISS` response header on `POST /v1/tts`.
  4. Wire `GOOGLE_TTS_API_KEY?`, `TTS_CACHE?: R2Bucket`, `TTS_VOICE_MR?`, `TTS_VOICE_HI?`, `TTS_VOICE_EN?` in `backend/workers/api/src/middleware/context.ts` and pass `{ fetchImpl: options.fetchImpl }` into `createTtsProvider(env, { fetchImpl: options.fetchImpl })` in `backend/workers/api/src/providers.ts`.

## 2026-11-30 — `docker-agent`: `dictionary.ts` Import Attribute Fix + Root `package.json` `docker:*` Scripts

- **Requested by:** `docker-agent`
- **Target files:** `backend/packages/parser/src/dictionary.ts`, `package.json`
- **Changes requested:**
  1. In `backend/packages/parser/src/dictionary.ts:3`, replace `import drugsSeedJson from '../data/drugs.seed.json' with { type: 'json' };` with `import drugsSeedJson from '../data/drugs.seed.json';` (or upgrade `wrangler` to v4) because `wrangler@3.114.17`'s bundled `esbuild` fails to bundle `with { type: 'json' }` (`Expected ";" but found "with"`).
  2. Add root `package.json` scripts at P3:
     - `"docker:up": "bash scripts/docker-up.sh"`
     - `"docker:down": "bash scripts/docker-down.sh"`
     - `"docker:reset": "bash scripts/docker-reset.sh"`
     - `"docker:logs": "bash scripts/docker-logs.sh"`
     - `"docker:smoke": "bash scripts/docker-smoke.sh"`
  3. Optional at P3: `frontend/doctor/next.config.ts` and `frontend/patient/next.config.ts` currently build and run cleanly via `next build && next start`; adding `output: 'standalone'` is optional if smaller runner images are desired.
