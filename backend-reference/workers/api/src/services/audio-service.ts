import { generateId, nowIso } from '@vani/shared';
import { buildAudioContentHash, type FixedPromptId } from '@vani/templates';
import type { ProviderMode } from '@vani/schema';
import type { RuntimeConfig, VaniEnv } from '../config/env.js';
import { createTtsProvider, StaticPromptAudioProvider } from '../providers/tts.js';
import type { VaniRepository } from '../repositories/db.js';
import { QuotaService } from './quota-service.js';

export type AudioScope = 'patient_draft' | 'prescription' | 'teachback' | 'static_prompt';

export interface SynthesizeOrFetchAudioParams {
  sessionId: string;
  scope: AudioScope;
  referenceId: string;
  referenceVersion: number;
  text: string;
  templateVersion: string;
  fixedPromptId?: FixedPromptId;
  preferFallbackVoice?: boolean;
}

export interface AudioSynthesisResult {
  cacheId: string | null;
  audioAvailable: boolean;
  providerMode: ProviderMode;
  voiceName: string;
  mimeType: 'audio/mpeg';
  contentHash: string;
  cacheHit: boolean;
  authorizedAudioUrl: string | null;
  audioDataUrl: string | null;
  fallbackTextOnly: boolean;
}

/**
 * Controlled Marathi TTS synthesis and private session-scoped audio cache manager.
 * - Separates patient-note readback from approved prescription audio.
 * - Never exposes unrestricted arbitrary TTS endpoints.
 * - Never stores patient-specific audio in public caches.
 * - Serves fixed UI prompts from StaticPromptAudioProvider when eligible.
 */
export class AudioService {
  private readonly staticProvider = new StaticPromptAudioProvider();
  private static readonly inFlight = new Map<string, Promise<AudioSynthesisResult>>();

  constructor(
    private readonly repo: VaniRepository,
    private readonly env: VaniEnv,
    private readonly config: RuntimeConfig,
    private readonly quota: QuotaService
  ) {}

  async getOrSynthesize(params: SynthesizeOrFetchAudioParams): Promise<AudioSynthesisResult> {
    const voiceName = this.config.ttsPrimaryVoice;

    // Cache identity includes source text hash, TTS voice, template version, draft/rx version, and scope
    const contentHash = buildAudioContentHash({
      scope: `${params.scope}:v${params.referenceVersion}`,
      text: params.text,
      voiceName,
      templateVersion: params.templateVersion,
    });

    const cacheSessionId = params.scope === 'static_prompt' ? null : params.sessionId;
    const dedupeKey = `${cacheSessionId ?? 'static'}:${params.scope}:${contentHash}:${voiceName}`;

    const existingPromise = AudioService.inFlight.get(dedupeKey);
    if (existingPromise) {
      return existingPromise;
    }

    const work = this.executeGetOrSynthesize(params, voiceName, contentHash, cacheSessionId).finally(() => {
      AudioService.inFlight.delete(dedupeKey);
    });
    AudioService.inFlight.set(dedupeKey, work);
    return work;
  }

  private async executeGetOrSynthesize(
    params: SynthesizeOrFetchAudioParams,
    voiceName: string,
    contentHash: string,
    cacheSessionId: string | null
  ): Promise<AudioSynthesisResult> {

    // 1. Check existing valid cache entry first (reuse cached audio when draft/version unchanged)
    const cached = await this.repo.findValidAudioCache({
      sessionId: cacheSessionId,
      scope: params.scope,
      contentHash,
      voiceName,
    });

    if (cached) {
      let base64 = cached.audio_base64;
      if (!base64 && cached.r2_key && this.config.enableR2Cache && this.env.AUDIO_BUCKET) {
        const obj = await this.env.AUDIO_BUCKET.get(cached.r2_key);
        if (obj) {
          const buf = new Uint8Array(await obj.arrayBuffer());
          let bin = '';
          for (let i = 0; i < buf.length; i++) {
            bin += String.fromCharCode(buf[i]!);
          }
          base64 = btoa(bin);
        }
      }

      if (base64) {
        return {
          cacheId: cached.id,
          audioAvailable: true,
          providerMode: cached.provider_mode as ProviderMode,
          voiceName: cached.voice_name,
          mimeType: 'audio/mpeg',
          contentHash,
          cacheHit: true,
          authorizedAudioUrl: `/api/v1/sessions/${encodeURIComponent(params.sessionId)}/prescription/audio?cacheId=${encodeURIComponent(cached.id)}&format=binary`,
          audioDataUrl: `data:audio/mpeg;base64,${base64}`,
          fallbackTextOnly: false,
        };
      }
    }

    // 2. Fixed non-sensitive UI prompts served via StaticPromptAudioProvider (zero quota)
    if (params.fixedPromptId && this.staticProvider.canServe(params.fixedPromptId)) {
      const staticRes = await this.staticProvider.synthesize({
        text: params.text,
        voiceName,
        fixedPromptId: params.fixedPromptId,
      });
      if (staticRes.audioAvailable && staticRes.audioBase64) {
        const cacheId = generateId('audc');
        await this.repo.insertAudioCache({
          id: cacheId,
          session_id: cacheSessionId,
          scope: params.scope,
          reference_id: params.referenceId,
          reference_version: params.referenceVersion,
          content_hash: contentHash,
          voice_name: staticRes.voiceName,
          template_version: params.templateVersion,
          provider_mode: staticRes.providerMode,
          mime_type: 'audio/mpeg',
          audio_base64: staticRes.audioBase64,
          r2_key: null,
          invalidated_at: null,
          created_at: nowIso(),
        });
        return {
          cacheId,
          audioAvailable: true,
          providerMode: 'static',
          voiceName: staticRes.voiceName,
          mimeType: 'audio/mpeg',
          contentHash,
          cacheHit: false,
          authorizedAudioUrl: `/api/v1/sessions/${encodeURIComponent(params.sessionId)}/prescription/audio?cacheId=${encodeURIComponent(cacheId)}&format=binary`,
          audioDataUrl: `data:audio/mpeg;base64,${staticRes.audioBase64}`,
          fallbackTextOnly: false,
        };
      }
    }

    // 3. Instantiate TTS provider before reserving quota so invalid config (e.g. local_access_token in production) fails fast without consuming quota
    const provider = createTtsProvider(this.config);

    // 4. Reserve TTS character quota atomically BEFORE calling provider
    const reserved = await this.quota.tryReserve('tts', params.text.length);
    if (!reserved) {
      return {
        cacheId: null,
        audioAvailable: false,
        providerMode: 'fallback',
        voiceName,
        mimeType: 'audio/mpeg',
        contentHash,
        cacheHit: false,
        authorizedAudioUrl: null,
        audioDataUrl: null,
        fallbackTextOnly: true,
      };
    }

    // 5. Call TTS provider (mock by default under zero-cost policy; live Google Chirp 3 HD when enabled)
    try {
      const ttsRes = await provider.synthesize({
        text: params.text,
        voiceName,
        languageCode: this.config.ttsLanguage,
      });

      if (!ttsRes.audioAvailable || !ttsRes.audioBase64) {
        return {
          cacheId: null,
          audioAvailable: false,
          providerMode: 'unavailable',
          voiceName,
          mimeType: 'audio/mpeg',
          contentHash,
          cacheHit: false,
          authorizedAudioUrl: null,
          audioDataUrl: null,
          fallbackTextOnly: true,
        };
      }

      const cacheId = generateId('audc');
      let r2Key: string | null = null;
      let storedBase64: string | null = ttsRes.audioBase64;

      // Optional private R2 caching (never public; disabled by default)
      if (this.config.enableR2Cache && this.env.AUDIO_BUCKET && params.scope === 'static_prompt') {
        r2Key = `private-cache/${params.scope}/${contentHash}.mp3`;
        const binary = Uint8Array.from(atob(ttsRes.audioBase64), (c) => c.charCodeAt(0));
        await this.env.AUDIO_BUCKET.put(r2Key, binary, {
          httpMetadata: { contentType: 'audio/mpeg' },
        });
        storedBase64 = null;
      }

      await this.repo.insertAudioCache({
        id: cacheId,
        session_id: cacheSessionId,
        scope: params.scope,
        reference_id: params.referenceId,
        reference_version: params.referenceVersion,
        content_hash: contentHash,
        voice_name: ttsRes.voiceName,
        template_version: params.templateVersion,
        provider_mode: ttsRes.providerMode,
        mime_type: 'audio/mpeg',
        audio_base64: storedBase64,
        r2_key: r2Key,
        invalidated_at: null,
        created_at: nowIso(),
      });

      return {
        cacheId,
        audioAvailable: true,
        providerMode: ttsRes.providerMode,
        voiceName: ttsRes.voiceName,
        mimeType: 'audio/mpeg',
        contentHash,
        cacheHit: false,
        authorizedAudioUrl: `/api/v1/sessions/${encodeURIComponent(params.sessionId)}/prescription/audio?cacheId=${encodeURIComponent(cacheId)}&format=binary`,
        audioDataUrl: `data:audio/mpeg;base64,${ttsRes.audioBase64}`,
        fallbackTextOnly: false,
      };
    } catch {
      return {
        cacheId: null,
        audioAvailable: false,
        providerMode: 'unavailable',
        voiceName,
        mimeType: 'audio/mpeg',
        contentHash,
        cacheHit: false,
        authorizedAudioUrl: null,
        audioDataUrl: null,
        fallbackTextOnly: true,
      };
    }
  }
}
