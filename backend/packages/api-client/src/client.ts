// purpose: Typed VaniApiClient for all /v1 endpoints with ETag caching and idempotent GET retries.
import { z } from 'zod';
import {
  API_BASE_PATH,
  ClinicLoginRequestSchema,
  ClinicLoginResponseSchema,
  ConsentRequestSchema,
  ConsentResponseSchema,
  CreateSessionRequestSchema,
  CreateSessionResponseSchema,
  DashboardResponseSchema,
  DeleteSessionResponseSchema,
  DictionaryResponseSchema,
  GetIntakeResponseSchema,
  HealthResponseSchema,
  IntakeConfirmRequestSchema,
  IntakeConfirmResponseSchema,
  IntakeOriginalResponseSchema,
  IntakeRefineRequestSchema,
  IntakeRefineResponseSchema,
  IntakeRequestSchema,
  IntakeResponseSchema,
  LangCodeSchema,
  PrescriptionVersionSchema,
  RxLockRequestSchema,
  SessionSnapshotSchema,
  SttResponseSchema,
  TeachbackRequestSchema,
  TeachbackResultSchema,
  TemplateLibrarySchema,
  TtsRequestSchema,
  TtsResponseSchema,
  type ClinicLoginResponse,
  type ConsentResponse,
  type CreateSessionResponse,
  type DashboardResponse,
  type DeleteSessionResponse,
  type DictionaryResponse,
  type GetIntakeResponse,
  type HealthResponse,
  type IntakeConfirmResponse,
  type IntakeOriginalResponse,
  type IntakeRefineResponse,
  type IntakeResponse,
  type LangCode,
  type PrescriptionVersion,
  type SessionSnapshot,
  type SttPurpose,
  type SttResponse,
  type TeachbackResult,
  type TemplateLibrary,
  type TtsResponse,
} from '@vani/schema';
import { EtagCache } from './cache.js';
import { parseApiErrorResponse } from './errors.js';

export type ClinicLoginRequestInput = z.input<typeof ClinicLoginRequestSchema>;
export type CreateSessionRequestInput = z.input<typeof CreateSessionRequestSchema>;
export type ConsentRequestInput = z.input<typeof ConsentRequestSchema>;
export type IntakeRequestInput = z.input<typeof IntakeRequestSchema>;
export type IntakeRefineRequestInput = z.input<typeof IntakeRefineRequestSchema>;
export type IntakeConfirmRequestInput = z.input<typeof IntakeConfirmRequestSchema>;
export type RxLockRequestInput = z.input<typeof RxLockRequestSchema>;
export type TeachbackRequestInput = z.input<typeof TeachbackRequestSchema>;
export type TtsRequestInput = z.input<typeof TtsRequestSchema>;

export type SttAudioBody = Blob | ArrayBuffer | Uint8Array | ReadableStream<Uint8Array>;

export interface VaniApiClientOptions {
  baseUrl?: string;
  doctorToken?: string;
  patientToken?: string;
  fetch?: typeof globalThis.fetch;
  cache?: EtagCache;
  maxGetRetries?: number;
  retryDelayMs?: number;
}

export interface RequestOptions {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  doctorToken?: string;
  patientToken?: string;
}

export interface StreamSttOptions extends RequestOptions {
  purpose: SttPurpose;
  qid?: string;
}

export interface LockPrescriptionOptions extends RequestOptions {
  idempotencyKey?: string;
}

export const DEFAULT_API_BASE = 'http://127.0.0.1:8787';

export function resolveApiBaseUrl(explicitBase?: string): string {
  if (explicitBase !== undefined) {
    return explicitBase.replace(/\/+$/, '');
  }
  const envBase = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env?.NEXT_PUBLIC_API_BASE;
  if (envBase && envBase.trim().length > 0) {
    return envBase.trim().replace(/\/+$/, '');
  }
  return DEFAULT_API_BASE;
}

function generateIdempotencyKey(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (randomUuid) {
    return randomUuid;
  }
  return `rx_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name: unknown }).name === 'AbortError'
  );
}

function isReadableStreamBody(body: unknown): body is ReadableStream<Uint8Array> {
  return (
    typeof body === 'object' &&
    body !== null &&
    typeof (body as { getReader?: unknown }).getReader === 'function'
  );
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class VaniApiClient {
  readonly baseUrl: string;
  readonly cache: EtagCache;
  private doctorToken?: string;
  private patientToken?: string;
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly maxGetRetries: number;
  private readonly retryDelayMs: number;

  constructor(options: VaniApiClientOptions = {}) {
    this.baseUrl = resolveApiBaseUrl(options.baseUrl);
    this.doctorToken = options.doctorToken;
    this.patientToken = options.patientToken;
    this.fetchFn = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.cache = options.cache ?? new EtagCache();
    this.maxGetRetries = options.maxGetRetries ?? 2;
    this.retryDelayMs = options.retryDelayMs ?? 100;
  }

  setDoctorToken(token: string | null | undefined): void {
    this.doctorToken = token || undefined;
  }

  setPatientToken(token: string | null | undefined): void {
    this.patientToken = token || undefined;
  }

  getDoctorToken(): string | undefined {
    return this.doctorToken;
  }

  getPatientToken(): string | undefined {
    return this.patientToken;
  }

  getWsUrl(sessionId: string, role?: 'doctor' | 'patient', explicitToken?: string): string {
    const httpUrl = this.buildUrl(`${API_BASE_PATH}/sessions/${encodeURIComponent(sessionId)}/ws`);
    const wsBase = httpUrl.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://');
    const url = new URL(
      wsBase,
      typeof globalThis.location !== 'undefined' ? globalThis.location.origin : DEFAULT_API_BASE
    );
    if (role) {
      url.searchParams.set('role', role);
    }
    const token =
      explicitToken ??
      (role === 'doctor' ? this.doctorToken : role === 'patient' ? this.patientToken : undefined);
    if (token) {
      url.searchParams.set('token', token);
    }
    return url.toString();
  }

  private buildUrl(path: string): string {
    return `${this.baseUrl}${path}`;
  }

  private buildHeaders(options?: RequestOptions, extra?: Record<string, string>): Headers {
    const headers = new Headers(extra);
    const docToken = options?.doctorToken ?? this.doctorToken;
    const patToken = options?.patientToken ?? this.patientToken;
    if (docToken) {
      headers.set('Authorization', `Bearer ${docToken}`);
    }
    if (patToken) {
      headers.set('X-Session-Token', patToken);
    }
    if (options?.headers) {
      for (const [k, v] of Object.entries(options.headers)) {
        headers.set(k, v);
      }
    }
    return headers;
  }

  private async executeRequest(
    url: string,
    init: RequestInit,
    retryableGet: boolean
  ): Promise<Response> {
    const maxAttempts = retryableGet ? 1 + this.maxGetRetries : 1;
    let lastError: unknown;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const response = await this.fetchFn(url, init);
        if (
          retryableGet &&
          (response.status === 502 || response.status === 503) &&
          attempt < maxAttempts - 1
        ) {
          await response.body?.cancel?.().catch(() => undefined);
          await sleep(this.retryDelayMs * 2 ** attempt, init.signal ?? undefined);
          continue;
        }
        return response;
      } catch (error) {
        lastError = error;
        if (isAbortError(error) || init.signal?.aborted || !retryableGet || attempt >= maxAttempts - 1) {
          throw error;
        }
        await sleep(this.retryDelayMs * 2 ** attempt, init.signal ?? undefined);
      }
    }

    throw lastError;
  }

  private async requestJson<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    opts: {
      body?: unknown;
      options?: RequestOptions;
      extraHeaders?: Record<string, string>;
    } = {}
  ): Promise<T> {
    const headers = this.buildHeaders(opts.options, {
      Accept: 'application/json',
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...opts.extraHeaders,
    });

    const init: RequestInit = {
      method,
      headers,
      signal: opts.options?.signal,
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    };

    const response = await this.executeRequest(this.buildUrl(path), init, method === 'GET');
    if (!response.ok) {
      throw await parseApiErrorResponse(response);
    }

    const json: unknown = await response.json();
    return schema.parse(json);
  }

  private async requestCachedJson<T>(
    cacheKey: string,
    path: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    options?: RequestOptions
  ): Promise<T> {
    const cached = this.cache.get<T>(cacheKey);
    const headers = this.buildHeaders(options, {
      Accept: 'application/json',
      ...(cached?.etag ? { 'If-None-Match': cached.etag } : {}),
    });

    const response = await this.executeRequest(
      this.buildUrl(path),
      { method: 'GET', headers, signal: options?.signal },
      true
    );

    if (response.status === 304) {
      if (cached) {
        return cached.data;
      }
      // Cache was cleared mid-flight; fetch unconditionally.
      return this.requestJson('GET', path, schema, { options });
    }

    if (!response.ok) {
      throw await parseApiErrorResponse(response);
    }

    const json: unknown = await response.json();
    const data = schema.parse(json);
    const etag = response.headers.get('etag');
    this.cache.set(cacheKey, etag, data);
    return data;
  }

  health(options?: RequestOptions): Promise<HealthResponse> {
    return this.requestJson('GET', `${API_BASE_PATH}/health`, HealthResponseSchema, { options });
  }

  async clinicLogin(
    body: ClinicLoginRequestInput,
    options?: RequestOptions
  ): Promise<ClinicLoginResponse> {
    const payload = ClinicLoginRequestSchema.parse(body);
    const res = await this.requestJson(
      'POST',
      `${API_BASE_PATH}/clinics/login`,
      ClinicLoginResponseSchema,
      { body: payload, options }
    );
    this.doctorToken = res.token;
    return res;
  }

  createSession(
    body: CreateSessionRequestInput = {},
    options?: RequestOptions
  ): Promise<CreateSessionResponse> {
    const payload = CreateSessionRequestSchema.parse(body);
    return this.requestJson('POST', `${API_BASE_PATH}/sessions`, CreateSessionResponseSchema, {
      body: payload,
      options,
    });
  }

  getSession(sessionId: string, options?: RequestOptions): Promise<SessionSnapshot> {
    return this.requestJson(
      'GET',
      `${API_BASE_PATH}/sessions/${encodeURIComponent(sessionId)}`,
      SessionSnapshotSchema,
      { options }
    );
  }

  deleteSession(sessionId: string, options?: RequestOptions): Promise<DeleteSessionResponse> {
    return this.requestJson(
      'DELETE',
      `${API_BASE_PATH}/sessions/${encodeURIComponent(sessionId)}`,
      DeleteSessionResponseSchema,
      { options }
    );
  }

  submitConsent(
    sessionId: string,
    body: ConsentRequestInput,
    options?: RequestOptions
  ): Promise<ConsentResponse> {
    const payload = ConsentRequestSchema.parse(body);
    return this.requestJson(
      'POST',
      `${API_BASE_PATH}/sessions/${encodeURIComponent(sessionId)}/consent`,
      ConsentResponseSchema,
      { body: payload, options }
    );
  }

  async streamStt(
    sessionId: string,
    audio: SttAudioBody,
    options: StreamSttOptions
  ): Promise<SttResponse> {
    const params = new URLSearchParams({ purpose: options.purpose });
    if (options.qid) {
      params.set('qid', options.qid);
    }

    const headers = this.buildHeaders(options, {
      Accept: 'application/json',
      'Content-Type': 'audio/wav',
    });

    const init: RequestInit & { duplex?: 'half' } = {
      method: 'POST',
      headers,
      body: audio as BodyInit,
      signal: options.signal,
      ...(isReadableStreamBody(audio) ? { duplex: 'half' as const } : {}),
    };

    const url = this.buildUrl(
      `${API_BASE_PATH}/sessions/${encodeURIComponent(sessionId)}/stt?${params.toString()}`
    );
    const response = await this.executeRequest(url, init, false);
    if (!response.ok) {
      throw await parseApiErrorResponse(response);
    }

    const json: unknown = await response.json();
    return SttResponseSchema.parse(json);
  }

  submitIntake(
    sessionId: string,
    body: IntakeRequestInput,
    options?: RequestOptions
  ): Promise<IntakeResponse> {
    const payload = IntakeRequestSchema.parse(body);
    return this.requestJson(
      'POST',
      `${API_BASE_PATH}/sessions/${encodeURIComponent(sessionId)}/intake`,
      IntakeResponseSchema,
      { body: payload, options }
    );
  }

  intakeRefine(
    sessionId: string,
    body: IntakeRefineRequestInput,
    options?: RequestOptions
  ): Promise<IntakeRefineResponse> {
    const payload = IntakeRefineRequestSchema.parse(body);
    return this.requestJson(
      'POST',
      `${API_BASE_PATH}/sessions/${encodeURIComponent(sessionId)}/intake/refine`,
      IntakeRefineResponseSchema,
      { body: payload, options }
    );
  }

  intakeConfirm(
    sessionId: string,
    body: IntakeConfirmRequestInput,
    options?: RequestOptions
  ): Promise<IntakeConfirmResponse> {
    const payload = IntakeConfirmRequestSchema.parse(body);
    return this.requestJson(
      'POST',
      `${API_BASE_PATH}/sessions/${encodeURIComponent(sessionId)}/intake/confirm`,
      IntakeConfirmResponseSchema,
      { body: payload, options }
    );
  }

  getIntake(sessionId: string, options?: RequestOptions): Promise<GetIntakeResponse> {
    return this.requestJson(
      'GET',
      `${API_BASE_PATH}/sessions/${encodeURIComponent(sessionId)}/intake`,
      GetIntakeResponseSchema,
      { options }
    );
  }

  getIntakeOriginal(
    sessionId: string,
    options?: RequestOptions
  ): Promise<IntakeOriginalResponse> {
    return this.requestJson(
      'GET',
      `${API_BASE_PATH}/sessions/${encodeURIComponent(sessionId)}/intake/original`,
      IntakeOriginalResponseSchema,
      { options }
    );
  }

  lockPrescription(
    sessionId: string,
    body: RxLockRequestInput,
    options?: LockPrescriptionOptions
  ): Promise<PrescriptionVersion> {
    const payload = RxLockRequestSchema.parse(body);
    const idempotencyKey = options?.idempotencyKey ?? generateIdempotencyKey();
    if (idempotencyKey.trim().length === 0) {
      throw new Error('Idempotency-Key must be a non-empty string.');
    }

    return this.requestJson(
      'POST',
      `${API_BASE_PATH}/sessions/${encodeURIComponent(sessionId)}/rx/lock`,
      PrescriptionVersionSchema,
      {
        body: payload,
        options,
        extraHeaders: { 'Idempotency-Key': idempotencyKey },
      }
    );
  }

  getLatestRx(sessionId: string, options?: RequestOptions): Promise<PrescriptionVersion> {
    return this.requestJson(
      'GET',
      `${API_BASE_PATH}/sessions/${encodeURIComponent(sessionId)}/rx/latest`,
      PrescriptionVersionSchema,
      { options }
    );
  }

  submitTeachback(
    sessionId: string,
    body: TeachbackRequestInput,
    options?: RequestOptions
  ): Promise<TeachbackResult> {
    const payload = TeachbackRequestSchema.parse(body);
    return this.requestJson(
      'POST',
      `${API_BASE_PATH}/sessions/${encodeURIComponent(sessionId)}/teachback`,
      TeachbackResultSchema,
      { body: payload, options }
    );
  }

  getDictionary(options?: RequestOptions): Promise<DictionaryResponse> {
    return this.requestCachedJson(
      'dictionary',
      `${API_BASE_PATH}/dictionary`,
      DictionaryResponseSchema,
      options
    );
  }

  getTemplates(lang: LangCode = 'mr-IN', options?: RequestOptions): Promise<TemplateLibrary> {
    const validatedLang = LangCodeSchema.parse(lang);
    return this.requestCachedJson(
      `templates:${validatedLang}`,
      `${API_BASE_PATH}/templates/${encodeURIComponent(validatedLang)}`,
      TemplateLibrarySchema,
      options
    );
  }

  requestTts(body: TtsRequestInput, options?: RequestOptions): Promise<TtsResponse> {
    const payload = TtsRequestSchema.parse(body);
    return this.requestJson('POST', `${API_BASE_PATH}/tts`, TtsResponseSchema, {
      body: payload,
      options,
    });
  }

  getDashboard(options?: RequestOptions): Promise<DashboardResponse> {
    return this.requestJson('GET', `${API_BASE_PATH}/dashboard`, DashboardResponseSchema, {
      options,
    });
  }

  async exportDashboardCsv(options?: RequestOptions): Promise<string> {
    const headers = this.buildHeaders(options, {
      Accept: 'text/csv',
    });
    const response = await this.executeRequest(
      this.buildUrl(`${API_BASE_PATH}/dashboard?format=csv`),
      { method: 'GET', headers, signal: options?.signal },
      true
    );
    if (!response.ok) {
      throw await parseApiErrorResponse(response);
    }
    return response.text();
  }
}
