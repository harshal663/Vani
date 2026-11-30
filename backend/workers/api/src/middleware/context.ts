// purpose: Hono Worker bindings and per-request auth context types for @vani/api.
import type { R2BucketLike } from '../providers/tts/ports.js';

export interface Env {
  ENVIRONMENT?: string;
  DEBUG_TRACE?: string;
  ALLOWED_ORIGINS?: string;
  STT_PROVIDER?: string;
  STT_LANGUAGES?: string;
  REFINE_PROVIDER?: string;
  REFINE_SKIP_MAX_GRAPHEMES?: string;
  GEMINI_MODEL?: string;
  TTS_ENABLED?: string;
  TTS_VOICE_MR?: string;
  TTS_VOICE_HI?: string;
  TTS_VOICE_EN?: string;
  TRANSLATE_PROVIDER?: string;
  GOOGLE_CLOUD_PROJECT?: string;
  DICTIONARY_VERSION?: string;
  TEMPLATE_VERSION?: string;
  SESSION_TTL_HOURS?: string;
  INTAKE_CONFIRM_TIMEOUT_S?: string;
  MAX_STT_SECONDS_PER_SESSION?: string;
  MAX_AUDIO_SECONDS?: string;
  MAX_AUDIO_SECONDS_INTAKE?: string;
  MAX_AUDIO_SECONDS_TEACHBACK?: string;
  META_API_KEY?: string;
  GEMINI_API_KEY?: string;
  GOOGLE_TTS_API_KEY?: string;
  GOOGLE_TRANSLATE_API_KEY?: string;
  GOOGLE_TRANSLATE_ENDPOINT?: string;
  TTS_RATE_LIMIT_MAX?: string;
  TTS_RATE_LIMIT_WINDOW_S?: string;
  SESSION_SECRET?: string;
  CLINIC_PASSCODE_SALT?: string;
  CLINIC_DEV_PASSCODE?: string;
  CLINIC_DEMO_PASSCODE?: string;
  DB: D1Database;
  CONFIG_KV: KVNamespace;
  SESSION_ROOM: DurableObjectNamespace;
  TTS_CACHE?: R2Bucket | R2BucketLike;
}

export interface DoctorAuth {
  role: 'doctor';
  clinicId: string;
  doctorId: string;
  displayName: string;
  exp: number;
}

export interface PatientAuth {
  role: 'patient';
  tokenHash: string;
  sessionId?: string;
}

export type AuthContext = DoctorAuth | PatientAuth;

export interface AppVariables {
  auth?: AuthContext;
}

export interface AppEnv {
  Bindings: Env;
  Variables: AppVariables;
}
