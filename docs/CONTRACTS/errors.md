# Vani API Error Codes (`application/problem+json`)

| Code | HTTP Status | Meaning |
| --- | --- | --- |
| `UNAUTHORIZED` | 401 | Missing, invalid, or expired bearer/session token |
| `FORBIDDEN` | 403 | Role mismatch, cross-clinic/cross-session access, or disallowed origin |
| `CONSENT_REQUIRED` | 403 | Patient attempted STT or intake before recording consent |
| `VOICE_LOCK_PROHIBITED` | 403 | Attempted prescription lock via voice command instead of manual tap/Ctrl+Enter |
| `NOT_FOUND` | 404 | Session, clinic, dictionary version, or resource not found |
| `SESSION_EXPIRED` | 410 | Session TTL elapsed |
| `VALIDATION_ERROR` | 400 | Request schema validation failed |
| `IDEMPOTENCY_CONFLICT` | 409 | Missing or conflicting `Idempotency-Key` on `POST /v1/sessions/:id/rx/lock` |
| `INVALID_STATE` | 409 | Invalid session or workflow state transition |
| `INTAKE_STALE` | 409 | Confirm call carried a stale intake revision (`rev`) |
| `REFINE_BLOCKED` | 422 | Upstream Gemini refine blocked or exceeded max tokens (falls back to rules) |
| `RX_MISSING_FIELD` | 422 | Locked prescription item missing required field (drug, strength, form, slots/prn, food, days) |
| `RX_UNKNOWN_DRUG` | 422 | Drug ID not present in pinned `dictionary_version` |
| `RX_INVALID_STRENGTH` | 422 | Strength not allowed for the specified drug |
| `RX_DOSE_EXCEEDS_LIMIT` | 422 | Calculated daily dose exceeds known `max_daily_mg` |
| `RX_WARNING_UNACKNOWLEDGED` | 422 | Duplicate drug or allergy warning requires `acknowledged_warnings` |
| `STT_BAD_AUDIO` | 400 | WAV header invalid, unsupported format/channels/sample rate/bit depth, or lying size header |
| `STT_TOO_LONG` | 413 | Audio exceeds 32 MB, 600 s Muse cap, or endpoint `MAX_AUDIO_SECONDS` cap |
| `STT_BUDGET_EXCEEDED` | 429 | Session `MAX_STT_SECONDS_PER_SESSION` budget exhausted |
| `STT_RATE_LIMITED` | 429 | Upstream Meta Muse rate limited (`Retry-After` preserved) |
| `STT_UPSTREAM_ERROR` | 502 | Upstream STT provider (Meta Muse) failed or returned invalid payload |
| `STT_UNAUTHORIZED` | 502 | Upstream `META_API_KEY` rejected by Meta Muse (`401`/`403`) |
| `STT_NOT_CONFIGURED` | 503 | `STT_PROVIDER=meta-muse` configured without `META_API_KEY` |
| `TTS_TEXT_NOT_ALLOWED` | 422 | Arbitrary client text rejected by `/v1/tts` abuse guard (`kind="rx_item"` or `"prompt"` required) |
| `TTS_QUOTA` | 429 | Upstream Google TTS quota exceeded or per-session TTS rate limit exceeded |
| `TTS_UPSTREAM_ERROR` | 502 | Upstream Google Chirp 3 HD TTS call failed or returned invalid payload |
| `TTS_NOT_CONFIGURED` | 503 | `TTS_ENABLED=true` configured without `GOOGLE_TTS_API_KEY` |
| `NOT_INTEGRATED` | 501 | Deferred endpoint (`POST /v1/tts` when `TTS_ENABLED=false`) |
| `INTERNAL_ERROR` | 500 | Unexpected server error |
