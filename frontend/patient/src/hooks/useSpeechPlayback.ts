// purpose: React hook combining kind-based TTS <audio> playback/preloading with browser speechSynthesis fallback.
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Language } from "../lib/i18n.ts";
import {
  TtsAudioManager,
  type TtsAudioSnapshot,
  type TtsAudioState,
  type TtsPlaybackTarget,
} from "../lib/ttsClient.ts";

export interface UseSpeechPlaybackOptions {
  getApiBaseUrl?: () => string;
  getPatientToken?: () => string | undefined;
}

export interface UseSpeechPlaybackResult {
  activeId: string | null;
  activeAudioKey: string | null;
  audioStates: Record<string, TtsAudioState>;
  isSpeaking: boolean;
  isSupported: boolean;
  getAudioState: (key: string) => TtsAudioState;
  speak: (id: string, text: string, lang: Language) => void;
  toggle: (id: string, text: string, lang: Language) => void;
  playTts: (target: TtsPlaybackTarget) => Promise<boolean>;
  replayTts: (target: TtsPlaybackTarget) => Promise<boolean>;
  preloadTts: (target: TtsPlaybackTarget) => Promise<string | null>;
  clearTtsCache: () => void;
  resetTtsStates: () => void;
  stop: () => void;
}

const LANG_LOCALE: Record<Language, string> = {
  mr: "mr-IN",
  hi: "hi-IN",
  en: "en-IN",
};

function getSpeechSynthesis(): SpeechSynthesis | null {
  if (typeof window === "undefined") return null;
  if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
    return null;
  }
  return window.speechSynthesis;
}

function selectBestVoice(
  voices: SpeechSynthesisVoice[],
  lang: Language
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;

  const targetLocale = LANG_LOCALE[lang].toLowerCase();
  const baseLang = lang.toLowerCase();

  const exact = voices.find((v) => v.lang.toLowerCase() === targetLocale);
  if (exact) return exact;

  const prefix = voices.find(
    (v) =>
      v.lang.toLowerCase().startsWith(`${baseLang}-`) ||
      v.lang.toLowerCase() === baseLang
  );
  if (prefix) return prefix;

  if (lang === "mr") {
    const hiExact = voices.find((v) => v.lang.toLowerCase() === "hi-in");
    if (hiExact) return hiExact;
    const hiPrefix = voices.find((v) => v.lang.toLowerCase().startsWith("hi"));
    if (hiPrefix) return hiPrefix;
  }

  return voices.find((v) => v.default) || voices[0] || null;
}

/**
 * Wraps `window.speechSynthesis` fallback and real kind-based `<audio>` TTS playback.
 */
export function useSpeechPlayback(
  options: UseSpeechPlaybackOptions = {}
): UseSpeechPlaybackResult {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isSupported, setIsSupported] = useState(false);
  const [ttsSnapshot, setTtsSnapshot] = useState<TtsAudioSnapshot>({
    activeKey: null,
    states: {},
  });

  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const utteranceSeqRef = useRef(0);
  const activeIdRef = useRef<string | null>(null);
  const isSpeakingRef = useRef(false);
  const getApiBaseUrlRef = useRef(options.getApiBaseUrl);
  const getPatientTokenRef = useRef(options.getPatientToken);

  getApiBaseUrlRef.current = options.getApiBaseUrl;
  getPatientTokenRef.current = options.getPatientToken;

  const managerRef = useRef<TtsAudioManager | null>(null);
  if (!managerRef.current) {
    managerRef.current = new TtsAudioManager({
      getApiBaseUrl: () => getApiBaseUrlRef.current?.() ?? "",
      getPatientToken: () => getPatientTokenRef.current?.(),
      onStateChange: (snapshot) => {
        setTtsSnapshot(snapshot);
      },
    });
  }

  useEffect(() => {
    const synth = getSpeechSynthesis();
    if (!synth) {
      setIsSupported(false);
    } else {
      setIsSupported(true);

      const loadVoices = () => {
        voicesRef.current = synth.getVoices();
      };

      loadVoices();
      synth.addEventListener?.("voiceschanged", loadVoices);

      return () => {
        utteranceSeqRef.current += 1;
        synth.removeEventListener?.("voiceschanged", loadVoices);
        synth.cancel();
        managerRef.current?.stop();
      };
    }

    return () => {
      managerRef.current?.stop();
    };
  }, []);

  const stopSynthOnly = useCallback(() => {
    utteranceSeqRef.current += 1;
    activeIdRef.current = null;
    isSpeakingRef.current = false;
    setActiveId(null);
    setIsSpeaking(false);

    const synth = getSpeechSynthesis();
    if (synth) {
      synth.cancel();
    }
  }, []);

  const stop = useCallback(() => {
    stopSynthOnly();
    managerRef.current?.stop();
  }, [stopSynthOnly]);

  const speak = useCallback(
    (id: string, text: string, lang: Language) => {
      managerRef.current?.stop();
      const synth = getSpeechSynthesis();
      const trimmed = text.trim();
      if (!synth || !trimmed) {
        stopSynthOnly();
        return;
      }

      const seq = ++utteranceSeqRef.current;
      synth.cancel();

      const availableVoices =
        voicesRef.current.length > 0 ? voicesRef.current : synth.getVoices();
      if (availableVoices.length > 0) {
        voicesRef.current = availableVoices;
      }

      const utterance = new SpeechSynthesisUtterance(trimmed);
      utterance.lang = LANG_LOCALE[lang];
      utterance.rate = 0.92;
      utterance.pitch = 1.0;

      const bestVoice = selectBestVoice(availableVoices, lang);
      if (bestVoice) {
        utterance.voice = bestVoice;
      }

      utterance.onstart = () => {
        if (utteranceSeqRef.current !== seq) return;
        activeIdRef.current = id;
        isSpeakingRef.current = true;
        setActiveId(id);
        setIsSpeaking(true);
      };

      utterance.onend = () => {
        if (utteranceSeqRef.current !== seq) return;
        activeIdRef.current = null;
        isSpeakingRef.current = false;
        setActiveId(null);
        setIsSpeaking(false);
      };

      utterance.onerror = () => {
        if (utteranceSeqRef.current !== seq) return;
        activeIdRef.current = null;
        isSpeakingRef.current = false;
        setActiveId(null);
        setIsSpeaking(false);
      };

      activeIdRef.current = id;
      isSpeakingRef.current = true;
      setActiveId(id);
      setIsSpeaking(true);

      synth.speak(utterance);
    },
    [stopSynthOnly]
  );

  const toggle = useCallback(
    (id: string, text: string, lang: Language) => {
      if (isSpeakingRef.current && activeIdRef.current === id) {
        stop();
      } else {
        speak(id, text, lang);
      }
    },
    [speak, stop]
  );

  const playTts = useCallback(
    async (target: TtsPlaybackTarget): Promise<boolean> => {
      stopSynthOnly();
      if (!managerRef.current) return false;
      return managerRef.current.play(target);
    },
    [stopSynthOnly]
  );

  const replayTts = useCallback(
    async (target: TtsPlaybackTarget): Promise<boolean> => {
      stopSynthOnly();
      if (!managerRef.current) return false;
      return managerRef.current.replay(target);
    },
    [stopSynthOnly]
  );

  const preloadTts = useCallback(
    async (target: TtsPlaybackTarget): Promise<string | null> => {
      if (!managerRef.current) return null;
      return managerRef.current.preload(target);
    },
    []
  );

  const clearTtsCache = useCallback(() => {
    managerRef.current?.clearCache();
  }, []);

  const resetTtsStates = useCallback(() => {
    managerRef.current?.resetStates();
  }, []);

  const getAudioState = useCallback(
    (key: string): TtsAudioState => {
      return ttsSnapshot.states[key] ?? "idle";
    },
    [ttsSnapshot.states]
  );

  const activeTtsIsPlaying =
    ttsSnapshot.activeKey !== null &&
    ttsSnapshot.states[ttsSnapshot.activeKey] === "playing";

  const combinedIsSpeaking = isSpeaking || activeTtsIsPlaying;
  const combinedActiveId =
    activeId ?? (activeTtsIsPlaying ? ttsSnapshot.activeKey : null);

  return {
    activeId: combinedActiveId,
    activeAudioKey: ttsSnapshot.activeKey,
    audioStates: ttsSnapshot.states,
    isSpeaking: combinedIsSpeaking,
    isSupported,
    getAudioState,
    speak,
    toggle,
    playTts,
    replayTts,
    preloadTts,
    clearTtsCache,
    resetTtsStates,
    stop,
  };
}
