# Vani (`वाणी`) — Doctor Dashboard & Patient Mobile Interface

Both applications now run on the unified **Next.js 15 + React 19** stack and share the Vani editorial cream/ink/fathom design system:

- **`doctor-dashboard/`** — Next.js 15 + React 19 + Tailwind CSS v4 clinical queue & voice prescribing dashboard (`http://localhost:3000`).
- **`patient-app/`** — Next.js 15 + React 19 Marathi voice-first outpatient PWA (`http://localhost:5173`).

## Run with Docker Compose

```bash
docker compose up --build -d
```

- Doctor Dashboard: `http://localhost:3000`
- Patient Mobile App: `http://localhost:5173` (add `?demo=1` for reviewer controls)

To stop and remove containers:

```bash
docker compose down
```

## Run Locally Without Docker

```bash
# Terminal 1 — Doctor Dashboard (Next.js 15 / React 19)
npm --prefix doctor-dashboard ci
npm --prefix doctor-dashboard run dev

# Terminal 2 — Patient Mobile App (Next.js 15 / React 19)
npm --prefix patient-app ci
npm --prefix patient-app run dev
```
