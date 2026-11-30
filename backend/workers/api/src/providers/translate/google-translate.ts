// purpose: Plain HTTPS fetch Google Cloud Translation Basic (v2) TranslatePort adapter with 8s timeout, single 5xx retry, HTML entity decoding, and graceful unavailable fallback.
import type { TranslateInput, TranslatePort, TranslateResult } from './ports.js';

export const GOOGLE_TRANSLATE_DEFAULT_ENDPOINT =
  'https://translation.googleapis.com/language/translate/v2';
export const GOOGLE_TRANSLATE_DEFAULT_TIMEOUT_MS = 8_000;

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
};

export interface GoogleTranslateConfig {
  apiKey?: string;
  endpoint?: string;
  timeoutMs?: number;
  retryBaseDelayMs?: number;
  fetchImpl?: typeof fetch;
}

interface GoogleTranslateV2Response {
  data?: {
    translations?: Array<{
      translatedText?: string;
      detectedSourceLanguage?: string;
    }>;
  };
}

export function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z]+));/g,
    (match, dec: string | undefined, hex: string | undefined, named: string | undefined) => {
      if (dec !== undefined) {
        const code = Number.parseInt(dec, 10);
        return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      if (hex !== undefined) {
        const code = Number.parseInt(hex, 16);
        return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      if (named !== undefined) {
        return NAMED_HTML_ENTITIES[named.toLowerCase()] ?? match;
      }
      return match;
    }
  );
}

function normalizeTranslateLang(lang?: string): string | undefined {
  const normalized = lang?.trim().toLowerCase();
  if (!normalized) return undefined;
  if (normalized === 'mr' || normalized.startsWith('mr-')) return 'mr';
  if (normalized === 'hi' || normalized.startsWith('hi-')) return 'hi';
  if (normalized === 'en' || normalized.startsWith('en-')) return 'en';
  const base = normalized.split('-')[0];
  return base || undefined;
}

function sleepMs(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(!signal?.aborted);
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class GoogleTranslate implements TranslatePort {
  readonly providerName = 'google' as const;
  private readonly apiKey: string;
  private readonly endpoint: string;
  private readonly timeoutMs: number;
  private readonly retryBaseDelayMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: GoogleTranslateConfig = {}) {
    this.apiKey = config.apiKey?.trim() ?? '';
    this.endpoint = (config.endpoint ?? GOOGLE_TRANSLATE_DEFAULT_ENDPOINT).trim();
    this.timeoutMs = config.timeoutMs ?? GOOGLE_TRANSLATE_DEFAULT_TIMEOUT_MS;
    this.retryBaseDelayMs = config.retryBaseDelayMs ?? 150;
    this.fetchImpl = config.fetchImpl ?? ((url, init) => globalThis.fetch(url, init));
  }

  private unavailable(): TranslateResult {
    return {
      translateStatus: 'unavailable',
      briefEn: null,
      provider: this.providerName,
    };
  }

  async translate(input: TranslateInput): Promise<TranslateResult> {
    const text = input.text.trim();
    if (!text) {
      return this.unavailable();
    }

    const source = normalizeTranslateLang(input.sourceLang);
    const target = normalizeTranslateLang(input.targetLang) ?? 'en';

    if (source && source === target) {
      return {
        translateStatus: 'ready',
        briefEn: text,
        provider: this.providerName,
      };
    }

    if (!this.apiKey) {
      return this.unavailable();
    }

    const translated = await this.requestWithSingleRetry(text, source, target, input.signal);
    if (!translated) {
      return this.unavailable();
    }

    return {
      translateStatus: 'ready',
      briefEn: translated,
      provider: this.providerName,
    };
  }

  private async requestWithSingleRetry(
    text: string,
    source: string | undefined,
    target: string,
    externalSignal?: AbortSignal
  ): Promise<string | null> {
    const maxAttempts = 2;
    const payload = JSON.stringify({
      q: text,
      target,
      format: 'text',
      ...(source ? { source } : {}),
    });

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (externalSignal?.aborted) {
        return null;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      const onExternalAbort = () => controller.abort();
      externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

      let shouldRetry = false;
      try {
        const res = await this.fetchImpl(this.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'X-Goog-Api-Key': this.apiKey,
          },
          body: payload,
          signal: controller.signal,
        });

        if (res.ok) {
          const parsed = (await res.json()) as GoogleTranslateV2Response;
          const rawTranslated = parsed?.data?.translations?.[0]?.translatedText;
          if (typeof rawTranslated !== 'string') {
            return null;
          }
          const decoded = decodeHtmlEntities(rawTranslated).trim();
          return decoded.length > 0 ? decoded : null;
        }

        await res.body?.cancel().catch(() => {});
        if (res.status >= 400 && res.status < 500) {
          return null;
        }
        shouldRetry = res.status >= 500 && attempt < maxAttempts;
      } catch {
        shouldRetry = !externalSignal?.aborted && attempt < maxAttempts;
      } finally {
        clearTimeout(timer);
        externalSignal?.removeEventListener('abort', onExternalAbort);
      }

      if (!shouldRetry) {
        return null;
      }

      const jitter = Math.floor(Math.random() * Math.max(1, this.retryBaseDelayMs));
      const continued = await sleepMs(this.retryBaseDelayMs + jitter, externalSignal);
      if (!continued) {
        return null;
      }
    }

    return null;
  }
}
