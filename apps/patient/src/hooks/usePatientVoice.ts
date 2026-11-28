"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Language } from "../lib/i18n.ts";

export type VoiceError =
  | "permission_denied"
  | "unsupported"
  | "no_speech"
  | "network"
  | null;

export interface UsePatientVoiceResult {
  isListening: boolean;
  isSupported: boolean;
  transcript: string;
  interimTranscript: string;
  levels: number[];
  audioLevel: number;
  error: VoiceError;
  elapsedSec: number;
  startListening: () => Promise<void>;
  stopListening: () => void;
  cancelListening: () => void;
  resetTranscript: () => void;
}

interface SpeechRecognitionAlt {
  transcript: string;
}

interface SpeechRecognitionRes {
  isFinal: boolean;
  0: SpeechRecognitionAlt;
}

interface SpeechRecognitionEvt {
  results: ArrayLike<SpeechRecognitionRes>;
}

interface SpeechRecognitionErrEvt {
  error: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEvt) => void) | null;
  onerror: ((event: SpeechRecognitionErrEvt) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

const LANG_LOCALE: Record<Language, string> = {
  mr: "mr-IN",
  hi: "hi-IN",
  en: "en-IN",
};

const BAR_COUNT = 8;
const ZERO_LEVELS: number[] = Array.from({ length: BAR_COUNT }, () => 0);

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext || win.webkitAudioContext || null;
}

/**
 * Combines Web Speech API SpeechRecognition (dynamically switching between
 * mr-IN, hi-IN, and en-IN) with a Web Audio AnalyserNode (fftSize = 64) for
 * live normalized waveform levels.
 */
export function usePatientVoice(lang: Language = "mr"): UsePatientVoiceResult {
  const [isListening, setIsListening] = useState(false);
  const [isSupported, setIsSupported] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");
  const [levels, setLevels] = useState<number[]>(ZERO_LEVELS);
  const [audioLevel, setAudioLevel] = useState(0);
  const [error, setError] = useState<VoiceError>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  const langRef = useRef<Language>(lang);
  const sessionIdRef = useRef(0);
  const isCancelledRef = useRef(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setIsSupported(getSpeechRecognitionCtor() !== null);
  }, []);

  useEffect(() => {
    langRef.current = lang;
    if (recognitionRef.current) {
      recognitionRef.current.lang = LANG_LOCALE[lang];
    }
  }, [lang]);

  const stopAudioMeter = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      analyserRef.current = null;
      if (ctx.state !== "closed") {
        void ctx.close().catch(() => undefined);
      }
    }
    setLevels(ZERO_LEVELS);
    setAudioLevel(0);
  }, []);

  const cleanupAll = useCallback(() => {
    sessionIdRef.current += 1;
    stopAudioMeter();
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onstart = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // Ignore already-stopped recognition errors
      }
    }
    setIsListening(false);
  }, [stopAudioMeter]);

  useEffect(() => {
    return () => {
      cleanupAll();
    };
  }, [cleanupAll]);

  const startWaveformLoop = useCallback((analyser: AnalyserNode) => {
    const buffer = new Uint8Array(analyser.frequencyBinCount);
    const binStep = Math.max(1, Math.floor(Math.min(24, buffer.length) / BAR_COUNT));

    const tick = () => {
      if (!analyserRef.current) return;
      analyserRef.current.getByteFrequencyData(buffer);

      const nextLevels: number[] = [];
      let total = 0;

      for (let i = 0; i < BAR_COUNT; i += 1) {
        const startBin = Math.min(buffer.length - 1, 1 + i * binStep);
        let sum = 0;
        let count = 0;
        for (let b = 0; b < binStep && startBin + b < buffer.length; b += 1) {
          sum += buffer[startBin + b];
          count += 1;
        }
        const normalized = count > 0 ? Math.min(1, sum / count / 255) : 0;
        const rounded = Math.round(normalized * 1000) / 1000;
        nextLevels.push(rounded);
        total += rounded;
      }

      setLevels(nextLevels);
      setAudioLevel(Math.round((total / BAR_COUNT) * 1000) / 1000);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, []);

  const startListening = useCallback(async () => {
    const RecognitionCtor = getSpeechRecognitionCtor();
    if (!RecognitionCtor) {
      setIsSupported(false);
      setError("unsupported");
      return;
    }

    // Stop any previous active session before starting a fresh one.
    cleanupAll();

    const currentSession = ++sessionIdRef.current;
    isCancelledRef.current = false;
    setError(null);
    setInterimTranscript("");
    setElapsedSec(0);

    // Acquire microphone stream for live AnalyserNode waveform levels if available.
    const AudioCtxCtor = getAudioContextCtor();
    if (
      typeof navigator !== "undefined" &&
      navigator.mediaDevices?.getUserMedia &&
      AudioCtxCtor
    ) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (sessionIdRef.current !== currentSession) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;

        const audioCtx = new AudioCtxCtor();
        if (audioCtx.state === "suspended") {
          await audioCtx.resume().catch(() => undefined);
        }
        if (sessionIdRef.current !== currentSession) {
          stream.getTracks().forEach((track) => track.stop());
          void audioCtx.close().catch(() => undefined);
          return;
        }

        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.75;
        source.connect(analyser);

        audioCtxRef.current = audioCtx;
        analyserRef.current = analyser;
        startWaveformLoop(analyser);
      } catch (err) {
        const errName = err instanceof Error ? err.name : "";
        if (
          errName === "NotAllowedError" ||
          errName === "PermissionDeniedError" ||
          errName === "SecurityError"
        ) {
          setError("permission_denied");
          stopAudioMeter();
          return;
        }
        // For non-permission mic issues, continue with SpeechRecognition without waveform.
      }
    }

    if (sessionIdRef.current !== currentSession) return;

    const recognition = new RecognitionCtor();
    recognition.lang = LANG_LOCALE[langRef.current];
    recognition.interimResults = true;
    recognition.continuous = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      if (sessionIdRef.current !== currentSession) return;
      setIsListening(true);
    };

    recognition.onresult = (event: SpeechRecognitionEvt) => {
      if (isCancelledRef.current) return;
      let finalChunk = "";
      let interimChunk = "";
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        const text = res[0]?.transcript ?? "";
        if (res.isFinal) {
          finalChunk += `${text} `;
        } else {
          interimChunk += text;
        }
      }
      const cleanedFinal = finalChunk.trim();
      if (cleanedFinal) {
        setTranscript(cleanedFinal);
      }
      setInterimTranscript(interimChunk.trim());
    };

    recognition.onerror = (event: SpeechRecognitionErrEvt) => {
      if (sessionIdRef.current !== currentSession) return;
      if (event.error === "aborted") return;

      if (
        event.error === "not-allowed" ||
        event.error === "service-not-allowed"
      ) {
        setError("permission_denied");
      } else if (event.error === "no-speech") {
        setError("no_speech");
      } else if (event.error === "network") {
        setError("network");
      } else {
        setError("unsupported");
      }

      stopAudioMeter();
      setIsListening(false);
    };

    recognition.onend = () => {
      if (sessionIdRef.current !== currentSession) return;
      recognitionRef.current = null;
      stopAudioMeter();
      setIsListening(false);
      setInterimTranscript("");
    };

    recognitionRef.current = recognition;
    timerRef.current = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);

    try {
      setIsListening(true);
      recognition.start();
    } catch {
      stopAudioMeter();
      recognitionRef.current = null;
      setIsListening(false);
      setError("unsupported");
    }
  }, [cleanupAll, startWaveformLoop, stopAudioMeter]);

  const stopListening = useCallback(() => {
    stopAudioMeter();
    setIsListening(false);
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        recognitionRef.current = null;
      }
    }
  }, [stopAudioMeter]);

  const cancelListening = useCallback(() => {
    isCancelledRef.current = true;
    cleanupAll();
    setTranscript("");
    setInterimTranscript("");
    setElapsedSec(0);
    setError(null);
  }, [cleanupAll]);

  const resetTranscript = useCallback(() => {
    setTranscript("");
    setInterimTranscript("");
    setError(null);
  }, []);

  return {
    isListening,
    isSupported,
    transcript,
    interimTranscript,
    levels,
    audioLevel,
    error,
    elapsedSec,
    startListening,
    stopListening,
    cancelListening,
    resetTranscript,
  };
}
