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

## Automated Verification Summary
- `npm run typecheck`: **PASSED** (`tsc --noEmit`, strict mode, 0 errors)
- `npm run verify:contracts`: **PASSED** (10 browser-compatible packages verified, 0 Worker/Node/secret imports)
- `npm test`: **PASSED — 4/4 test files, 96/96 tests passed (381ms)**
  - `tests/unit/parser.test.ts`: **80/80 passed** (60 reviewed parser cases + 15 seeded critical error cases + suggestion non-substitution + structural safety disclaimer + Wispr/Manual dictation tests)
  - `tests/unit/patient-and-teachback.test.ts`: **8/8 passed** (Patient intelligence + Marathi template rendering + Teach-back FSM/verifier tests)
  - `tests/integration/acceptance.test.ts`: **4/4 test suites passed** covering all **25 required end-to-end acceptance scenarios** against Hono Worker + SQLite D1 + SessionRoom DO
  - `tests/security/security.test.ts`: **4/4 passed** (Caregiver boundaries, revocation, CORS allowlist, body limits, rate limiting, cross-session isolation, audit redaction, hard delete, browser package purity)

## External Service Dependencies & Pre-Clinical Blockers
- Live Google Cloud STT V1, TTS Chirp 3 HD, and Translation NMT integrations are implemented behind provider interfaces and disabled by default (`ENABLE_LIVE_* = false`); they have not been invoked against live paid/metered Google endpoints during local verification.
- Cloudflare remote D1/DO/Workers deployment has intentionally not been executed (requires user approval and real `database_id` provisioning).
- **Clinical Deployment Blockers (Mandatory before real patient use)**:
  1. Replace synthetic medicine dictionary (`1.0.0-synthetic`) with a professionally curated clinical formulary.
  2. Native Marathi speaker and qualified pharmacist review of all Marathi templates and TTS pronunciation.
  3. Legal, medical-device/regulatory, and data-privacy compliance review.
