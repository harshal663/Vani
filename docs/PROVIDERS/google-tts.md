# Google Cloud Text-to-Speech (Chirp 3: HD Voices)

Provider specification and Vani integration notes for patient-facing audio synthesis (`ChirpHdTts` implementing `TtsPort`).

> **Scope & Safety Guardrail:** TTS may **only** synthesize server-composed sentences from `@vani/templates` (locked prescription instructions/teach-back questions and whitelisted consent/follow-up/affirmation prompts). Arbitrary free-form `text` is rejected (`422 TTS_TEXT_NOT_ALLOWED`). Zero `@google-cloud/*` SDK dependencies are permitted; Vani uses plain HTTPS `fetch` only.

## 1. Verified Cloud Text-to-Speech REST API Specification

| Property | Value |
| --- | --- |
| **Endpoint** | `POST https://texttospeech.googleapis.com/v1/text:synthesize` |
| **Authentication** | `X-Goog-Api-Key: <GOOGLE_TTS_API_KEY>` request header (never pass key in URL query string or logs) |
| **Voice Naming** | `<locale>-Chirp3-HD-<Voice>` (e.g., `hi-IN-Chirp3-HD-Achernar`, `en-IN-Chirp3-HD-Achird`, `mr-IN-Chirp3-HD-<Voice>`) |
| **Supported Locales** | `mr-IN` (Marathi - India), `hi-IN` (Hindi - India), `en-IN` (English - India) |
| **Input Format** | Plain text `input.text` only (Chirp 3 HD voices do **not** support SSML) |
| **Input Length Limit** | **5,000 bytes** max UTF-8 payload per request (non-increasable content limit; Devanagari UTF-8 is 3 bytes/char) |
| **Project Rate Quota** | `Chirp3RequestsPerMinutePerProject`: **200 requests / minute** (adjustable in Cloud Console) |
| **Supported Encodings** | `MP3` (`audio/mpeg`), `OGG_OPUS` (`audio/ogg`), `LINEAR16` (`audio/wav`, 16-bit signed LE PCM with WAV header) |
| **Unsupported Controls** | SSML input, `speaking_rate` / pitch adjustments, and `ALAW` are not supported on Chirp 3 HD voices |

### Request & Response JSON (`text:synthesize`)

Request:

```json
{
  "input": {
    "text": "ही गोळी तुम्ही कधी घ्याल?"
  },
  "voice": {
    "languageCode": "mr-IN",
    "name": "mr-IN-Chirp3-HD-<Voice>"
  },
  "audioConfig": {
    "audioEncoding": "MP3"
  }
}
```

Response:

```json
{
  "audioContent": "//uQZAAAAAAAAAAAAAAAAAAAAAA..."
}
```

- `audioContent` is a base64-encoded audio payload in the requested `audioEncoding`.
- Vani decodes `audioContent` to `Uint8Array` in 32 KiB base64-aligned chunks using native Web `atob()` (measured `< 1 ms` CPU time for typical `< 100 KB` clinic audio clips, well inside the `10 ms` Worker CPU budget).

## 2. Pricing & Free Tier

| Tier / Metric | Rate |
| --- | --- |
| **Free Tier** | `0` to `1,000,000` characters per month free (SKU `F977-2280-6F1B`) |
| **Paid Tier** | `US$0.00003` per character (`US$30.00` per `1,000,000` characters) |
| **Billing Unit** | Unicode characters (including spaces & punctuation), **not** UTF-8 bytes |

- With R2 caching (`sha256("${voice}|${templateVersion}|${encoding}|${text}")`) and pre-rendered static prompts (`scripts/tts-prerender.ts`), repeated clinic playback hits R2 (`X-Cache: HIT`) at zero TTS character cost.

## 3. Vani Worker Behavior & HTTP Error Mapping

- **Timeout & Retries:** `10s` `AbortController` timeout per attempt; `1` jittered retry on `5xx` or network/timeout errors; `0` retries on `4xx`.
- **In-Flight Coalescing & R2 Cache:** Cache key = `sha256("${voice}|${templateVersion}|${encoding}|${text}").${ext}` stored in `TTS_CACHE` (`R2Bucket`). Concurrent cache misses for the same key share a single in-flight upstream synthesis promise.
- **Response Redaction:** Upstream error bodies are drained/cancelled and **never** forwarded to clients or logged.

| Condition | Vani HTTP Status | Vani Error Code | Notes |
| --- | --- | --- | --- |
| `TTS_ENABLED !== "true"` | `501` | `NOT_INTEGRATED` | Deferred mode; `NullTts` active |
| Missing `GOOGLE_TTS_API_KEY` (or missing `TTS_CACHE` on audio fetch) | `503` | `TTS_NOT_CONFIGURED` | No upstream network call attempted |
| Free-form `text` field in `POST /v1/tts` | `422` | `TTS_TEXT_NOT_ALLOWED` | Abuse guard rejects arbitrary text |
| Upstream `429` or per-session rate limit exceeded | `429` | `TTS_QUOTA` | Preserves numeric `Retry-After` if provided |
| Upstream `4xx` (except `429`), `5xx`, timeout, network error, invalid JSON, or missing `audioContent` | `502` | `TTS_UPSTREAM_ERROR` | Upstream body redacted |

## 4. Unverified Details (`UNVERIFIED`)

- **UNVERIFIED — Specific `mr-IN-Chirp3-HD-<Voice>` Voice Roster:** While official Cloud Text-to-Speech docs list `mr-IN` as supported for Chirp 3 HD voices and show `hi-IN-Chirp3-HD-Achernar` / `en-IN-Chirp3-HD-Achird`, the exact active `mr-IN-Chirp3-HD-*` voice names for this project must be discovered via `GET https://texttospeech.googleapis.com/v1/voices?languageCode=mr-IN` and pinned in `TTS_VOICE_MR`, `TTS_VOICE_HI`, `TTS_VOICE_EN`.
- **UNVERIFIED — Other Encodings on Chirp 3 HD:** Support for legacy encodings such as `MULAW` or raw headerless `PCM` on Chirp 3 HD endpoints is **UNVERIFIED**; Vani restricts `audioEncoding` to `MP3`, `OGG_OPUS`, and `LINEAR16`.
- **UNVERIFIED — Live Latency & Audio Size:** Live p50/p95 synthesis latency and typical MP3 bitrate/size for Marathi/Hindi Devanagari medical sentences are **UNVERIFIED** until `scripts/tts-prerender.ts` is executed with a live `GOOGLE_TTS_API_KEY`.
