'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export type VoiceCommand = 'CONFIRM_AND_SEND' | 'STOP';

export type VoiceDictationError =
  | 'permission_denied'
  | 'unsupported'
  | 'no_speech'
  | 'network';

export interface UseVoiceDictationOptions {
  commandMode?: boolean;
  onCommand?: (cmd: VoiceCommand) => void;
  onFinalResult?: (text: string) => void;
}

export interface UseVoiceDictationReturn {
  isListening: boolean;
  transcript: string;
  interimTranscript: string;
  error: VoiceDictationError | null;
  isSupported: boolean;
  startListening: () => void;
  stopListening: () => void;
  resetTranscript: () => void;
}

interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
  readonly confidence: number;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string;
  readonly message?: string;
}

interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: ((event: Event) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: ((event: Event) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

interface WindowWithSpeechRecognition extends Window {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

const CONFIRM_COMMAND_REGEX =
  /\b(?:confirm\s+and\s+send|approve\s+and\s+send|send\s+prescription)\b/i;
const STOP_COMMAND_REGEX = /\b(?:stop\s+listening|stop\s+dictation)\b/i;

const COMMAND_STRIP_REGEX =
  /\b(?:confirm\s+and\s+send|approve\s+and\s+send|send\s+prescription|stop\s+listening|stop\s+dictation)\b/gi;

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as WindowWithSpeechRecognition;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function mapRecognitionError(errorCode: string): VoiceDictationError | null {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'permission_denied';
    case 'no-speech':
      return 'no_speech';
    case 'network':
      return 'network';
    case 'language-not-supported':
    case 'audio-capture':
      return 'unsupported';
    case 'aborted':
      return null;
    default:
      return 'unsupported';
  }
}

function extractVoiceCommand(rawText: string): {
  command: VoiceCommand | null;
  remainingText: string;
} {
  const normalized = rawText
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let command: VoiceCommand | null = null;
  if (CONFIRM_COMMAND_REGEX.test(normalized)) {
    command = 'CONFIRM_AND_SEND';
  } else if (STOP_COMMAND_REGEX.test(normalized)) {
    command = 'STOP';
  }

  if (!command) {
    return { command: null, remainingText: rawText.trim() };
  }

  const remainingText = rawText
    .replace(COMMAND_STRIP_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.;:!?-]+|[\s,.;:!?-]+$/g, '')
    .trim();

  return { command, remainingText };
}

function appendTranscript(existing: string, addition: string): string {
  const cleanAddition = addition.trim();
  if (!cleanAddition) {
    return existing;
  }
  if (!existing) {
    return cleanAddition;
  }
  return `${existing} ${cleanAddition}`;
}

/**
 * Wraps the browser Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`)
 * for continuous `en-IN` dictation with optional voice command detection.
 */
export function useVoiceDictation(
  options: UseVoiceDictationOptions = {}
): UseVoiceDictationReturn {
  const { commandMode = false, onCommand, onFinalResult } = options;

  const [isSupported, setIsSupported] = useState<boolean>(false);
  const [isListening, setIsListening] = useState<boolean>(false);
  const [transcript, setTranscript] = useState<string>('');
  const [interimTranscript, setInterimTranscript] = useState<string>('');
  const [error, setError] = useState<VoiceDictationError | null>(null);

  const commandModeRef = useRef<boolean>(commandMode);
  const onCommandRef = useRef<UseVoiceDictationOptions['onCommand']>(onCommand);
  const onFinalResultRef = useRef<UseVoiceDictationOptions['onFinalResult']>(onFinalResult);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const isListeningRef = useRef<boolean>(false);
  const manualStopRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const committedTranscriptRef = useRef<string>('');
  const lastFinalizedIndexRef = useRef<number>(-1);

  useEffect(() => {
    commandModeRef.current = commandMode;
  }, [commandMode]);

  useEffect(() => {
    onCommandRef.current = onCommand;
  }, [onCommand]);

  useEffect(() => {
    onFinalResultRef.current = onFinalResult;
  }, [onFinalResult]);

  useEffect(() => {
    mountedRef.current = true;
    setIsSupported(Boolean(getSpeechRecognitionConstructor()));

    return () => {
      mountedRef.current = false;
      manualStopRef.current = true;
      isListeningRef.current = false;

      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      if (recognition) {
        recognition.onstart = null;
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        try {
          recognition.abort();
        } catch {
          // Ignore abort errors during unmount cleanup
        }
      }
    };
  }, []);

  const stopListening = useCallback(() => {
    manualStopRef.current = true;
    isListeningRef.current = false;

    const recognition = recognitionRef.current;
    if (recognition) {
      try {
        recognition.stop();
      } catch {
        // Ignore stop errors if recognition already ended
      }
    }

    if (mountedRef.current) {
      setIsListening(false);
      setInterimTranscript('');
    }
  }, []);

  const resetTranscript = useCallback(() => {
    committedTranscriptRef.current = '';
    if (mountedRef.current) {
      setTranscript('');
      setInterimTranscript('');
      setError(null);
    }
  }, []);

  const startListening = useCallback(() => {
    const RecognitionCtor = getSpeechRecognitionConstructor();
    if (!RecognitionCtor) {
      if (mountedRef.current) {
        setIsSupported(false);
        setError('unsupported');
        setIsListening(false);
      }
      return;
    }

    if (isListeningRef.current && recognitionRef.current) {
      return;
    }

    if (recognitionRef.current) {
      const stale = recognitionRef.current;
      stale.onstart = null;
      stale.onresult = null;
      stale.onerror = null;
      stale.onend = null;
      try {
        stale.abort();
      } catch {
        // Ignore abort errors on stale instance
      }
      recognitionRef.current = null;
    }

    manualStopRef.current = false;
    lastFinalizedIndexRef.current = -1;

    if (mountedRef.current) {
      setIsSupported(true);
      setError(null);
      setInterimTranscript('');
    }

    const recognition = new RecognitionCtor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-IN';
    recognitionRef.current = recognition;

    recognition.onstart = () => {
      if (!mountedRef.current || recognitionRef.current !== recognition) {
        return;
      }
      isListeningRef.current = true;
      setIsListening(true);
    };

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      if (!mountedRef.current || recognitionRef.current !== recognition) {
        return;
      }

      let interimChunk = '';
      let detectedCommand: VoiceCommand | null = null;
      const startIndex = Math.max(0, event.resultIndex);

      for (let i = startIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const piece = result[0]?.transcript ?? '';

        if (result.isFinal) {
          if (i <= lastFinalizedIndexRef.current) {
            continue;
          }
          lastFinalizedIndexRef.current = i;

          if (commandModeRef.current) {
            const { command, remainingText } = extractVoiceCommand(piece);
            if (remainingText) {
              committedTranscriptRef.current = appendTranscript(
                committedTranscriptRef.current,
                remainingText
              );
              setTranscript(committedTranscriptRef.current);
              onFinalResultRef.current?.(remainingText);
            }
            if (command) {
              detectedCommand = command;
            }
          } else {
            const cleanFinal = piece.trim();
            if (cleanFinal) {
              committedTranscriptRef.current = appendTranscript(
                committedTranscriptRef.current,
                cleanFinal
              );
              setTranscript(committedTranscriptRef.current);
              onFinalResultRef.current?.(cleanFinal);
            }
          }
        } else {
          interimChunk += piece;
        }
      }

      setInterimTranscript(interimChunk.trim());

      if (detectedCommand) {
        if (detectedCommand === 'STOP') {
          stopListening();
        }
        onCommandRef.current?.(detectedCommand);
      }
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (!mountedRef.current || recognitionRef.current !== recognition) {
        return;
      }

      if (manualStopRef.current && event.error === 'aborted') {
        return;
      }

      const mappedError = mapRecognitionError(event.error);
      if (mappedError) {
        setError(mappedError);
      }

      if (
        mappedError === 'permission_denied' ||
        mappedError === 'unsupported' ||
        mappedError === 'network'
      ) {
        isListeningRef.current = false;
        setIsListening(false);
        setInterimTranscript('');
      }
    };

    recognition.onend = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
      isListeningRef.current = false;
      if (mountedRef.current) {
        setIsListening(false);
        setInterimTranscript('');
      }
    };

    try {
      recognition.start();
    } catch (err) {
      recognitionRef.current = null;
      isListeningRef.current = false;
      if (mountedRef.current) {
        setIsListening(false);
        if (err instanceof DOMException && err.name === 'NotAllowedError') {
          setError('permission_denied');
        } else {
          setError('unsupported');
        }
      }
    }
  }, [stopListening]);

  return {
    isListening,
    transcript,
    interimTranscript,
    error,
    isSupported,
    startListening,
    stopListening,
    resetTranscript,
  };
}
