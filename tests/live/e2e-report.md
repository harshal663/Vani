# Vani Go-Live E2E Verification Report

- **Generated:** 2026-11-30T04:53:14.856Z
- **Overall Latency (p50 / p95):** 87 ms / 14188 ms
- **Median CER:** 0.000
- **Budget Usage:** stt=130.92/900s, gemini=30/100, tts=1781/30000 chars, translate=134/30000 chars

## Stage Latencies
| Stage | Origin | Count | p50 | p95 |
| --- | --- | --- | --- | --- |
| health | real | 1 | 19 ms | 19 ms |
| stt | synthetic | 1 | 14188 ms | 14188 ms |
| refine | synthetic | 1 | 87 ms | 87 ms |
| rx_lock | real | 1 | 4621 ms | 4621 ms |
| tts_first | real | 1 | 52 ms | 52 ms |

## CER Summary
| Sample | Origin | Normalized CER |
| --- | --- | --- |
| intake-mr-urgent | synthetic | 0.000 |

## Assertions & Negative Probes
| Check | Origin | Status | Detail |
| --- | --- | --- | --- |
| a-health | real | PASS | {"ok":true,"sttProvider":"meta-muse","refineProvider":"gemini","ttsEnabled":true,"translateProvider":"google","sttLanguages":["Marathi","Hindi","English"],"ts":1796014394} |
| c-wav-header | synthetic | PASS | 16kHz mono PCM16 verified |
| d-gemini-refine | synthetic | PASS | source=rules-short, graphemes=25 |
| e-brief-translation | synthetic | PASS | edited chip + translation ready + original audited |
| f-rx-lock | real | PASS | summary400=134 |
| g-tts-cache | real | PASS | kind-only /v1/tts + audio duration>0 + X-Cache HIT |
| b-no-secret-leaks | real | PASS | 0 upstream calls or secret leaks from browser |
| h-teachback-3med | synthetic | PASS | wrong->right replay, wrongx2 needs_human, voice mic pass |
| i-hindi-variant | synthetic | PASS | hi-IN consent->refine->confirm passed |
| j-mixed-drugs | synthetic | PASS | translateStatus=ready |
| n1-stt-bad-audio | synthetic | PASS | pcm8/44100hz/stereo/lying-header -> 400 STT_BAD_AUDIO |
| n3-intake-stale | synthetic | PASS | stale rev -> 409 INTAKE_STALE |
| n5-voice-lock-prohibited | synthetic | PASS | 403 VOICE_LOCK_PROHIBITED |
| n4-idempotency | synthetic | PASS | replay 200 + conflict 409 IDEMPOTENCY_CONFLICT |
| n2-tts-guards | synthetic | PASS | statuses=[422, 403, 404] |
