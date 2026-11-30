// purpose: Kind-based TTS client, URL resolver, background preloader, and HTMLAudio playback manager.
import type { LangCode } from "@vani/schema";
import { toLangCode, type Language } from "./i18n.ts";

export type TtsAudioState = "idle" | "loading" | "playing" | "error";

export type TtsPurpose = "instruction" | "teachback";

export interface TtsRxItemRequest {
  kind: "rx_item";
  sessionId: string;
  itemIndex: number;
  lang: LangCode;
  purpose: TtsPurpose;
}

export interface TtsPromptRequest {
  kind: "prompt";
  promptId: string;
  lang: LangCode;
}

export type TtsKindRequest = TtsRxItemRequest | TtsPromptRequest;

export interface TtsRequestOptions {
  apiBaseUrl: string;
  patientToken?: string;
  fetchImpl?: typeof globalThis.fetch;
  signal?: AbortSignal;
}

export type TtsResolveResult =
  | {
      ok: true;
      audioUrl: string;
      rawAudioUrl: string;
      cached: boolean;
      voice?: string;
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

export interface AudioElementLike {
  src: string;
  preload: string;
  currentTime: number;
  onplaying: (() => void) | null;
  onended: (() => void) | null;
  onerror: (() => void) | null;
  play: () => Promise<void> | void;
  pause: () => void;
  load?: () => void;
}

export interface TtsPlaybackTarget {
  key: string;
  request: TtsKindRequest;
  prerenderedUrl?: string;
  preferPrerendered?: boolean;
}

export interface TtsAudioManagerOptions {
  getApiBaseUrl: () => string;
  getPatientToken?: () => string | undefined;
  fetchImpl?: typeof globalThis.fetch;
  createAudio?: (url?: string) => AudioElementLike | null;
  onNotifySwCache?: (urls: string[]) => void;
  onStateChange?: (snapshot: TtsAudioSnapshot) => void;
}

export interface TtsAudioSnapshot {
  activeKey: string | null;
  states: Record<string, TtsAudioState>;
}

const ABSOLUTE_URL_RE = /^(?:https?:|blob:|data:)/i;

export function buildRxItemTtsPayload(params: {
  sessionId: string;
  itemIndex: number;
  lang: Language | LangCode;
  purpose: TtsPurpose;
}): TtsRxItemRequest {
  return {
    kind: "rx_item",
    sessionId: params.sessionId,
    itemIndex: params.itemIndex,
    lang: toLangCode(params.lang),
    purpose: params.purpose,
  };
}

export function buildPromptTtsPayload(params: {
  promptId: string;
  lang: Language | LangCode;
}): TtsPromptRequest {
  return {
    kind: "prompt",
    promptId: params.promptId,
    lang: toLangCode(params.lang),
  };
}

/**
 * Strips any unexpected keys (especially `text`) so POST /v1/tts only ever receives kind & IDs.
 */
export function sanitizeTtsPayload(request: TtsKindRequest): TtsKindRequest {
  if (request.kind === "rx_item") {
    return buildRxItemTtsPayload({
      sessionId: request.sessionId,
      itemIndex: request.itemIndex,
      lang: request.lang,
      purpose: request.purpose,
    });
  }
  return buildPromptTtsPayload({
    promptId: request.promptId,
    lang: request.lang,
  });
}

export function resolveTtsAudioUrl(audioUrl: string, apiBase: string): string {
  const trimmedUrl = audioUrl.trim();
  if (!trimmedUrl) return "";
  if (ABSOLUTE_URL_RE.test(trimmedUrl)) {
    return trimmedUrl;
  }

  const normalizedPath = trimmedUrl.startsWith("/") ? trimmedUrl : `/${trimmedUrl}`;
  if (normalizedPath.startsWith("/tts/")) {
    return normalizedPath;
  }
  const normalizedBase = apiBase.trim().replace(/\/+$/, "");
  if (!normalizedBase) {
    return normalizedPath;
  }
  return `${normalizedBase}${normalizedPath}`;
}

export function buildPrerenderedPromptUrl(params: {
  templateVersion: string;
  promptId: string;
  lang: Language | LangCode;
  baseUrl?: string;
}): string {
  const version = params.templateVersion.trim() || "1.0.0-mr";
  const langCode = toLangCode(params.lang);
  const path = `/tts/${encodeURIComponent(version)}/${encodeURIComponent(langCode)}/${encodeURIComponent(params.promptId)}.mp3`;
  return params.baseUrl ? resolveTtsAudioUrl(path, params.baseUrl) : path;
}

export async function requestTtsAudio(
  request: TtsKindRequest,
  options: TtsRequestOptions
): Promise<TtsResolveResult> {
  const fetchFn =
    options.fetchImpl ??
    (typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : undefined);

  if (!fetchFn) {
    return { ok: false, status: 0, error: "fetch_unavailable" };
  }

  const payload = sanitizeTtsPayload(request);
  const normalizedBase = options.apiBaseUrl.trim().replace(/\/+$/, "");
  const endpoint = normalizedBase ? `${normalizedBase}/v1/tts` : "/v1/tts";
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  if (options.patientToken && options.patientToken.trim().length > 0) {
    headers["X-Session-Token"] = options.patientToken.trim();
  }

  try {
    const response = await fetchFn(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: options.signal,
    });

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: `http_${response.status}`,
      };
    }

    const data = (await response.json()) as {
      audioUrl?: unknown;
      cached?: unknown;
      voice?: unknown;
    } | null;

    const rawUrl = typeof data?.audioUrl === "string" ? data.audioUrl.trim() : "";
    if (!rawUrl) {
      return {
        ok: false,
        status: response.status,
        error: "missing_audio_url",
      };
    }

    return {
      ok: true,
      audioUrl: resolveTtsAudioUrl(rawUrl, options.apiBaseUrl),
      rawAudioUrl: rawUrl,
      cached: Boolean(data?.cached),
      voice: typeof data?.voice === "string" ? data.voice : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : "network_error",
    };
  }
}

export function notifySwCacheAudioUrls(urls: string[]): void {
  if (typeof navigator === "undefined" || urls.length === 0) return;
  try {
    navigator.serviceWorker?.controller?.postMessage({
      type: "CACHE_TTS_AUDIO",
      urls,
    });
  } catch {
    // Ignore service worker messaging failures
  }
}

function defaultCreateAudio(url?: string): AudioElementLike | null {
  if (typeof Audio === "undefined") return null;
  const el = new Audio(url);
  return el as unknown as AudioElementLike;
}

/**
 * Manages kind-based TTS URL resolution, preloading, and single-channel <audio> playback.
 * Never calls play() during preload so browser autoplay policies are respected.
 */
export class TtsAudioManager {
  private readonly getApiBaseUrl: () => string;
  private readonly getPatientToken?: () => string | undefined;
  private readonly fetchImpl?: typeof globalThis.fetch;
  private readonly createAudio: (url?: string) => AudioElementLike | null;
  private readonly onNotifySwCache: (urls: string[]) => void;
  private readonly onStateChange?: (snapshot: TtsAudioSnapshot) => void;

  private audioEl: AudioElementLike | null = null;
  private preloadEl: AudioElementLike | null = null;
  private resolvedUrlCache = new Map<string, string>();
  private inFlightResolve = new Map<string, Promise<string | null>>();
  private states: Record<string, TtsAudioState> = {};
  private activeKey: string | null = null;
  private playSeq = 0;
  private activePlayResolve: ((played: boolean) => void) | null = null;

  constructor(options: TtsAudioManagerOptions) {
    this.getApiBaseUrl = options.getApiBaseUrl;
    this.getPatientToken = options.getPatientToken;
    this.fetchImpl = options.fetchImpl;
    this.createAudio = options.createAudio ?? defaultCreateAudio;
    this.onNotifySwCache = options.onNotifySwCache ?? notifySwCacheAudioUrls;
    this.onStateChange = options.onStateChange;
  }

  getSnapshot(): TtsAudioSnapshot {
    return {
      activeKey: this.activeKey,
      states: { ...this.states },
    };
  }

  getState(key: string): TtsAudioState {
    return this.states[key] ?? "idle";
  }

  clearCache(): void {
    this.resolvedUrlCache.clear();
    this.inFlightResolve.clear();
  }

  resetStates(): void {
    this.stop();
    this.states = {};
    this.emitState();
  }

  stop(): void {
    this.playSeq += 1;
    this.settleActivePlay(false);

    if (this.audioEl) {
      this.audioEl.onplaying = null;
      this.audioEl.onended = null;
      this.audioEl.onerror = null;
      try {
        this.audioEl.pause();
        this.audioEl.currentTime = 0;
      } catch {
        // Ignore audio element reset errors
      }
    }

    let changed = this.activeKey !== null;
    this.activeKey = null;
    for (const [k, state] of Object.entries(this.states)) {
      if (state === "playing" || state === "loading") {
        this.states[k] = "idle";
        changed = true;
      }
    }
    if (changed) {
      this.emitState();
    }
  }

  async preload(target: TtsPlaybackTarget): Promise<string | null> {
    const url = await this.resolveTargetUrl(target);
    if (!url) return null;

    this.onNotifySwCache([url]);
    if (!this.preloadEl) {
      this.preloadEl = this.createAudio();
    }
    if (this.preloadEl) {
      try {
        this.preloadEl.preload = "auto";
        this.preloadEl.src = url;
        this.preloadEl.load?.();
      } catch {
        // Ignore preload errors in non-browser environments
      }
    }
    return url;
  }

  async play(target: TtsPlaybackTarget, options?: { forceRefresh?: boolean }): Promise<boolean> {
    const seq = ++this.playSeq;
    this.settleActivePlay(false);

    if (this.audioEl) {
      this.audioEl.onplaying = null;
      this.audioEl.onended = null;
      this.audioEl.onerror = null;
      try {
        this.audioEl.pause();
        this.audioEl.currentTime = 0;
      } catch {
        // Ignore reset errors
      }
    }

    for (const [k, state] of Object.entries(this.states)) {
      if (k !== target.key && (state === "playing" || state === "loading")) {
        this.states[k] = "idle";
      }
    }

    if (options?.forceRefresh || this.states[target.key] === "error") {
      this.resolvedUrlCache.delete(target.key);
    }

    this.activeKey = target.key;
    this.states[target.key] = "loading";
    this.emitState();

    const url = await this.resolveTargetUrl(target);
    if (this.playSeq !== seq) {
      return false;
    }

    if (!url) {
      this.activeKey = null;
      this.states[target.key] = "error";
      this.emitState();
      return false;
    }

    this.onNotifySwCache([url]);

    if (!this.audioEl) {
      this.audioEl = this.createAudio(url);
    }
    const audio = this.audioEl;
    if (!audio) {
      this.activeKey = null;
      this.states[target.key] = "error";
      this.emitState();
      return false;
    }

    if (typeof document !== "undefined" && typeof HTMLAudioElement !== "undefined") {
      const candidate = audio as unknown;
      if (candidate instanceof HTMLAudioElement && document.body && !candidate.isConnected) {
        candidate.hidden = true;
        candidate.setAttribute("data-vani-tts", "active");
        document.body.appendChild(candidate);
      }
    }

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (played: boolean, nextState: TtsAudioState) => {
        if (settled) return;
        settled = true;
        if (this.activePlayResolve === settleWrapper) {
          this.activePlayResolve = null;
        }
        if (this.playSeq === seq) {
          this.activeKey = null;
          this.states[target.key] = nextState;
          this.emitState();
        }
        resolve(played);
      };
      const settleWrapper = (played: boolean) => {
        finish(played, played ? "idle" : "idle");
      };
      this.activePlayResolve = settleWrapper;

      audio.onplaying = () => {
        if (this.playSeq !== seq) return;
        this.activeKey = target.key;
        this.states[target.key] = "playing";
        this.emitState();
      };

      audio.onended = () => {
        finish(true, "idle");
      };

      audio.onerror = () => {
        this.resolvedUrlCache.delete(target.key);
        finish(false, "error");
      };

      try {
        audio.preload = "auto";
        if (audio.src !== url) {
          audio.src = url;
        }
        try {
          audio.currentTime = 0;
        } catch {
          // Ignore seek errors before metadata loads
        }
        const playResult = audio.play();
        if (playResult && typeof (playResult as Promise<void>).then === "function") {
          void (playResult as Promise<void>)
            .then(() => {
              if (this.playSeq !== seq || settled) return;
              if (this.states[target.key] === "loading") {
                this.activeKey = target.key;
                this.states[target.key] = "playing";
                this.emitState();
              }
            })
            .catch(() => {
              this.resolvedUrlCache.delete(target.key);
              finish(false, "error");
            });
        } else if (this.playSeq === seq && !settled && this.states[target.key] === "loading") {
          this.activeKey = target.key;
          this.states[target.key] = "playing";
          this.emitState();
        }
      } catch {
        this.resolvedUrlCache.delete(target.key);
        finish(false, "error");
      }
    });
  }

  async replay(target: TtsPlaybackTarget): Promise<boolean> {
    return this.play(target, { forceRefresh: this.states[target.key] === "error" });
  }

  private async resolveTargetUrl(target: TtsPlaybackTarget): Promise<string | null> {
    const cached = this.resolvedUrlCache.get(target.key);
    if (cached) return cached;

    const existing = this.inFlightResolve.get(target.key);
    if (existing) return existing;

    const promise = (async () => {
      if (target.preferPrerendered && target.prerenderedUrl) {
        const resolved = resolveTtsAudioUrl(target.prerenderedUrl, this.getApiBaseUrl());
        if (resolved) {
          this.resolvedUrlCache.set(target.key, resolved);
          return resolved;
        }
      }

      const res = await requestTtsAudio(target.request, {
        apiBaseUrl: this.getApiBaseUrl(),
        patientToken: this.getPatientToken?.(),
        fetchImpl: this.fetchImpl,
      });

      if (res.ok) {
        this.resolvedUrlCache.set(target.key, res.audioUrl);
        return res.audioUrl;
      }

      if (target.prerenderedUrl) {
        const fallbackUrl = resolveTtsAudioUrl(target.prerenderedUrl, this.getApiBaseUrl());
        if (fallbackUrl) {
          this.resolvedUrlCache.set(target.key, fallbackUrl);
          return fallbackUrl;
        }
      }

      return null;
    })().finally(() => {
      this.inFlightResolve.delete(target.key);
    });

    this.inFlightResolve.set(target.key, promise);
    return promise;
  }

  private settleActivePlay(played: boolean): void {
    const resolve = this.activePlayResolve;
    if (resolve) {
      this.activePlayResolve = null;
      resolve(played);
    }
  }

  private emitState(): void {
    this.onStateChange?.(this.getSnapshot());
  }
}
