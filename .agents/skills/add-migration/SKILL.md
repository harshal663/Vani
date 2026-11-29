---
name: add-migration
description: Add an idempotent D1 SQLite migration with retention and privacy guardrails.
---
# Add D1 Migration Procedure
1. Name sequentially: `migrations/000N_<snake_case>.sql`.
2. Use `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` for idempotent re-runs.
3. Never store raw audio blobs, patient names, or phone numbers. Hash tokens (`token_hash`).
4. Update typed repository methods in `workers/api/src/db/` and test applying migrations twice in `tests/`.

```sql
-- purpose: idempotent migration skeleton
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS example (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
```
