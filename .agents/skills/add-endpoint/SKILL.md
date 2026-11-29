---
name: add-endpoint
description: Add a typed /v1 endpoint, update zod schema, contract test, OpenAPI, and client.
---
# Add Endpoint Procedure
1. Add request/response `zod` schemas in `packages/schema/src/` with `.openapi(...)` or examples.
2. Register the route in `workers/api/src/routes/<domain>.ts` and mount under `/v1` in `workers/api/src/index.ts`.
3. Add a contract test in `tests/contract/` validating status, `problem+json` errors, and schema match against `docs/CONTRACTS/openapi.yaml`.
4. Regenerate OpenAPI + client: `pnpm contract:check`.

```ts
// purpose: example /v1 route skeleton
app.post('/v1/example', zValidator('json', ExampleReqSchema), async (c) => {
  const body = c.req.valid('json');
  return c.json(ExampleResSchema.parse({ ok: true, id: body.id }), 200);
});
```
