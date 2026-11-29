# VANI Backend Architecture

## 1. System Overview
VANI is a deterministic, Marathi-first healthcare communication and medication-understanding backend running on **Cloudflare Workers**, **Hono**, **Cloudflare D1 (SQLite)**, and **Cloudflare Durable Objects (`SessionRoom`)**. No runtime LLMs, vector databases, or paid third-party AI frameworks are used.

The system enforces three verification loops:
1. **Patient Information Verification** (`APPROVE — MIC/LISTEN — IMPROVE`)
2. **Doctor Prescription Verification** (`APPROVE — IMPROVE`, with manual Safety Lock)
3. **Post-Consultation Teach-Back Verification** (deterministic FSM & Marathi answer verifier)

## 2. Monorepo Module Boundaries
- `packages/shared`: IDs, timestamps, FNV-1a/WebCrypto SHA-256 helpers, `VaniError`, audit log redaction, FSM transition tables.
- `packages/schema`: Single source of truth for Zod schemas, TypeScript contracts, API endpoint builders, state enums, action capabilities, and WebSocket event schemas.
- `packages/dictionary`: Synthetic versioned medicine formulary (`1.0.0-synthetic`), exact lookup, alias resolution, and non-substituting suggestion ranking.
- `packages/safety`: Structural and reviewed-rule validator (`BLOCKING`, `REVIEW_REQUIRED`, `STRUCTURALLY_VALID`). Never invents clinical dosing limits or drug interaction rules.
- `packages/dictation`: Reusable browser-compatible `DictationSource` (`WisprFlowTextareaSource`, `ManualDictationSource`) + voice-command approval blocker.
- `packages/parser`: Browser-compatible 10-stage deterministic English/Hinglish prescription parser. Never silently defaults missing fields or auto-substitutes unknown medicines.
- `packages/patient-intelligence`: Deterministic Marathi transcript interpreter preserving negation, uncertainty, duration, allergies, current medicines, and unknown fields; contradiction-aware `IMPROVE` processor.
- `packages/templates`: Versioned Marathi templates for approved prescription playback, teach-back prompts, and cacheable static UI prompts.
- `packages/teachback`: Deterministic teach-back question generator (from approved Rx fields only), Marathi answer normalizer/extractor, evaluator, 2-attempt human-assistance escalation, and progress tracker.
- `packages/api-client`: Browser-safe typed REST & WebSocket client re-exporting shared schemas, parser, dictation interfaces, and synthetic integration fixtures. Verified via `npm run verify:contracts` to contain zero Worker, Node, or secret imports.
- `workers/session-room`: Isolated per-session Durable Object broadcasting typed events strictly after D1 commits.
- `workers/api`: Hono Worker exposing `/api/v1/*`, middleware (CORS allowlist, rate limit, body limit, hashed-token auth, error envelope), providers (Mock/Static/Live Google STT V1, TTS Chirp 3 HD, Translation NMT), atomic quota accounting, and scheduled retention cleanup.

## 3. State Machines
- **Patient FSM**: `SESSION_CREATED -> CONSENT_PENDING -> READY_TO_RECORD -> TRANSCRIBING -> INTERPRETING -> AWAITING_PATIENT_APPROVAL -> PATIENT_NOTE_APPROVED -> WAITING_FOR_DOCTOR`. (`LISTEN` is non-mutating; `IMPROVE` creates a new revision and stays in `AWAITING_PATIENT_APPROVAL`.)
- **Doctor FSM**: `PATIENT_NOTE_RECEIVED -> PRESCRIPTION_DRAFT -> PRESCRIPTION_PARSED -> AWAITING_DOCTOR_APPROVAL -> PRESCRIPTION_APPROVED -> PRESCRIPTION_DELIVERED`. (Amendments create a new immutable `rx_version` and invalidate affected teach-back verification results.)
- **Teach-Back Agent FSM**: `NOT_STARTED -> LOADING_APPROVED_PRESCRIPTION -> EXPLAINING -> ASKING_QUESTION -> AWAITING_ANSWER -> EVALUATING_ANSWER -> (ANSWER_CORRECT -> QUESTION_VERIFIED | ANSWER_UNVERIFIED -> REASKING | REEXPLAINING -> REASKING | HUMAN_ASSISTANCE_REQUIRED) -> COMPLETED`.

## 4. Zero-Cost Policy & Hard Quota Protection
- All metered external Google services (`ENABLE_LIVE_STT`, `ENABLE_LIVE_TTS`, `ENABLE_LIVE_TRANSLATION`, `ENABLE_R2_CACHE`) are **`false` by default**.
- Responses explicitly tag `providerMode: "mock" | "static" | "live" | "fallback" | "unavailable"`.
- Before any metered call, `QuotaService` executes an atomic SQL compare-and-increment on `api_usage`:
  `UPDATE api_usage SET used_units = used_units + ? WHERE month_key = ? AND service = ? AND (used_units + ?) <= limit_units`
- Conservative monthly defaults:
  - STT: `2400` billable seconds (40 minutes, rounded up in 15s Google STT V1 increments)
  - TTS: `500000` synthesis characters
  - Translation: `200000` characters
- Exhausted quotas fail closed with `FREE_QUOTA_EXHAUSTED` (429) or degrade gracefully (`fallbackTextOnly: true` for audio, `translationStatus: "UNAVAILABLE"` for English brief while preserving the approved Marathi note). Budget alerts alone are never relied upon to prevent billing.

## 5. Security & Privacy Controls
- Passwords hashed with salted PBKDF2-SHA256 (`doctor_auth`); doctor bearer tokens, patient tokens, and caregiver share tokens stored only as peppered SHA-256 digests.
- Strict clinic isolation (doctors) and session isolation (patients/caregivers).
- Raw patient audio is NEVER persisted to D1, R2, or logs.
- Audit log metadata passes through `sanitizeForLog` to strip transcripts, prescription contents, credentials, and tokens.
- All SQL uses D1 `.bind(...)` parameter binding.
- Scheduled Cloudflare Cron Trigger (`0 2 * * *`) cleans up expired tokens and retention-elapsed sessions.

## 6. Local Startup & Deployment Instructions
```bash
# 1. Install workspace dependencies
npm install

# 2. Copy local dev environment defaults (zero-cost mock mode)
cp .dev.vars.example .dev.vars

# 3. Apply D1 migrations locally
npm run db:migrate:local

# 4. Seed PBKDF2-hashed synthetic demo doctor credentials into local D1
node scripts/seed-local.mjs > /tmp/vani-seed-auth.sql
npx wrangler d1 execute vani-db --local --file /tmp/vani-seed-auth.sql
rm /tmp/vani-seed-auth.sql

# 5. Start local Workers API (http://127.0.0.1:8787)
npm run dev

# 6. Run full automated verification
npm run typecheck && npm run verify:contracts && npm test
```

> **Clinical Safety Notice**: Real clinical deployment remains blocked pending qualified pharmacist dictionary curation, native Marathi speaker & clinical language review of templates/pronunciation, and legal/privacy/regulatory review.
