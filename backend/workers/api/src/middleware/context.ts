// purpose: Hono Worker bindings and per-request auth context types for @vani/api.
export interface Env {
  ENVIRONMENT?: string;
  ALLOWED_ORIGINS?: string;
  STT_PROVIDER?: string;
  STT_LANGUAGES?: string;
  REFINE_PROVIDER?: string;
  TTS_ENABLED?: string;
  TRANSLATE_PROVIDER?: string;
  DICTIONARY_VERSION?: string;
  TEMPLATE_VERSION?: string;
  SESSION_TTL_HOURS?: string;
  INTAKE_CONFIRM_TIMEOUT_S?: string;
  MAX_STT_SECONDS_PER_SESSION?: string;
  MAX_AUDIO_SECONDS_INTAKE?: string;
  MAX_AUDIO_SECONDS_TEACHBACK?: string;
  META_API_KEY?: string;
  GEMINI_API_KEY?: string;
  SESSION_SECRET?: string;
  CLINIC_PASSCODE_SALT?: string;
  CLINIC_DEMO_PASSCODE?: string;
  DB: D1Database;
  CONFIG_KV: KVNamespace;
  SESSION_ROOM: DurableObjectNamespace;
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
