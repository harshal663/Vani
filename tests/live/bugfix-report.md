# Vani Bugfix Live Verification Report (BEFORE vs AFTER)

- **Generated:** 2026-11-30T12:43:23.745Z
- **Origin Label:** Synthetic samples from `tests/live/samples/` (`origin: synthetic`) + real prerendered Chirp 3 HD consent MP3s
- **Live Budget Used:** stt=398.681/900s, gemini=74/100, tts=2199/30000 chars, translate=134/30000 chars

## R1: Consent Speaker Playback (`mr`, `hi`, `en`)
| Route | Lang | `<audio>.play()` Count | MP3 Duration (s) | `speechSynthesis.speak` Calls | Manifest Hash Match | Forbidden `/` or `...` |
| --- | --- | --- | --- | --- | --- | --- |
| /s/<token> | mr | 2 | 9.89s | 0 (BEFORE: 1 on mount) | true | false |
| /s/<token> | hi | 2 | 9.50s | 0 (BEFORE: 1 on mount) | true | false |
| /s/<token> | en | 2 | 6.41s | 0 (BEFORE: 1 on mount) | true | false |
| / | mr | 1 | 9.89s | 0 (BEFORE: 1 on mount) | true | false |

## R2: Intake Confirmation Silence, Freshness & Chip Edit
- **Confirm-screen auto `speechSynthesis.speak` calls:** 0 (BEFORE: 1 auto-read on confirm / stale Attempt 1 `cleanMr` on re-record)
- **Confirm-screen auto `HTMLAudioElement.play` calls:** 0
- **Attempt 1 -> Re-record reset verified (all stale transcripts/symptoms/duration cleared):** true
- **Attempt 2 fresh `cleanMr` / `rev` increment:** rev 1 -> 4
- **Chip edit regenerated deterministic text & updated `rev`:** true

## R3: STT Pipeline Matrix (`origin: synthetic`) — App Upload vs Direct Muse
| Sample | Origin | Lang / Purpose | BEFORE App CER | AFTER App CER | Direct Muse CER | Uploaded RMS / Peak | BEFORE Clipped | AFTER Clipped | Transcript |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| synth-mr-01 | synthetic | mr-IN / intake | 0.0196 | 0.0196 | see P1 baseline | 0.12153 / 0.98578 | 2 | 0 | मला दोन दिवसांपासून ताप आणि डोके दुखी आहे, खोकला नाही., |
| synth-hi-01 | synthetic | hi-IN / intake | 0.0000 | 0.0204 | see P1 baseline | 0.08966 / 0.6586 | 0 | 0 | मुझे तीन दिन से बुखार और सिर दर्द है, खांसी नहीं है। |
| synth-en-01 | synthetic | en-IN / intake | 0.0000 | 0.0000 | see P1 baseline | 0.10233 / 0.67947 | 1 | 0 | I have had fever and headache for four days. No cough.. |
| synth-mix-02 | synthetic | mr-IN / intake | 0.5490 | 0.5490 | 0.3922 | 0.12029 / 0.90817 | 1 | 0 | सकाई मेटफॉर्मिन पाचशे आणि स्टॅम्लो पाच घेतो आज चक्कर नाही.. |
| synth-tb-mr-01 | synthetic | mr-IN / teachback | 0.0000 | 0.0000 | see P1 baseline | 0.12145 / 0.70132 | 1 | 0 | सकाळी आणि रात्री जेवणानंतर.. |
| synth-tb-en-01 | synthetic | en-IN / teachback | 0.8929 | 0.0000 | 0.0000 | 0.11639 / 0.90677 | 1 | 0 | morning and night after food. |

## R4: LLM Refine Telemetry (`llm_source_rate`: 2/5 = 40.0%)
| Sample | Graphemes | BEFORE Source (threshold 250) | AFTER Source | Fallback / Clean Source | Checks Pass | Latency (ms) |
| --- | --- | --- | --- | --- | --- | --- |
| eval-mix-10 | 202 | rules (DRUG_LOST) | rules | rules | true | 1834 |
| long-mr-01 | 201 | rules (NUM_LOST) | rules | rules | true | 1433 |
| long-mr-02 | 183 | llm | llm | none (llm) | true | 1336 |
| long-hi-01 | 198 | llm | rules | rules | true | 1292 |
| long-en-01 | 313 | llm | llm | none (llm) | true | 1377 |

