// purpose: Patient speech capture (MU-9 WAV), browser TTS fallback, offline care-plan cache, and VaniApiClient/WS transport.
import {
  NoMicrophoneError,
  PermissionDeniedAudioError,
  VaniApiClient,
  VaniSessionSocket,
  encodeWav16k,
  isVaniApiError,
  resolveApiBaseUrl,
  startWavCapture,
  type PrescriptionVersion,
  type SessionSnapshot,
  type SttPurpose,
  type WavCaptureSession,
  type WebSocketLike,
  type WsEvent,
} from "@vani/api-client";
import {
  MAX_INTAKE_RETRIES,
  applyChipEdits,
  buildChipsFromFields,
  composeCleanMarathiStory,
} from "@vani/funnel";
import type {
  ClinicalBrief,
  ConfirmDecision,
  GetIntakeResponse,
  IntakeConfirmResponse,
  IntakeEditAction,
  IntakeFields,
  IntakeRefineResponse,
  IntakeState,
  LangCode,
  TeachbackResult as SchemaTeachbackResult,
  TemplateLibrary,
  TranslateStatus,
} from "@vani/schema";
import {
  composePrescriptionSentence,
  extractAllergyMr,
  extractCurrentMedsMr,
  extractDurationMr,
  extractFeverMr,
  getTemplateLibrary,
} from "@vani/templates";
import type {
  IntakeData,
  IntakeFunnelDraft,
  RxItem,
  RxVersion,
  SpeechEngineMode,
  TeachbackResult,
} from "../types/vani.ts";
import { toLangCode, toShortLang, type Language } from "./i18n.ts";

export interface MissedMedicinePayload {
  medicineName: string;
  attempts: number;
  lastAnswer?: string;
  reason?: string;
}

export interface PostTeachbackPayload {
  result?: TeachbackResult;
  status?: "pending" | "passed" | "needs_followup";
  missedMedicines?: MissedMedicinePayload[];
  completedAt?: string;
  language?: Language;
}

export interface BackendConfigOverrides {
  token?: string;
  sessionId?: string;
  isTokenRoute?: boolean;
}

export interface ResolvedBackendConfig {
  token: string;
  sessionId: string;
  backendEnabled: boolean;
  apiBaseUrl: string;
}

export interface SessionUpdateHandlers {
  onRxLocked: (rx: RxVersion) => void;
  onStatusChange?: (connected: boolean) => void;
  onIntakeState?: (payload: {
    state: IntakeState;
    rev: number;
    retries: number;
    message?: string;
  }) => void;
  onIntakeBrief?: (brief: ClinicalBrief) => void;
  onTranslationReady?: (payload: {
    briefEn: string | null;
    translateStatus: TranslateStatus;
    translateProvider: string | null;
  }) => void;
  onTeachbackResult?: (result: SchemaTeachbackResult) => void;
  onSessionClosed?: (reason: string) => void;
  onSnapshot?: (snapshot: SessionSnapshot) => void;
}

const LANG_TO_BCP47: Record<Language, LangCode> = {
  mr: "mr-IN",
  hi: "hi-IN",
  en: "en-IN",
};

const DISCLOSED_PROVIDERS = ["Meta Muse STT", "Google Cloud Translation"];

export interface DebugAudioCapture {
  durationSec: number;
  sampleRate: number;
  byteLength: number;
  rms: number;
  peak: number;
  clippedSamples: number;
  stopReason: string;
  blob: Blob;
  capturedAt: number;
}

export interface HealthCapabilities {
  ttsEnabled: boolean;
  sttProvider?: string;
  refineProvider?: string;
  translateProvider?: string;
}

export interface SpeechCallbacks {
  onStart?: () => void;
  onInterim?: (text: string) => void;
  onLevel?: (level: number) => void;
  onResult: (finalText: string) => void;
  onCaptureStats?: (stats: DebugAudioCapture) => void;
  onCancel?: () => void;
  onError: (reason: "unavailable" | "permission_denied" | "timeout" | "network") => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  }
}

const MAX_LISTEN_MS = 60_000;
const SILENCE_AUTO_STOP_MS = 3_000;
const INITIAL_NO_SPEECH_MS = 8_000;
const CARE_PLAN_CACHE_PREFIX = "vani_care_plan:";
const SESSION_POLL_INTERVAL_MS = 5_000;

function sanitizeTokenParam(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
}

function extractPathToken(pathname: string): string {
  const match = /^\/s\/([^/?#]+)/.exec(pathname);
  return sanitizeTokenParam(match?.[1] ? decodeURIComponent(match[1]) : "");
}

export function detectLiveSyncFromUrl(overrides?: BackendConfigOverrides): boolean {
  return resolveBackendConfig(overrides).backendEnabled;
}

export function resolveBackendConfig(
  overrides?: BackendConfigOverrides
): ResolvedBackendConfig {
  const apiBaseUrl = resolveApiBaseUrl();
  if (typeof window === "undefined") {
    const token = sanitizeTokenParam(overrides?.token) || "vn_demo_8421";
    const sessionId = sanitizeTokenParam(overrides?.sessionId) || token;
    return {
      token,
      sessionId,
      backendEnabled: Boolean(overrides?.isTokenRoute),
      apiBaseUrl,
    };
  }

  const params = new URLSearchParams(window.location.search);
  const pathToken = extractPathToken(window.location.pathname);
  const queryToken = sanitizeTokenParam(params.get("token"));
  const queryShort = sanitizeTokenParam(params.get("s"));
  const querySessionId = sanitizeTokenParam(params.get("sessionId") || params.get("sid"));
  const propToken = sanitizeTokenParam(overrides?.token);
  const propSessionId = sanitizeTokenParam(overrides?.sessionId);

  const token = propToken || queryToken || pathToken || queryShort || "vn_demo_8421";
  const sessionId = propSessionId || querySessionId || queryShort || token;

  const hasEnvApiBase = Boolean(
    typeof process !== "undefined" && process.env?.NEXT_PUBLIC_API_BASE?.trim()
  );
  const hasExplicitPair =
    Boolean(propSessionId || querySessionId || queryShort) &&
    Boolean(propToken || queryToken || pathToken);

  const backendEnabled =
    params.get("sync") === "1" ||
    Boolean(overrides?.isTokenRoute) ||
    Boolean(pathToken) ||
    (hasEnvApiBase && hasExplicitPair);

  return {
    token,
    sessionId,
    backendEnabled,
    apiBaseUrl,
  };
}

function normalizeDisplayForm(raw: RxItem["rawForm"]): RxItem["form"] {
  if (raw === "capsule") return "capsule";
  if (raw === "syrup" || raw === "suspension" || raw === "drops") return "syrup";
  return "tablet";
}

export function mapPrescriptionVersionToRx(pv: PrescriptionVersion): RxVersion {
  return {
    version: pv.version,
    lockedAt: new Date(pv.lockedAt * 1000).toISOString(),
    amended: pv.version > 1 || Boolean(pv.amendmentReason),
    items: pv.items.map((item) => {
      const line = pv.marathiLines?.find((m) => m.idx === item.idx);
      const marathiText =
        line?.marathiText ||
        composePrescriptionSentence({
          drugName: `${item.drugName} ${item.strength}`.trim(),
          form: item.form,
          slots: item.slots,
          food: item.food,
          days: item.days,
          prn: item.prn,
        });
      return {
        id: item.drugId ? `${item.drugId}-${item.idx}` : `rx-${item.idx}`,
        idx: item.idx,
        drug: item.drugName,
        strength: item.strength,
        form: normalizeDisplayForm(item.form),
        rawForm: item.form,
        slots: item.slots,
        food: item.food,
        days: item.days ?? 0,
        daysNullable: item.days,
        prn: item.prn,
        marathiText,
      };
    }),
  };
}

export function cacheCarePlanOffline(sessionId: string, rx: RxVersion): void {
  if (typeof window === "undefined" || !sessionId) return;
  try {
    window.localStorage.setItem(`${CARE_PLAN_CACHE_PREFIX}${sessionId}`, JSON.stringify(rx));
  } catch {
    // Ignore storage quota errors
  }
  try {
    navigator.serviceWorker?.controller?.postMessage({
      type: "CACHE_CARE_PLAN",
      key: sessionId,
      payload: rx,
    });
  } catch {
    // Ignore SW messaging errors
  }
}

export function readOfflineCarePlan(sessionId: string): RxVersion | null {
  if (typeof window === "undefined" || !sessionId) return null;
  try {
    const raw = window.localStorage.getItem(`${CARE_PLAN_CACHE_PREFIX}${sessionId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RxVersion;
    if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0) {
      return parsed;
    }
  } catch {
    // Ignore malformed cached payload
  }
  return null;
}

export function clearOfflineCarePlan(sessionId: string): void {
  if (typeof window === "undefined" || !sessionId) return;
  try {
    window.localStorage.removeItem(`${CARE_PLAN_CACHE_PREFIX}${sessionId}`);
  } catch {
    // Ignore storage errors
  }
  try {
    navigator.serviceWorker?.controller?.postMessage({
      type: "CLEAR_CARE_PLAN",
      key: sessionId,
    });
  } catch {
    // Ignore SW messaging errors
  }
}

export function computePcmWavStats(wavBytes: Uint8Array): {
  rms: number;
  peak: number;
  clippedSamples: number;
} {
  if (wavBytes.byteLength < 46) {
    return { rms: 0, peak: 0, clippedSamples: 0 };
  }
  const view = new DataView(
    wavBytes.buffer,
    wavBytes.byteOffset,
    wavBytes.byteLength
  );
  // Find 'data' subchunk starting after 12-byte RIFF/WAVE header
  let offset = 12;
  let dataOffset = 44;
  let dataSize = Math.max(0, wavBytes.byteLength - 44);
  while (offset + 8 <= wavBytes.byteLength) {
    const id =
      String.fromCharCode(wavBytes[offset] ?? 0) +
      String.fromCharCode(wavBytes[offset + 1] ?? 0) +
      String.fromCharCode(wavBytes[offset + 2] ?? 0) +
      String.fromCharCode(wavBytes[offset + 3] ?? 0);
    const size = view.getUint32(offset + 4, true);
    if (id === "data") {
      dataOffset = offset + 8;
      dataSize = Math.min(size, wavBytes.byteLength - dataOffset);
      break;
    }
    offset += 8 + size + (size % 2);
  }
  const sampleCount = Math.floor(dataSize / 2);
  if (sampleCount <= 0) {
    return { rms: 0, peak: 0, clippedSamples: 0 };
  }
  let sumSq = 0;
  let peak = 0;
  let clippedSamples = 0;
  for (let i = 0; i < sampleCount; i++) {
    const raw = view.getInt16(dataOffset + i * 2, true);
    const norm = raw / 32768;
    const abs = Math.abs(norm);
    if (abs > peak) peak = abs;
    if (raw >= 32767 || raw <= -32767) clippedSamples += 1;
    sumSq += norm * norm;
  }
  return {
    rms: Number(Math.sqrt(sumSq / sampleCount).toFixed(5)),
    peak: Number(peak.toFixed(5)),
    clippedSamples,
  };
}

function createPatientWebSocketFactory(): ((url: string) => WebSocketLike) | undefined {
  if (typeof globalThis.WebSocket !== "function") {
    return undefined;
  }
  return (rawUrl: string) => {
    const parsed = new URL(rawUrl);
    const token = parsed.searchParams.get("token");
    if (token && parsed.searchParams.get("role") === "patient") {
      parsed.searchParams.delete("token");
      parsed.searchParams.set("sessionToken", token);
    }
    return new globalThis.WebSocket(parsed.toString()) as unknown as WebSocketLike;
  };
}

function buildLocalRefineFallback(
  sessionId: string,
  input: {
    transcript: string;
    followupAnswers?: Record<string, string>;
    lang: Language;
    priorRetries?: number;
  }
): IntakeRefineResponse {
  const transcript = input.transcript.trim();
  const answers = input.followupAnswers ?? {};
  const durationText = answers.duration?.trim() || extractDurationMr(transcript);
  const fever = answers.fever === "yes" || answers.fever === "no" ? answers.fever : extractFeverMr(transcript);
  const allergyText = answers.allergy?.trim() || extractAllergyMr(transcript);
  const currentMedsText = answers.currentMeds?.trim() || extractCurrentMedsMr(transcript);

  const negatives: string[] = [];
  if (fever === "no") negatives.push("ताप");
  if (allergyText === "नाही" || allergyText?.toLowerCase() === "none") {
    negatives.push("ॲलर्जी");
  }

  const fields: IntakeFields = {
    complaint: transcript || null,
    duration_text: durationText ?? null,
    duration_days: null,
    severity: null,
    associated: fever === "yes" ? ["ताप"] : [],
    negatives,
    allergies:
      allergyText && allergyText !== "नाही" && allergyText.toLowerCase() !== "none"
        ? [allergyText]
        : [],
    current_meds:
      currentMedsText && currentMedsText !== "नाही" && currentMedsText.toLowerCase() !== "none"
        ? [currentMedsText]
        : [],
    other: null,
  };

  const chips = buildChipsFromFields(fields, toShortLang(input.lang));
  const cleanMr = transcript ? composeCleanMarathiStory(fields) : "";

  return {
    sessionId,
    state: "awaiting_confirm",
    rev: 1,
    retries: input.priorRetries ?? 0,
    fields,
    cleanMr,
    chips,
    urgentFlagCount: 0,
    source: "rules",
    checks: { pass: true, failures: [] },
  };
}

export class SpeechService {
  private mode: SpeechEngineMode = "browser";
  private language: Language = "mr";
  private simulateOutage = false;
  private workerBaseUrl = "";
  private liveSync = false;
  private ttsEnabled = false;
  private sessionId = "vn_demo_8421";
  private patientToken = "";
  private sttPurpose: SttPurpose = "intake";
  private sttQid: string | undefined = undefined;
  private activeRxVersion = 1;
  private itemIdxMap = new Map<string, number>();
  private apiClient: VaniApiClient;

  private recognition: SpeechRecognitionLike | null = null;
  private wavSession: WavCaptureSession | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private audioChunks: Blob[] = [];
  private maxCapTimer: number | null = null;
  private silenceTimer: number | null = null;
  private mockLevelTimer: number | null = null;
  private isListening = false;
  private isCancelled = false;
  private activeTranscript = "";
  private activeCallbacks: SpeechCallbacks | null = null;

  constructor(
    mode: SpeechEngineMode = "browser",
    workerBaseUrl = "",
    liveSync = false
  ) {
    this.mode = mode;
    this.liveSync = liveSync;
    this.workerBaseUrl = workerBaseUrl || resolveApiBaseUrl();
    this.apiClient = new VaniApiClient({ baseUrl: this.workerBaseUrl });
  }

  configureBackend(config: {
    enabled: boolean;
    baseUrl?: string;
    sessionId: string;
    patientToken: string;
  }): void {
    this.liveSync = config.enabled;
    this.sessionId = config.sessionId;
    this.patientToken = config.patientToken;
    this.workerBaseUrl = config.baseUrl ? resolveApiBaseUrl(config.baseUrl) : resolveApiBaseUrl();
    this.apiClient = new VaniApiClient({
      baseUrl: this.workerBaseUrl,
      patientToken: config.patientToken || undefined,
    });
  }

  setSttContext(sessionId: string, purpose: SttPurpose, qid?: string): void {
    this.sessionId = sessionId;
    this.sttPurpose = purpose;
    this.sttQid = qid;
  }

  setRxContext(rx: RxVersion): void {
    this.activeRxVersion = rx.version || 1;
    this.itemIdxMap.clear();
    rx.items.forEach((item, index) => {
      this.itemIdxMap.set(item.id, item.idx ?? index);
    });
  }

  setMode(mode: SpeechEngineMode): void {
    this.mode = mode;
    if (mode === "worker" && !this.workerBaseUrl) {
      this.workerBaseUrl = resolveApiBaseUrl();
      this.apiClient = new VaniApiClient({
        baseUrl: this.workerBaseUrl,
        patientToken: this.patientToken || undefined,
      });
    }
  }

  getMode(): SpeechEngineMode {
    return this.mode;
  }

  setLanguage(lang: Language): void {
    this.language = lang;
  }

  setLiveSync(enabled: boolean): void {
    this.liveSync = enabled;
    if (enabled && !this.workerBaseUrl) {
      this.workerBaseUrl = resolveApiBaseUrl();
      this.apiClient = new VaniApiClient({
        baseUrl: this.workerBaseUrl,
        patientToken: this.patientToken || undefined,
      });
    }
  }

  isLiveSyncEnabled(): boolean {
    return this.liveSync;
  }

  getApiBaseUrl(): string {
    return this.workerBaseUrl;
  }

  getPatientToken(): string {
    return this.patientToken;
  }

  isTtsEnabled(): boolean {
    return this.ttsEnabled;
  }

  async fetchHealthCapabilities(): Promise<HealthCapabilities> {
    if (!this.workerBaseUrl) {
      this.ttsEnabled = false;
      return { ttsEnabled: false };
    }
    try {
      const health = await this.apiClient.health();
      this.ttsEnabled = Boolean(health.ttsEnabled);
      return {
        ttsEnabled: this.ttsEnabled,
        sttProvider: health.sttProvider,
        refineProvider: health.refineProvider,
        translateProvider: health.translateProvider,
      };
    } catch {
      this.ttsEnabled = false;
      return { ttsEnabled: false };
    }
  }

  private isApiSyncActive(): boolean {
    return this.liveSync || this.mode === "worker";
  }

  setSimulateOutage(outage: boolean): void {
    this.simulateOutage = outage;
    if (outage) {
      this.stopSpeaking();
      this.cancelListening();
    }
  }

  isOutageSimulated(): boolean {
    return this.simulateOutage;
  }

  isSpeechRecognitionSupported(): boolean {
    if (this.simulateOutage) return false;
    if (this.mode === "mock") return true;
    if (this.mode === "worker") {
      return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
    }
    return (
      typeof window !== "undefined" &&
      Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
    );
  }

  async speak(
    text: string,
    opts?: { hash?: string; lang?: Language; onEnd?: () => void; onStart?: () => void }
  ): Promise<boolean> {
    this.stopSpeaking();

    if (this.simulateOutage) {
      opts?.onStart?.();
      opts?.onEnd?.();
      return false;
    }

    // TTS_ENABLED=false in backend mode: never call /v1/tts; use browser speechSynthesis fallback only.
    if (
      typeof window === "undefined" ||
      !("speechSynthesis" in window) ||
      typeof SpeechSynthesisUtterance === "undefined"
    ) {
      opts?.onStart?.();
      opts?.onEnd?.();
      return false;
    }

    return new Promise<boolean>((resolve) => {
      try {
        const synth = window.speechSynthesis;
        const activeLang = opts?.lang ?? this.language;
        const bcp47 = LANG_TO_BCP47[activeLang];
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = bcp47;
        utter.rate = 0.92;
        utter.pitch = 1;

        const voices = synth.getVoices();
        const matchingVoice =
          voices.find((v) => v.lang.toLowerCase() === bcp47.toLowerCase()) ||
          voices.find((v) => v.lang.toLowerCase().startsWith(activeLang)) ||
          (activeLang === "mr"
            ? voices.find((v) => v.lang.toLowerCase() === "hi-in") ||
              voices.find((v) => v.lang.toLowerCase().startsWith("hi"))
            : undefined);
        if (matchingVoice) {
          utter.voice = matchingVoice;
        }

        let settled = false;
        const finish = (played: boolean) => {
          if (settled) return;
          settled = true;
          opts?.onEnd?.();
          resolve(played);
        };

        utter.onstart = () => {
          opts?.onStart?.();
        };
        utter.onend = () => finish(true);
        utter.onerror = () => finish(false);

        const fallbackMs = Math.max(2200, text.length * 95);
        window.setTimeout(() => finish(true), fallbackMs);

        opts?.onStart?.();
        synth.speak(utter);
      } catch {
        opts?.onEnd?.();
        resolve(false);
      }
    });
  }

  stopSpeaking(): void {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore synthesis cancel errors
      }
    }
  }

  async startListening(callbacks: SpeechCallbacks): Promise<void> {
    // Always stop TTS before opening microphone so Vani never records her own voice
    this.stopSpeaking();
    this.clearTimers();

    if (this.simulateOutage) {
      callbacks.onError("unavailable");
      return;
    }

    this.isCancelled = false;
    this.isListening = true;
    this.activeTranscript = "";
    this.activeCallbacks = callbacks;

    if (this.mode === "mock") {
      callbacks.onStart?.();
      this.startMockLevelMeter(callbacks);
      this.maxCapTimer = window.setTimeout(() => {
        this.stopListening();
      }, MAX_LISTEN_MS);
      return;
    }

    if (this.mode === "worker") {
      await this.startWorkerCapture(callbacks);
      return;
    }

    const RecognitionCtor =
      typeof window !== "undefined"
        ? window.SpeechRecognition || window.webkitSpeechRecognition
        : undefined;

    if (!RecognitionCtor) {
      this.isListening = false;
      callbacks.onError("unavailable");
      return;
    }

    try {
      const rec = new RecognitionCtor();
      rec.lang = LANG_TO_BCP47[this.language];
      rec.interimResults = true;
      rec.continuous = true;
      rec.maxAlternatives = 1;
      this.recognition = rec;

      rec.onstart = () => {
        callbacks.onStart?.();
        this.startMockLevelMeter(callbacks);
        this.resetSilenceTimer(INITIAL_NO_SPEECH_MS);
      };

      rec.onresult = (event) => {
        if (this.isCancelled) return;
        let combined = "";
        for (let i = 0; i < event.results.length; i += 1) {
          combined += event.results[i][0].transcript;
        }
        this.activeTranscript = combined.trim();
        callbacks.onInterim?.(this.activeTranscript);
        this.resetSilenceTimer(SILENCE_AUTO_STOP_MS);
      };

      rec.onerror = (event) => {
        this.clearTimers();
        this.isListening = false;
        if (this.isCancelled) return;
        if (
          event.error === "not-allowed" ||
          event.error === "service-not-allowed"
        ) {
          callbacks.onError("permission_denied");
        } else if (event.error === "network") {
          callbacks.onError("network");
        } else if (event.error === "no-speech") {
          callbacks.onError("timeout");
        } else {
          callbacks.onError("unavailable");
        }
      };

      rec.onend = () => {
        this.clearTimers();
        const wasListening = this.isListening;
        this.isListening = false;
        this.recognition = null;

        if (this.isCancelled) {
          callbacks.onCancel?.();
          return;
        }

        if (wasListening) {
          if (this.activeTranscript.trim()) {
            callbacks.onResult(this.activeTranscript.trim());
          } else {
            callbacks.onError("timeout");
          }
        }
      };

      this.maxCapTimer = window.setTimeout(() => {
        this.stopListening();
      }, MAX_LISTEN_MS);

      rec.start();
    } catch {
      this.clearTimers();
      this.isListening = false;
      callbacks.onError("unavailable");
    }
  }

  stopListening(mockFallbackText?: string): void {
    this.clearTimers();
    if (!this.isListening) return;

    if (this.mode === "mock") {
      this.isListening = false;
      const text = (mockFallbackText ?? this.activeTranscript).trim();
      if (text) {
        this.activeCallbacks?.onResult(text);
      } else {
        this.activeCallbacks?.onError("timeout");
      }
      return;
    }

    if (this.mode === "worker") {
      if (this.wavSession) {
        const session = this.wavSession;
        this.wavSession = null;
        void session.stop();
        return;
      }
      if (this.mediaRecorder) {
        try {
          this.mediaRecorder.stop();
        } catch {
          this.isListening = false;
        }
      }
      return;
    }

    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        this.isListening = false;
      }
    }
  }

  cancelListening(): void {
    this.clearTimers();
    this.isCancelled = true;
    this.activeTranscript = "";

    if (!this.isListening) return;
    this.isListening = false;

    if (this.mode === "mock") {
      this.activeCallbacks?.onCancel?.();
      return;
    }

    if (this.mode === "worker") {
      if (this.wavSession) {
        const session = this.wavSession;
        this.wavSession = null;
        session.cancel();
        this.activeCallbacks?.onCancel?.();
        return;
      }
      if (this.mediaRecorder) {
        try {
          this.mediaRecorder.stop();
        } catch {
          // ignore
        }
        this.purgeAudioChunks();
        this.activeCallbacks?.onCancel?.();
      }
      return;
    }

    if (this.recognition) {
      try {
        this.recognition.abort();
      } catch {
        // ignore
      }
      this.recognition = null;
    }
    this.activeCallbacks?.onCancel?.();
  }

  private async startWorkerCapture(callbacks: SpeechCallbacks): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.isListening = false;
      callbacks.onError("unavailable");
      return;
    }

    // MU-9 primary: direct 16 kHz PCM16 mono WAV capture + silence trimming via @vani/api-client
    try {
      const session = await startWavCapture({
        maxDurationMs: MAX_LISTEN_MS,
        silenceDurationMs: SILENCE_AUTO_STOP_MS,
        onLevel: (rms) => {
          callbacks.onLevel?.(Math.min(1, Math.max(0.08, rms * 8)));
        },
      });
      this.wavSession = session;
      callbacks.onStart?.();

      void session.finished
        .then(async (result) => {
          this.clearTimers();
          this.isListening = false;
          if (this.wavSession === session) {
            this.wavSession = null;
          }
          if (this.isCancelled || result.stopReason === "aborted") {
            callbacks.onCancel?.();
            return;
          }
          if (result.durationSec <= 0.05) {
            callbacks.onError("timeout");
            return;
          }
          if (callbacks.onCaptureStats) {
            const wavBytes = new Uint8Array(await result.blob.arrayBuffer());
            const stats = computePcmWavStats(wavBytes);
            callbacks.onCaptureStats({
              durationSec: result.durationSec,
              sampleRate: result.sampleRate,
              byteLength: wavBytes.byteLength,
              rms: stats.rms,
              peak: stats.peak,
              clippedSamples: stats.clippedSamples,
              stopReason: result.stopReason,
              blob: result.blob,
              capturedAt: Date.now(),
            });
          }
          try {
            const transcript = await this.sendWorkerStt(result.blob);
            if (transcript) {
              callbacks.onResult(transcript);
            } else {
              callbacks.onError("timeout");
            }
          } catch {
            callbacks.onError("network");
          }
        })
        .catch(() => {
          this.clearTimers();
          this.isListening = false;
          callbacks.onError("network");
        });
      return;
    } catch (err) {
      if (err instanceof PermissionDeniedAudioError) {
        this.isListening = false;
        callbacks.onError("permission_denied");
        return;
      }
      if (err instanceof NoMicrophoneError && typeof MediaRecorder === "undefined") {
        this.isListening = false;
        callbacks.onError("unavailable");
        return;
      }
      // Fall through to MediaRecorder + encodeWav16k fallback if Web Audio capture nodes unavailable
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.audioChunks = [];
      const recorder = new MediaRecorder(stream);
      this.mediaRecorder = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0 && !this.isCancelled) {
          this.audioChunks.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        this.clearTimers();
        this.isListening = false;

        if (this.isCancelled) {
          this.purgeAudioChunks();
          callbacks.onCancel?.();
          return;
        }

        const mimeType = recorder.mimeType || "audio/webm";
        const blob = new Blob(this.audioChunks, { type: mimeType });
        this.purgeAudioChunks();
        try {
          const transcript = await this.sendWorkerStt(blob);
          if (transcript) {
            callbacks.onResult(transcript);
          } else {
            callbacks.onError("timeout");
          }
        } catch {
          callbacks.onError("network");
        }
      };

      recorder.start();
      callbacks.onStart?.();
      this.startMockLevelMeter(callbacks);
      this.maxCapTimer = window.setTimeout(() => {
        this.stopListening();
      }, MAX_LISTEN_MS);
    } catch {
      this.isListening = false;
      callbacks.onError("permission_denied");
    }
  }

  private purgeAudioChunks(): void {
    // Ephemeral audio policy: release all raw audio references immediately
    this.audioChunks.length = 0;
  }

  private resetSilenceTimer(delayMs: number): void {
    if (this.silenceTimer !== null) {
      window.clearTimeout(this.silenceTimer);
    }
    this.silenceTimer = window.setTimeout(() => {
      if (this.isListening) {
        this.stopListening();
      }
    }, delayMs);
  }

  private startMockLevelMeter(callbacks: SpeechCallbacks): void {
    if (this.mockLevelTimer !== null) {
      window.clearInterval(this.mockLevelTimer);
    }
    this.mockLevelTimer = window.setInterval(() => {
      callbacks.onLevel?.(0.25 + Math.random() * 0.7);
    }, 120);
  }

  private clearTimers(): void {
    if (this.maxCapTimer !== null) {
      window.clearTimeout(this.maxCapTimer);
      this.maxCapTimer = null;
    }
    if (this.silenceTimer !== null) {
      window.clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
    if (this.mockLevelTimer !== null) {
      window.clearInterval(this.mockLevelTimer);
      this.mockLevelTimer = null;
    }
  }

  async postConsent(sessionId: string, consentVersion: string): Promise<void> {
    if (!this.isApiSyncActive()) return;
    try {
      await this.apiClient.submitConsent(sessionId, {
        accepted: true,
        consentVersion,
        disclosedProviders: DISCLOSED_PROVIDERS,
      });
    } catch {
      // Ignore network errors in offline/standalone mode
    }
  }

  async getTemplates(lang: Language): Promise<TemplateLibrary> {
    const langCode = toLangCode(lang);
    if (!this.isApiSyncActive()) {
      return getTemplateLibrary(langCode);
    }
    try {
      return await this.apiClient.getTemplates(langCode);
    } catch {
      return getTemplateLibrary(langCode);
    }
  }

  async sendWorkerStt(
    audioBlob: Blob,
    opts?: { sessionId?: string; purpose?: SttPurpose; qid?: string }
  ): Promise<string> {
    const targetSessionId = opts?.sessionId || this.sessionId;
    const purpose = opts?.purpose ?? this.sttPurpose;
    const qid = opts?.qid ?? this.sttQid;

    let wavBlob = audioBlob;
    if (audioBlob.type !== "audio/wav") {
      wavBlob = await encodeWav16k(audioBlob);
    }

    const wavBytes = new Uint8Array(await wavBlob.arrayBuffer());
    const res = await this.apiClient.streamStt(targetSessionId, wavBytes, {
      purpose,
      ...(qid ? { qid } : {}),
    });
    // Preserve raw `res.text` (keeping Devanagari U+200D ZWJ intact for display & audit)
    return (res.text || res.normalizedText || "").trim();
  }

  async refineIntake(
    sessionId: string,
    input: {
      transcript: string;
      followupAnswers?: Record<string, string>;
      lang: Language;
      usedTapFallback?: boolean;
      fixtureId?: string;
      priorRetries?: number;
    }
  ): Promise<IntakeRefineResponse> {
    if (!this.isApiSyncActive()) {
      return buildLocalRefineFallback(sessionId, input);
    }
    try {
      return await this.apiClient.intakeRefine(sessionId, {
        transcript: input.transcript.trim() || "तक्रार नोंदवली",
        followupAnswers: input.followupAnswers ?? {},
        languageHint: toShortLang(input.lang),
        usedTapFallback: Boolean(input.usedTapFallback),
        ...(input.fixtureId ? { fixtureId: input.fixtureId } : {}),
      });
    } catch {
      return buildLocalRefineFallback(sessionId, input);
    }
  }

  async confirmIntake(
    sessionId: string,
    input: {
      rev: number;
      decision: ConfirmDecision;
      edits?: IntakeEditAction[];
      localDraft?: IntakeFunnelDraft;
      lang: Language;
    }
  ): Promise<IntakeConfirmResponse> {
    const edits = input.edits ?? [];
    if (this.isApiSyncActive()) {
      try {
        return await this.apiClient.intakeConfirm(sessionId, {
          rev: input.rev,
          decision: input.decision,
          edits,
        });
      } catch (err) {
        if (isVaniApiError(err) && err.code === "INTAKE_STALE") {
          const latest = await this.getIntake(sessionId);
          if (latest && latest.rev !== input.rev) {
            return await this.apiClient.intakeConfirm(sessionId, {
              rev: latest.rev,
              decision: input.decision,
              edits,
            });
          }
        }
        // Fall through to deterministic local fallback if offline/unreachable
      }
    }

    const draft = input.localDraft;
    if (input.decision === "reject") {
      const priorRetries = draft?.retries ?? 0;
      if (priorRetries >= MAX_INTAKE_RETRIES) {
        return {
          sessionId,
          state: "delivered",
          rev: input.rev + 1,
          retries: priorRetries,
          cleanMr: draft?.cleanMr ?? "",
          translateStatus: "pending",
          brief: null,
        };
      }
      return {
        sessionId,
        state: "rejected",
        rev: input.rev + 1,
        retries: priorRetries + 1,
        cleanMr: draft?.cleanMr ?? "",
        translateStatus: "pending",
        brief: null,
      };
    }

    const edited =
      draft && edits.length > 0
        ? applyChipEdits(draft.fields, draft.chips, edits, toShortLang(input.lang))
        : null;

    return {
      sessionId,
      state: "delivered",
      rev: input.rev + 1,
      retries: draft?.retries ?? 0,
      cleanMr: edited?.cleanMr ?? draft?.cleanMr ?? "",
      translateStatus: "pending",
      brief: null,
    };
  }

  async getIntake(sessionId: string): Promise<GetIntakeResponse | null> {
    if (!this.isApiSyncActive()) return null;
    try {
      return await this.apiClient.getIntake(sessionId);
    } catch {
      return null;
    }
  }

  async fetchLatestRx(sessionId: string): Promise<RxVersion | null> {
    if (!this.isApiSyncActive()) return null;
    try {
      const pv = await this.apiClient.getLatestRx(sessionId);
      const rx = mapPrescriptionVersionToRx(pv);
      this.setRxContext(rx);
      cacheCarePlanOffline(sessionId, rx);
      return rx;
    } catch {
      return null;
    }
  }

  async fetchSessionSnapshot(
    sessionId: string
  ): Promise<{ ok: boolean; rx?: RxVersion; snapshot?: SessionSnapshot }> {
    if (!this.isApiSyncActive()) {
      return { ok: false };
    }
    try {
      const snapshot = await this.apiClient.getSession(sessionId);
      let rx: RxVersion | undefined;
      if (snapshot.latestRx && snapshot.latestRx.items.length > 0) {
        rx = mapPrescriptionVersionToRx(snapshot.latestRx);
        this.setRxContext(rx);
        cacheCarePlanOffline(sessionId, rx);
      } else if (snapshot.status === "locked") {
        const latest = await this.fetchLatestRx(sessionId);
        if (latest) rx = latest;
      }
      return { ok: true, rx, snapshot };
    } catch {
      return { ok: false };
    }
  }

  async postIntake(sessionId: string, intake: IntakeData): Promise<void> {
    if (!this.isApiSyncActive()) return;
    const transcript =
      intake.cleanMr?.trim() ||
      [intake.chiefTranscript, intake.q1Transcript, intake.q2Transcript]
        .map((part) => part.trim())
        .filter(Boolean)
        .join(" | ") ||
      intake.chiefSymptoms.join(", ") ||
      "Tap fallback intake";

    try {
      await this.apiClient.submitIntake(sessionId, {
        transcript,
        answers: {
          duration: intake.durationLabel ?? null,
          fever: intake.fever ?? "unknown",
          allergy: intake.allergy ?? null,
          currentMeds: intake.currentMeds ?? null,
        },
        usedTapFallback: Boolean(intake.usedTapFallback),
      });
    } catch {
      // Ignore network errors in offline/standalone mode
    }
  }

  async postTeachback(
    sessionId: string,
    payload: TeachbackResult | PostTeachbackPayload
  ): Promise<SchemaTeachbackResult | null> {
    if (!this.isApiSyncActive()) return null;
    if (!("rxId" in payload)) {
      return null;
    }
    const itemIdx = this.itemIdxMap.get(payload.rxId) ?? 0;
    try {
      return await this.apiClient.submitTeachback(sessionId, {
        version: this.activeRxVersion,
        itemIdx,
        lang: LANG_TO_BCP47[this.language],
        ...(payload.lastAnswer
          ? {
              answerSlots: payload.lastAnswer.slots,
              answerFood: payload.lastAnswer.food,
            }
          : {}),
        ...(payload.lastTranscript
          ? { transcript: payload.lastTranscript }
          : {}),
      });
    } catch {
      return null;
    }
  }

  async deleteSession(sessionId: string): Promise<void> {
    clearOfflineCarePlan(sessionId);
    if (!this.isApiSyncActive()) return;
    try {
      await this.apiClient.deleteSession(sessionId);
    } catch {
      // Ignore network errors in offline/standalone mode
    }
  }

  subscribeSessionUpdates(
    sessionId: string,
    onRxLockedOrHandlers: ((rx: RxVersion) => void) | SessionUpdateHandlers,
    onStatusChange?: (connected: boolean) => void
  ): () => void {
    const handlers: SessionUpdateHandlers =
      typeof onRxLockedOrHandlers === "function"
        ? { onRxLocked: onRxLockedOrHandlers, onStatusChange }
        : onRxLockedOrHandlers;

    if (!this.isApiSyncActive()) {
      return () => {};
    }

    let closed = false;
    const handleLockedPv = (pv: PrescriptionVersion) => {
      if (closed || !Array.isArray(pv.items) || pv.items.length === 0) return;
      const rx = mapPrescriptionVersionToRx(pv);
      this.setRxContext(rx);
      cacheCarePlanOffline(sessionId, rx);
      handlers.onStatusChange?.(true);
      handlers.onRxLocked(rx);
    };

    const handleWsEvent = (evt: WsEvent) => {
      switch (evt.event) {
        case "rx.locked":
          handleLockedPv(evt.payload);
          break;
        case "session.state":
          handlers.onSnapshot?.(evt.payload);
          if (evt.payload.latestRx) {
            handleLockedPv(evt.payload.latestRx);
          }
          if (evt.payload.brief) {
            handlers.onIntakeBrief?.(evt.payload.brief);
          }
          if (evt.payload.status === "closed") {
            handlers.onSessionClosed?.("closed");
          }
          break;
        case "intake.state":
          handlers.onIntakeState?.(evt.payload);
          break;
        case "intake.brief":
          handlers.onIntakeBrief?.(evt.payload);
          break;
        case "intake.translation_ready":
          handlers.onTranslationReady?.(evt.payload);
          break;
        case "teachback.result":
          handlers.onTeachbackResult?.(evt.payload);
          break;
        case "session.closed":
          handlers.onSessionClosed?.(evt.payload.reason);
          break;
      }
    };

    const socket = new VaniSessionSocket(sessionId, "patient", {
      client: this.apiClient,
      token: this.patientToken || undefined,
      pollIntervalMs: SESSION_POLL_INTERVAL_MS,
      webSocketFactory: createPatientWebSocketFactory(),
      onEvent: (evt) => {
        if (closed) return;
        handlers.onStatusChange?.(true);
        handleWsEvent(evt);
      },
      onSnapshot: (snapshot) => {
        if (closed) return;
        handlers.onStatusChange?.(true);
        handlers.onSnapshot?.(snapshot);
        if (snapshot.brief) {
          handlers.onIntakeBrief?.(snapshot.brief);
        }
        if (snapshot.latestRx && snapshot.latestRx.items.length > 0) {
          handleLockedPv(snapshot.latestRx);
        } else if (snapshot.status === "locked") {
          void this.fetchLatestRx(sessionId).then((rx) => {
            if (!closed && rx && rx.items.length > 0) {
              handlers.onRxLocked(rx);
            }
          });
        } else if (snapshot.status === "closed") {
          handlers.onSessionClosed?.("closed");
        }
      },
      onStatusChange: (status) => {
        if (closed) return;
        if (status === "connected") {
          handlers.onStatusChange?.(true);
        } else if (status === "error") {
          handlers.onStatusChange?.(false);
        }
      },
      onError: () => {
        if (!closed) {
          handlers.onStatusChange?.(false);
        }
      },
    });

    socket.connect();

    return () => {
      closed = true;
      socket.disconnect();
    };
  }
}

const initialConfig = resolveBackendConfig();
export const speechService = new SpeechService(
  "browser",
  initialConfig.apiBaseUrl,
  initialConfig.backendEnabled
);
