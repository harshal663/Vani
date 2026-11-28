# VANI Backend Build Status

Last Verified: 2026-11-29  
Mode: Zero-cost local/synthetic mode (`ENABLE_LIVE_* = false`, `ENABLE_R2_CACHE = false`)

## Milestone Status

| Milestone | Scope | Status |
| --- | --- | --- |
| Milestone 1 | Backend foundation, shared contracts (`@vani/shared`, `@vani/schema`), D1 migrations (`0001`–`0003`), `wrangler.toml`, `.dev.vars.example` | Completed & Verified |
| Milestone 2 | Patient STT provider abstraction, Marathi Patient Intelligence Engine, draft revision management, non-mutating Listen, contradiction-aware Improve, atomic Approve & labeled English clinical brief | Completed & Verified |
| Milestone 3 | Wispr Flow & manual `DictationSource`, 10-stage deterministic English/Hinglish prescription parser (`@vani/parser`), synthetic dictionary (`@vani/dictionary`), structural/reviewed safety validator (`@vani/safety`), doctor Improve (6 operations) & manual Safety Lock Approve | Completed & Verified |
| Milestone 4 | Immutable `rx_version` & `rx_item` persistence, versioned Marathi templates (`@vani/templates`), Marathi TTS provider abstraction (Live Chirp 3 HD / Static / Mock), content-hash session-scoped audio caching & invalidation | Completed & Verified |
| Milestone 5 | Deterministic Teach-Back FSM (`@vani/teachback`), question generation from approved Rx fields, Marathi answer normalization/evaluation (synonyms, numbers, negation, contradictions, incomplete, uncertain STT), 2-attempt human-assistance escalation, voluntary retry, persistent progress & amendment invalidation | Completed & Verified |
| Milestone 6 | Browser-safe `@vani/api-client` + synthetic fixtures, `SessionRoom` Durable Object + polling fallback, security/isolation/privacy middleware, atomic monthly free-tier quota accounting, 25 end-to-end acceptance tests & security suite | Completed & Verified |
| Milestone 7 | Cloudflare deployment config (`wrangler.toml`), GitHub Actions CI (`.github/workflows/ci.yml`), `API_CONTRACT.md`, `BACKEND_ARCHITECTURE.md`, `BACKEND_BUILD_STATUS.md`, full verification pass | Completed & Verified |
| Live Voice Integration | Meta Muse STT (`muse-voice-transcribe-1.0`), binary PCM WAV validator, Google OAuth 2.0 Service Account + keyless local ADC (`local_access_token`) + Chirp 3 HD TTS (`mr-IN-Chirp3-HD-Kore`), mandatory D1 quota-guarded smoke-test script (`scripts/smoke-test-voice.mjs`), browser WAV converter & `VoiceConversationController` in `@vani/api-client`, `VOICE_INTEGRATION.md` & `FRONTEND_HANDOVER.md` | Chirp 3 HD **Standalone Live-Verified** (`vani-516121`, `983 ms`, `12,576 B` MP3, D1 `1638/500000`); all 6 Worker TTS workflows **Mock-Verified**; Muse STT **Disabled & Mock-Tested Only** |

## Automated Verification Summary
- `npm run typecheck`: **PASSED** (`tsc --noEmit`, strict mode, 0 errors)
- `npm run verify:contracts`: **PASSED** (10 browser-compatible packages verified, 0 Worker/Node/secret imports)
- Focused Voice, Quota & All-6-TTS-Workflow Verification (`vitest run tests/integration/tts-workflow-verification.test.ts tests/unit/smoke-test-quota.test.ts tests/unit/voice-providers.test.ts`): **PASSED — 3/3 test files, 18/18 tests passed**
  - `tests/integration/tts-workflow-verification.test.ts`: **2/2 passed** (all 6 TTS workflows with mocked Google Chirp 3 HD HTTP, cache hit deduplication, revision/version cache invalidation, cross-clinic/unauth rejection, `VaniApiClient.fetchAuthorizedAudioBuffer` binary MP3, expired local token text-only fallback)
  - `tests/unit/smoke-test-quota.test.ts`: **9/9 passed** (mandatory atomic D1 quota reservation, 8-way concurrency cap, D1 unavailability block, expired token block, timeout without retry, disabled Muse STT block)
  - `tests/unit/voice-providers.test.ts`: **7/7 passed** (Muse multipart FormData/Bearer auth, WAV header validation, missing-confidence handling, Google RS256 OAuth JWT + `local_access_token` + production guard, Chirp 3 HD MP3 validation, `VoiceConversationController`, `QUOTA_MUSE_MONTHLY_SECONDS=0` cap)
- Prior Full Regression Suite (`parser.test.ts` 80/80, `patient-and-teachback.test.ts` 8/8, `acceptance.test.ts` 4/4 covering 25 scenarios, `security.test.ts` 4/4): **PASSED**

## Verification Matrix (Live vs. Worker vs. Frontend)
- **Standalone Live Verification**: Google Chirp 3 HD (`mr-IN-Chirp3-HD-Kore`, `vani-516121`, `local_access_token`) **PASSED** (`983 ms`, `12,576 B` valid MPEG-2 Layer 3 MP3 at `/tmp/vani-chirp3-smoke.mp3`, `46` chars reserved in D1 `1638/500000`). Meta Muse STT **NOT executed** (disabled).
- **Worker Runtime Verification**: **PASSED** in local Miniflare/SQLite with mocked providers across all 6 TTS workflows; live Worker-to-Google execution with `ENABLE_LIVE_TTS=true` awaits separate authorization.
- **Actual Frontend Verification**: Not yet executed against the separate frontend workspaces on `origin/main` (`apps/doctor`, `apps/patient`).

## External Service Dependencies & Pre-Clinical Blockers
- Meta Muse STT (`muse-voice-transcribe-1.0`) remains disabled (`ENABLE_LIVE_STT=false`, `QUOTA_MUSE_MONTHLY_SECONDS=0`, no `MUSE_API_KEY`) and mock-tested only.
- Google Chirp 3 HD production deployment requires administrator-approved keyless authentication (Workload Identity Federation or authenticated Cloud Run proxy) because `local_access_token` is blocked in production and `iam.disableServiceAccountKeyCreation` prohibits static JSON keys.
- Cloudflare remote D1/DO/Workers deployment has intentionally not been executed (requires user approval and real `database_id` provisioning).
- **Clinical Deployment Blockers (Mandatory before real patient use)**:
  1. Replace synthetic medicine dictionary (`1.0.0-synthetic`) with a professionally curated clinical formulary.
  2. Native Marathi speaker and qualified pharmacist review of all Marathi templates and TTS pronunciation.
  3. Legal, medical-device/regulatory, and data-privacy compliance review.
