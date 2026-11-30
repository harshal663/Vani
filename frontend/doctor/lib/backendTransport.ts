// purpose: Worker /v1 API transport, localStorage auth/session/draft persistence, and snapshot adapters for @vani/doctor.
import {
  VaniApiClient,
  isVaniApiError,
  resolveApiBaseUrl,
  type ClinicLoginResponse,
  type CreateSessionResponse,
  type DashboardResponse,
  type IntakeOriginalResponse,
  type PrescriptionVersion,
  type RxItem,
  type SessionSnapshot,
  type TeachbackResult,
  type ClinicalBrief,
} from '@vani/api-client';
import type { MedicationItem } from './mockPatients';
import type {
  PatientIntakePayload,
  TeachbackRecord,
  TeachbackSummary,
} from './sessionBridge';

const AUTH_STORAGE_KEY = 'vani.doctor.auth.v1';
const SESSION_MAP_STORAGE_KEY = 'vani.doctor.sessionMap.v1';
const DRAFTS_STORAGE_KEY = 'vani.doctor.drafts.v1';
const LOCKED_SUMMARIES_STORAGE_KEY = 'vani.doctor.lockedSummaries.v1';

const DEFAULT_DEMO_CLINIC_ID = 'clinic_demo_pune';
const DEFAULT_DEMO_PASSCODE = 'vani-demo-2026';

export interface StoredDoctorAuth {
  token: string;
  clinicId: string;
  doctorId: string;
  displayName: string;
  expiresAt: number;
}

export interface StoredBackendSession {
  sessionId: string;
  patientToken: string;
  patientUrl: string;
  qrPayload: string;
  expiresAt: number;
}

export interface StoredDoctorDraft {
  patientId: string;
  dictationText: string;
  items: MedicationItem[];
  updatedAt: number;
}

export interface SyncedBackendSession {
  sessionId: string;
  patientUrl: string;
  qrPayload: string;
  snapshot: SessionSnapshot | null;
}

export interface StoredLockedRxSummary {
  sessionId: string;
  version: number;
  lockedAt: number;
  summary400: string;
  summarySource: 'deterministic';
  dictationRaw?: string;
}

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function safeReadJson<T>(key: string, fallback: T): T {
  if (!isBrowser()) return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota / private-mode storage failures
  }
}

export function getConfiguredApiBase(): string | null {
  const envBase = process.env.NEXT_PUBLIC_API_BASE?.trim();
  return envBase ? resolveApiBaseUrl(envBase) : null;
}

export function isBackendEnabled(): boolean {
  return Boolean(getConfiguredApiBase()) || Boolean(getStoredDoctorAuth()?.token);
}

export function isAuthExpired(auth: StoredDoctorAuth | null): boolean {
  if (!auth || !auth.token) return true;
  const nowSec = Math.floor(Date.now() / 1000);
  return auth.expiresAt <= nowSec + 5;
}

export function getStoredDoctorAuth(): StoredDoctorAuth | null {
  const parsed = safeReadJson<StoredDoctorAuth | null>(AUTH_STORAGE_KEY, null);
  if (!parsed || typeof parsed.token !== 'string') return null;
  if (isAuthExpired(parsed)) {
    return null;
  }
  return parsed;
}

export function saveDoctorAuth(auth: ClinicLoginResponse): StoredDoctorAuth {
  const stored: StoredDoctorAuth = {
    token: auth.token,
    clinicId: auth.clinicId,
    doctorId: auth.doctorId,
    displayName: auth.displayName,
    expiresAt: auth.expiresAt,
  };
  safeWriteJson(AUTH_STORAGE_KEY, stored);
  return stored;
}

export function clearDoctorAuth(): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

export function createDoctorApiClient(): VaniApiClient {
  const stored = getStoredDoctorAuth();
  return new VaniApiClient({
    baseUrl: getConfiguredApiBase() ?? resolveApiBaseUrl(),
    doctorToken: stored?.token,
  });
}

export async function loginClinic(params: {
  clinicId?: string;
  passcode: string;
  doctorId?: string;
}): Promise<ClinicLoginResponse> {
  const client = createDoctorApiClient();
  const res = await client.clinicLogin({
    clinicId: params.clinicId?.trim() || DEFAULT_DEMO_CLINIC_ID,
    passcode: params.passcode,
    ...(params.doctorId?.trim() ? { doctorId: params.doctorId.trim() } : {}),
  });
  saveDoctorAuth(res);
  return res;
}

let inFlightDemoAuth: Promise<StoredDoctorAuth | null> | null = null;

export async function ensureDoctorAuth(
  client?: VaniApiClient
): Promise<StoredDoctorAuth | null> {
  const existing = getStoredDoctorAuth();
  if (existing && !isAuthExpired(existing)) {
    client?.setDoctorToken(existing.token);
    return existing;
  }

  if (!getConfiguredApiBase()) {
    return null;
  }

  if (inFlightDemoAuth) {
    const auth = await inFlightDemoAuth;
    if (auth) client?.setDoctorToken(auth.token);
    return auth;
  }

  const demoPasscode =
    process.env.NEXT_PUBLIC_CLINIC_DEMO_PASSCODE?.trim() || DEFAULT_DEMO_PASSCODE;

  inFlightDemoAuth = (async () => {
    try {
      const apiClient = client ?? createDoctorApiClient();
      const res = await apiClient.clinicLogin({
        clinicId: DEFAULT_DEMO_CLINIC_ID,
        passcode: demoPasscode,
      });
      return saveDoctorAuth(res);
    } catch {
      return null;
    } finally {
      inFlightDemoAuth = null;
    }
  })();

  const auth = await inFlightDemoAuth;
  if (auth) client?.setDoctorToken(auth.token);
  return auth;
}

export function getAllSessionMappings(): Record<string, StoredBackendSession> {
  return safeReadJson<Record<string, StoredBackendSession>>(
    SESSION_MAP_STORAGE_KEY,
    {}
  );
}

export function getMappedBackendSession(
  patientId: string
): StoredBackendSession | null {
  const map = getAllSessionMappings();
  const entry = map[patientId];
  if (!entry) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (entry.expiresAt <= nowSec) {
    return null;
  }
  return entry;
}

export function saveMappedBackendSession(
  patientId: string,
  session: CreateSessionResponse
): StoredBackendSession {
  const map = getAllSessionMappings();
  const entry: StoredBackendSession = {
    sessionId: session.sessionId,
    patientToken: session.patientToken,
    patientUrl: session.patientUrl,
    qrPayload: session.qrPayload,
    expiresAt: session.expiresAt,
  };
  map[patientId] = entry;
  safeWriteJson(SESSION_MAP_STORAGE_KEY, map);
  return entry;
}

function isLikelyDirectSessionId(id: string): boolean {
  return !id.startsWith('pt-') && !id.startsWith('walkin-');
}

export async function syncOrCreateBackendSession(
  patientId: string,
  patientLabel: string
): Promise<SyncedBackendSession | null> {
  if (!isBackendEnabled()) {
    return null;
  }

  const client = createDoctorApiClient();
  const auth = await ensureDoctorAuth(client);
  if (!auth) {
    return null;
  }

  const mapped = getMappedBackendSession(patientId);
  const candidateSessionId =
    mapped?.sessionId ?? (isLikelyDirectSessionId(patientId) ? patientId : null);

  if (candidateSessionId) {
    try {
      const snapshot = await client.getSession(candidateSessionId);
      return {
        sessionId: snapshot.sessionId,
        patientUrl:
          mapped?.patientUrl ??
          `${process.env.NEXT_PUBLIC_PATIENT_APP_URL || 'http://localhost:5173'}/?s=${encodeURIComponent(snapshot.sessionId)}`,
        qrPayload: mapped?.qrPayload ?? snapshot.sessionId,
        snapshot,
      };
    } catch (err) {
      if (isVaniApiError(err) && err.status !== 404 && err.status !== 410) {
        return null;
      }
    }
  }

  try {
    const created = await client.createSession({
      patientLabel: patientLabel.trim() || 'OPD Patient',
      lang: 'mr-IN',
    });
    const stored = saveMappedBackendSession(patientId, created);
    return {
      sessionId: stored.sessionId,
      patientUrl: stored.patientUrl,
      qrPayload: stored.qrPayload,
      snapshot: null,
    };
  } catch {
    return null;
  }
}

export async function lockSessionPrescription(params: {
  sessionId: string;
  items: RxItem[];
  acknowledgedWarnings?: string[];
  triggerSource: 'tap' | 'ctrl_enter';
  amendmentReason?: string;
  dictationRaw?: string;
  idempotencyKey?: string;
}): Promise<PrescriptionVersion> {
  if (params.triggerSource !== 'tap' && params.triggerSource !== 'ctrl_enter') {
    throw new Error(
      'Prescription lock requires explicit tap or Ctrl+Enter confirmation.'
    );
  }

  const client = createDoctorApiClient();
  const auth = await ensureDoctorAuth(client);
  if (!auth) {
    throw new Error('Clinic authentication required before locking prescription.');
  }

  return client.lockPrescription(
    params.sessionId,
    {
      items: params.items,
      acknowledgedWarnings: params.acknowledgedWarnings ?? [],
      triggerSource: params.triggerSource,
      ...(params.amendmentReason ? { amendmentReason: params.amendmentReason } : {}),
      ...(params.dictationRaw !== undefined
        ? { dictationRaw: params.dictationRaw.slice(0, 4000) }
        : {}),
    },
    { idempotencyKey: params.idempotencyKey }
  );
}

export async function getIntakeOriginal(
  sessionId: string
): Promise<IntakeOriginalResponse> {
  const client = createDoctorApiClient();
  const auth = await ensureDoctorAuth(client);
  if (!auth) {
    throw new Error('Clinic authentication required to view original transcript.');
  }
  return client.getIntakeOriginal(sessionId);
}

export async function fetchSessionSnapshot(
  sessionId: string
): Promise<SessionSnapshot | null> {
  if (!isBackendEnabled()) return null;
  const client = createDoctorApiClient();
  const auth = await ensureDoctorAuth(client);
  if (!auth) return null;
  try {
    return await client.getSession(sessionId);
  } catch {
    return null;
  }
}

export async function fetchLatestSessionRx(
  sessionId: string
): Promise<PrescriptionVersion | null> {
  if (!isBackendEnabled()) return null;
  const client = createDoctorApiClient();
  const auth = await ensureDoctorAuth(client);
  if (!auth) return null;
  try {
    return await client.getLatestRx(sessionId);
  } catch {
    return null;
  }
}

export function getAllLockedRxSummaries(): Record<string, StoredLockedRxSummary> {
  return safeReadJson<Record<string, StoredLockedRxSummary>>(
    LOCKED_SUMMARIES_STORAGE_KEY,
    {}
  );
}

export function getLockedRxSummary(keyId: string): StoredLockedRxSummary | null {
  const all = getAllLockedRxSummaries();
  return all[keyId] ?? null;
}

export function saveLockedRxSummary(
  keyIds: readonly string[],
  summary: StoredLockedRxSummary
): void {
  const all = getAllLockedRxSummaries();
  for (const keyId of keyIds) {
    if (keyId) {
      all[keyId] = summary;
    }
  }
  safeWriteJson(LOCKED_SUMMARIES_STORAGE_KEY, all);
}

export async function fetchClinicDashboard(): Promise<DashboardResponse> {
  const client = createDoctorApiClient();
  await ensureDoctorAuth(client);
  return client.getDashboard();
}

export async function exportClinicDashboardCsv(): Promise<string> {
  const client = createDoctorApiClient();
  await ensureDoctorAuth(client);
  return client.exportDashboardCsv();
}

export function loadDoctorDraft(patientId: string): StoredDoctorDraft | null {
  const drafts = safeReadJson<Record<string, StoredDoctorDraft>>(
    DRAFTS_STORAGE_KEY,
    {}
  );
  const entry = drafts[patientId];
  if (!entry || !Array.isArray(entry.items)) return null;
  return entry;
}

export function saveDoctorDraft(
  patientId: string,
  dictationText: string,
  items: MedicationItem[]
): void {
  const drafts = safeReadJson<Record<string, StoredDoctorDraft>>(
    DRAFTS_STORAGE_KEY,
    {}
  );
  drafts[patientId] = {
    patientId,
    dictationText,
    items,
    updatedAt: Math.floor(Date.now() / 1000),
  };
  safeWriteJson(DRAFTS_STORAGE_KEY, drafts);
}

export function clearDoctorDraft(patientId: string): void {
  const drafts = safeReadJson<Record<string, StoredDoctorDraft>>(
    DRAFTS_STORAGE_KEY,
    {}
  );
  if (!(patientId in drafts)) return;
  delete drafts[patientId];
  safeWriteJson(DRAFTS_STORAGE_KEY, drafts);
}

export function mapClinicalBriefToIntakePayload(
  brief: ClinicalBrief | null | undefined
): PatientIntakePayload | null {
  if (!brief) return null;
  const complaint = brief.fields?.complaint || brief.chiefComplaint;
  return {
    chiefTranscript: brief.cleanMr || brief.transcriptMr || brief.briefText,
    chiefSymptoms: complaint ? [complaint] : [],
    durationLabel: brief.fields?.duration_text ?? brief.duration,
    fever: brief.fever,
    allergy:
      brief.fields?.allergies && brief.fields.allergies.length > 0
        ? brief.fields.allergies.join(', ')
        : brief.allergy,
    currentMeds:
      brief.fields?.current_meds && brief.fields.current_meds.length > 0
        ? brief.fields.current_meds.join(', ')
        : brief.currentMeds,
  };
}

export function mapTeachbackResultsToRecords(
  results: readonly TeachbackResult[]
): TeachbackRecord[] {
  return results.map((entry) => ({
    rxId: String(entry.itemIdx),
    drug: entry.drugName,
    attempts: entry.attempt,
    outcome: entry.outcome === 'needs_human' ? 'flagged' : entry.outcome,
    lastTranscript: entry.feedbackMr,
    lastAnswer: {
      slots: entry.answerSlots,
      food: entry.answerFood,
    },
    updatedAt: new Date(entry.at * 1000).toISOString(),
  }));
}

export function deriveTeachbackSummaryFromWorkerResults(
  results: readonly TeachbackResult[]
): TeachbackSummary {
  const flagged = results.filter(
    (entry) => entry.needsHuman || entry.outcome === 'needs_human'
  );
  if (flagged.length > 0) {
    return {
      status: 'needs_followup',
      missedMedicines: flagged.map((entry) => ({
        medicineName: entry.drugName,
        attempts: entry.attempt,
        lastAnswer: entry.feedbackMr,
        reason:
          entry.wrongFields.length > 0
            ? `Missed ${entry.wrongFields.join(' & ')}`
            : 'Needs human follow-up',
      })),
      language: 'mr',
    };
  }

  const allPassed = results.length > 0 && results.every((entry) => entry.pass);
  return {
    status: allPassed ? 'passed' : 'pending',
    missedMedicines: [],
    language: 'mr',
  };
}

export interface DoctorHealthProviders {
  sttProvider: string;
  refineProvider: string;
  translateProvider: string;
  ttsEnabled: boolean;
}

export async function fetchDoctorHealthProviders(): Promise<DoctorHealthProviders | null> {
  if (!isBackendEnabled()) return null;
  try {
    const res = await createDoctorApiClient().health();
    return {
      sttProvider: res.sttProvider,
      refineProvider: res.refineProvider ?? 'rules',
      translateProvider: res.translateProvider ?? 'pending',
      ttsEnabled: Boolean(res.ttsEnabled),
    };
  } catch {
    return null;
  }
}

export function isOfflineOrNetworkError(error: unknown): boolean {
  if (isVaniApiError(error)) {
    return error.status >= 500;
  }
  return error instanceof TypeError || error instanceof Error;
}

export {
  applyIntakeTranslationEventToSnapshot,
  applyTranslationReadyToBrief,
  applyWsEventToQueueBriefState,
  getTranslationLabelForStatus,
  mergeFresherClinicalBrief,
  resolveBriefTranslateStatus,
  resolveBriefTranslationView,
  resolveRelatedSessionKeys,
  type BriefTranslationView,
  type IntakeTranslationReadyPayload,
  type QueueBriefSyncState,
  type QueueIntakeStatusRecord,
} from './briefTranslation';

export { isVaniApiError };
