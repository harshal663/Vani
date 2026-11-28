import type { D1DatabaseLike } from '../repositories/d1-types.js';
import type { SessionRoomNamespaceLike } from '../../../session-room/src/durable-object.js';

export interface R2BucketLike {
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer>; httpMetadata?: { contentType?: string } } | null>;
  put(key: string, value: ArrayBuffer | Uint8Array | string, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  delete(key: string): Promise<void>;
}

export interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface VaniEnv {
  DB: D1DatabaseLike;
  SESSION_ROOM?: SessionRoomNamespaceLike;
  CONFIG_KV?: KVNamespaceLike;
  AUDIO_BUCKET?: R2BucketLike;

  ENVIRONMENT?: string;
  ALLOWED_ORIGINS?: string;
  ENABLE_LIVE_STT?: string;
  ENABLE_LIVE_TTS?: string;
  ENABLE_LIVE_TRANSLATION?: string;
  ENABLE_R2_CACHE?: string;

  QUOTA_STT_MONTHLY_SECONDS?: string;
  QUOTA_TTS_MONTHLY_CHARS?: string;
  QUOTA_TRANSLATION_MONTHLY_CHARS?: string;

  SESSION_TTL_HOURS?: string;
  DATA_RETENTION_DAYS?: string;
  RATE_LIMIT_MAX_REQUESTS?: string;
  RATE_LIMIT_WINDOW_SECONDS?: string;

  TTS_PRIMARY_VOICE?: string;
  TTS_FALLBACK_VOICE?: string;
  STT_MAX_DURATION_SECONDS?: string;

  TOKEN_PEPPER?: string;
  GOOGLE_CLOUD_PROJECT_ID?: string;
  GOOGLE_STT_API_KEY?: string;
  GOOGLE_TTS_API_KEY?: string;
  GOOGLE_TRANSLATION_API_KEY?: string;
}

export interface RuntimeConfig {
  environment: string;
  allowedOrigins: string[];
  enableLiveStt: boolean;
  enableLiveTts: boolean;
  enableLiveTranslation: boolean;
  enableR2Cache: boolean;
  quotaSttMonthlySeconds: number;
  quotaTtsMonthlyChars: number;
  quotaTranslationMonthlyChars: number;
  sessionTtlHours: number;
  dataRetentionDays: number;
  rateLimitMaxRequests: number;
  rateLimitWindowSeconds: number;
  ttsPrimaryVoice: string;
  ttsFallbackVoice: string;
  sttMaxDurationSeconds: number;
  tokenPepper: string;
  googleSttApiKey: string;
  googleTtsApiKey: string;
  googleTranslationApiKey: string;
}

function parseBool(val: string | undefined, fallback = false): boolean {
  if (!val) return fallback;
  return val.toLowerCase() === 'true' || val === '1';
}

function parsePositiveInt(val: string | undefined, fallback: number): number {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function parseRuntimeConfig(env: VaniEnv): RuntimeConfig {
  const rawOrigins =
    env.ALLOWED_ORIGINS ?? 'http://localhost:5173,http://localhost:3000,http://127.0.0.1:5173';
  const allowedOrigins = rawOrigins
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0 && o !== '*');

  return {
    environment: env.ENVIRONMENT ?? 'development',
    allowedOrigins,
    enableLiveStt: parseBool(env.ENABLE_LIVE_STT, false),
    enableLiveTts: parseBool(env.ENABLE_LIVE_TTS, false),
    enableLiveTranslation: parseBool(env.ENABLE_LIVE_TRANSLATION, false),
    enableR2Cache: parseBool(env.ENABLE_R2_CACHE, false),
    quotaSttMonthlySeconds: parsePositiveInt(env.QUOTA_STT_MONTHLY_SECONDS, 2400),
    quotaTtsMonthlyChars: parsePositiveInt(env.QUOTA_TTS_MONTHLY_CHARS, 500000),
    quotaTranslationMonthlyChars: parsePositiveInt(env.QUOTA_TRANSLATION_MONTHLY_CHARS, 200000),
    sessionTtlHours: parsePositiveInt(env.SESSION_TTL_HOURS, 72),
    dataRetentionDays: parsePositiveInt(env.DATA_RETENTION_DAYS, 30),
    rateLimitMaxRequests: parsePositiveInt(env.RATE_LIMIT_MAX_REQUESTS, 120),
    rateLimitWindowSeconds: parsePositiveInt(env.RATE_LIMIT_WINDOW_SECONDS, 60),
    ttsPrimaryVoice: env.TTS_PRIMARY_VOICE ?? 'mr-IN-Chirp3-HD-Kore',
    ttsFallbackVoice: env.TTS_FALLBACK_VOICE ?? 'mr-IN-Wavenet-A',
    sttMaxDurationSeconds: parsePositiveInt(env.STT_MAX_DURATION_SECONDS, 55),
    tokenPepper: env.TOKEN_PEPPER ?? 'vani-local-dev-pepper-do-not-use-in-prod',
    googleSttApiKey: env.GOOGLE_STT_API_KEY ?? '',
    googleTtsApiKey: env.GOOGLE_TTS_API_KEY ?? '',
    googleTranslationApiKey: env.GOOGLE_TRANSLATION_API_KEY ?? '',
  };
}
