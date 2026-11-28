import type {
  IntakeData,
  RxVersion,
  SpeechEngineMode,
  TeachbackResult,
} from "../types/vani.ts";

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

export class SpeechService {
  private mode: SpeechEngineMode = "browser";
  private simulateOutage = false;
  private workerBaseUrl = "";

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

  constructor(mode: SpeechEngineMode = "browser", workerBaseUrl = "") {
    this.mode = mode;
    this.workerBaseUrl = workerBaseUrl;
  }

  setMode(mode: SpeechEngineMode): void {
    this.mode = mode;
  }

  getMode(): SpeechEngineMode {
    return this.mode;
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
    opts?: { hash?: string; onEnd?: () => void; onStart?: () => void }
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
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = "mr-IN";
        utter.rate = 0.92;
        utter.pitch = 1;

        const voices = synth.getVoices();
        const mrVoice = voices.find((v) =>
          v.lang.toLowerCase().startsWith("mr")
        );
        if (mrVoice) {
          utter.voice = mrVoice;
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
      rec.lang = "mr-IN";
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

  // Worker API client adapters
  async postConsent(sessionId: string, consentVersion: string): Promise<void> {
    if (this.mode !== "worker") return;
    await fetch(`${this.workerBaseUrl}/api/consent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId,
        consentVersion,
        consentedAt: new Date().toISOString(),
      }),
    });
  }

  async sendWorkerStt(audioBlob: Blob): Promise<string> {
    const base64 = await blobToBase64(audioBlob);
    const res = await fetch(`${this.workerBaseUrl}/api/stt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lang: "mr-IN",
        audioBase64: base64,
      }),
    });
    if (!res.ok) throw new Error("STT failed");
    const data = (await res.json()) as { transcript?: string };
    return data.transcript?.trim() ?? "";
  }

  async postIntake(sessionId: string, intake: IntakeData): Promise<void> {
    if (this.mode !== "worker") return;
    await fetch(`${this.workerBaseUrl}/api/intake`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, intake }),
    });
  }

  async postTeachback(
    sessionId: string,
    result: TeachbackResult
  ): Promise<void> {
    if (this.mode !== "worker") return;
    await fetch(`${this.workerBaseUrl}/api/teachback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, result }),
    });
  }

  async deleteSession(sessionId: string): Promise<void> {
    if (this.mode !== "worker") return;
    await fetch(
      `${this.workerBaseUrl}/api/sessions/${encodeURIComponent(sessionId)}`,
      { method: "DELETE" }
    );
  }

  subscribeSessionUpdates(
    sessionId: string,
    onRxLocked: (rx: RxVersion) => void,
    onStatusChange?: (connected: boolean) => void
  ): () => void {
    if (this.mode !== "worker") {
      return () => {};
    }

    let closed = false;
    let pollTimer: number | null = null;
    let ws: WebSocket | null = null;

    const startPolling = () => {
      if (closed || pollTimer !== null) return;
      pollTimer = window.setInterval(async () => {
        try {
          const res = await fetch(
            `${this.workerBaseUrl}/api/sessions/${encodeURIComponent(sessionId)}`
          );
          if (!res.ok) return;
          const data = (await res.json()) as { rx?: RxVersion };
          if (data.rx) {
            onRxLocked(data.rx);
          }
        } catch {
          // keep polling silently every 5s
        }
      }, 5000);
    };

    try {
      const origin = this.workerBaseUrl || window.location.origin;
      const wsUrl = origin.replace(/^http/, "ws") + `/api/sessions/${encodeURIComponent(sessionId)}/ws`;
      ws = new WebSocket(wsUrl);

      ws.onopen = () => onStatusChange?.(true);
      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(String(event.data)) as {
            type?: string;
            rx?: RxVersion;
          };
          if (payload.type === "RX_LOCKED" && payload.rx) {
            onRxLocked(payload.rx);
          }
        } catch {
          // ignore malformed messages
        }
      };
      ws.onerror = () => {
        onStatusChange?.(false);
        startPolling();
      };
      ws.onclose = () => {
        onStatusChange?.(false);
        startPolling();
      };
    } catch {
      startPolling();
    }

    return () => {
      closed = true;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (ws) ws.close();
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

export const speechService = new SpeechService("browser");
