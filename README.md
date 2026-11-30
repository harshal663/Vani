# Vani (`वाणी`) — Doctor Dashboard & Patient Mobile Companion

Both applications run on a unified **Next.js 15 (`15.5.29`) + React 19 (`19.0.0`)** stack on **Node 22**, sharing the warm editorial paper/ink/lavender/fathom design system and a live local Doctor ↔ Patient session bridge:

- **`apps/doctor`** (`@vani/doctor`) — Next.js 15 App Router + Tailwind CSS v4 + Framer Motion outpatient queue, walk-in intake, browser voice dictation + `AnalyserNode` waveform, allergy/ambiguity cross-checks, printable Rx, and session sync API (`http://localhost:3000`).
- **`apps/patient`** (`@vani/patient`) — Next.js 15 App Router PWA with Marathi / Hindi / English (`mr` | `hi` | `en`) support, browser voice + TTS playback, 2-strike Teach-Back verification with clinic escalation, and `.ics` calendar dose reminders (`http://localhost:5173`).

---

## API Keys and .env environment

# --- provider selection ---
STT_PROVIDER=meta-muse
REFINE_PROVIDER=gemini
TRANSLATE_PROVIDER=google
TTS_ENABLED=true

# --- secrets (names only in .env.example) ---
META_API_KEY=LLM_2392395044633446_LP_b0U08ylGLzRvVlhoFEcNrDk4
GEMINI_API_KEY=AQ.Ab8RN6LVaDdn7ACpng3y6R8jqoz0QisIkMI-89MtoVsbnuvl9Q
GOOGLE_TTS_API_KEY=AIzaSyDfxPvTW5-y3Qru81TAu7dMa7kk8PrQ8-4
GOOGLE_TRANSLATE_API_KEY=AIzaSyAER5pER0mKm3axc0tQwozJZ3_Hcd6SPSw
SESSION_SECRET=32a93f1c0add9a272e0a90156cad40b978a9689fe856c0942d72b7ad39298603
CLINIC_PASSCODE_SALT=fbedaf85371e2c966806633222adf2e9232d9384e71b8f650876ca97d804cfbe
CLINIC_DEV_PASSCODE=vani-3e9dd7cde1af

# --- config ---
GEMINI_MODEL=gemini-3.5-flash-lite
STT_LANGUAGES=Marathi,Hindi,English
TTS_VOICE_MR=mr-IN-Chirp3-HD-Kore
TTS_VOICE_HI=hi-IN-Chirp3-HD-Kore
TTS_VOICE_EN=en-IN-Chirp3-HD-Kore
GOOGLE_CLOUD_PROJECT=vani-516121
ALLOWED_ORIGINS=http://localhost:3000,http://localhost:3001,http://127.0.0.1:3000,http://127.0.0.1:3001
NEXT_PUBLIC_API_BASE=http://localhost:8787
INTAKE_CONFIRM_TIMEOUT_S=120
MAX_AUDIO_SECONDS=90
MAX_STT_SECONDS_PER_SESSION=240
LIVE_MAX_STT_SECONDS=900
LIVE_MAX_GEMINI_CALLS=100
LIVE_MAX_TTS_CHARS=30000
LIVE_MAX_TRANSLATE_CHARS=30000
REFINE_SKIP_MAX_GRAPHEMES=25

---

## Run with Docker Compose (Recommended for Teams)

Ensures identical **Node `22.14-alpine`**, Next.js 15, and React 19 environments across all machines:

```bash
docker compose up --build -d
```

- **Doctor Dashboard:** http://localhost:3000
- **Patient Mobile App:** http://localhost:5173 (add `?demo=1` for reviewer controls, or launch synced from any patient chart via **Patient Mobile**)

To stop and remove containers:

```bash
docker compose down
```

---

## Run Locally Without Docker

Requires **Node 22** (see [`.nvmrc`](.nvmrc)):

```bash
# Install independent app dependencies
npm run install:all

# Start both apps concurrently (Doctor :3000 + Patient :5173)
npm run dev
```

Or run each app individually:

```bash
npm run dev:doctor    # http://localhost:3000
npm run dev:patient   # http://localhost:5173
```

---

## Verification Scripts

```bash
npm run typecheck     # TypeScript check across both apps
npm run lint          # ESLint check across both apps
npm run test          # Marathi templates, ICS calendar, 2-strike teach-back, and i18n parity tests
npm run build         # Production Next.js build for both apps
```
