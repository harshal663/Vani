'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export type AudioWaveformError = 'permission_denied' | 'unsupported' | 'device_error';

export interface UseAudioWaveformReturn {
  levels: number[];
  isActive: boolean;
  error: AudioWaveformError | null;
  start: () => Promise<boolean>;
  stop: () => void;
}

const MIN_BARS = 16;
const MAX_BARS = 24;
const DEFAULT_BARS = 18;
const MIN_LEVEL = 0.1;
const MAX_LEVEL = 1.0;
const FFT_SIZE = 64;
const SMOOTHING_ALPHA = 0.35;

interface WindowWithWebkitAudioContext extends Window {
  webkitAudioContext?: typeof AudioContext;
}

function clampBarCount(count: number): number {
  if (!Number.isFinite(count)) {
    return DEFAULT_BARS;
  }
  return Math.min(MAX_BARS, Math.max(MIN_BARS, Math.round(count)));
}

function clampLevel(value: number): number {
  return Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, value));
}

function createIdleLevels(count: number): number[] {
  return Array.from({ length: count }, () => MIN_LEVEL);
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as WindowWithWebkitAudioContext;
  return window.AudioContext ?? win.webkitAudioContext ?? null;
}

function classifyAudioError(err: unknown): AudioWaveformError {
  if (err instanceof DOMException || err instanceof Error) {
    const name = err.name;
    if (
      name === 'NotAllowedError' ||
      name === 'PermissionDeniedError' ||
      name === 'SecurityError'
    ) {
      return 'permission_denied';
    }
  }
  return 'device_error';
}

/**
 * Captures live microphone audio via Web Audio API (`AnalyserNode` with `fftSize = 64`)
 * and outputs normalized frequency bar levels clamped between `0.1` and `1.0`.
 */
export function useAudioWaveform(barCount: number = DEFAULT_BARS): UseAudioWaveformReturn {
  const normalizedBarCount = clampBarCount(barCount);

  const [levels, setLevels] = useState<number[]>(() => createIdleLevels(normalizedBarCount));
  const [isActive, setIsActive] = useState<boolean>(false);
  const [error, setError] = useState<AudioWaveformError | null>(null);

  const barCountRef = useRef<number>(normalizedBarCount);
  const smoothedLevelsRef = useRef<number[]>(createIdleLevels(normalizedBarCount));
  const rafIdRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const analyserNodeRef = useRef<AnalyserNode | null>(null);
  const mountedRef = useRef<boolean>(true);
  const sessionIdRef = useRef<number>(0);

  useEffect(() => {
    barCountRef.current = normalizedBarCount;
    const prev = smoothedLevelsRef.current;
    if (prev.length !== normalizedBarCount) {
      const resized = createIdleLevels(normalizedBarCount);
      for (let i = 0; i < Math.min(prev.length, normalizedBarCount); i += 1) {
        resized[i] = prev[i];
      }
      smoothedLevelsRef.current = resized;
      setLevels(resized);
    }
  }, [normalizedBarCount]);

  const cleanupResources = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }

    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // Ignore disconnect errors during teardown
      }
      sourceNodeRef.current = null;
    }

    if (analyserNodeRef.current) {
      try {
        analyserNodeRef.current.disconnect();
      } catch {
        // Ignore disconnect errors during teardown
      }
      analyserNodeRef.current = null;
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors during teardown
        }
      });
      streamRef.current = null;
    }

    if (audioContextRef.current) {
      const ctx = audioContextRef.current;
      audioContextRef.current = null;
      if (ctx.state !== 'closed') {
        void ctx.close().catch(() => {
          // Ignore close errors during teardown
        });
      }
    }
  }, []);

  const stop = useCallback(() => {
    sessionIdRef.current += 1;
    cleanupResources();
    const idle = createIdleLevels(barCountRef.current);
    smoothedLevelsRef.current = idle;
    if (mountedRef.current) {
      setIsActive(false);
      setLevels(idle);
    }
  }, [cleanupResources]);

  const start = useCallback(async (): Promise<boolean> => {
    const AudioContextCtor = getAudioContextConstructor();
    const hasMediaDevices =
      typeof navigator !== 'undefined' &&
      typeof navigator.mediaDevices !== 'undefined' &&
      typeof navigator.mediaDevices.getUserMedia === 'function';

    if (!hasMediaDevices || !AudioContextCtor) {
      if (mountedRef.current) {
        setError('unsupported');
        setIsActive(false);
      }
      return false;
    }

    sessionIdRef.current += 1;
    const currentSessionId = sessionIdRef.current;
    cleanupResources();

    if (mountedRef.current) {
      setError(null);
    }

    let acquiredStream: MediaStream | null = null;
    let createdContext: AudioContext | null = null;

    try {
      acquiredStream = await navigator.mediaDevices.getUserMedia({ audio: true });

      if (!mountedRef.current || sessionIdRef.current !== currentSessionId) {
        acquiredStream.getTracks().forEach((track) => track.stop());
        return false;
      }

      createdContext = new AudioContextCtor();
      if (createdContext.state === 'suspended') {
        await createdContext.resume();
      }

      if (!mountedRef.current || sessionIdRef.current !== currentSessionId) {
        acquiredStream.getTracks().forEach((track) => track.stop());
        if (createdContext.state !== 'closed') {
          void createdContext.close().catch(() => {});
        }
        return false;
      }

      const analyser = createdContext.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0.75;

      const source = createdContext.createMediaStreamSource(acquiredStream);
      source.connect(analyser);

      streamRef.current = acquiredStream;
      audioContextRef.current = createdContext;
      sourceNodeRef.current = source;
      analyserNodeRef.current = analyser;

      const frequencyData = new Uint8Array(analyser.frequencyBinCount);

      const renderFrame = () => {
        if (
          !mountedRef.current ||
          sessionIdRef.current !== currentSessionId ||
          !analyserNodeRef.current
        ) {
          return;
        }

        analyserNodeRef.current.getByteFrequencyData(frequencyData);

        const targetBars = barCountRef.current;
        // Focus on the lower-to-mid bins where speech energy resides
        const usableBins = Math.min(frequencyData.length, Math.max(targetBars, 24));
        const previousSmoothed = smoothedLevelsRef.current;
        const nextLevels = new Array<number>(targetBars);

        for (let i = 0; i < targetBars; i += 1) {
          const startBin = Math.floor((i * usableBins) / targetBars);
          const endBin = Math.max(
            startBin + 1,
            Math.floor(((i + 1) * usableBins) / targetBars)
          );

          let sum = 0;
          let count = 0;
          for (let bin = startBin; bin < endBin && bin < frequencyData.length; bin += 1) {
            sum += frequencyData[bin];
            count += 1;
          }

          const normalized = count > 0 ? sum / (count * 255) : 0;
          const curved = Math.pow(normalized, 0.8);
          const targetLevel = clampLevel(MIN_LEVEL + curved * (MAX_LEVEL - MIN_LEVEL));
          const prevLevel = previousSmoothed[i] ?? MIN_LEVEL;
          nextLevels[i] = clampLevel(prevLevel + (targetLevel - prevLevel) * SMOOTHING_ALPHA);
        }

        smoothedLevelsRef.current = nextLevels;
        setLevels(nextLevels);

        rafIdRef.current = requestAnimationFrame(renderFrame);
      };

      setIsActive(true);
      rafIdRef.current = requestAnimationFrame(renderFrame);
      return true;
    } catch (err) {
      if (acquiredStream) {
        acquiredStream.getTracks().forEach((track) => track.stop());
      }
      if (createdContext && createdContext.state !== 'closed') {
        void createdContext.close().catch(() => {});
      }

      if (mountedRef.current && sessionIdRef.current === currentSessionId) {
        setError(classifyAudioError(err));
        setIsActive(false);
        const idle = createIdleLevels(barCountRef.current);
        smoothedLevelsRef.current = idle;
        setLevels(idle);
      }
      return false;
    }
  }, [cleanupResources]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionIdRef.current += 1;
      cleanupResources();
    };
  }, [cleanupResources]);

  return {
    levels,
    isActive,
    error,
    start,
    stop,
  };
}
