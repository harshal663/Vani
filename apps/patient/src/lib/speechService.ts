import type {
  IntakeData,
  RxVersion,
  SpeechEngineMode,
  TeachbackResult,
} from "../types/vani.ts";
import type { Language } from "./i18n.ts";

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

const LANG_TO_BCP47: Record<Language, string> = {
  mr: "mr-IN",
  hi: "hi-IN",
  en: "en-IN",
};

export interface SpeechCallbacks {
  onStart?: () => void;
  onInterim?: (text: string) => void;
  onLevel?: (level: number) => void;
  onResult: (finalText: string) => void;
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
const SILENCE_AUTO_STOP_MS = 2_500;
const INITIAL_NO_SPEECH_MS = 8_000;
const DEFAULT_DOCTOR_SYNC_URL =
  (typeof process !== "undefined" && process.env?.NEXT_PUBLIC_DOCTOR_API_URL) ||
  "http://localhost:3000";
const SESSION_POLL_INTERVAL_MS = 2_500;

export function detectLiveSyncFromUrl(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("sync") === "1";
}

export class SpeechService {
  private mode: SpeechEngineMode = "browser";
  private language: Language = "mr";
  private simulateOutage = false;
  private workerBaseUrl = "";
  private liveSync = false;

  private recognition: SpeechRecognitionLike | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private audioChunks: Blob[] = [];
  private maxCapTimer: number | null = null;
  private silenceTimer: number | null = null;
  private mockLevelTimer: number | null = null;
  private isListening = false;
  private isCancelled = false;
  private activeTranscript = "";
  private activeCallbacks: SpeechCallbacks | null = null;
  private currentAudio: HTMLAudioElement | null = null;

  constructor(
    mode: SpeechEngineMode = "browser",
    workerBaseUrl = "",
    liveSync = false
  ) {
    this.mode = mode;
    this.liveSync = liveSync;
    this.workerBaseUrl =
      workerBaseUrl || (liveSync || mode === "worker" ? DEFAULT_DOCTOR_SYNC_URL : "");
  }

  setMode(mode: SpeechEngineMode): void {
    this.mode = mode;
    if (mode === "worker" && !this.workerBaseUrl) {
      this.workerBaseUrl = DEFAULT_DOCTOR_SYNC_URL;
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
      this.workerBaseUrl = DEFAULT_DOCTOR_SYNC_URL;
    }
  }

  isLiveSyncEnabled(): boolean {
    return this.liveSync;
  }

  private getApiBaseUrl(): string {
    return this.workerBaseUrl || DEFAULT_DOCTOR_SYNC_URL;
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

    // Worker mode: pre-synthesized cached Marathi audio via GET /api/tts?h=<hash>
    if (this.mode === "worker" && opts?.hash) {
      try {
        const res = await fetch(
          `${this.workerBaseUrl}/api/tts?h=${encodeURIComponent(opts.hash)}`
        );
        if (res.ok) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          this.currentAudio = audio;
          opts?.onStart?.();
          await new Promise<void>((resolve) => {
            audio.onended = () => {
              URL.revokeObjectURL(url);
              resolve();
            };
            audio.onerror = () => {
              URL.revokeObjectURL(url);
              resolve();
            };
            audio.play().catch(() => {
              URL.revokeObjectURL(url);
              resolve();
            });
          });
          this.currentAudio = null;
          opts?.onEnd?.();
          return true;
        }
      } catch {
        // Fall through to browser speechSynthesis
      }
    }

    if (
      typeof window === "undefined" ||
      !("speechSynthesis" in window)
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
          voices.find((v) => v.lang.toLowerCase().startsWith(activeLang));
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

        // Safety fallback timer in case Android Chrome blocks autoplay silently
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
    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio = null;
    }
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
        // Initial silence guard if patient does not speak at all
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

    if (this.mode === "worker" && this.mediaRecorder) {
      try {
        this.mediaRecorder.stop();
      } catch {
        this.isListening = false;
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

    if (this.mode === "worker" && this.mediaRecorder) {
      try {
        this.mediaRecorder.stop();
      } catch {
        // ignore
      }
      this.purgeAudioChunks();
      this.activeCallbacks?.onCancel?.();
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

        const blob = new Blob(this.audioChunks, { type: "audio/webm" });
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

  // Worker & Live Doctor Sync API client adapters
  async postConsent(sessionId: string, consentVersion: string): Promise<void> {
    if (!this.isApiSyncActive()) return;
    try {
      await fetch(`${this.getApiBaseUrl()}/api/consent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          consentVersion,
          consentedAt: new Date().toISOString(),
        }),
      });
    } catch {
      // Ignore network errors in offline/standalone mode
    }
  }

  async sendWorkerStt(audioBlob: Blob): Promise<string> {
    const base64 = await blobToBase64(audioBlob);
    const res = await fetch(`${this.getApiBaseUrl()}/api/stt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lang: LANG_TO_BCP47[this.language],
        audioBase64: base64,
      }),
    });
    if (!res.ok) throw new Error("STT failed");
    const data = (await res.json()) as { transcript?: string };
    return data.transcript?.trim() ?? "";
  }

  async fetchSessionSnapshot(
    sessionId: string
  ): Promise<{ ok: boolean; rx?: RxVersion }> {
    try {
      const res = await fetch(
        `${this.getApiBaseUrl()}/api/sessions/${encodeURIComponent(sessionId)}`
      );
      if (!res.ok) {
        return { ok: false };
      }
      const data = (await res.json()) as { rx?: RxVersion };
      return { ok: true, rx: data.rx };
    } catch {
      return { ok: false };
    }
  }

  async postIntake(sessionId: string, intake: IntakeData): Promise<void> {
    if (!this.isApiSyncActive()) return;
    try {
      await fetch(`${this.getApiBaseUrl()}/api/intake`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, intake }),
      });
    } catch {
      // Ignore network errors in offline/standalone mode
    }
  }

  async postTeachback(
    sessionId: string,
    payload: TeachbackResult | PostTeachbackPayload
  ): Promise<void> {
    if (!this.isApiSyncActive()) return;
    const body =
      "rxId" in payload
        ? { sessionId, result: payload, language: this.language }
        : {
            sessionId,
            language: payload.language ?? this.language,
            ...payload,
          };
    try {
      await fetch(`${this.getApiBaseUrl()}/api/teachback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      // Ignore network errors in offline/standalone mode
    }
  }

  async deleteSession(sessionId: string): Promise<void> {
    if (!this.isApiSyncActive()) return;
    try {
      await fetch(
        `${this.getApiBaseUrl()}/api/sessions/${encodeURIComponent(sessionId)}`,
        { method: "DELETE" }
      );
    } catch {
      // Ignore network errors in offline/standalone mode
    }
  }

  subscribeSessionUpdates(
    sessionId: string,
    onRxLocked: (rx: RxVersion) => void,
    onStatusChange?: (connected: boolean) => void
  ): () => void {
    if (!this.isApiSyncActive()) {
      return () => {};
    }

    let closed = false;
    const baseUrl = this.getApiBaseUrl();

    const pollSession = async () => {
      if (closed) return;
      try {
        const res = await fetch(
          `${baseUrl}/api/sessions/${encodeURIComponent(sessionId)}`
        );
        if (!res.ok) return;
        onStatusChange?.(true);
        const data = (await res.json()) as { rx?: RxVersion };
        if (
          !closed &&
          data.rx &&
          Array.isArray(data.rx.items) &&
          data.rx.items.length > 0
        ) {
          onRxLocked(data.rx);
        }
      } catch {
        // Silently ignore connection errors when offline
        onStatusChange?.(false);
      }
    };

    void pollSession();
    const pollTimer = window.setInterval(() => {
      void pollSession();
    }, SESSION_POLL_INTERVAL_MS);

    return () => {
      closed = true;
      window.clearInterval(pollTimer);
    };
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || "");
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

const initialLiveSync = detectLiveSyncFromUrl();
export const speechService = new SpeechService(
  "browser",
  initialLiveSync ? DEFAULT_DOCTOR_SYNC_URL : "",
  initialLiveSync
);
