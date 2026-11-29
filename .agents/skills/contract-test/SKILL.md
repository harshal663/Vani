---
name: contract-test
description: Validate Worker responses and problem+json errors against packages/schema and openapi.yaml.
---
# Contract Test Procedure
1. Call Worker `app.fetch(...)` or `wrangler dev` with valid and invalid payloads.
2. Parse 2xx JSON against the corresponding `packages/schema` Zod schema.
3. Parse 4xx/5xx JSON against `ProblemDetailsSchema` (`application/problem+json`, `code` in `errors.md`).
4. Run `pnpm contract:check` to ensure `docs/CONTRACTS/openapi.yaml` has zero drift.
