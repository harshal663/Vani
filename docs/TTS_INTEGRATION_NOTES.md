# Vani TTS Integration Notes (Deferred — Chirp 3 HD)

TTS is intentionally deferred in this build (`TTS_ENABLED=false`, `POST /v1/tts` returns `501 NOT_INTEGRATED` matching the response schema shape). Do **not** add R2 bindings or `@google-cloud/text-to-speech` during the initial build run.

## Current `workers/api/src/providers/tts/` Layout
- `workers/api/src/providers/tts/ports.ts`: `TtsPort` (`{ readonly providerName: string; synthesize(text: string, voice?: string): Promise<TtsSynthesizeResult> }`), `TtsSynthesizeResult` (`{ audioUrl: string; cached?: boolean; voice?: string }`), and `TtsNotIntegratedError` (`code: 'NOT_INTEGRATED'`, `status: 501`).
- `workers/api/src/providers/tts/null-tts.ts`: `NullTts` (`providerName = 'null'`) always throwing `TtsNotIntegratedError`.
- `workers/api/src/providers/tts/factory.ts`: `createTtsProvider(env: TtsProviderEnv)` returning `NullTts` when `TTS_ENABLED=false` (default) and rejecting `TTS_ENABLED=true` with `TtsNotIntegratedError`.
- `workers/api/src/providers/tts/index.ts`: Barrel export for ports, `NullTts`, and `createTtsProvider`.

## Planned `ChirpHdTts` Adapter Layout (Post-Cutover)
1. **Adapter File**: Add `workers/api/src/providers/tts/chirp-hd-tts.ts` exporting `ChirpHdTts implements TtsPort`:
   ```ts
   export interface ChirpHdTtsConfig {
     apiKey: string;
     audioBucket: R2Bucket;
     publicBaseUrl: string;
     templateVersion: string;
     defaultVoice?: string; // 'mr-IN-Chirp3-HD-Kore'
     fetchImpl?: typeof fetch;
   }

   export class ChirpHdTts implements TtsPort {
     readonly providerName = 'chirp-hd' as const;
     constructor(config: ChirpHdTtsConfig) {}
     async synthesize(text: string, voice?: string): Promise<TtsSynthesizeResult> { /* ... */ }
   }
   ```
2. **Engine & Transport**: Plain HTTPS `fetch` to Google Cloud Text-to-Speech **Chirp 3 HD** REST endpoint (`mr-IN-Chirp3-HD-Kore`, `languageCode: "mr-IN"`, `audioEncoding: "MP3"`), keeping Worker dependencies free of `@google-cloud/text-to-speech`.
3. **Cache Key & R2 Bucket**: `sha256("${resolvedVoice}|${text}|${templateVersion}")` stored in Cloudflare R2 (`[[r2_buckets]]` binding `AUDIO_BUCKET`, `bucket_name = "vani-audio-cache"` in `wrangler.toml`); return `{ audioUrl, cached: true | false, voice: resolvedVoice }`.
4. **Factory Wiring**: Extend `TtsProviderEnv` in `workers/api/src/providers/tts/factory.ts` (`GOOGLE_CLOUD_API_KEY?`, `AUDIO_BUCKET?`, `AUDIO_PUBLIC_BASE_URL?`, `TEMPLATE_VERSION?`) and return `new ChirpHdTts(...)` when `TTS_ENABLED=true`.
5. **Pre-Render & Rollout**: Add `scripts/prerender-tts.ts` to synthesize fixed patient prompts (`mr-IN`, `hi-IN`, `en-IN`) into R2 MP3s once per `template_version`, store `GOOGLE_CLOUD_API_KEY` via `wrangler secret put`, and flip `TTS_ENABLED="true"`. Zero route changes required in `workers/api/src/routes/**`.
