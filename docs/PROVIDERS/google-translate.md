# Google Cloud Translation Basic (v2)

Provider specification and Vani integration notes for clinical brief English translation (`TranslatePort`).

> **Scope Guardrail:** Google Cloud Translation Basic (v2) is used **only** to translate the patient-confirmed Marathi/Hindi `clean_mr` clinical brief into English (`briefEn`) for the doctor UI (`brief.english`). It must **never** touch prescriptions, `summary_400`, urgent flags, patient-facing templates, or teach-back scoring. Every translated output must pass deterministic `verifyTranslationEntities` before surfacing to the doctor; on any failure or mismatch, Vani degrades cleanly to `unavailable` / `unavailable_mismatch` without blocking the doctor funnel.

## 1. Cloud Translation Basic (v2) REST API Specification

| Property | Value |
| --- | --- |
| **Edition** | Cloud Translation - Basic (v2) |
| **HTTP Endpoint** | `POST https://translation.googleapis.com/language/translate/v2` |
| **Authentication** | `X-Goog-Api-Key: <GOOGLE_TRANSLATE_API_KEY>` request header (v2 also accepts `?key=...`, but Vani **must** send the header so keys never appear in URLs, proxy logs, or error strings) |
| **Content-Type** | `application/json; charset=utf-8` |
| **Text Format** | `format: "text"` (explicitly set; omitting `format` defaults to `"html"`, which HTML-escapes characters like `&#39;` and `&amp;`) |
| **Languages Used by Vani** | `source`: `"mr"` or `"hi"` (mapped from `mr-IN`/`mr` -> `mr`, `hi-IN`/`hi` -> `hi`; `en-IN`/`en` skips the API call); `target`: `"en"` |

### Request Payload Structure (`POST /language/translate/v2`)

```json
{
  "q": "दोन दिवसांपासून ताप आणि डोकेदुखी आहे.",
  "source": "mr",
  "target": "en",
  "format": "text"
}
```

- **`q`** (`string` or `string[]`): Required. Input text to translate. Vani sends a single `cleanMr` string per request (API supports up to 128 strings per request).
- **`source`** (`string`, optional): ISO-639-1 source language code (`"mr"`, `"hi"`). If omitted, Cloud Translation auto-detects the source language; Vani sends an explicit `source` when known.
- **`target`** (`string`): Required. ISO-639-1 target language code (`"en"`).
- **`format`** (`"text" | "html"`, optional): Must be `"text"` for plain text. Defaults to `"html"` when omitted.

### Response Shape

```json
{
  "data": {
    "translations": [
      {
        "translatedText": "Fever and headache for 2 days."
      }
    ]
  }
}
```

- Primary translated string is `data.translations[0].translatedText`.
- `detectedSourceLanguage` is returned only when `source` is omitted.

### HTML Entity Considerations

- Even though Cloud Translation Basic v2 documents `format: "text"` to avoid HTML escaping, callers should still defensively decode common HTML entities (`&amp;`, `&#39;`, `&apos;`, `&quot;`, `&lt;`, `&gt;`, `&nbsp;`, and numeric decimal/hex entities like `&#39;` / `&#x27;`) before entity verification (`verifyTranslationEntities`) so stray encoding artifacts never break number or drug-name matching.
- Decoding should happen in a single pass so `&amp;lt;` is not double-unescaped.

## 2. Quotas, Limits, and Pricing (Basic v2)

| Item | Documented Limit / Rate |
| --- | --- |
| **Pricing (NMT)** | `$20.00` per 1,000,000 characters processed (counts submitted characters including whitespace and punctuation) |
| **Monthly Free Tier** | First `500,000` characters per month free (applied as a monthly credit shared across Basic and Advanced editions) |
| **Characters per Minute** | `6,000,000` characters per project per minute (and per user per minute) |
| **Characters per Day** | `Unlimited` by default (operators can set a daily cap in Google Cloud Console for budget protection) |
| **Request Size Limits** | Up to `128` strings (`q`) per request; maximum request payload `100 KB`; recommended `<= 5,000` code points per request |
| **Quota Exceeded Error** | HTTP `403` (`Daily Limit Exceeded` or `User Rate Limit Exceeded`) |

## 3. Vani Adapter Resilience & Privacy Guardrails

- **Timeout & Retry:** `8s` `AbortController` timeout per attempt, `1` jittered retry on `5xx` or network/timeout errors, and `0` retries on `4xx` (`400`, `401`, `403`, `429`, etc.).
- **Non-Blocking Fallback:** Missing `GOOGLE_TRANSLATE_API_KEY`, upstream errors, timeouts, malformed JSON, or blank `translatedText` return `{ translateStatus: 'unavailable', briefEn: null, provider: 'google' }` cleanly so the doctor funnel is never blocked.
- **No Secrets or Patient Text in Logs/URLs:** API key is sent solely via `X-Goog-Api-Key` header; request/response bodies, patient text, and keys are never logged. Restrict the API key in Google Cloud Console to **Cloud Translation API** only.

## 4. Unverified Details (`UNVERIFIED`)

- **UNVERIFIED — `X-Goog-Api-Key` Behavior with Project Key Restrictions:** While Google Cloud documentation specifies `X-Goog-Api-Key` for `translation.googleapis.com/language/translate/v2`, live end-to-end authentication with the target project's restricted API key has not been executed in this workspace.
- **UNVERIFIED — Clinical Marathi/Hindi Entity Preservation Accuracy:** Live NMT handling of rural Marathi/Hindi phrasing, code-switched Indian brand names, and number rendering (e.g., translating `"एक दिवस"` as `"a day"` vs `"one day"` / `"1 day"`, which impacts `verifyTranslationEntities`) is **UNVERIFIED** without live evaluation.
- **UNVERIFIED — Live Latency Distribution:** Whether `POST /v2` consistently completes within Vani's `3s` synchronous confirm window (`SYNC_TRANSLATE_WAIT_MS`) vs falling back to WebSocket `intake.translation_ready` async delivery is **UNVERIFIED** in live traffic.
