---
description: Execute the Vani v2 backend, intake funnel, hardened Meta Muse STT, and Next.js wiring build workflow.
---
# Build Vani v2 Workflow

1. **Wave 0 (`orchestrator`, serial)**: Update `.agents/`, root configs, `packages/schema/**`, `docs/CONTRACTS/*`, `docs/TASKS.md`, `docs/PRD_INDEX.md`, `docs/POST_BUILD_RUNBOOK.md`, and empty Wave 1 package placeholders. Gate: `pnpm typecheck && pnpm contract:check`.
2. **Wave 1 (parallel)**: Dispatch `db-agent`, `do-agent`, `parser-agent`, `templates-agent`, `muse-agent`, `refine-agent`, `funnel-agent`, `ports-agent`, `client-agent`, `api-stubs-agent`. Gate: `pnpm typecheck && pnpm test && pnpm contract:check && pnpm repo:map`.
3. **Wave 2 (parallel)**: Dispatch `api-agent`, `fe-patient`, `fe-doctor`. Gate: local worker + Next builds + Playwright smoke tests + `pnpm repo:map`.
4. **Wave 3 (parallel + max 2 fix rounds)**: Dispatch `qa-agent` and `review-agent` (`docs/REVIEW.md` with Muse conformance matrix). Route fixes to owners, then run full `<verification>` suite and output `<final_report_format>`.
