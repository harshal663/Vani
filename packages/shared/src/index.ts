export const SCHEMA_VERSION = '1.0' as const;
export const PARSER_VERSION = '1.0.0' as const;
export const DICTIONARY_VERSION = '1.0.0-synthetic' as const;
export const TEMPLATE_VERSION = '1.0.0-mr-synthetic' as const;
export const SAFETY_RULES_VERSION = '1.0.0-structural' as const;
export const CONSENT_CURRENT_VERSION = 'v1.0-mr-en' as const;

export function nowIso(): string {
  return new Date().toISOString();
}

export function addHoursIso(baseIso: string, hours: number): string {
  const ms = Date.parse(baseIso) + hours * 3600 * 1000;
  return new Date(ms).toISOString();
}

export function addDaysIso(baseIso: string, days: number): string {
  const ms = Date.parse(baseIso) + days * 24 * 3600 * 1000;
  return new Date(ms).toISOString();
}

export function isExpired(expiresAtIso: string, now: Date = new Date()): boolean {
  return Date.parse(expiresAtIso) <= now.getTime();
}

export function currentMonthKey(date: Date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function generateId(prefix?: string): string {
  const uuid =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
  return prefix ? `${prefix}_${uuid}` : uuid;
}

export function generateSecureToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Deterministic fast synchronous content hash (FNV-1a 64-bit split as two 32-bit hex strings).
 * Safe for browser, Workers, and Node without Node crypto dependencies.
 */
export function contentHashSync(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Cryptographic SHA-256 hex digest using standard WebCrypto (browser, Workers, Node 20+).
 */
export async function sha256Hex(input: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(hashBuffer);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export interface VaniErrorDetail {
  field?: string;
  code?: string;
  message: string;
}

export class VaniError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly retryable: boolean;
  public readonly details: VaniErrorDetail[];

  constructor(params: {
    code: string;
    message: string;
    status: number;
    retryable?: boolean;
    details?: VaniErrorDetail[];
  }) {
    super(params.message);
    this.name = 'VaniError';
    this.code = params.code;
    this.status = params.status;
    this.retryable = params.retryable ?? false;
    this.details = params.details ?? [];
  }
}

const SENSITIVE_LOG_KEYS = new Set([
  'transcript',
  'originaltranscript',
  'interpretednote',
  'interpretedmarathinote',
  'englishbrief',
  'rawtext',
  'dictationtext',
  'prescription',
  'items',
  'audio',
  'audiobase64',
  'password',
  'passwordhash',
  'token',
  'accesstoken',
  'patienttoken',
  'sharetoken',
  'authorization',
  'apikey',
  'secret',
  'pepper',
]);

export function sanitizeForLog(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (SENSITIVE_LOG_KEYS.has(normalizedKey)) {
      out[key] = '[REDACTED]';
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = sanitizeForLog(value as Record<string, unknown>);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export const PATIENT_STATE_TRANSITIONS: Record<string, readonly string[]> = {
  SESSION_CREATED: ['CONSENT_PENDING', 'READY_TO_RECORD'],
  CONSENT_PENDING: ['READY_TO_RECORD'],
  READY_TO_RECORD: ['TRANSCRIBING', 'INTERPRETING'],
  TRANSCRIBING: ['INTERPRETING', 'READY_TO_RECORD'],
  INTERPRETING: ['AWAITING_PATIENT_APPROVAL', 'READY_TO_RECORD'],
  AWAITING_PATIENT_APPROVAL: ['AWAITING_PATIENT_APPROVAL', 'PATIENT_NOTE_APPROVED', 'WAITING_FOR_DOCTOR'],
  PATIENT_NOTE_APPROVED: ['WAITING_FOR_DOCTOR'],
  WAITING_FOR_DOCTOR: [],
};

export const DOCTOR_STATE_TRANSITIONS: Record<string, readonly string[]> = {
  PATIENT_NOTE_RECEIVED: ['PRESCRIPTION_DRAFT', 'PRESCRIPTION_PARSED', 'AWAITING_DOCTOR_APPROVAL'],
  PRESCRIPTION_DRAFT: ['PRESCRIPTION_PARSED', 'AWAITING_DOCTOR_APPROVAL'],
  PRESCRIPTION_PARSED: ['AWAITING_DOCTOR_APPROVAL', 'PRESCRIPTION_DRAFT'],
  AWAITING_DOCTOR_APPROVAL: ['PRESCRIPTION_DRAFT', 'PRESCRIPTION_PARSED', 'AWAITING_DOCTOR_APPROVAL', 'PRESCRIPTION_APPROVED'],
  PRESCRIPTION_APPROVED: ['PRESCRIPTION_DELIVERED', 'PRESCRIPTION_DRAFT', 'AWAITING_DOCTOR_APPROVAL'],
  PRESCRIPTION_DELIVERED: ['PRESCRIPTION_DRAFT', 'AWAITING_DOCTOR_APPROVAL'],
};

export const AGENT_STATE_TRANSITIONS: Record<string, readonly string[]> = {
  NOT_STARTED: ['LOADING_APPROVED_PRESCRIPTION'],
  LOADING_APPROVED_PRESCRIPTION: ['EXPLAINING'],
  EXPLAINING: ['ASKING_QUESTION', 'COMPLETED'],
  ASKING_QUESTION: ['AWAITING_ANSWER'],
  AWAITING_ANSWER: ['EVALUATING_ANSWER', 'EXPLAINING', 'REEXPLAINING'],
  EVALUATING_ANSWER: ['ANSWER_CORRECT', 'ANSWER_UNVERIFIED', 'REEXPLAINING', 'HUMAN_ASSISTANCE_REQUIRED'],
  ANSWER_CORRECT: ['QUESTION_VERIFIED'],
  ANSWER_UNVERIFIED: ['REASKING', 'AWAITING_ANSWER'],
  REEXPLAINING: ['REASKING'],
  REASKING: ['AWAITING_ANSWER'],
  QUESTION_VERIFIED: ['ASKING_QUESTION', 'COMPLETED'],
  HUMAN_ASSISTANCE_REQUIRED: ['ASKING_QUESTION', 'REEXPLAINING', 'AWAITING_ANSWER', 'COMPLETED'],
  COMPLETED: ['LOADING_APPROVED_PRESCRIPTION'],
};

export function assertValidTransition(
  transitions: Record<string, readonly string[]>,
  from: string,
  to: string,
  machineName: string
): void {
  const allowed = transitions[from] ?? [];
  if (!allowed.includes(to)) {
    throw new VaniError({
      code: 'INVALID_STATE_TRANSITION',
      status: 409,
      message: `Invalid ${machineName} state transition from ${from} to ${to}.`,
      retryable: false,
      details: [{ field: 'state', message: `Allowed transitions from ${from}: ${allowed.join(', ') || 'none'}` }],
    });
  }
}
