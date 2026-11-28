# Vani (`वाणी`) — Doctor Dashboard & Patient Mobile Companion

Both applications run on a unified **Next.js 15 (`15.5.29`) + React 19 (`19.0.0`)** stack on **Node 22**, sharing the warm editorial paper/ink/lavender/fathom design system and a live local Doctor ↔ Patient session bridge:

- **`apps/doctor`** (`@vani/doctor`) — Next.js 15 App Router + Tailwind CSS v4 + Framer Motion outpatient queue, walk-in intake, browser voice dictation + `AnalyserNode` waveform, allergy/ambiguity cross-checks, printable Rx, and session sync API (`http://localhost:3000`).
- **`apps/patient`** (`@vani/patient`) — Next.js 15 App Router PWA with Marathi / Hindi / English (`mr` | `hi` | `en`) support, browser voice + TTS playback, 2-strike Teach-Back verification with clinic escalation, and `.ics` calendar dose reminders (`http://localhost:5173`).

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
