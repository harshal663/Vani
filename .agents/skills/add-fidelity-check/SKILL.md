---
name: add-fidelity-check
description: Add a deterministic fidelity check to packages/refine with good/bad test pairs.
---
# Add a Deterministic Fidelity Check

## Skeleton (`packages/refine/src/checks.ts`)
```ts
// Check invariant without LLM; return code on mismatch
if (rawCondition(rawNorm) && !outputSatisfies(output, deps)) {
  failures.push('CHECK_CODE');
}
```

## Checklist
1. Implement purely deterministically in `packages/refine/src/checks.ts` using injected `deps` (e.g., `drugMatcher`).
2. Add the failure code to `packages/schema/src/funnel.ts` / `docs/CONTRACTS/funnel.md` via `docs/CONTRACT_REQUESTS.md` if new.
3. Add both positive (pass) and negative (fail -> fallback to `rules`) test pairs in `packages/refine/src/__tests__/checks.test.ts`.
4. Verify `pnpm --filter @vani/refine test` passes.
