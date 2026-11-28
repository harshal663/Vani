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

  STT_PROVIDER?: string;
  TTS_PROVIDER?: string;

  MUSE_API_KEY?: string;
  MUSE_STT_MODEL?: string;
  MUSE_STT_ENDPOINT?: string;
  MUSE_STT_LANGUAGE?: string;
  MUSE_STT_SAMPLE_RATE?: string;

  ENABLE_LIVE_STT?: string;
  ENABLE_LIVE_TTS?: string;
  ENABLE_LIVE_TRANSLATION?: string;
  ENABLE_R2_CACHE?: string;

  QUOTA_MUSE_MONTHLY_SECONDS?: string;
  QUOTA_STT_MONTHLY_SECONDS?: string;
  QUOTA_TTS_MONTHLY_CHARS?: string;
  QUOTA_TRANSLATION_MONTHLY_CHARS?: string;

  SESSION_TTL_HOURS?: string;
  DATA_RETENTION_DAYS?: string;
  RATE_LIMIT_MAX_REQUESTS?: string;
  RATE_LIMIT_WINDOW_SECONDS?: string;

  TTS_PRIMARY_VOICE?: string;
  TTS_FALLBACK_VOICE?: string;
  TTS_LANGUAGE?: string;
  TTS_AUDIO_ENCODING?: string;
  STT_MAX_DURATION_SECONDS?: string;
  STORE_RAW_AUDIO?: string;

  TOKEN_PEPPER?: string;
  GOOGLE_AUTH_MODE?: string;
  GOOGLE_ACCESS_TOKEN?: string;
  GOOGLE_ACCESS_TOKEN_EXPIRES_AT?: string;
  GOOGLE_CLOUD_PROJECT_ID?: string;
  GOOGLE_SERVICE_ACCOUNT_EMAIL?: string;
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?: string;
  GOOGLE_STT_API_KEY?: string;
  GOOGLE_TTS_API_KEY?: string;
  GOOGLE_TRANSLATION_API_KEY?: string;
}

export type GoogleAuthMode = 'service_account' | 'local_access_token';

export interface RuntimeConfig {
  environment: string;
  allowedOrigins: string[];
  sttProvider: 'muse' | 'mock';
  ttsProvider: 'google' | 'mock';
  museApiKey: string;
  museSttModel: string;
  museSttEndpoint: string;
  museSttLanguage: string;
  museSttSampleRate: number;
  enableLiveStt: boolean;
  enableLiveTts: boolean;
  enableLiveTranslation: boolean;
  enableR2Cache: boolean;
  quotaMuseMonthlySeconds: number;
  quotaSttMonthlySeconds: number;
  quotaTtsMonthlyChars: number;
  quotaTranslationMonthlyChars: number;
  sessionTtlHours: number;
  dataRetentionDays: number;
  rateLimitMaxRequests: number;
  rateLimitWindowSeconds: number;
  ttsPrimaryVoice: string;
  ttsLanguage: string;
  ttsAudioEncoding: 'MP3';
  sttMaxDurationSeconds: number;
  storeRawAudio: boolean;
  tokenPepper: string;
  googleAuthMode: GoogleAuthMode;
  googleAccessToken: string;
  googleAccessTokenExpiresAt: string;
  googleCloudProjectId: string;
  googleServiceAccountEmail: string;
  googleServiceAccountPrivateKey: string;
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

function parseNonNegativeInt(val: string | undefined, fallback: number): number {
  const n = Number(val);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

export function parseRuntimeConfig(env: VaniEnv): RuntimeConfig {
  const rawOrigins =
    env.ALLOWED_ORIGINS ?? 'http://localhost:5173,http://localhost:3000,http://127.0.0.1:5173';
  const allowedOrigins = rawOrigins
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0 && o !== '*');

  const rawSttProvider = (env.STT_PROVIDER ?? 'muse').toLowerCase();
  const rawTtsProvider = (env.TTS_PROVIDER ?? 'google').toLowerCase();
  const rawGoogleAuthMode = (env.GOOGLE_AUTH_MODE ?? 'service_account').toLowerCase().trim();
  const googleAuthMode: GoogleAuthMode =
    rawGoogleAuthMode === 'local_access_token' ? 'local_access_token' : 'service_account';

  return {
    environment: env.ENVIRONMENT ?? 'development',
    allowedOrigins,
    sttProvider: rawSttProvider === 'mock' ? 'mock' : 'muse',
    ttsProvider: rawTtsProvider === 'mock' ? 'mock' : 'google',
    museApiKey: env.MUSE_API_KEY ?? '',
    museSttModel: env.MUSE_STT_MODEL ?? 'muse-voice-transcribe-1.0',
    museSttEndpoint: env.MUSE_STT_ENDPOINT ?? 'https://api.meta.ai/v1/asr/transcribe',
    museSttLanguage: env.MUSE_STT_LANGUAGE ?? 'Marathi',
    museSttSampleRate: parsePositiveInt(env.MUSE_STT_SAMPLE_RATE, 24000),
    enableLiveStt: parseBool(env.ENABLE_LIVE_STT, false),
    enableLiveTts: parseBool(env.ENABLE_LIVE_TTS, false),
    enableLiveTranslation: parseBool(env.ENABLE_LIVE_TRANSLATION, false),
    enableR2Cache: parseBool(env.ENABLE_R2_CACHE, false),
    // Muse defaults to 0 billable seconds until explicitly authorized
    quotaMuseMonthlySeconds: parseNonNegativeInt(env.QUOTA_MUSE_MONTHLY_SECONDS, 0),
    quotaSttMonthlySeconds: parsePositiveInt(env.QUOTA_STT_MONTHLY_SECONDS, 2400),
    quotaTtsMonthlyChars: parsePositiveInt(env.QUOTA_TTS_MONTHLY_CHARS, 500000),
    quotaTranslationMonthlyChars: parsePositiveInt(env.QUOTA_TRANSLATION_MONTHLY_CHARS, 200000),
    sessionTtlHours: parsePositiveInt(env.SESSION_TTL_HOURS, 72),
    dataRetentionDays: parsePositiveInt(env.DATA_RETENTION_DAYS, 30),
    rateLimitMaxRequests: parsePositiveInt(env.RATE_LIMIT_MAX_REQUESTS, 120),
    rateLimitWindowSeconds: parsePositiveInt(env.RATE_LIMIT_WINDOW_SECONDS, 60),
    ttsPrimaryVoice: env.TTS_PRIMARY_VOICE ?? 'mr-IN-Chirp3-HD-Kore',
    ttsLanguage: env.TTS_LANGUAGE ?? 'mr-IN',
    ttsAudioEncoding: 'MP3',
    sttMaxDurationSeconds: parsePositiveInt(env.STT_MAX_DURATION_SECONDS, 55),
    // Raw patient audio is NEVER stored
    storeRawAudio: false,
    tokenPepper: env.TOKEN_PEPPER ?? 'vani-local-dev-pepper-do-not-use-in-prod',
    googleAuthMode,
    googleAccessToken: (env.GOOGLE_ACCESS_TOKEN ?? '').trim(),
    googleAccessTokenExpiresAt: (env.GOOGLE_ACCESS_TOKEN_EXPIRES_AT ?? '').trim(),
    googleCloudProjectId: env.GOOGLE_CLOUD_PROJECT_ID ?? '',
    googleServiceAccountEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? '',
    googleServiceAccountPrivateKey: (env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY ?? '').replace(/\\n/g, '\n'),
    googleTtsApiKey: env.GOOGLE_TTS_API_KEY ?? '',
    googleTranslationApiKey: env.GOOGLE_TRANSLATION_API_KEY ?? '',
  };
}
