# Running Vani Locally with Docker Compose

Vani runs locally as three glibc (`node:22-bookworm-slim`) non-root containers bound strictly to `127.0.0.1`:

| Service | Host URL | Purpose |
| --- | --- | --- |
| `api` | `http://127.0.0.1:8787/v1/health` | `wrangler dev` serving `/v1/*` HTTP, WebSocket upgrades, `SessionRoom` DO, local D1/KV/R2 |
| `patient` | `http://localhost:3000` (`127.0.0.1:3000`) | Patient PWA (`@vani/patient` via `next start`) |
| `doctor` | `http://localhost:3001` (`127.0.0.1:3001`) | Doctor Console (`@vani/doctor` via `next start`) |

## 1. Prerequisites

1. **Docker Desktop** running with Compose v2+.
   - On macOS, if `docker` is not on your `PATH`, add `/Applications/Docker.app/Contents/Resources/bin` or use the wrapper scripts in `scripts/` (which auto-detect it).
2. **Environment file (`.env`)**:
   ```bash
   cp .env.example .env
   chmod 600 .env
   bash scripts/set-keys.sh
   pnpm tsx scripts/env-check.ts
   ```
   Ensure `SESSION_SECRET` and `CLINIC_PASSCODE_SALT` are populated (e.g. `openssl rand -hex 32`), and never commit `.env`.

## 2. Start, Stop, Logs, Smoke, Reset

- **Start / rebuild stack** (waits for `/v1/health` and frontend healthchecks):
  - macOS / Linux: `./scripts/docker-up.sh`
  - Windows PowerShell: `.\scripts\docker-up.ps1`
- **Stream logs**:
  - `./scripts/docker-logs.sh` (all services) or `./scripts/docker-logs.sh api`
- **Verify stack end-to-end** (health, provider flags, ports `3000`/`3001`/`8787`, CORS preflight, clinic login, `SessionRoom` WS `101` upgrade):
  - `./scripts/docker-smoke.sh`
- **Stop stack (preserves D1/KV/R2/DO data)**:
  - `./scripts/docker-down.sh`
- **Full reset (deletes persisted `vani_wrangler_data` volume)**:
  - `./scripts/docker-reset.sh` (prompts for explicit `RESET` confirmation)

## 3. Persistence & Migrations

- `api` mounts the named Docker volume `vani_wrangler_data` at `/data/wrangler`.
- On every container start, `docker/api-entrypoint.sh`:
  1. Generates `/app/.dev.vars` (`chmod 600`) inside the container runtime filesystem from `.env` (never baked into image layers, never written to the host repo).
  2. Runs `wrangler d1 migrations apply vani-db --local --persist-to /data/wrangler` idempotently (`0001_init.sql` schema + `0002_seed.sql` synthetic demo clinics `clinic_demo_pune` and `clinic_demo_nagpur`).
  3. Starts `wrangler dev --ip 0.0.0.0 --port 8787 --persist-to /data/wrangler` hosting both `@vani/api` and `SessionRoom` DO.
- Existing sessions, prescriptions, and audit rows survive `docker-down.sh` / `docker-up.sh`.

## 4. LAN HTTP & `getUserMedia` Note

- Modern browsers treat `http://localhost:3000` and `http://127.0.0.1:3000` as **secure contexts**, so microphone recording (`navigator.mediaDevices.getUserMedia`) works over plain HTTP on the local machine.
- Opening the Patient PWA from a phone over a LAN IP (e.g. `http://192.168.1.x:3000`) is **not** a secure context over plain HTTP; browsers will deny `getUserMedia`. To test on a physical phone over LAN, front the loopback ports with an HTTPS reverse proxy (e.g. `mkcert` + Caddy/nginx or an authenticated tunnel) and add that origin to `ALLOWED_ORIGINS`. Patient tap fallback remains usable without microphone access.

## 5. Troubleshooting

- **Doctor/Patient UI calls wrong API URL**: `NEXT_PUBLIC_API_BASE` is embedded during `next build`. If you change `NEXT_PUBLIC_API_BASE` in `.env`, rebuild frontend images (`./scripts/docker-up.sh`).
- **CORS `403 Origin Not Allowed`**: Verify `ALLOWED_ORIGINS` in `.env` includes both `http://localhost:3000` and `http://localhost:3001`, then recreate `api` (`docker compose up -d --force-recreate api`).
- **`workerd` crashes on non-glibc hosts**: Keep `node:22-bookworm-slim` (glibc); never switch `api` to Alpine/musl.
- **Clinic login `401`**: Seeded demo clinic `clinic_demo_pune` accepts `vani-demo-2026` (from `0002_seed.sql`) or `CLINIC_DEV_PASSCODE` from `.env` (mapped to `CLINIC_DEMO_PASSCODE` at runtime).

## 6. Key Rotation

1. Re-run `bash scripts/set-keys.sh` (or update `.env` with `chmod 600` preserving permissions).
2. Recreate `api` so `/app/.dev.vars` is regenerated in container memory/runtime FS:
   ```bash
   docker compose up -d --force-recreate api
   ```
3. Note: Rotating `SESSION_SECRET` immediately invalidates previously issued doctor bearer tokens (`POST /v1/clinics/login` issues fresh tokens).

---

## Debug Runbook (Opt-In Only; All Flags Default `false`)

All live debugging surfaces are compiled/gated off by default (`false`). Enable them only temporarily in `.env` during local debugging and revert before normal builds:

1. **Worker Per-Session Trace (`DEBUG_TRACE=true`)**
   - Set `DEBUG_TRACE=true` in `.env` and restart `vani-api`.
   - Authenticate as a doctor (`POST /v1/clinics/login` -> `<TOKEN>`), then fetch redacted stage timings, audio stats, provider errors, and Gemini fallback events:
     ```bash
     curl -H "Authorization: Bearer <TOKEN>" http://127.0.0.1:8787/dev/trace/<SESSION_ID>
     ```
   - When `DEBUG_TRACE` is `false` or unset (default), `/dev/trace/:sessionId` returns `404` and does not allocate trace buffers.

2. **Browser Audio Capture Panel (`NEXT_PUBLIC_DEBUG_AUDIO=true`) & Provider Banner (`NEXT_PUBLIC_SHOW_PROVIDER_BANNER=true`)**
   - Set `NEXT_PUBLIC_DEBUG_AUDIO=true` and/or `NEXT_PUBLIC_SHOW_PROVIDER_BANNER=true` in `.env` and rebuild the frontend containers (`docker compose up -d --build patient doctor`).
   - Patient view displays `data-testid="debug-audio-panel"` (duration, sample rate, RMS, peak, clipping count, stop reason, and local WAV download link) and `data-testid="provider-banner"` (active `/v1/health` providers). Doctor view displays `data-testid="provider-banner"`.

3. **LLM Refine Short-Skip Threshold (`REFINE_SKIP_MAX_GRAPHEMES`)**
   - Production default is `250` (`wrangler.toml`, matching `REFINE_SHORT_SKIP_GRAPHEMES`). Override in `.env` (e.g., `REFINE_SKIP_MAX_GRAPHEMES=25`) to exercise Gemini 3.5 Flash-Lite refinement on shorter transcripts.

4. **Diagnostic CLIs (`stt:lab`, `tts:verify`) & Cleaning Captures**
   - Inspect WAV header/clipping (`--dry-run` costs `0` STT quota) or run direct Meta Muse comparison:
     ```bash
     pnpm stt:lab tests/fixtures/wav/valid-16k-mono-pcm16.wav --dry-run
     pnpm stt:lab path/to/recording.wav --bias Marathi --keywords on --purpose intake
     pnpm tts:verify
     pnpm tts:verify --roundtrip
     ```
   - Local diagnostic audio captures are written only to `.debug-captures/` (git-ignored and `.dockerignore`-excluded). Clean them anytime with:
     ```bash
     rm -rf .debug-captures/*.wav
     ```
