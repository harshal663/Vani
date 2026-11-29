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
     - **UNVERIFIED (hard numeric cap)**: Public `dev.meta.ai` docs define `keywords` as an optional `array<string>` without publishing a hard maximum item count or byte length on `/v1/asr/transcribe`. Vani enforces a conservative deterministic cap (`MAX_MUSE_KEYWORDS = 50`, `MAX_MUSE_KEYWORD_CHARS = 64`) in `workers/api/src/providers/stt/keywords.ts` and probes acceptance in `pnpm live:muse`.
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

> **WARNING — UNVERIFIED:** Marathi (`mr-IN`) and Marathi+Hindi+English code-switched clinical transcription accuracy (including Latin/Devanagari drug names) for `muse-voice-transcribe-1.0` is **UNVERIFIED** against real OPD clinic audio until `pnpm live:muse` is executed with `META_API_KEY` and real recordings (`tests/live/samples/`).

- Gate threshold in `tests/live/report.md`: median normalized Devanagari CER `<= 0.15`.
- Because confidence scores are absent, Vani's deterministic teach-back and intake confirmation chips always require explicit patient review and preserve tap fallbacks.

## 3. Hardened Vani STT Implementation (`workers/api/src/providers/stt/`)

- **MU-1 / MU-2 / MU-3 (`wav-validator.ts`)**:
  - Requires `Content-Length <= 32 MB` (`33,554,432` bytes).
  - Peeks only the initial `<= 4 KB` via `ReadableStreamDefaultReader` — never calls `arrayBuffer()`, `text()`, or `blob()`.
  - Walks RIFF chunks (tolerating `LIST`, `JUNK`, `fact`, etc. up to 4 KB) to locate `fmt ` and `data`.
  - Rejects invalid containers/headers with typed `STT_BAD_AUDIO` (`400`) and specific `reason`: `'container' | 'format' | 'channels' | 'bit_depth' | 'rate' | 'lying_header'`.
  - Enforces `dataSize + dataOffset <= contentLength` (lying-header check) and computed duration `<= 600 s` and `<= maxAudioSeconds` (`STT_TOO_LONG`, `413`).
  - Returns a prepended `ReadableStream<Uint8Array>` combining peeked chunks + remaining upstream reader.
  - Shared identically by both `MockStt` and `MetaMuseStt`.
- **MU-4 / MU-5 (`keywords.ts`)**:
  - `STT_LANGUAGES` (default `Marathi,Hindi,English`) drives `languageBias`.
  - `buildKeywords(dictionary, mode)` deterministically builds a sorted, capped (`<= 50`) array combining Marathi time/food words, Devanagari drug hints/aliases, and Latin generic/brand drug names.
- **MU-6 / MU-7 (`meta-muse-stt.ts`)**:
  - `15 s` `AbortController` timeout.
  - 1 jittered retry on `5xx` or non-abort network errors (when stream `<= 4 MB` so `tee()` never buffers large uploads in memory); **zero retries on `4xx`**.
  - Canonical `problem+json` error mapping without leaking upstream bodies:
    - Missing `META_API_KEY` -> `STT_NOT_CONFIGURED` (`503`)
    - `401` / `403` -> `STT_UNAUTHORIZED` (`502`)
    - `429` -> `STT_RATE_LIMITED` (`429`, preserving `Retry-After`)
    - `400` -> `STT_BAD_AUDIO` (`400`)
    - `413` -> `STT_TOO_LONG` (`413`)
    - Other upstream/JSON/empty errors -> `STT_UPSTREAM_ERROR` (`502`)
- **MU-10 (`normalize.ts`)**:
  - Preserves raw `text`, emits `normalizedText` (NFC, zero-width characters stripped, Devanagari digits `०-९` mapped to ASCII `0-9`), and preserves `turns[]` & `detectedLanguage`.
