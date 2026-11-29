# Vani Intake Funnel Contract

## State Machine (`packages/funnel/src/intake-machine.ts`)

| Current State | Event | Next State | Guard / Effect |
| --- | --- | --- | --- |
| `recorded` | `STT_OK` | `transcribed` | Increments `rev`, clears transient error |
| `recorded` | `STT_FAIL` | `recorded` | Keeps `recorded`, preserves retry count |
| `transcribed` | `REFINE_OK` | `awaiting_confirm` | Applies fidelity checks; starts `INTAKE_CONFIRM_TIMEOUT_S` timer (`120s`) |
| `transcribed` | `REFINE_FAIL` | `awaiting_confirm` | Falls back deterministically to `rules`; starts confirm timer |
| `refined` | `CONFIRM_APPROVE` | `delivered` | Badge `confirmed`; reveals/starts translation |
| `awaiting_confirm` | `CONFIRM_APPROVE` | `delivered` | Badge `confirmed`; reveals/starts translation |
| `awaiting_confirm` | `CONFIRM_EDIT` | `delivered` | Applies chip edits, regenerates `clean_mr` via template (no LLM), badge `edited` |
| `awaiting_confirm` | `CONFIRM_REJECT` | `rejected` | If `retries < 2`, increments `retries` (`awaiting` re-record); if `retries >= 2` -> `timed_out` -> `delivered` (badge `unconfirmed`) |
| `rejected` | `STT_OK` | `transcribed` | Starts next intake capture cleanly |
| `awaiting_confirm` | `RETRY_LIMIT` / `TIMEOUT` | `delivered` | Marks `timed_out` -> `delivered`, badge `unconfirmed` |
| `delivered` | `TRANSLATE_READY` / `TRANSLATE_PENDING` / `TRANSLATE_UNAVAILABLE` | `delivered` | Terminal intake state; updates translation fields only |

- Replaying the same `(rev, decision)` on confirm is **idempotent**.
- Calling confirm with a stale `rev` fails with `409 INTAKE_STALE`.

## Fidelity Failure Codes (`packages/refine/src/checks.ts`)
- `NUM_LOST`: Number in raw transcript (ASCII, Devanagari `०-९`, or `1..15, 20, 30` words in `mr/hi/en`) missing from output fields or `clean_mr`.
- `NUM_INVENTED`: Number in output absent from raw transcript.
- `DRUG_LOST`: Dictionary drug alias (Latin or Devanagari) in raw missing from `current_meds`, `allergies`, or `other`.
- `DRUG_INVENTED`: Drug name in output absent from raw.
- `NEG_LOST`: Negation (`नाही`, `नाहीत`, `नको`, `नव्हता`, `नहीं`, `नही`, `no`, `not`, `without`) in raw missing from `negatives` and `clean_mr`.
- `TOO_LONG`: `clean_mr` exceeds 300 graphemes (`Intl.Segmenter`).
- `SCRIPT_MISMATCH`: Raw is predominantly Devanagari while `clean_mr` is not.
- `EMPTY`: Both `complaint` and `clean_mr` are empty.

Any failure immediately discards the LLM output and falls back to `RulesRefine` (`source = "rules"`).

## Chip Schema
`{ id, kind: complaint|duration|severity|associated|negative|allergy|medicine|other, label_mr, label_hi?, label_en?, icon, value, editable }`
