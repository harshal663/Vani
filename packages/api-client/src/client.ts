import {
  API_ENDPOINTS,
  type ApiErrorResponse,
  type ApiSuccessResponse,
  type ApprovedPrescriptionVersion,
  type ConsentRequest,
  type CreateSessionRequest,
  type CreateSessionResponse,
  type CreateShareTokenRequest,
  type CreateShareTokenResponse,
  type DoctorApproveRequest,
  type DoctorDraftResponse,
  type DoctorImproveRequest,
  type DoctorImproveResponse,
  type DoctorParseRequest,
  type LoginRequest,
  type LoginResponse,
  type PatientApproveRequest,
  type PatientApproveResponse,
  type PatientClinicalBrief,
  type PatientDraft,
  type PatientImproveRequest,
  type PatientImproveResponse,
  type PatientInterpretRequest,
  type PatientListenResponse,
  type PatientTranscribeRequest,
  type PatientTranscribeResponse,
  type PrescriptionAudioResponse,
  type PrescriptionParseResult,
  type SessionSummary,
  type TeachbackAgentResponse,
  type TeachbackAnswerRequest,
  type TeachbackReplayRequest,
  type TeachbackStartRequest,
  type UsageReport,
} from '@vani/schema';

export interface VaniClientConfig {
  /**
   * Public API base URL (e.g. import.meta.env.VITE_API_BASE_URL).
   * Only public configuration is permitted in Vite environment variables.
   */
  baseUrl: string;
  fetchImpl?: typeof fetch;
  getToken?: () => string | null | undefined;
}

export class VaniApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly retryable: boolean;
  public readonly requestId: string;
  public readonly details: ApiErrorResponse['error']['details'];

  constructor(status: number, body: ApiErrorResponse) {
    super(body.error.message);
    this.name = 'VaniApiClientError';
    this.status = status;
    this.code = body.error.code;
    this.retryable = body.error.retryable;
    this.requestId = body.meta.requestId;
    this.details = body.error.details;
  }
}

export class VaniApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly getToken?: () => string | null | undefined;

  constructor(config: VaniClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.getToken = config.getToken;
  }

  private async request<T>(
    method: string,
    path: string,
    options: {
      body?: unknown;
      token?: string;
      idempotencyKey?: string;
    } = {}
  ): Promise<ApiSuccessResponse<T>> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    const token = options.token ?? this.getToken?.() ?? undefined;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (options.idempotencyKey) {
      headers['X-Idempotency-Key'] = options.idempotencyKey;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    const json = (await response.json()) as ApiSuccessResponse<T> | ApiErrorResponse;
    if (!response.ok || !json.success) {
      throw new VaniApiClientError(response.status, json as ApiErrorResponse);
    }
    return json;
  }

  // --- Health & Auth ---
  health() {
    return this.request<Record<string, unknown>>('GET', API_ENDPOINTS.health);
  }

  login(body: LoginRequest) {
    return this.request<LoginResponse>('POST', API_ENDPOINTS.auth.login, { body });
  }

  logout(token?: string) {
    return this.request<{ loggedOut: boolean }>('POST', API_ENDPOINTS.auth.logout, { token });
  }

  // --- Sessions & Consent ---
  createSession(body: Partial<CreateSessionRequest> = {}, token?: string) {
    return this.request<CreateSessionResponse>('POST', API_ENDPOINTS.sessions.create, { body, token });
  }

  getSession(sessionId: string, token?: string) {
    return this.request<SessionSummary>('GET', API_ENDPOINTS.sessions.get(sessionId), { token });
  }

  submitConsent(sessionId: string, body: ConsentRequest, token?: string) {
    return this.request<{
      sessionId: string;
      consentGranted: boolean;
      consentVersion: string | null;
      consentGrantedAt: string | null;
      patientState: string;
    }>('POST', API_ENDPOINTS.sessions.consent(sessionId), { body, token });
  }

  deleteSession(sessionId: string, token?: string) {
    return this.request<{ sessionId: string; deleted: boolean }>('DELETE', API_ENDPOINTS.sessions.delete(sessionId), {
      token,
    });
  }

  // --- Patient Workflow ---
  patientTranscribe(sessionId: string, body: PatientTranscribeRequest, token?: string) {
    return this.request<PatientTranscribeResponse>('POST', API_ENDPOINTS.patient.transcribe(sessionId), {
      body,
      token,
    });
  }

  patientInterpret(sessionId: string, body: PatientInterpretRequest, token?: string) {
    return this.request<PatientDraft>('POST', API_ENDPOINTS.patient.interpret(sessionId), { body, token });
  }

  patientGetDraft(sessionId: string, token?: string) {
    return this.request<PatientDraft>('GET', API_ENDPOINTS.patient.draft(sessionId), { token });
  }

  patientListen(sessionId: string, token?: string) {
    return this.request<PatientListenResponse>('POST', API_ENDPOINTS.patient.listen(sessionId), { token });
  }

  patientImprove(sessionId: string, body: PatientImproveRequest, token?: string) {
    return this.request<PatientImproveResponse>('POST', API_ENDPOINTS.patient.improve(sessionId), { body, token });
  }

  patientApprove(sessionId: string, body: PatientApproveRequest, token?: string) {
    return this.request<PatientApproveResponse>('POST', API_ENDPOINTS.patient.approve(sessionId), {
      body,
      token,
      idempotencyKey: body.idempotencyKey,
    });
  }

  // --- Doctor Workflow ---
  doctorGetPatientBrief(sessionId: string, token?: string) {
    return this.request<PatientClinicalBrief>('GET', API_ENDPOINTS.doctor.patientBrief(sessionId), { token });
  }

  doctorParse(sessionId: string, body: DoctorParseRequest, token?: string) {
    return this.request<{ parseResult: PrescriptionParseResult; draft: DoctorDraftResponse | null }>(
      'POST',
      API_ENDPOINTS.doctor.parse(sessionId),
      { body, token }
    );
  }

  doctorGetDraft(sessionId: string, token?: string) {
    return this.request<DoctorDraftResponse>('GET', API_ENDPOINTS.doctor.draft(sessionId), { token });
  }

  doctorImprove(sessionId: string, body: DoctorImproveRequest, token?: string) {
    return this.request<DoctorImproveResponse>('POST', API_ENDPOINTS.doctor.improve(sessionId), { body, token });
  }

  doctorApprove(sessionId: string, body: DoctorApproveRequest, token?: string) {
    return this.request<ApprovedPrescriptionVersion>('POST', API_ENDPOINTS.doctor.approve(sessionId), {
      body,
      token,
      idempotencyKey: body.idempotencyKey,
    });
  }

  // --- Approved Prescription ---
  getPrescription(sessionId: string, token?: string) {
    return this.request<ApprovedPrescriptionVersion>('GET', API_ENDPOINTS.prescription.get(sessionId), { token });
  }

  getPrescriptionAudio(sessionId: string, options?: { itemId?: string; voice?: 'primary' | 'fallback'; token?: string }) {
    const params = new URLSearchParams();
    if (options?.itemId) params.set('itemId', options.itemId);
    if (options?.voice) params.set('voice', options.voice);
    const qs = params.toString();
    return this.request<PrescriptionAudioResponse>(
      'GET',
      `${API_ENDPOINTS.prescription.audio(sessionId)}${qs ? `?${qs}` : ''}`,
      { token: options?.token }
    );
  }

  /**
   * Fetches binary audio/mpeg bytes from an authorizedAudioUrl (returned by patientListen,
   * getPrescriptionAudio, agentStart, agentAnswer, or agentReplay) using the caller's Bearer token.
   */
  async fetchAuthorizedAudioBuffer(
    authorizedAudioUrl: string,
    token?: string
  ): Promise<{ buffer: ArrayBuffer; contentType: string; providerMode: string | null }> {
    const headers: Record<string, string> = {
      Accept: 'audio/mpeg, application/json',
    };
    const resolvedToken = token ?? this.getToken?.() ?? undefined;
    if (resolvedToken) {
      headers.Authorization = `Bearer ${resolvedToken}`;
    }

    const url = /^https?:\/\//i.test(authorizedAudioUrl)
      ? authorizedAudioUrl
      : `${this.baseUrl}${authorizedAudioUrl.startsWith('/') ? '' : '/'}${authorizedAudioUrl}`;

    const response = await this.fetchImpl(url, { method: 'GET', headers });
    const contentType = response.headers.get('content-type') ?? 'application/octet-stream';

    if (!response.ok) {
      if (contentType.includes('application/json')) {
        const errBody = (await response.json()) as ApiErrorResponse;
        throw new VaniApiClientError(response.status, errBody);
      }
      throw new Error(`Authorized audio fetch failed with HTTP ${response.status}`);
    }

    return {
      buffer: await response.arrayBuffer(),
      contentType,
      providerMode: response.headers.get('x-vani-provider-mode'),
    };
  }

  getPrescriptionHistory(sessionId: string, token?: string) {
    return this.request<{ sessionId: string; versions: ApprovedPrescriptionVersion[] }>(
      'GET',
      API_ENDPOINTS.prescription.history(sessionId),
      { token }
    );
  }

  // --- Teach-Back Agent ---
  agentStart(sessionId: string, body: TeachbackStartRequest = {}, token?: string) {
    return this.request<TeachbackAgentResponse>('POST', API_ENDPOINTS.agent.start(sessionId), { body, token });
  }

  agentGetQuestion(sessionId: string, token?: string) {
    return this.request<TeachbackAgentResponse>('GET', API_ENDPOINTS.agent.question(sessionId), { token });
  }

  agentAnswer(sessionId: string, body: TeachbackAnswerRequest, token?: string) {
    return this.request<TeachbackAgentResponse>('POST', API_ENDPOINTS.agent.answer(sessionId), {
      body,
      token,
      idempotencyKey: body.idempotencyKey,
    });
  }

  agentReplay(sessionId: string, body: TeachbackReplayRequest = {}, token?: string) {
    return this.request<{
      sessionId: string;
      rxVersionNumber: number;
      replayedTextMarathi: string;
      audioAvailable: boolean;
      authorizedAudioUrl: string | null;
      audioDataUrl: string | null;
      providerMode: string;
    }>('POST', API_ENDPOINTS.agent.replay(sessionId), { body, token });
  }

  agentGetProgress(sessionId: string, token?: string) {
    return this.request<Record<string, unknown>>('GET', API_ENDPOINTS.agent.progress(sessionId), { token });
  }

  // --- Supporting ---
  getDashboard(token?: string) {
    return this.request<Record<string, unknown>>('GET', API_ENDPOINTS.supporting.dashboard, { token });
  }

  exportDashboard(token?: string) {
    return this.request<Record<string, unknown>>('GET', API_ENDPOINTS.supporting.dashboardExport, { token });
  }

  getUsage(token?: string) {
    return this.request<UsageReport>('GET', API_ENDPOINTS.supporting.usage, { token });
  }

  createShareToken(sessionId: string, body: Partial<CreateShareTokenRequest> = {}, token?: string) {
    return this.request<CreateShareTokenResponse>('POST', API_ENDPOINTS.sessions.share(sessionId), { body, token });
  }

  revokeShareToken(shareId: string, token?: string) {
    return this.request<{ shareId: string; revoked: boolean }>(
      'DELETE',
      API_ENDPOINTS.supporting.revokeShare(shareId),
      { token }
    );
  }
}
