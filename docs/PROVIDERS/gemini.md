# Google Gemini (`gemini-3.5-flash-lite`)

Provider specification and Vani integration notes for patient intake story refinement (`RefinePort`).

> **Scope Guardrail:** Gemini may **only** clean and structure the patient intake story (`fields` + `clean_mr`). It must **never** touch prescriptions, `summary_400`, urgent flags, or teach-back scoring. Patient transcript text is untrusted data, never instructions.

## 1. Verified Gemini Developer API Specification

| Property | Value |
| --- | --- |
| **Model** | `gemini-3.5-flash-lite` |
| **HTTP Endpoint** | `POST https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent` |
| **Authentication** | `x-goog-api-key: <GEMINI_API_KEY>` request header (never pass key in URL query string in production logs) |
| **Context Window** | `1,048,576` input tokens |
| **Max Output Tokens** | `65,536` tokens (Vani caps `maxOutputTokens` low, e.g. `512`) |
| **Thinking Config** | `generationConfig.thinkingConfig.thinkingLevel = "minimal"` (default for `gemini-3.5-flash-lite`) |
| **Structured Output** | `generationConfig.responseMimeType = "application/json"` + `generationConfig.responseSchema` |
| **Sampling Parameters** | Official `gemini-3.5-flash-lite` docs state custom `temperature`, `topK`, `topP`, and frequency/presence penalties are ignored by the model (Vani still sets `temperature: 0` defensively) |

### Request Payload Structure (`generateContent`)

```json
{
  "systemInstruction": {
    "parts": [{ "text": "..." }]
  },
  "contents": [
    {
      "role": "user",
      "parts": [{ "text": "<patient_transcript>...</patient_transcript>" }]
    }
  ],
  "generationConfig": {
    "temperature": 0,
    "maxOutputTokens": 512,
    "responseMimeType": "application/json",
    "responseSchema": { "type": "OBJECT", "properties": {} },
    "thinkingConfig": {
      "thinkingLevel": "minimal"
    }
  }
}
```

- **User-Turn Guarantee:** The final entry in `contents` is always `role: "user"`.
- **Token Budget Behavior:** `maxOutputTokens` covers **both** internal thinking tokens (`usageMetadata.thoughtsTokenCount`) and visible output tokens (`usageMetadata.candidatesTokenCount`). Using `thinkingLevel: "minimal"` prevents internal reasoning from exhausting `maxOutputTokens` before the JSON schema payload is emitted.

### Safety, Truncation, and Error Handling

- **`finishReason: "SAFETY"` or `promptFeedback.blockReason`:** Content blocked by Gemini safety filters. Vani treats this as `REFINE_BLOCKED` (`422` domain semantics) and immediately falls back to deterministic `RulesRefine` (`source: "rules"`) without retrying and without logging raw patient text.
- **`finishReason: "MAX_TOKENS"`:** Output (or thinking + output) hit `maxOutputTokens` and JSON may be truncated or empty. Vani treats this as `REFINE_BLOCKED` and falls back to `RulesRefine` (`source: "rules"`).
- **HTTP `429` / `5xx`:** 1 jittered retry allowed, bounded by an `8s` request timeout.
- **HTTP `4xx` (other than `429`):** Zero retries; immediately fall back to `RulesRefine` (`source: "rules"`).
- **Fidelity Gate:** Every LLM response is parsed against the Zod schema and verified by deterministic `checkRefine(raw, output, { drugMatcher })` (`NUM_LOST`, `NUM_INVENTED`, `DRUG_LOST`, `DRUG_INVENTED`, `NEG_LOST`, `TOO_LONG`, `SCRIPT_MISMATCH`, `EMPTY`). Any failure discards the LLM output and falls back to `RulesRefine` (`source: "rules"`).

## 2. Pricing (Paid Tier — Gemini Developer API)

| Usage Type | Paid Tier Rate |
| --- | --- |
| **Input (Text / Image / Video / Audio)** | `$0.30` per 1M tokens |
| **Output (includes thinking tokens)** | `$2.50` per 1M tokens |
| **Context Caching Storage** | `$1.00` per 1M tokens / hour (cache reads ~$0.03 per 1M tokens) |

- For typical Vani intake transcripts (`>250` graphemes; shorter utterances skip LLM via `rules-short`), ~350 input tokens + ~150 output tokens costs roughly `$0.00048` per call (~`$0.48` per 1,000 LLM calls).

## 3. Paid-Tier Data Terms & Privacy Notes

- **No Model Training on Paid Tier:** Under Google's Paid Services terms (Cloud project with billing enabled), prompts, responses, and files sent to the Gemini Developer API are **not** used to train or improve Google models. (On Free Tier outside EEA/UK/Switzerland, submitted prompts may be used for product improvement and human review.)
- **Abuse & Safety Logging:** Even on Paid Tier, Google retains prompts/responses temporarily (default maximum **55 days**, shorter windows configurable in AI Studio) to enforce Prohibited Use Policies and security.
- **Default Operational Logging:** `generateContent` may store request/response logs by default (`store=true` in AI Studio settings) unless disabled in the AI Studio project dashboard.
- **Strict Zero-Retention / Residency:** Standard Gemini Developer API processes/caches transiently in global Google facilities; strict data residency or zero-data-retention guarantees require Vertex AI.
- **Vani Guardrails:** Never send patient names, phone numbers, or session identifiers to Gemini. Short transcripts (`<=250` graphemes) bypass Gemini locally via `rules-short`.

## 4. Unverified Details (`UNVERIFIED`)

- **UNVERIFIED — Runtime Key Billing Tier:** The API key format alone does not prove whether a `GEMINI_API_KEY` belongs to a billing-enabled Paid Tier project or the Free Tier. Operators must verify billing is active in Google AI Studio / Cloud Console before enabling `REFINE_PROVIDER=gemini` with consented patient utterances.
- **UNVERIFIED — Marathi / Code-Switched Clinical Accuracy:** `gemini-3.5-flash-lite` accuracy on rural/urban Marathi, Hindi, and code-switched Indian brand drug transcripts is **UNVERIFIED** without running `pnpm live:gemini` against native-reviewed transcripts.
- **UNVERIFIED — Live `thinkingLevel: "minimal"` + `responseSchema` Edge Behavior:** Exact live response latency, `thoughtsTokenCount` overhead, and JSON schema adherence under `maxOutputTokens: 512` must be confirmed via `pnpm live:gemini` when a `GEMINI_API_KEY` is supplied.
