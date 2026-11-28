"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Language } from "../lib/i18n.ts";

export interface UseSpeechPlaybackResult {
  activeId: string | null;
  isSpeaking: boolean;
  isSupported: boolean;
  speak: (id: string, text: string, lang: Language) => void;
  toggle: (id: string, text: string, lang: Language) => void;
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

  // 1. Exact locale match (e.g., mr-IN, hi-IN, en-IN)
  const exact = voices.find((v) => v.lang.toLowerCase() === targetLocale);
  if (exact) return exact;

  // 2. Prefix match on language code (e.g., mr, hi, en-GB/en-US)
  const prefix = voices.find((v) =>
    v.lang.toLowerCase().startsWith(`${baseLang}-`) || v.lang.toLowerCase() === baseLang
  );
  if (prefix) return prefix;

  // 3. For Marathi, fall back to Hindi Devanagari voice before generic default
  if (lang === "mr") {
    const hiExact = voices.find((v) => v.lang.toLowerCase() === "hi-in");
    if (hiExact) return hiExact;
    const hiPrefix = voices.find((v) => v.lang.toLowerCase().startsWith("hi"));
    if (hiPrefix) return hiPrefix;
  }

  // 4. Safe fallback to default voice or first available voice
  return voices.find((v) => v.default) || voices[0] || null;
}

/**
 * Wraps `window.speechSynthesis` to read medicine instructions and teach-back
 * questions aloud in Marathi (`mr-IN`), Hindi (`hi-IN`), or English (`en-IN`).
 */
export function useSpeechPlayback(): UseSpeechPlaybackResult {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isSupported, setIsSupported] = useState(false);

  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const utteranceSeqRef = useRef(0);
  const activeIdRef = useRef<string | null>(null);
  const isSpeakingRef = useRef(false);

  useEffect(() => {
    const synth = getSpeechSynthesis();
    if (!synth) {
      setIsSupported(false);
      return;
    }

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
    };
  }, []);

  const stop = useCallback(() => {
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

  const speak = useCallback((id: string, text: string, lang: Language) => {
    const synth = getSpeechSynthesis();
    const trimmed = text.trim();
    if (!synth || !trimmed) {
      stop();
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
  }, [stop]);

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

  return {
    activeId,
    isSpeaking,
    isSupported,
    speak,
    toggle,
    stop,
  };
}
