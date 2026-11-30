# Meta Muse Voice Transcribe (`muse-voice-transcribe-1.0`)

Provider specification and Vani integration notes for Speech-to-Text (`SttPort`).

## 1. Meta Model API Specification (`dev.meta.ai`)

| Property | Value | Verification Status |
| --- | --- | --- |
| **Model** | `muse-voice-transcribe-1.0` | Verified |
| **HTTP Endpoint (Sync / File)** | `POST https://api.meta.ai/v1/asr/transcribe` | Verified |
| **Realtime WS (Reference)** | `wss://api.meta.ai/v1/asr/realtime` *(not used in Vani v1)* | Verified |
| **Authentication** | `Authorization: Bearer <META_API_KEY>` | Verified |
| **Response Header** | `Accept: application/json` | Verified |
| **Pricing** | ~$0.18 / audio hour | Verified |
| **Confidence Scores** | None returned (`confidence: null`, `confidenceAvailable: false`) | Verified |

### Request Payload (`multipart/form-data`)

Two multipart fields are sent to `POST https://api.meta.ai/v1/asr/transcribe`:

1. `request` (`Content-Type: application/json`):
   ```json
   {
     "model": "muse-voice-transcribe-1.0",
     "audioEncoding": "WAV",
     "mode": "PUSH_TO_TALK",
     "languageBias": ["Marathi", "Hindi", "English"],
     "keywords": ["Paracetamol", "पॅरासिटामॉल", "सकाळी", "जेवणानंतर"]
   }
   ```
   - `mode`: Supports `PUSH_TO_TALK` (single-turn), `ENDPOINTING` (model-detected turn boundaries), and `DIARIZATION`.
   - `languageBias`: Optional `array<string>` of explicit English language names (e.g., `["Marathi", "Hindi", "English"]`), not BCP-47 codes or free-form prompts. Muse supports code-switching across 25 validated languages (including Marathi, Hindi, and English). Omitting `languageBias` falls back to automatic language detection.
     - **UNVERIFIED (unrecognized name fallback)**: Public `dev.meta.ai` docs state omitting `languageBias` triggers auto-detection, but do not specify whether passing an unrecognized language name on `/v1/asr/transcribe` falls back silently to auto-detect or returns a `4xx` error. Verified via `pnpm live:muse` conformance probe.
   - `keywords`: Optional `array<string>` vocabulary biasing hints for proper nouns, drug names, and domain words (soft bias only; exact spelling is not guaranteed; immutable after request start).
     - **VERIFIED (live char limit = 30 chars)**: Live conformance probing against `POST https://api.meta.ai/v1/asr/transcribe` returned `400 invalid_request_error`: `"ASR keyword ... exceeds the maximum length of 30 characters"`. Vani sets `MAX_MUSE_KEYWORD_CHARS = 30` and `MAX_MUSE_KEYWORDS = 50` in `backend/workers/api/src/providers/stt/keywords.ts`.
2. `audio` (`Content-Type: audio/wav`):
   - Raw binary WAV stream. Never send patient PII in metadata.

### Audio Constraints

- **Container / Codec**: Uncompressed mono 16-bit little-endian signed PCM WAV (`RIFF` / `WAVE`, `audioFormat = 1`).
- **Sample Rate**: `16000 Hz` or `24000 Hz` (`24 kHz` preferred engine-native rate; `16 kHz` accepted).
- **Channels**: Mono (`1` channel).
- **API Limits**: Max `32 MB` payload size, max `10 minutes` (`600 s`) audio duration.
- **Vani Endpoint Guardrails**:
  - `MAX_AUDIO_SECONDS_INTAKE = 90` (`<= 600 s` Muse cap).
  - `MAX_AUDIO_SECONDS_TEACHBACK = 20` (`<= 600 s` Muse cap).
  - `MAX_STT_SECONDS_PER_SESSION = 240` enforced in `SessionRoom` DO.

### Response Shape

Meta Muse may return flat transcript fields and/or turn-level timestamps:

```json
{
  "text": "मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे."
}
```

or:

```json
{
  "transcript": "..."
}
```

or turn-segmented output with timestamps and speaker labels:

```json
{
  "turns": [
    { "text": "सकाळी आणि रात्री", "speaker": "0", "startMs": 0, "endMs": 1400 },
    { "text": "जेवणानंतर", "speaker": "0", "startMs": 1500, "endMs": 2300 }
  ]
}
```

- **UNVERIFIED (`detectedLanguage` output field)**: Public `dev.meta.ai` summaries emphasize turn-level transcripts (`turns[]`) and upfront `languageBias` rather than documenting a guaranteed `detectedLanguage` field on `/v1/asr/transcribe`. `MetaMuseStt` extracts `detectedLanguage` when present as a non-empty string and otherwise returns `null`.
- No per-word or per-utterance confidence scores are returned by the API.

## 2. Marathi & Code-Switched Accuracy Status

> **WARNING — REAL-MIC UNVERIFIED:** Marathi (`mr-IN`) and Marathi+Hindi+English code-switched clinical transcription accuracy (including Latin/Devanagari drug names) for `muse-voice-transcribe-1.0` against **real OPD clinic mic audio** remains unverified until 5 real clinic recordings are collected and tested (`pnpm stt:lab <wav>`).
>
> **SYNTHETIC BENCHMARK STATUS (2026-11-30, `docs/DEBUG/B2.md`):**
> - **Clean single-language synthetic samples:** Plain Marathi (`synth-mr-01`, CER `0.0196`), Hindi (`synth-hi-01`, CER `0.0000`), English (`synth-en-01`, CER `0.0000`), and Marathi teach-back (`synth-tb-mr-01`, CER `0.0000`) perform within target (`<= 0.15`).
> - **Known Muse model limitations on synthetic samples:** Code-switched Marathi + English drug/dosage samples (`synth-mix-02`) scored **CER `0.5294–0.5490`** even on clean original 16 kHz / 24 kHz WAVs with `languageBias: ['Marathi']` because `muse-voice-transcribe-1.0` splits/drops compounds (`सकाळी` → `सकाई`/`सकारी`), transliterates Latin drugs and numbers into Devanagari (`Metformin 500` → `मेटफॉर्मिन पाचशे`, `Stamlo 5` → `स्टॅम्लो पाच`), drifts to Bengali/Gujarati when `languageBias` is omitted (`CER 0.4902–0.7255`), and always returns `detectedLanguage: null`.
> - **Pipeline faults fixed (`B2`):**
>   - `S5`: Route `POST /v1/sessions/:id/stt` now derives per-session single-language `bias` from `session.lang` (`mr-IN` -> `['Marathi']`, `hi-IN` -> `['Hindi']`, `en-IN` -> `['English']`), omits Devanagari keywords on `en-IN`, and limits teach-back bias to time/food terms only (eliminating the `synth-tb-en-01` `0.8929 -> 0.0000` script-collapse fault and false `Acetaminophen` keyword substitution).
>   - `S3`: `startWavCapture` disables browser `autoGainControl`, `echoCancellation`, and `noiseSuppression`, sets `300 ms` ambient noise calibration, `1000 ms` minimum speech, `3000 ms` trailing-silence auto-stop, and `200 ms` `trimSilence` edge padding (stopping `1.6x–2.7x` AGC RMS pumping and hard int16 clipping).
>   - `S6`: Patient frontend consumes raw `res.text` (preserving Devanagari `U+200D` ZWJ for eyelash-ra / `अ‍ॅ`), and `MetaMuseStt` concatenates all non-empty `turns[]` when top-level `text`/`transcript` is absent.
>   - `pnpm stt:lab <wav> [--bias ...] [--keywords on|off] [--purpose intake|teachback] [--dry-run]`: Direct diagnostic harness against `api.meta.ai` with peak/RMS/clipping WAV metrics.

- Gate threshold in `tests/live/report.md`: median normalized Devanagari CER `<= 0.15`.
- Because confidence scores are absent and code-switched Latin drug names transliterate into Devanagari, Vani's deterministic teach-back and intake confirmation chips always require explicit patient review and preserve tap fallbacks.

## 3. Hardened Vani STT Implementation (`workers/api/src/providers/stt/`)

- **MU-1 / MU-2 / MU-3 (`wav-validator.ts`)**:
  - Requires `Content-Length <= 32 MB` (`33,554,432` bytes).
  - Peeks only the initial `<= 4 KB` via `ReadableStreamDefaultReader` — never calls `arrayBuffer()`, `text()`, or `blob()`.
  - Walks RIFF chunks (tolerating `LIST`, `JUNK`, `fact`, etc. up to 4 KB) to locate `fmt ` and `data`.
  - Rejects invalid containers/headers with typed `STT_BAD_AUDIO` (`400`) and specific `reason`: `'container' | 'format' | 'channels' | 'bit_depth' | 'rate' | 'lying_header'`.
  - Enforces `dataSize + dataOffset <= contentLength` (lying-header check) and computed duration `<= 600 s` and `<= maxAudioSeconds` (`STT_TOO_LONG`, `413`).
  - Returns a prepended `ReadableStream<Uint8Array>` combining peeked chunks + remaining upstream reader.
  - Shared identically by both `MockStt` and `MetaMuseStt`.
- **MU-4 / MU-5 (`keywords.ts`, `sessions.ts`)**:
  - Default `STT_LANGUAGES` (`Marathi,Hindi,English`) is overridden per session by `session.lang` (`mr-IN` -> `['Marathi']`, `hi-IN` -> `['Hindi']`, `en-IN` -> `['English']`) so English teach-back never inherits Devanagari script bias and un-biased multi-script drift is prevented.
  - `buildKeywords(dictionary, mode, { lang })` deterministically builds a sorted, capped (`<= 50` items, `<= 30` chars) array: `intake` on `en-IN` emits Latin drug names only; `teachback` emits time/food words only in the session language (empty `[]` for `en-IN`).
- **MU-6 / MU-7 (`meta-muse-stt.ts`)**:
  - `15 s` `AbortController` timeout.
  - 1 jittered retry on `5xx` or non-abort network errors (when stream `<= 4 MB` so `tee()` never buffers large uploads in memory); **zero retries on `4xx`**.
  - Multi-turn fallback joins all non-empty `turns[].text` values with spaces when flat `text`/`transcript` is absent.
  - Canonical `problem+json` error mapping without leaking upstream bodies:
    - Missing `META_API_KEY` -> `STT_NOT_CONFIGURED` (`503`)
    - `401` / `403` -> `STT_UNAUTHORIZED` (`502`)
    - `429` -> `STT_RATE_LIMITED` (`429`, preserving `Retry-After`)
    - `400` -> `STT_BAD_AUDIO` (`400`)
    - `413` -> `STT_TOO_LONG` (`413`)
    - Other upstream/JSON/empty errors -> `STT_UPSTREAM_ERROR` (`502`)
- **MU-8 / MU-9 / MU-10 / MU-11 (`SessionRoom`, `wav.ts`, `normalize.ts`, `stt-lab.ts`)**:
  - **MU-8**: `SessionRoom` DO enforces `MAX_STT_SECONDS_PER_SESSION = 240 s` via serialized `budgetMutex`.
  - **MU-9**: Browser `startWavCapture` disables `autoGainControl`, `echoCancellation`, and `noiseSuppression`, calibrates ambient noise for `300 ms`, enforces `1000 ms` min speech, auto-stops after `3000 ms` trailing RMS silence, and pads `trimSilence` by `200 ms`.
  - **MU-10**: Preserves raw `text` (including Devanagari `U+200D` ZWJ used in `पुण्यार्‍या`/`अ‍ॅ`), emits `normalizedText` (NFC, zero-width stripped for matching, Devanagari digits `०-९` -> ASCII `0-9`), and preserves `turns[]` & `detectedLanguage`. Patient client sends `res.text` to the intake funnel so ZWJ survives into `transcript_raw` and `normalizeRefineText`.
  - **MU-11**: `pnpm stt:lab <wav>` provides an opt-in operator CLI for WAV metrics (`--dry-run`) and live `api.meta.ai` comparison runs alongside `pnpm live:muse`.
