# Vani — System Architecture

**Version:** 0.3 · **Based on:** `Vani.md` and `PRD.md`  
**Rules of the stack:** Cloudflare for hosting and data (`Pages` for Next.js 15 frontends, `Workers` + `Durable Objects` + `D1` + `R2` + `KV` for backend). **Meta Transcribe (`muse-voice-transcribe-1.0`)** for Speech-to-Text, **Google Cloud Text-to-Speech (Chirp 3 HD, `mr-IN`)** for Text-to-Speech, and optional **Google Cloud Translation** for the English clinical brief. No LLM in the MVP.

---

## 1. Design principles

1. **Deterministic core.** Parsing, safety checks, and teach-back matching are rules and dictionaries, not generative models.
2. **Models at the edges.** Meta Transcribe and Google Chirp 3 HD touch only audio-to-text and text-to-audio (with optional Google Translation for the brief). They never decide what is prescribed.
3. **Thin Workers.** On the free plan a Worker gets about 10 ms of CPU per request, so Workers route, authorise, and relay. The browser encodes PCM WAV and runs live prescription parsing.
4. **Cache everything spoken.** Every Marathi sentence is synthesised once via Google Chirp 3 HD and reused.
5. **Next.js edge/static first.** Both the Patient PWA and Doctor Dashboard run on **Next.js 15 (App Router, React 19)** hosted on Cloudflare Pages, with static/cached Marathi prompts and browser-side parsing.
6. **Graceful degradation.** If speech quota or a service fails, the patient flow falls back to Web Speech API or tapping.

---

## 2. High-level architecture

```text
┌───────────────────────────┐               ┌─────────────────────────────┐
│ Patient phone (Next.js    │               │ Doctor desktop (Next.js 15  │
│ 15 App Router PWA)        │               │ App Router web app)         │
│ mic (PCM WAV) · consent · │               │ dictation box ◄── Wispr     │
│ plan · Sun/Moon ·         │               │ pill cards · Safety Lock    │
│ teach-back                │               │                             │
└─────────────┬─────────────┘               └──────────────┬──────────────┘
              │ HTTPS / WebSocket                          │
              ▼                                            ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                        CLOUDFLARE (hosting + data)                      │
│                                                                         │
│  Pages (Next.js 15 apps)        Worker API (Hono, TypeScript)           │
│  · apps/patient (PWA)           · session & auth      · STT relay       │
│  · apps/doctor                  · parse / draft API   · TTS relay       │
│  · pre-rendered Marathi         · lock & versioning   · teach-back      │
│    prompts                      · dashboard & usage   · quota guard     │
│                                                                         │
│         │                              │                      │         │
│         │                              ▼                      ▼         │
│         │               Durable Object (SessionRoom)     D1 (SQLite)    │
│         │               live state + WebSocket push     records, audit, │
│         │                                               metrics, quota  │
│         │                              │                                │
│         │                              ▼                                │
│         │               R2: cached TTS audio          KV: config,       │
│         │                                             dictionary ver,   │
│         │                                             rate counters     │
│  Cron Trigger: purge expired data                                       │
└─────────────────────────┬──────────────────────────────┬────────────────┘
                          │ server-to-server             │ server-to-server
                          │ (MUSE_API_KEY secret)        │ (Google OAuth / key)
                          ▼                              ▼
         ┌─────────────────────────────┐  ┌───────────────────────────────┐
         │ META TRANSCRIBE (STT only)  │  │ GOOGLE CLOUD (TTS & Translate)│
         │ muse-voice-transcribe-1.0   │  │ Text-to-Speech (Chirp 3 HD,   │
         │ LanguageBias: Marathi       │  │   mr-IN-Chirp3-HD-Kore, MP3)  │
         │ Mono 16-bit PCM WAV (≤55s)  │  │ Translation (mr → en, brief)  │
         └─────────────────────────────┘  └───────────────────────────────┘
```

---

## 3. Components

| Component | Technology | Responsibility |
| --- | --- | --- |
| **Patient app** | Next.js 15 App Router PWA (`apps/patient`, React 19) on Cloudflare Pages | Consent, mic capture & 16-bit PCM WAV conversion, plan display, teach-back, offline replay |
| **Doctor app** | Next.js 15 App Router (`apps/doctor`, React 19, Tailwind CSS v4) on Cloudflare Pages | `DictationSource` text box, live parser UI, pill cards, Safety Lock, queue & dashboard |
| **Parser & domain packages** | Shared TypeScript modules (`packages/parser`, `dictionary`, `safety`, `patient-intelligence`, `templates`, `teachback`, `schema`, `api-client`) | Normalise, fuzzy-match drugs, extract slots, validate, edit commands, Marathi templates, teach-back FSM |
| **API** | Cloudflare Workers + Hono (`workers/api`) | Auth, session lifecycle, relays to Meta Transcribe & Google Chirp 3 HD TTS, scoring, quota guard, persistence |
| **Session room** | Durable Object (`workers/session-room`, SQLite-backed, WebSocket hibernation) | Live state for one visit; instant push from doctor lock to patient screen |
| **Database** | D1 | Durable records, audit trail, metrics, atomic `api_usage` quota counters |
| **Audio cache** | R2 (+ session-scoped D1 cache metadata) | Synthesised Marathi sentences (Chirp 3 HD MP3s) |
| **Config cache** | KV | Template version, dictionary version, feature flags |
| **Scheduler** | Cron Trigger | Daily retention purge (`0 2 * * *`) |
| **Speech models** | **Meta Transcribe** (`muse-voice-transcribe-1.0`) for STT; **Google Cloud Chirp 3 HD** (`mr-IN`) for TTS; optional **Google Translation** | Audio ↔ text only |

**Why parse in the browser?** It keeps the Worker CPU budget safe on the free plan, gives the doctor instant feedback with no network round trip, and keeps dictated text local until the doctor locks. The Worker re-validates the *locked structured record* (cheap schema and range checks) so the browser is never trusted blindly.

---

## 4. Key flows

### 4.1 Patient intake

```text
Patient      Next.js / Worker         DO (session)        Meta Transcribe / Google Translate
  │ scan QR ────────►│ create/join session ──►│                     │
  │ consent tap ────►│ store consent (D1) ────┤                     │
  │ record PCM WAV ─►│ validate WAV + quota ─►│                     │
  │                  │ multipart FormData relay ───────────────────►│ (Meta Transcribe)
  │                  │◄─────────── Marathi transcript ──────────────│
  │                  │ deterministic Marathi interpretation / rules │
  │                  │ translate transcript (if enabled) ──────────►│ (Google Translate)
  │                  │◄────────── English brief ────────────────────│
  │                  │ publish approved brief ─►│ push to doctor WS │
```

**STT relay without Worker CPU exhaustion.** The Next.js patient browser converts recorded `MediaRecorder` audio to genuine mono 16-bit PCM WAV (24 kHz preferred or 16 kHz, ≤ 55 s) via Web Audio API and sends it to the Worker. The Worker validates the binary `RIFF`/`WAVE`/`fmt `/`data` header, atomically reserves STT quota in D1, and streams native `FormData` (`request` JSON + `audio/wav` Blob) to Meta Transcribe (`https://api.meta.ai/v1/asr/transcribe`). No server-side transcoding or FFmpeg in the Worker.

### 4.2 Doctor dictation and lock

```text
Doctor speaks → Wispr Flow types into focused Next.js textarea → parser (browser)
  → pill cards (green/amber/red) → spoken edit commands applied in browser
  → Safety Lock tap → POST structured prescription
  → Worker re-validates schema and ranges → D1 (version N) → DO → patient WS push
```

The Worker never receives free text that it must interpret blindly. It receives a typed object such as `{drug_id, strength, form, slots[], food, days, prn}` (or structured `PrescriptionItem`s) and re-checks it against the dictionary and structural rules.

### 4.3 Care plan and teach-back

```text
DO push "plan v1" → Next.js patient app renders cards
  → fetch sentence audio for each card (cache hit, else Google Chirp 3 HD TTS then store)
  → patient answers by voice (PCM WAV) → Meta Transcribe STT relay → keyword matcher scores slot answer
  → pass / replay once / flag → POST result (D1) → DO → doctor screen update
```

Teach-back scoring is deterministic: the transcript is normalised (including Devanagari digits and Marathi synonyms) and compared against expected Marathi keywords for the correct slot. Because Meta Transcribe does not return calibrated confidence scores (`confidence: null`), unrecognized transcripts without domain entities trigger `UNCERTAIN_RECOGNITION` instead of penalizing comprehension attempts. The patient may also answer by tapping the Sun/Moon strip, which avoids STT entirely.

---

## 5. Data model (D1)

```sql
-- Clinics and doctors (admin-created)
CREATE TABLE clinic (id TEXT PRIMARY KEY, name TEXT, retention_days INTEGER DEFAULT 30);
CREATE TABLE doctor (id TEXT PRIMARY KEY, clinic_id TEXT, display_name TEXT);

-- One visit
CREATE TABLE session (
  id TEXT PRIMARY KEY, clinic_id TEXT, doctor_id TEXT,
  token_hash TEXT NOT NULL, -- patient link token, hashed
  lang TEXT DEFAULT 'mr-IN',
  consent_version TEXT, consent_at INTEGER,
  status TEXT,              -- open | locked | closed
  created_at INTEGER, expires_at INTEGER
);

-- Intake
CREATE TABLE intake (
  session_id TEXT PRIMARY KEY,
  transcript_mr TEXT, brief_en TEXT, -- brief_en is machine-translated, labelled
  answers_json TEXT                  -- {duration, fever, allergy, current_meds}
);

-- Prescription versions (immutable once locked)
CREATE TABLE rx_version (
  session_id TEXT, version INTEGER, locked_at INTEGER, locked_by TEXT,
  dictionary_version TEXT, template_version TEXT,
  PRIMARY KEY (session_id, version)
);
CREATE TABLE rx_item (
  session_id TEXT, version INTEGER, idx INTEGER,
  drug_id TEXT, strength TEXT, form TEXT,
  slots TEXT,  -- e.g. 'M,N' (morning, afternoon, night)
  food TEXT,   -- before | after | with | empty
  days INTEGER, prn INTEGER DEFAULT 0, note TEXT,
  PRIMARY KEY (session_id, version, idx)
);

-- Teach-back outcome per medicine
CREATE TABLE teachback (
  session_id TEXT, version INTEGER, idx INTEGER,
  attempt INTEGER, answer_slots TEXT, answer_food TEXT,
  result TEXT, -- pass | pass_after_replay | flagged
  at INTEGER
);

-- Atomic monthly quota tracking
CREATE TABLE api_usage (
  id TEXT PRIMARY KEY, month_key TEXT NOT NULL, service TEXT NOT NULL,
  used_units INTEGER NOT NULL DEFAULT 0, limit_units INTEGER NOT NULL,
  unit_label TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (month_key, service)
);

-- Audit trail
CREATE TABLE audit (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, event TEXT, at INTEGER, meta TEXT);

CREATE INDEX idx_session_clinic ON session(clinic_id, created_at);
CREATE INDEX idx_teachback_session ON teachback(session_id);
```

**Not stored:** raw audio, patient name, phone number. The transcript is retained only until the retention purge.

---

## 6. API surface (Worker)

| Method and path | Purpose |
| --- | --- |
| `POST /api/v1/auth/login` & `/logout` | Doctor auth (PBKDF2-SHA256 verified) and token revocation |
| `POST /api/v1/sessions` | Doctor creates a session; returns patient token / QR payload |
| `GET /api/v1/sessions/:id` | Authoritative session summary (also polling fallback) |
| `GET /api/v1/sessions/:id/ws` | WebSocket upgrade to the session Durable Object |
| `POST /api/v1/sessions/:id/consent` | Records consent version and timestamp |
| `POST /api/v1/sessions/:id/patient/transcribe` | Relays 16-bit PCM WAV to Meta Transcribe (`muse-voice-transcribe-1.0`), returns Marathi transcript |
| `POST /api/v1/sessions/:id/patient/interpret` / `listen` / `improve` / `approve` | Deterministic Marathi draft structuring, Chirp 3 HD readback, revision edits, brief translation & approval |
| `GET /api/v1/sessions/:id/doctor/patient-brief` | Returns patient-approved Marathi note + labelled English clinical brief |
| `POST /api/v1/sessions/:id/doctor/parse` / `improve` / `approve` | Validates and stores prescription draft & immutable `rx_version` |
| `GET /api/v1/sessions/:id/prescription` & `/audio` | Returns approved prescription and cached/synthesised Google Chirp 3 HD Marathi MP3 audio |
| `POST /api/v1/sessions/:id/agent/start` / `answer` / `replay` | Deterministic teach-back quiz, Meta Transcribe voice / touch scoring, and instruction replay |
| `GET /api/v1/dashboard` & `/dashboard/export` & `/usage` | Clinic metrics, CSV export, and monthly quota usage |
| `DELETE /api/v1/sessions/:id` | Hard session deletion |

**Auth:** doctors sign in to receive a scoped clinic bearer token (hashed at rest); patients use an unguessable per-session token in the link (`Authorization: Bearer` / `X-Patient-Token`); caregivers use a read-only share token. Tokens are stored hashed with a server pepper. Sessions expire automatically.

---

## 7. Speech & translation integration

| Need | Service | Model / Voice & Notes |
| --- | --- | --- |
| **Marathi speech → text** | **Meta Transcribe** | `muse-voice-transcribe-1.0` (`POST https://api.meta.ai/v1/asr/transcribe`), `languageBias: ["Marathi"]`, `mode: "PUSH_TO_TALK"`, mono 16-bit PCM WAV (24 kHz preferred or 16 kHz, ≤ 55 s). Metered per audio second (`QUOTA_MUSE_MONTHLY_SECONDS`, defaults to `0` until authorized). Returns `confidence: null` (`confidenceAvailable: false`). |
| **Text → Marathi speech** | **Google Cloud Text-to-Speech (Chirp 3 HD)** | `mr-IN-Chirp3-HD-Kore` (`mr-IN`, `MP3`). Free allowance for Chirp 3 HD is 1 million characters per month (with billing enabled). Authenticated server-to-server via OAuth 2.0 (ADC short-lived `local_access_token` in local dev, Service Account JWT or Workload Identity Federation in prod) + `x-goog-user-project`. |
| **Marathi → English brief** | **Google Cloud Translation (NMT)** | Used only for the clinician brief (`mr` → `en`); always labelled machine-translated. Degrades to `UNAVAILABLE` if quota is exhausted while preserving the approved Marathi note. |

Calls are server-to-server from the Worker using secrets stored in Worker environment variables (`MUSE_API_KEY`, Google credentials, `TOKEN_PEPPER`). Keys are never shipped to the Next.js browser bundles, and the Worker enforces atomic D1 quota caps and per-session/per-IP rate limits.

**Free fallback for speech input.** If Meta Transcribe quota is exhausted or disabled, Android Chrome's built-in Web Speech API (`mr-IN`) can recognise Marathi in the browser at zero API cost (`browserFallbackTranscript`), alongside tap-based options.

**Pre-rendered & cached audio.** Consent text, follow-up questions, teach-back questions, and affirmations are fixed, so they are served as static prompts without burning TTS quota. Per-prescription sentences (which include the drug name) are synthesised once via Google Chirp 3 HD and cached per session/content hash (D1 / R2).

---

## 8. Capacity: can it carry 100,000 users on free tiers?

**Defining "100k users":** 100,000 registered patients over a month, not 100,000 visits per day.

### Per-visit load (typical)

| Operation | Worker requests |
| --- | --- |
| Session create / join / consent | ~3 |
| Meta Transcribe STT relays (intake + 2 follow-ups + teach-back ~3) | ~6 |
| Intake compose, lock, teach-back save | ~3 |
| Google Chirp 3 HD TTS audio fetches (mostly cache hits) | ~3 |
| WebSocket connect (counted separately by Durable Objects) | ~2 |
| **Total** | **~15–17** |

### Free-tier limits (Cloudflare at time of writing; re-check before launch)

| Resource | Free limit | Implication |
| --- | --- | --- |
| **Workers requests** | 100,000/day, 10 ms CPU per request | About **6,000 visits/day** |
| **Durable Objects** | 100,000 requests/day, SQLite-backed only | Enough for the same volume with hibernating WebSockets |
| **D1 / DO row reads** | 5 million/day | Not the bottleneck |
| **Next.js static/cached assets on Pages** | Served from Pages CDN | Keep UI chunks and static Marathi prompts cached on Pages |
| **R2** | Generous free storage and operations, no egress fees | Audio cache is effectively free |

**Verdict.** 6,000 visits/day is roughly 180,000 visits/month, so 100,000 registered users who visit about once or twice a month fit within the Cloudflare hosting and database free tiers. If most of the 100,000 used Vani on the same day, the free Workers limit would be exceeded until midnight UTC.

### Where "completely free" breaks (be honest with judges)
- **Meta Transcribe STT is metered; Google Chirp 3 HD TTS has a 1M char/month free tier.** TTS is largely absorbed by caching and static prompts. STT is not: each visit sends roughly one to two minutes of audio to Meta Transcribe. Credits/budget cover the demo and a small pilot, not 100,000 active monthly users without billing.
- **Mitigations:** the tap-based alternative for teach-back, the browser Web Speech API fallback, short recordings (auto-stop on silence, ≤ 55 s), and zero re-synthesis of cached TTS phrases.
- **Honest claim for the pitch:** *"Hosting and database cost nothing at 100k users; TTS stays largely within Chirp 3 HD's free tier via caching, and STT is metered, quota-capped, and falls back to browser speech or tapping."*

### Degradation order (when limits are hit)
1. Switch STT from Meta Transcribe to the browser Web Speech API fallback.
2. Switch teach-back to tap-only (`Sun/Moon` and structured touch options).
3. Serve the plan from cached Chirp 3 HD audio and static strips.
4. Queue non-urgent writes (dashboard metrics) client-side and retry.

---

## 9. Security and privacy

| Concern | Control |
| --- | --- |
| **Secrets** | `MUSE_API_KEY`, Google credentials, and `TOKEN_PEPPER` only in Worker secrets; never in `NEXT_PUBLIC_*` |
| **Patient identity** | No name or phone collected; pseudonymous session tokens, hashed at rest |
| **Transport** | HTTPS only; WebSocket over WSS |
| **Authorisation** | Session token for patients; clinic bearer token for doctors; read-only share token for caregivers; Worker re-checks every request |
| **Abuse** | Per-IP and per-session rate limits; maximum audio length (55 s); strict CORS allowlist |
| **Data minimisation** | No raw audio stored (`STORE_RAW_AUDIO=false`); transcripts purged on schedule |
| **Integrity** | Locked prescriptions immutable; redacted audit trail; versioned templates and dictionary |
| **Consent** | Versioned consent text and audio; timestamp stored |
| **Compliance** | Align with DPDP principles; legal review needed before real clinical use |

---

## 10. Observability

- Worker logs and analytics for errors, latency, and request counts against the daily limit.
- Custom metrics in D1: STT failure rate, teach-back pass rate, parse red-flag frequency, TTS cache hit rate.
- A "quota meter" (`/api/v1/usage`) in the clinic dashboard showing remaining monthly STT/TTS/Translation units.
- Synthetic health check / smoke test (`scripts/smoke-test-voice.mjs` + `GET /api/v1/health`).

---

## 11. Repository layout

```text
vani/
├─ apps/
│  ├─ patient/                 # Next.js 15 App Router PWA (Cloudflare Pages)
│  └─ doctor/                  # Next.js 15 App Router (dictation, cards, dashboard)
├─ backend/
│  ├─ packages/
│  │  ├─ api-client/           # Browser-safe REST, WS, PCM WAV encoder, VoiceConversationController
│  │  ├─ dictation/            # WisprFlowTextareaSource & ManualDictationSource
│  │  ├─ dictionary/           # Synthetic medicine dictionary & fuzzy suggester
│  │  ├─ parser/               # 10-stage deterministic prescription parser
│  │  ├─ patient-intelligence/ # Deterministic Marathi intake interpreter
│  │  ├─ safety/               # Structural prescription validator
│  │  ├─ schema/               # Shared Zod schemas & endpoint contracts
│  │  ├─ shared/               # IDs, FSM transitions, log redaction
│  │  ├─ teachback/            # Teach-back FSM & Marathi answer evaluator
│  │  └─ templates/            # Marathi template library & audio content hashes
│  ├─ workers/
│  │  ├─ api/                  # Hono API, Meta Transcribe & Chirp 3 HD relays, scoring
│  │  └─ session-room/         # Durable Object
│  ├─ migrations/              # D1 SQL (0001–0003)
│  ├─ scripts/                 # seed-local.mjs, smoke-test-voice.mjs, verify-contracts.mjs
│  ├─ tests/                   # unit, parser (60+15 cases), integration (25 scenarios), security
│  └─ wrangler.toml
└─ doc/                        # PRD.md, Architecture.md
```

---

## 12. Deployment

1. `wrangler d1 create vani-db` and apply `backend/migrations/`.
2. Create the R2 bucket (`vani-audio-cache`) and KV namespace; bind them in `backend/wrangler.toml`.
3. Set Worker secrets: `MUSE_API_KEY`, Google Cloud auth credentials (`GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` or WIF, `GOOGLE_CLOUD_PROJECT_ID`, `GOOGLE_TRANSLATION_API_KEY`), and `TOKEN_PEPPER`.
4. Pre-render fixed Marathi prompts via Google Chirp 3 HD (`mr-IN-Chirp3-HD-Kore`) into static assets for `apps/patient`.
5. Deploy Next.js 15 apps (`apps/patient`, `apps/doctor`) to Cloudflare Pages with `NEXT_PUBLIC_API_BASE_URL` pointing to the Worker, and deploy `backend` Workers (`vani-api` + `SessionRoom` DO) from CI.
6. Enable the Cron Trigger (`0 2 * * *`) for retention purge.
7. Smoke test with `scripts/smoke-test-voice.mjs` and the end-to-end demo script.

---

## 13. Wispr Flow integration boundary

```ts
interface DictationSource {
  onText(cb: (text: string, meta: { final: boolean }) => void): void;
  start(): void;
  stop(): void;
}
// MVP: WisprFlowTextareaSource — Wispr Flow types into the focused Next.js textarea
// Future: WisprApiSource — implemented only if Wispr grants API access
```

Everything downstream of text capture (`parser`, `edits`, `Safety Lock`) is unchanged when the source changes.

---

## 14. Failure modes

| Failure | Behaviour |
| --- | --- |
| **Meta Transcribe down or over quota** | Browser Web Speech API fallback, then tap-only mode |
| **Google Chirp 3 HD TTS down** | Serve cached audio; show text and icons; flag "audio unavailable" |
| **Worker daily limit reached** | Cached Next.js pages still load; show a clear "try again later" and a printable plan |
| **WebSocket drops** | Patient page polls every 5 s and reconnects |
| **Doctor loses connection** | Local draft preserved; lock retried when back online |
| **Parser cannot match a drug** | Red card, nearest matches offered, lock blocked |
| **Dictionary or template update mid-visit** | Version pinned to the session when the visit starts |

---

## 15. Future scaling (when free is outgrown)

Move to Workers Paid (low fixed monthly charge) for higher request and CPU limits, add a custom domain for R2-served Chirp 3 HD audio, add a second language pack (Hindi) and a FHIR/ABDM export adapter, and replace the textarea with a direct Wispr integration if access is granted.
