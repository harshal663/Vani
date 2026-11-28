import { VaniError } from '@vani/shared';

const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const CLOUD_PLATFORM_SCOPE = 'https://www.googleapis.com/auth/cloud-platform';

export interface GoogleServiceAccountConfig {
  clientEmail: string;
  privateKeyPem: string;
  scope?: string;
  tokenUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlEncodeJson(obj: Record<string, unknown>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  return base64UrlEncodeBytes(bytes);
}

function pemToPkcs8Der(pem: string): ArrayBuffer {
  const normalized = pem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN [A-Z ]+-----/g, '')
    .replace(/-----END [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');

  if (!normalized) {
    throw new VaniError({
      code: 'MISSING_PROVIDER_CREDENTIALS',
      status: 503,
      message: 'Google service account private key PEM is empty or malformed.',
      retryable: false,
    });
  }

  let binary: string;
  try {
    binary = atob(normalized);
  } catch {
    throw new VaniError({
      code: 'MISSING_PROVIDER_CREDENTIALS',
      status: 503,
      message: 'Google service account private key is not valid base64 PEM.',
      retryable: false,
    });
  }

  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out.buffer;
}

// Module-level short-lived OAuth token cache keyed by service account email + scope
const tokenCache = new Map<string, CachedToken>();

export function clearGoogleAuthTokenCache(): void {
  tokenCache.clear();
}

/**
 * Cloudflare Workers-compatible Google Cloud OAuth 2.0 Service Account JWT authenticator.
 * - Uses native Web Crypto (`RSASSA-PKCS1-v1_5` + `SHA-256`) and Fetch API.
 * - Caches short-lived access tokens until 60s before expiry.
 * - Never logs or exposes private keys or OAuth access tokens.
 */
export class GoogleServiceAccountAuth {
  private readonly scope: string;
  private readonly tokenUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly cfg: GoogleServiceAccountConfig) {
    this.scope = cfg.scope ?? CLOUD_PLATFORM_SCOPE;
    this.tokenUrl = cfg.tokenUrl ?? GOOGLE_OAUTH_TOKEN_URL;
    this.timeoutMs = cfg.timeoutMs ?? 12000;
    this.fetchImpl = cfg.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  async getAccessToken(nowMs = Date.now()): Promise<string> {
    if (!this.cfg.clientEmail?.trim() || !this.cfg.privateKeyPem?.trim()) {
      throw new VaniError({
        code: 'MISSING_PROVIDER_CREDENTIALS',
        status: 503,
        message: 'Google Cloud service account credentials (GOOGLE_SERVICE_ACCOUNT_EMAIL / GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY) are not configured.',
        retryable: false,
      });
    }

    const cacheKey = `${this.cfg.clientEmail}::${this.scope}`;
    const cached = tokenCache.get(cacheKey);
    // Refresh 60s prior to expiry
    if (cached && cached.expiresAtMs - 60_000 > nowMs) {
      return cached.accessToken;
    }

    const jwt = await this.createSignedJwt(Math.floor(nowMs / 1000));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const form = new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: jwt,
      });

      const response = await this.fetchImpl(this.tokenUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: form.toString(),
        signal: controller.signal,
      });

      if (!response.ok) {
        if (response.status === 400 || response.status === 401 || response.status === 403) {
          throw new VaniError({
            code: 'PROVIDER_AUTHENTICATION_FAILED',
            status: 502,
            message: `Google OAuth 2.0 token exchange failed (HTTP ${response.status}).`,
            retryable: false,
          });
        }
        throw new VaniError({
          code: 'TTS_PROVIDER_UNAVAILABLE',
          status: 503,
          message: `Google OAuth 2.0 endpoint returned HTTP ${response.status}.`,
          retryable: true,
        });
      }

      const data = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
      if (typeof data.access_token !== 'string' || data.access_token.trim().length === 0) {
        throw new VaniError({
          code: 'INVALID_PROVIDER_RESPONSE',
          status: 502,
          message: 'Google OAuth 2.0 response did not contain a valid access_token.',
          retryable: false,
        });
      }

      const expiresInSec =
        typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 3600;
      tokenCache.set(cacheKey, {
        accessToken: data.access_token,
        expiresAtMs: nowMs + expiresInSec * 1000,
      });

      return data.access_token;
    } catch (err) {
      if (err instanceof VaniError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new VaniError({
          code: 'PROVIDER_TIMEOUT',
          status: 504,
          message: `Google OAuth 2.0 token request timed out after ${this.timeoutMs}ms.`,
          retryable: true,
        });
      }
      throw new VaniError({
        code: 'PROVIDER_AUTHENTICATION_FAILED',
        status: 502,
        message: 'Failed to obtain Google OAuth 2.0 access token.',
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private async createSignedJwt(iatSeconds: number): Promise<string> {
    const header = base64UrlEncodeJson({ alg: 'RS256', typ: 'JWT' });
    const payload = base64UrlEncodeJson({
      iss: this.cfg.clientEmail,
      scope: this.scope,
      aud: this.tokenUrl,
      iat: iatSeconds,
      exp: iatSeconds + 3600,
    });
    const signingInput = `${header}.${payload}`;

    const keyDer = pemToPkcs8Der(this.cfg.privateKeyPem);
    let cryptoKey: Awaited<ReturnType<typeof globalThis.crypto.subtle.importKey>>;
    try {
      cryptoKey = await globalThis.crypto.subtle.importKey(
        'pkcs8',
        keyDer,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['sign']
      );
    } catch {
      throw new VaniError({
        code: 'PROVIDER_AUTHENTICATION_FAILED',
        status: 502,
        message: 'Failed to import Google service account PKCS#8 private key.',
        retryable: false,
      });
    }

    const sigBuffer = await globalThis.crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      new TextEncoder().encode(signingInput)
    );

    const signature = base64UrlEncodeBytes(new Uint8Array(sigBuffer));
    return `${signingInput}.${signature}`;
  }
}
