// purpose: Root patient PWA orchestrating consent, 3-step intake + chip confirmation funnel, WS sync, care plan, and teach-back.
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  INTAKE_CONFIRM_TIMEOUT_S,
  applyChipEdits,
} from "@vani/funnel";
import { getTemplateLibrary } from "@vani/templates";
import type {
  ConfirmDecision,
  IntakeData,
  IntakeEditAction,
  IntakeFunnelDraft,
  RxItem,
  RxVersion,
  SessionState,
  SpeechEngineMode,
  TeachbackResult,
  TemplateLibrary,
  VoiceState,
} from "./types/vani.ts";
import {
  TRANSLATIONS,
  fromLangCode,
  isDevanagari,
  toLangCode,
  toShortLang,
  type Language,
} from "./lib/i18n.ts";
import { MOCK_RX_MEERA, MOCK_RX_V1, MOCK_RX_V2 } from "./lib/mockData.ts";
import { hasSessionQueryParam, isStandaloneDemoMode } from "./lib/demoMode.ts";
import { isIntakeFallbackTimedOut } from "./lib/intakeConfirmState.ts";
import {
  cacheCarePlanOffline,
  readOfflineCarePlan,
  resolveBackendConfig,
  speechService,
  type DebugAudioCapture,
  type HealthCapabilities,
} from "./lib/speechService.ts";
import {
  buildPrerenderedPromptUrl,
  buildPromptTtsPayload,
  buildRxItemTtsPayload,
  type TtsPlaybackTarget,
} from "./lib/ttsClient.ts";
import { usePatientVoice, type VoiceError } from "./hooks/usePatientVoice.ts";
import { useSpeechPlayback } from "./hooks/useSpeechPlayback.ts";
import { TopBar } from "./components/TopBar.tsx";
import { DemoDrawer } from "./components/DemoDrawer.tsx";
import { SkeletonLoader } from "./components/SkeletonLoader.tsx";
import { SyncBanner } from "./components/SyncBanner.tsx";
import { formatMedicineInstruction } from "./components/MedicineCard.tsx";
import { ConsentScreen } from "./screens/ConsentScreen.tsx";
import { IntakeScreen } from "./screens/IntakeScreen.tsx";
import { WaitingScreen } from "./screens/WaitingScreen.tsx";
import { CarePlanScreen } from "./screens/CarePlanScreen.tsx";
import { TeachBackScreen } from "./screens/TeachBackScreen.tsx";

const LANG_STORAGE_KEY = "vani_lang";

export interface AppProps {
  initialToken?: string;
  initialSessionId?: string;
  isTokenRoute?: boolean;
}

const INITIAL_INTAKE: IntakeData = {
  chiefTranscript: "",
  chiefSymptoms: [],
  q1Transcript: "",
  durationLabel: null,
  fever: "unknown",
  q2Transcript: "",
  allergy: null,
  currentMeds: null,
  usedTapFallback: false,
};

const EMPTY_RX: RxVersion = {
  version: 0,
  lockedAt: "",
  amended: false,
  items: [],
};

function shouldAutoOpenDemo(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("demo") === "1";
}

function mapVoiceErrorToHint(error: VoiceError, lang: Language): string | null {
  if (!error) return null;
  const voiceT = TRANSLATIONS[lang].voice;
  switch (error) {
    case "permission_denied":
      return voiceT.permissionDeniedHint;
    case "unsupported":
      return voiceT.unsupportedHint;
    case "no_speech":
      return voiceT.noSpeechHint;
    case "network":
      return voiceT.networkHint;
  }
}

function getConsentVersionForLang(lang: Language): string {
  return `v2.0-${lang}`;
}

export function App({
  initialToken,
  initialSessionId,
  isTokenRoute = false,
}: AppProps = {}) {
  const [lang, setLang] = useState<Language>("mr");
  const [sessionToken, setSessionToken] = useState<string>(
    initialToken || "vn_demo_8421"
  );
  const [sessionId, setSessionId] = useState<string>(
    initialSessionId || initialToken || "vn_demo_8421"
  );
  const [liveSync, setLiveSync] = useState<boolean>(isTokenRoute);
  const [hasSessionQuery, setHasSessionQuery] = useState<boolean>(false);
  const [isClientMounted, setIsClientMounted] = useState<boolean>(false);
  const [sessionState, setSessionState] = useState<SessionState>("consent");
  const [intake, setIntake] = useState<IntakeData>(INITIAL_INTAKE);
  const [funnelDraft, setFunnelDraft] = useState<IntakeFunnelDraft | null>(null);
  const [pendingEdits, setPendingEdits] = useState<IntakeEditAction[]>([]);
  const [isRefining, setIsRefining] = useState(false);
  const [isConfirmingFunnel, setIsConfirmingFunnel] = useState(false);
  const [templateLibrary, setTemplateLibrary] = useState<TemplateLibrary | null>(
    () => getTemplateLibrary("mr-IN")
  );
  const [rx, setRx] = useState<RxVersion>(() =>
    isTokenRoute ? EMPTY_RX : MOCK_RX_V1
  );
  const [teachbackResults, setTeachbackResults] = useState<TeachbackResult[]>(
    []
  );
  const [teachbackKey, setTeachbackKey] = useState(0);
  const [deletedNotice, setDeletedNotice] = useState(false);
  const [sessionClosedNotice, setSessionClosedNotice] = useState(false);

  // Bridge sync hydration & connection banner
  const [isHydratingBridge, setIsHydratingBridge] = useState(false);
  const [syncFailed, setSyncFailed] = useState(false);

  // Voice & Speech engine state
  const [speechMode, setSpeechMode] = useState<SpeechEngineMode>("browser");
  const [simulateOutage, setSimulateOutage] = useState(false);
  const [voiceState, setVoiceState] = useState<VoiceState>("ready");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0.2);
  const [interimText, setInterimText] = useState("");
  const [capturedTranscript, setCapturedTranscript] = useState<string | null>(
    null
  );
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [ttsEnabled, setTtsEnabled] = useState<boolean>(false);
  const [healthProviders, setHealthProviders] = useState<HealthCapabilities | null>(null);
  const [intakeRetries, setIntakeRetries] = useState<number>(0);
  const [intakeResetKey, setIntakeResetKey] = useState<number>(0);
  const [debugAudioStats, setDebugAudioStats] = useState<DebugAudioCapture | null>(null);
  const [debugAudioUrl, setDebugAudioUrl] = useState<string | null>(null);
  const [demoOpen, setDemoOpen] = useState<boolean>(false);
  const [browserSpeechSupported, setBrowserSpeechSupported] =
    useState<boolean>(false);

  const voice = usePatientVoice(lang);
  const speechPlayback = useSpeechPlayback({
    getApiBaseUrl: () => speechService.getApiBaseUrl(),
    getPatientToken: () => speechService.getPatientToken(),
  });

  const timerRef = useRef<number | null>(null);
  const resultTimerRef = useRef<number | null>(null);
  const refineSeqRef = useRef<number>(0);
  const wasBrowserListeningRef = useRef(false);

  const effectiveTtsEnabled = ttsEnabled && !simulateOutage;
  const speechAvailable =
    !simulateOutage &&
    (speechMode === "browser"
      ? voice.isSupported || browserSpeechSupported
      : true);

  const t = TRANSLATIONS[lang];

  const hydrateBridgeSession = useCallback(async (targetSessionId: string) => {
    setIsHydratingBridge(true);
    setSyncFailed(false);
    const snapshot = await speechService.fetchSessionSnapshot(targetSessionId);
    setIsHydratingBridge(false);
    if (!snapshot.ok) {
      setSyncFailed(true);
      const cachedRx = readOfflineCarePlan(targetSessionId);
      if (cachedRx) {
        setRx(cachedRx);
        speechService.setRxContext(cachedRx);
        setSessionState((prev) =>
          prev === "consent" || prev === "waiting" ? "care_plan" : prev
        );
      }
      return;
    }
    setSyncFailed(false);
    if (snapshot.snapshot?.status === "closed") {
      setSessionClosedNotice(true);
    }
    if (snapshot.snapshot?.lang) {
      const serverLang = fromLangCode(snapshot.snapshot.lang);
      const hasSaved =
        typeof window !== "undefined" && Boolean(window.localStorage.getItem(LANG_STORAGE_KEY));
      if (!hasSaved) {
        setLang(serverLang);
        speechService.setLanguage(serverLang);
        setTemplateLibrary(getTemplateLibrary(snapshot.snapshot.lang));
      }
    }
    if (snapshot.rx && Array.isArray(snapshot.rx.items) && snapshot.rx.items.length > 0) {
      setRx(snapshot.rx);
      cacheCarePlanOffline(targetSessionId, snapshot.rx);
      if (snapshot.snapshot?.status === "locked") {
        setSessionState("care_plan");
      }
    } else if (snapshot.snapshot?.brief) {
      const b = snapshot.snapshot.brief;
      setIntake((prev) => ({
        ...prev,
        chiefTranscript: b.cleanMr ?? b.transcriptMr ?? prev.chiefTranscript,
        cleanMr: b.cleanMr ?? b.transcriptMr,
        chips: b.chips,
        badge: b.badge ?? prev.badge,
        translateStatus: b.translateStatus,
        briefEn: b.briefEn,
      }));
      setSessionState((prev) => (prev === "consent" ? "waiting" : prev));
    } else if (snapshot.snapshot?.intakeState === "awaiting_confirm") {
      const intakeStateRes = await speechService.getIntake(targetSessionId);
      if (intakeStateRes && intakeStateRes.chips) {
        setFunnelDraft({
          state: intakeStateRes.state,
          rev: intakeStateRes.rev,
          retries: intakeStateRes.retries,
          fields: {
            complaint: intakeStateRes.cleanMr ?? null,
            duration_text: null,
            duration_days: null,
            severity: null,
            associated: [],
            negatives: [],
            allergies: [],
            current_meds: [],
            other: null,
          },
          cleanMr: intakeStateRes.cleanMr ?? "",
          chips: intakeStateRes.chips,
          urgentFlagCount: 0,
          source: "rules",
          checks: { pass: true, failures: [] },
          familyAssist: false,
        });
        setSessionState("intake_confirm");
      }
    }
  }, []);

  // Hydrate language, URL/route params, SW registration, bridge snapshot, and speech capabilities
  useEffect(() => {
    const savedLang = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (savedLang === "mr" || savedLang === "hi" || savedLang === "en") {
      setLang(savedLang);
      speechService.setLanguage(savedLang);
    }

    if (
      "serviceWorker" in navigator &&
      (window.location.protocol === "https:" ||
        window.location.hostname === "localhost" ||
        window.location.hostname === "127.0.0.1")
    ) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }

    const cfg = resolveBackendConfig({
      token: initialToken,
      sessionId: initialSessionId,
      isTokenRoute,
    });
    const queryHasSession = hasSessionQueryParam(
      window.location.search,
      window.location.pathname
    );
    const demoAllowed = isStandaloneDemoMode({
      liveSync: cfg.backendEnabled,
      isTokenRoute,
      hasSessionQuery: queryHasSession,
    });

    setHasSessionQuery(queryHasSession);
    setIsClientMounted(true);
    setSessionToken(cfg.token);
    setSessionId(cfg.sessionId);
    setLiveSync(cfg.backendEnabled);
    if (!demoAllowed) {
      setRx((prev) => (prev === MOCK_RX_V1 ? EMPTY_RX : prev));
    }
    speechService.configureBackend({
      enabled: cfg.backendEnabled,
      baseUrl: cfg.apiBaseUrl,
      sessionId: cfg.sessionId,
      patientToken: cfg.token,
    });
    if (cfg.backendEnabled) {
      setSpeechMode("worker");
      speechService.setMode("worker");
    }
    setDemoOpen(demoAllowed && shouldAutoOpenDemo());
    setBrowserSpeechSupported(speechService.isSpeechRecognitionSupported());

    if (cfg.backendEnabled) {
      void hydrateBridgeSession(cfg.sessionId);
      void speechService.fetchHealthCapabilities().then((caps) => {
        setTtsEnabled(caps.ttsEnabled);
        setHealthProviders(caps);
      });
    }
  }, [hydrateBridgeSession, initialSessionId, initialToken, isTokenRoute]);

  useEffect(() => {
    if (!liveSync && speechMode !== "worker") return;
    let cancelled = false;
    void speechService.fetchHealthCapabilities().then((caps) => {
      if (!cancelled) {
        setTtsEnabled(caps.ttsEnabled);
        setHealthProviders(caps);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [liveSync, speechMode]);

  useEffect(() => {
    document.documentElement.lang = toLangCode(lang);
    speechService.setLanguage(lang);
    let cancelled = false;
    setTemplateLibrary(getTemplateLibrary(toLangCode(lang)));
    void speechService.getTemplates(lang).then((lib) => {
      if (!cancelled) {
        setTemplateLibrary(lib);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [lang, liveSync, speechMode]);

  useEffect(() => {
    setBrowserSpeechSupported(speechService.isSpeechRecognitionSupported());
  }, [speechMode, simulateOutage]);

  useEffect(() => {
    speechService.setRxContext(rx);
  }, [rx]);

  useEffect(() => {
    if (sessionState === "intake_chief") {
      speechService.setSttContext(sessionId, "intake");
    } else if (sessionState === "intake_q1") {
      speechService.setSttContext(sessionId, "followup", "q1");
    } else if (sessionState === "intake_q2") {
      speechService.setSttContext(sessionId, "followup", "q2");
    } else if (sessionState === "teachback") {
      speechService.setSttContext(sessionId, "teachback");
    }
  }, [sessionId, sessionState]);

  const clearElapsedTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const clearResultTimer = useCallback(() => {
    if (resultTimerRef.current !== null) {
      window.clearTimeout(resultTimerRef.current);
      resultTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_DEBUG_AUDIO !== "true" || !debugAudioStats?.blob) {
      setDebugAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(debugAudioStats.blob);
    setDebugAudioUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [debugAudioStats]);

  useEffect(() => {
    return () => {
      clearElapsedTimer();
      speechPlayback.stop();
      speechService.stopSpeaking();
      speechService.cancelListening();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clearElapsedTimer]);

  useEffect(() => {
    speechService.setLiveSync(liveSync);
  }, [liveSync]);

  // Capture transcripts & errors from real Web Speech API hook in browser mode
  useEffect(() => {
    if (speechMode !== "browser" || simulateOutage) return;
    if (voice.isListening) {
      wasBrowserListeningRef.current = true;
      return;
    }

    if (voice.transcript.trim()) {
      setCapturedTranscript(voice.transcript.trim());
      wasBrowserListeningRef.current = false;
      voice.resetTranscript();
    } else if (wasBrowserListeningRef.current) {
      wasBrowserListeningRef.current = false;
    }
  }, [speechMode, simulateOutage, voice]);

  // Worker SessionRoom WebSocket (all v2 events) + 5s polling fallback
  useEffect(() => {
    if (
      sessionState !== "intake_confirm" &&
      sessionState !== "waiting" &&
      sessionState !== "care_plan" &&
      sessionState !== "teachback"
    ) {
      return;
    }
    return speechService.subscribeSessionUpdates(sessionId, {
      onRxLocked: (lockedRx) => {
        setRx(lockedRx);
        cacheCarePlanOffline(sessionId, lockedRx);
        setSyncFailed(false);
        setSessionState((prev) =>
          prev === "waiting" || prev === "intake_confirm" ? "care_plan" : prev
        );
      },
      onIntakeState: (payload) => {
        setFunnelDraft((prev) =>
          prev
            ? {
                ...prev,
                state: payload.state,
                rev: payload.rev,
                retries: payload.retries,
                timedOutFallback:
                  payload.state === "timed_out" || prev.timedOutFallback,
                badge:
                  payload.state === "timed_out" ? "unconfirmed" : prev.badge,
              }
            : prev
        );
        if (payload.state === "timed_out") {
          setIntake((prev) => ({ ...prev, badge: "unconfirmed" }));
        }
      },
      onIntakeBrief: (brief) => {
        setIntake((prev) => ({
          ...prev,
          cleanMr: brief.cleanMr ?? brief.transcriptMr,
          chips: brief.chips ?? prev.chips,
          badge: brief.badge ?? prev.badge,
          translateStatus: brief.translateStatus ?? prev.translateStatus,
          briefEn: brief.briefEn ?? prev.briefEn,
        }));
        if (brief.badge === "unconfirmed") {
          setFunnelDraft((prev) =>
            prev ? { ...prev, timedOutFallback: true, badge: "unconfirmed" } : prev
          );
        }
      },
      onTranslationReady: (payload) => {
        setIntake((prev) => ({
          ...prev,
          briefEn: payload.briefEn,
          translateStatus: payload.translateStatus,
        }));
      },
      onTeachbackResult: (serverRes) => {
        setTeachbackResults((prev) => {
          const mappedOutcome: TeachbackResult["outcome"] =
            serverRes.outcome === "needs_human"
              ? "flagged"
              : serverRes.outcome;
          const targetItem = rx.items.find((it, idx) => (it.idx ?? idx) === serverRes.itemIdx);
          if (!targetItem) return prev;
          const nextEntry: TeachbackResult = {
            rxId: targetItem.id,
            drug: serverRes.drugName,
            attempts: serverRes.attempt,
            outcome: mappedOutcome,
            lastAnswer: {
              slots: serverRes.answerSlots,
              food: serverRes.answerFood,
            },
          };
          const rest = prev.filter((r) => r.rxId !== targetItem.id);
          return [...rest, nextEntry];
        });
      },
      onSessionClosed: () => {
        setSessionClosedNotice(true);
      },
      onStatusChange: (connected) => {
        setSyncFailed(!connected);
      },
    });
  }, [sessionId, sessionState, speechMode, liveSync, rx.items]);

  // 120s confirmation timeout fallback while on intake_confirm
  useEffect(() => {
    if (sessionState !== "intake_confirm" || funnelDraft?.timedOutFallback) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (liveSync || speechMode === "worker") {
        void speechService.getIntake(sessionId).then((res) => {
          if (
            res &&
            isIntakeFallbackTimedOut({
              state: res.state,
              badge: res.brief?.badge,
            })
          ) {
            setIntake((prev) => ({
              ...prev,
              cleanMr: res.cleanMr ?? prev.cleanMr,
              badge: "unconfirmed",
            }));
            setFunnelDraft((prev) =>
              prev
                ? {
                    ...prev,
                    state: res.state,
                    rev: res.rev,
                    retries: res.retries,
                    timedOutFallback: true,
                    badge: "unconfirmed",
                  }
                : prev
            );
            return;
          }
          setIntake((prev) => ({ ...prev, badge: "unconfirmed" }));
          setFunnelDraft((prev) =>
            prev ? { ...prev, timedOutFallback: true, badge: "unconfirmed" } : prev
          );
        });
      } else {
        setIntake((prev) => ({ ...prev, badge: "unconfirmed" }));
        setFunnelDraft((prev) =>
          prev ? { ...prev, timedOutFallback: true, badge: "unconfirmed" } : prev
        );
      }
    }, INTAKE_CONFIRM_TIMEOUT_S * 1000);
    return () => window.clearTimeout(timer);
  }, [funnelDraft?.timedOutFallback, liveSync, sessionId, sessionState, speechMode]);

  const speakAsync = useCallback(
    async (text: string): Promise<boolean> => {
      speechPlayback.stop();
      voice.cancelListening();
      speechService.cancelListening();
      setVoiceState("vani_speaking");
      const ok = await speechService.speak(text, {
        lang,
        onStart: () => setVoiceState("vani_speaking"),
        onEnd: () =>
          setVoiceState((prev) => (prev === "vani_speaking" ? "ready" : prev)),
      });
      setVoiceState((prev) => (prev === "vani_speaking" ? "ready" : prev));
      return ok;
    },
    [lang, speechPlayback, voice]
  );

  const stopSpeaking = useCallback(() => {
    speechPlayback.stop();
    speechService.stopSpeaking();
    setVoiceState((prev) => (prev === "vani_speaking" ? "ready" : prev));
  }, [speechPlayback]);

  const buildCarePlanTarget = useCallback(
    (item: RxItem, itemIndex: number): TtsPlaybackTarget => ({
      key: `rx:${rx.version}:${itemIndex}:${item.id}`,
      request: buildRxItemTtsPayload({
        sessionId,
        itemIndex,
        lang,
        purpose: "instruction",
      }),
    }),
    [lang, rx.version, sessionId]
  );

  const buildTeachbackTarget = useCallback(
    (item: RxItem, itemIndex: number): TtsPlaybackTarget => ({
      key: `teachback:${rx.version}:${itemIndex}:${item.id}`,
      request: buildRxItemTtsPayload({
        sessionId,
        itemIndex,
        lang,
        purpose: "teachback",
      }),
    }),
    [lang, rx.version, sessionId]
  );

  const buildPromptTarget = useCallback(
    (promptId: string): TtsPlaybackTarget => {
      const targetLangCode = toLangCode(lang);
      const activeVersion =
        templateLibrary && templateLibrary.lang === targetLangCode
          ? templateLibrary.version
          : `1.0.0-${lang}`;
      return {
        key: `prompt:${promptId}:${lang}`,
        request: buildPromptTtsPayload({ promptId, lang }),
        prerenderedUrl: buildPrerenderedPromptUrl({
          templateVersion: activeVersion,
          promptId,
          lang,
        }),
        preferPrerendered: promptId === "consent",
      };
    },
    [lang, templateLibrary]
  );

  const handleToggleCardSpeak = useCallback(
    (item: RxItem, itemIndex: number) => {
      if (simulateOutage) return;
      speechService.stopSpeaking();
      setVoiceState("ready");

      if (effectiveTtsEnabled) {
        const target = buildCarePlanTarget(item, itemIndex);
        if (
          speechPlayback.activeAudioKey === target.key &&
          speechPlayback.getAudioState(target.key) === "playing"
        ) {
          speechPlayback.stop();
        } else {
          void speechPlayback.playTts(target);
        }
        return;
      }

      const sentence = formatMedicineInstruction(item, lang);
      speechPlayback.toggle(item.id, sentence, lang);
    },
    [
      buildCarePlanTarget,
      effectiveTtsEnabled,
      lang,
      simulateOutage,
      speechPlayback,
    ]
  );

  const handleReplayCard = useCallback(
    (item: RxItem, itemIndex: number) => {
      if (simulateOutage) return;
      speechService.stopSpeaking();
      setVoiceState("ready");

      if (effectiveTtsEnabled) {
        void speechPlayback.replayTts(buildCarePlanTarget(item, itemIndex));
        return;
      }

      const sentence = formatMedicineInstruction(item, lang);
      speechPlayback.speak(item.id, sentence, lang);
    },
    [buildCarePlanTarget, effectiveTtsEnabled, lang, simulateOutage, speechPlayback]
  );

  const handlePlayCardAsync = useCallback(
    async (item: RxItem, itemIndex: number): Promise<boolean> => {
      if (simulateOutage) return false;
      speechService.stopSpeaking();
      setVoiceState("ready");
      if (!effectiveTtsEnabled) {
        return speakAsync(formatMedicineInstruction(item, lang));
      }
      return speechPlayback.playTts(buildCarePlanTarget(item, itemIndex));
    },
    [
      buildCarePlanTarget,
      effectiveTtsEnabled,
      lang,
      simulateOutage,
      speakAsync,
      speechPlayback,
    ]
  );

  const handlePreloadCard = useCallback(
    (item: RxItem, itemIndex: number) => {
      if (!effectiveTtsEnabled) return;
      void speechPlayback.preloadTts(buildCarePlanTarget(item, itemIndex));
    },
    [buildCarePlanTarget, effectiveTtsEnabled, speechPlayback]
  );

  const handlePlayQuestionAudio = useCallback(
    async (item: RxItem, itemIndex: number): Promise<boolean> => {
      if (simulateOutage) return false;
      speechService.stopSpeaking();
      if (!effectiveTtsEnabled) {
        return false;
      }
      return speechPlayback.playTts(buildTeachbackTarget(item, itemIndex));
    },
    [buildTeachbackTarget, effectiveTtsEnabled, simulateOutage, speechPlayback]
  );

  const handleReplayQuestionAudio = useCallback(
    async (item: RxItem, itemIndex: number): Promise<boolean> => {
      if (simulateOutage) return false;
      speechService.stopSpeaking();
      if (!effectiveTtsEnabled) {
        return false;
      }
      return speechPlayback.replayTts(buildTeachbackTarget(item, itemIndex));
    },
    [buildTeachbackTarget, effectiveTtsEnabled, simulateOutage, speechPlayback]
  );

  const handlePreloadQuestionAudio = useCallback(
    (item: RxItem, itemIndex: number) => {
      if (!effectiveTtsEnabled) return;
      void speechPlayback.preloadTts(buildTeachbackTarget(item, itemIndex));
    },
    [buildTeachbackTarget, effectiveTtsEnabled, speechPlayback]
  );

  const handlePlayPromptAudio = useCallback(
    async (promptId: string): Promise<boolean> => {
      if (simulateOutage || (!effectiveTtsEnabled && promptId !== "consent")) {
        return false;
      }
      speechService.stopSpeaking();
      return speechPlayback.playTts(buildPromptTarget(promptId));
    },
    [buildPromptTarget, effectiveTtsEnabled, simulateOutage, speechPlayback]
  );

  const handleReplayPromptAudio = useCallback(
    async (promptId: string): Promise<boolean> => {
      if (simulateOutage || (!effectiveTtsEnabled && promptId !== "consent")) {
        return false;
      }
      speechService.stopSpeaking();
      return speechPlayback.replayTts(buildPromptTarget(promptId));
    },
    [buildPromptTarget, effectiveTtsEnabled, simulateOutage, speechPlayback]
  );

  const handlePreloadPromptAudio = useCallback(
    (promptId: string) => {
      if (simulateOutage || (!effectiveTtsEnabled && promptId !== "consent")) {
        return;
      }
      void speechPlayback.preloadTts(buildPromptTarget(promptId));
    },
    [buildPromptTarget, effectiveTtsEnabled, simulateOutage, speechPlayback]
  );

  const startListening = useCallback(() => {
    setSpeechError(null);
    setCapturedTranscript(null);
    setInterimText("");
    setElapsedSec(0);
    clearElapsedTimer();
    clearResultTimer();

    if (simulateOutage) {
      setSpeechError(TRANSLATIONS[lang].voice.unsupportedHint);
      return;
    }

    if (speechMode === "browser") {
      speechPlayback.stop();
      speechService.stopSpeaking();
      void voice.startListening();
      return;
    }

    void speechService.startListening({
      onStart: () => {
        setVoiceState("listening");
        timerRef.current = window.setInterval(() => {
          setElapsedSec((s) => Math.min(60, s + 1));
        }, 1000);
      },
      onInterim: (text) => {
        setInterimText(text);
      },
      onLevel: (level) => {
        setAudioLevel(level);
      },
      onCaptureStats:
        process.env.NEXT_PUBLIC_DEBUG_AUDIO === "true"
          ? (stats) => {
              setDebugAudioStats(stats);
            }
          : undefined,
      onResult: (finalText) => {
        clearElapsedTimer();
        clearResultTimer();
        setVoiceState("processing");
        resultTimerRef.current = window.setTimeout(() => {
          resultTimerRef.current = null;
          setCapturedTranscript(finalText);
          setInterimText("");
          setVoiceState("ready");
        }, 220);
      },
      onCancel: () => {
        clearElapsedTimer();
        clearResultTimer();
        setInterimText("");
        setCapturedTranscript(null);
        setVoiceState("ready");
      },
      onError: (reason) => {
        clearElapsedTimer();
        clearResultTimer();
        setInterimText("");
        setVoiceState("ready");
        const voiceT = TRANSLATIONS[lang].voice;
        if (reason === "permission_denied") {
          setSpeechError(voiceT.permissionDeniedHint);
        } else if (reason === "timeout") {
          setSpeechError(voiceT.noSpeechHint);
        } else if (reason === "network") {
          setSpeechError(voiceT.networkHint);
        } else {
          setSpeechError(voiceT.unsupportedHint);
        }
      },
    });
  }, [clearElapsedTimer, clearResultTimer, lang, simulateOutage, speechMode, speechPlayback, voice]);

  const stopListening = useCallback(
    (mockDefault?: string) => {
      if (speechMode === "browser") {
        voice.stopListening();
        return;
      }
      setVoiceState("processing");
      speechService.stopListening(mockDefault);
    },
    [speechMode, voice]
  );

  const cancelListening = useCallback(() => {
    clearElapsedTimer();
    clearResultTimer();
    voice.cancelListening();
    speechService.cancelListening();
    setInterimText("");
    setCapturedTranscript(null);
    setVoiceState("ready");
  }, [clearElapsedTimer, clearResultTimer, voice]);

  const transitionTo = useCallback(
    (next: SessionState) => {
      clearElapsedTimer();
      clearResultTimer();
      refineSeqRef.current += 1;
      speechPlayback.stop();
      voice.cancelListening();
      speechService.stopSpeaking();
      speechService.cancelListening();
      setCapturedTranscript(null);
      setInterimText("");
      setSpeechError(null);
      setVoiceState("ready");
      setSessionState(next);
    },
    [clearElapsedTimer, clearResultTimer, speechPlayback, voice]
  );

  const handleChangeLanguage = (nextLang: Language) => {
    speechPlayback.stop();
    speechPlayback.clearTtsCache();
    speechPlayback.resetTtsStates();
    speechService.stopSpeaking();
    setLang(nextLang);
    speechService.setLanguage(nextLang);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(LANG_STORAGE_KEY, nextLang);
    }
  };

  const handleAgreeConsent = () => {
    setDeletedNotice(false);
    setSessionClosedNotice(false);
    void speechService.postConsent(sessionId, getConsentVersionForLang(lang));
    transitionTo("intake_chief");
  };

  const handleConfirmIntakeStep = (
    updated: Partial<IntakeData>,
    nextStage: SessionState
  ) => {
    const merged = { ...intake, ...updated };
    setIntake(merged);
    transitionTo(nextStage);
  };

  const handleFinalizeToRefine = async (updated: Partial<IntakeData>) => {
    const merged = { ...intake, ...updated };
    setIntake(merged);
    setPendingEdits([]);
    setIsRefining(true);
    transitionTo("intake_confirm");
    const refineSeq = ++refineSeqRef.current;

    const combinedTranscript =
      [merged.chiefTranscript, merged.q1Transcript, merged.q2Transcript]
        .map((p) => p.trim())
        .filter(Boolean)
        .join(" | ") ||
      merged.chiefSymptoms.join(", ") ||
      "तक्रार नोंदवली";

    const followupAnswers: Record<string, string> = {
      fever: merged.fever,
      ...(merged.durationLabel ? { duration: merged.durationLabel } : {}),
      ...(merged.allergy ? { allergy: merged.allergy } : {}),
      ...(merged.currentMeds ? { currentMeds: merged.currentMeds } : {}),
    };

    const res = await speechService.refineIntake(sessionId, {
      transcript: combinedTranscript,
      followupAnswers,
      lang,
      usedTapFallback: merged.usedTapFallback,
      priorRetries: funnelDraft?.retries ?? intakeRetries,
    });
    if (refineSeq !== refineSeqRef.current) {
      return;
    }

    setIntakeRetries(res.retries);
    setFunnelDraft({
      state: res.state,
      rev: res.rev,
      retries: res.retries,
      fields: res.fields,
      cleanMr: res.cleanMr,
      chips: res.chips,
      urgentFlagCount: res.urgentFlagCount,
      source: res.source,
      checks: res.checks,
      familyAssist: merged.familyAssist ?? false,
      timedOutFallback: isIntakeFallbackTimedOut({
        state: res.state,
        badge: (res as { badge?: string | null }).badge,
      }),
    });
    setIsRefining(false);
  };

  const handleApplyChipEdit = (edit: IntakeEditAction) => {
    if (!funnelDraft) return;
    const result = applyChipEdits(
      funnelDraft.fields,
      funnelDraft.chips,
      [edit],
      toShortLang(lang)
    );
    setPendingEdits((prev) => [...prev, edit]);
    setFunnelDraft((prev) =>
      prev
        ? {
            ...prev,
            fields: result.fields,
            chips: result.chips,
            cleanMr: result.cleanMr,
          }
        : prev
    );
  };

  const handleToggleFamilyAssist = (enabled: boolean) => {
    setFunnelDraft((prev) => (prev ? { ...prev, familyAssist: enabled } : prev));
    setIntake((prev) => ({ ...prev, familyAssist: enabled }));
  };

  const handleConfirmFunnel = async (decision: ConfirmDecision) => {
    if (!funnelDraft) return;
    setIsConfirmingFunnel(true);
    const res = await speechService.confirmIntake(sessionId, {
      rev: funnelDraft.rev,
      decision,
      edits: decision === "edit" ? pendingEdits : [],
      localDraft: funnelDraft,
      lang,
    });
    setIsConfirmingFunnel(false);

    if (decision === "reject") {
      if (res.state === "delivered" || res.state === "timed_out") {
        setFunnelDraft((prev) =>
          prev
            ? {
                ...prev,
                state: res.state,
                rev: res.rev,
                retries: res.retries,
                timedOutFallback: true,
                badge: "unconfirmed",
              }
            : prev
        );
        setIntake((prev) => ({
          ...prev,
          cleanMr: res.cleanMr || funnelDraft.cleanMr,
          badge: "unconfirmed",
        }));
        return;
      }

      setIntakeRetries(res.retries);
      setFunnelDraft(null);
      setPendingEdits([]);
      setIntake({ ...INITIAL_INTAKE });
      setIntakeResetKey((k) => k + 1);
      transitionTo("intake_chief");
      return;
    }

    const badge =
      res.brief?.badge ?? (decision === "edit" ? "edited" : "confirmed");
    const finalCleanMr = res.cleanMr || funnelDraft.cleanMr;
    const mergedIntake: IntakeData = {
      ...intake,
      cleanMr: finalCleanMr,
      chips: funnelDraft.chips,
      badge,
      familyAssist: funnelDraft.familyAssist,
      translateStatus: res.translateStatus,
      briefEn: res.brief?.briefEn ?? null,
    };
    setIntake(mergedIntake);
    transitionTo("waiting");
  };

  const handleContinueUnconfirmed = async () => {
    let finalCleanMr = funnelDraft?.cleanMr || intake.cleanMr || "";
    let finalBadge: IntakeData["badge"] = funnelDraft?.badge ?? "unconfirmed";
    let finalTranslateStatus = intake.translateStatus;
    let finalBriefEn = intake.briefEn ?? null;

    if (
      (liveSync || speechMode === "worker") &&
      funnelDraft &&
      funnelDraft.state !== "delivered"
    ) {
      setIsConfirmingFunnel(true);
      try {
        const res = await speechService.confirmIntake(sessionId, {
          rev: funnelDraft.rev,
          decision: "approve",
          edits: [],
          localDraft: funnelDraft,
          lang,
        });
        finalCleanMr = res.cleanMr || finalCleanMr;
        finalBadge = res.brief?.badge ?? "unconfirmed";
        finalTranslateStatus = res.translateStatus ?? finalTranslateStatus;
        finalBriefEn = res.brief?.briefEn ?? finalBriefEn;
        setFunnelDraft((prev) =>
          prev
            ? {
                ...prev,
                state: res.state,
                rev: res.rev,
                retries: res.retries,
                cleanMr: finalCleanMr,
                badge: finalBadge,
              }
            : prev
        );
      } finally {
        setIsConfirmingFunnel(false);
      }
    }

    setIntake((prev) => ({
      ...prev,
      cleanMr: finalCleanMr,
      chips: funnelDraft?.chips ?? prev.chips,
      badge: finalBadge,
      translateStatus: finalTranslateStatus,
      briefEn: finalBriefEn,
    }));
    transitionTo("waiting");
  };

  const handleRecordTeachback = (result: TeachbackResult) => {
    setTeachbackResults((prev) => {
      const rest = prev.filter((r) => r.rxId !== result.rxId);
      return [...rest, result];
    });
    void speechService.postTeachback(sessionId, result);
  };

  const handleReportTeachbackSummary = (payload: {
    result?: TeachbackResult;
    status: "passed" | "needs_followup";
    missedMedicines?: Array<{
      medicineName: string;
      attempts: number;
      lastAnswer?: string;
      reason?: string;
    }>;
    completedAt?: string;
  }) => {
    void speechService.postTeachback(sessionId, {
      ...payload,
      language: lang,
    });
  };

  const handleDeleteSessionData = () => {
    void speechService.deleteSession(sessionId);
    speechPlayback.clearTtsCache();
    speechPlayback.resetTtsStates();
    try {
      navigator.serviceWorker?.controller?.postMessage({
        type: "CLEAR_TTS_AUDIO",
      });
    } catch {
      // Ignore SW messaging errors
    }
    setIntake({ ...INITIAL_INTAKE });
    setFunnelDraft(null);
    setPendingEdits([]);
    setIntakeRetries(0);
    setIntakeResetKey((k) => k + 1);
    setTeachbackResults([]);
    setDeletedNotice(true);
    transitionTo("consent");
  };

  const handleChangeSpeechMode = (mode: SpeechEngineMode) => {
    cancelListening();
    setSpeechMode(mode);
    speechService.setMode(mode);
  };

  const handleToggleOutage = (down: boolean) => {
    setSimulateOutage(down);
    speechService.setSimulateOutage(down);
    if (down) {
      speechPlayback.stop();
      voice.cancelListening();
      setVoiceState("ready");
    }
  };

  const standaloneDemo = isStandaloneDemoMode({
    liveSync,
    isTokenRoute,
    hasSessionQuery,
  });

  const handleJumpStage = (
    stage: SessionState,
    rxVersion?: 1 | 2 | "meera"
  ) => {
    if (!standaloneDemo) return;
    if (rxVersion === 1) setRx(MOCK_RX_V1);
    if (rxVersion === 2) setRx(MOCK_RX_V2);
    if (rxVersion === "meera") setRx(MOCK_RX_MEERA);
    if (stage === "teachback") {
      setTeachbackResults([]);
      setTeachbackKey((k) => k + 1);
    }
    transitionTo(stage);
  };

  const handleInjectTranscript = (text: string) => {
    speechPlayback.stop();
    voice.cancelListening();
    speechService.stopSpeaking();
    speechService.cancelListening();
    setVoiceState("ready");
    setSpeechError(null);
    setCapturedTranscript(text);
  };

  const effectiveVoiceState: VoiceState =
    speechMode === "browser" && voice.isListening
      ? "listening"
      : speechPlayback.isSpeaking
        ? "vani_speaking"
        : voiceState;

  const effectiveElapsedSec =
    speechMode === "browser" ? voice.elapsedSec : elapsedSec;
  const effectiveAudioLevel =
    speechMode === "browser" ? voice.audioLevel : audioLevel;
  const effectiveLevels =
    speechMode === "browser" ? voice.levels : undefined;
  const effectiveInterimText =
    speechMode === "browser" ? voice.interimTranscript : interimText;
  const effectiveVoiceErrorHint =
    speechError ||
    (speechMode === "browser" ? mapVoiceErrorToHint(voice.error, lang) : null);

  return (
    <div
      lang={toLangCode(lang)}
      className={`app-backdrop${isDevanagari(lang) ? " devanagari-active" : ""}`}
    >
      <div className="app-shell">
        <TopBar
          state={sessionState}
          lang={lang}
          onChangeLanguage={handleChangeLanguage}
        />

        {process.env.NEXT_PUBLIC_SHOW_PROVIDER_BANNER === "true" && (
          <div style={{ padding: "8px var(--s-4) 0" }}>
            <div
              data-testid="provider-banner"
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "8px",
                padding: "6px 10px",
                borderRadius: "var(--r-md)",
                backgroundColor: "var(--canvas-deep)",
                border: "1px dashed var(--border-strong)",
                fontSize: "12px",
                fontFamily: "monospace",
                color: "var(--ink)",
              }}
            >
              <span>STT: {healthProviders?.sttProvider ?? "browser"}</span>
              <span>Refine: {funnelDraft?.source ?? healthProviders?.refineProvider ?? "local"}</span>
              <span>TTS: {ttsEnabled ? "enabled" : "off"}</span>
              <span>Translate: {healthProviders?.translateProvider ?? "pending"}</span>
            </div>
          </div>
        )}

        {process.env.NEXT_PUBLIC_DEBUG_AUDIO === "true" && debugAudioStats && (
          <div style={{ padding: "8px var(--s-4) 0" }}>
            <div
              data-testid="debug-audio-panel"
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: "10px",
                padding: "6px 10px",
                borderRadius: "var(--r-md)",
                backgroundColor: "var(--canvas)",
                border: "1px dashed var(--border-strong)",
                fontSize: "12px",
                fontFamily: "monospace",
                color: "var(--ink)",
              }}
            >
              <span>dur: {debugAudioStats.durationSec.toFixed(2)}s</span>
              <span>rate: {debugAudioStats.sampleRate}Hz</span>
              <span>rms: {debugAudioStats.rms}</span>
              <span>peak: {debugAudioStats.peak}</span>
              <span>clip: {debugAudioStats.clippedSamples}</span>
              <span>stop: {debugAudioStats.stopReason}</span>
              {debugAudioUrl && (
                <a
                  href={debugAudioUrl}
                  download={`vani-capture-${debugAudioStats.capturedAt}.wav`}
                  style={{ textDecoration: "underline", fontWeight: 700 }}
                >
                  download.wav
                </a>
              )}
            </div>
          </div>
        )}

        {(liveSync || speechMode === "worker") && !effectiveTtsEnabled && (
          <div style={{ padding: "8px var(--s-4) 0" }}>
            <div
              role="status"
              data-testid="sync-text-only-audio-badge"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                padding: "4px 12px",
                borderRadius: "var(--r-pill)",
                backgroundColor: "var(--canvas-deep)",
                border: "1px solid var(--border)",
                fontSize: "13px",
                fontWeight: 600,
                color: "var(--ink)",
              }}
            >
              <span>{t.sync.textOnlyAudioBadge}</span>
            </div>
          </div>
        )}

        {sessionClosedNotice && (
          <div style={{ padding: "8px var(--s-4) 0" }}>
            <div className="semantic-box semantic-warning" role="status">
              <span className="body-mr" style={{ fontSize: "15px", fontWeight: 600 }}>
                {t.sync.sessionClosedMsg}
              </span>
            </div>
          </div>
        )}

        {syncFailed && (
          <div style={{ padding: "8px var(--s-4) 0" }}>
            <SyncBanner
              message={t.sync.disconnectedMsg}
              retryLabel={t.sync.retryBtn}
              onRetry={() => void hydrateBridgeSession(sessionId)}
            />
          </div>
        )}

        {isHydratingBridge ? (
          <main className="main-stage">
            <SkeletonLoader label={t.sync.loadingLabel} />
          </main>
        ) : (
          <>
            {sessionState === "consent" && (
              <ConsentScreen
                lang={lang}
                voiceState={effectiveVoiceState}
                speechAvailable={speechAvailable}
                ttsEnabled={effectiveTtsEnabled}
                audioUnavailable={simulateOutage}
                audioState={speechPlayback.getAudioState(`prompt:consent:${lang}`)}
                deletedNotice={deletedNotice}
                onPlayPrompt={() => handlePlayPromptAudio("consent")}
                onReplayPrompt={() => handleReplayPromptAudio("consent")}
                onPreloadPrompt={() => handlePreloadPromptAudio("consent")}
                onStopSpeaking={stopSpeaking}
                onAgree={handleAgreeConsent}
              />
            )}

            {(sessionState === "intake_chief" ||
              sessionState === "intake_q1" ||
              sessionState === "intake_q2" ||
              sessionState === "intake_confirm") && (
              <IntakeScreen
                key={`intake-${intakeResetKey}`}
                lang={lang}
                stage={sessionState}
                intake={intake}
                funnelDraft={funnelDraft}
                pendingEdits={pendingEdits}
                templateLibrary={templateLibrary}
                isRefining={isRefining}
                isConfirmingFunnel={isConfirmingFunnel}
                voiceState={effectiveVoiceState}
                elapsedSec={effectiveElapsedSec}
                audioLevel={effectiveAudioLevel}
                levels={effectiveLevels}
                interimText={effectiveInterimText}
                capturedTranscript={capturedTranscript}
                speechAvailable={speechAvailable}
                speechError={effectiveVoiceErrorHint}
                onSpeak={(txt) => void speakAsync(txt)}
                onStopSpeaking={stopSpeaking}
                onStartListening={startListening}
                onStopListening={stopListening}
                onCancelListening={cancelListening}
                onRetryTranscript={() => setCapturedTranscript(null)}
                onConfirmStep={handleConfirmIntakeStep}
                onFinalizeToRefine={(updated) => void handleFinalizeToRefine(updated)}
                onApplyChipEdit={handleApplyChipEdit}
                onToggleFamilyAssist={handleToggleFamilyAssist}
                onConfirmFunnel={(decision) => void handleConfirmFunnel(decision)}
                onContinueUnconfirmed={() => void handleContinueUnconfirmed()}
              />
            )}

            {sessionState === "waiting" && (
              <WaitingScreen
                lang={lang}
                sessionToken={sessionToken}
                intake={intake}
                liveSync={liveSync || speechMode === "worker"}
                isTokenRoute={isTokenRoute || hasSessionQuery}
                onSimulateDoctorLock={
                  standaloneDemo
                    ? () => {
                        setRx(MOCK_RX_V1);
                        transitionTo("care_plan");
                      }
                    : undefined
                }
              />
            )}

            {sessionState === "care_plan" && (
              <CarePlanScreen
                lang={lang}
                rx={rx}
                sessionToken={sessionToken}
                voiceState={effectiveVoiceState}
                activeSpeakingId={speechPlayback.activeId}
                speechAvailable={speechAvailable}
                ttsEnabled={effectiveTtsEnabled}
                cardAudioStates={speechPlayback.audioStates}
                onToggleCardSpeak={handleToggleCardSpeak}
                onReplayCard={handleReplayCard}
                onPlayCardAsync={handlePlayCardAsync}
                onPreloadCard={handlePreloadCard}
                onSpeakAsync={speakAsync}
                onStopSpeaking={stopSpeaking}
                onStartTeachBack={() => {
                  setTeachbackResults([]);
                  setTeachbackKey((k) => k + 1);
                  transitionTo("teachback");
                }}
                onDeleteSessionData={handleDeleteSessionData}
              />
            )}

            {(sessionState === "teachback" || sessionState === "summary") && (
              <TeachBackScreen
                key={teachbackKey}
                lang={lang}
                mode={sessionState}
                rx={rx}
                sessionToken={sessionToken}
                results={teachbackResults}
                voiceState={effectiveVoiceState}
                elapsedSec={effectiveElapsedSec}
                audioLevel={effectiveAudioLevel}
                levels={effectiveLevels}
                interimText={effectiveInterimText}
                capturedTranscript={capturedTranscript}
                speechAvailable={speechAvailable}
                speechError={effectiveVoiceErrorHint}
                ttsEnabled={effectiveTtsEnabled}
                questionAudioStates={speechPlayback.audioStates}
                onPlayQuestionAudio={handlePlayQuestionAudio}
                onReplayQuestionAudio={handleReplayQuestionAudio}
                onPreloadQuestionAudio={handlePreloadQuestionAudio}
                onPlayAffirmationAudio={handlePlayPromptAudio}
                onSpeakAsync={speakAsync}
                onStopSpeaking={stopSpeaking}
                onStartListening={startListening}
                onStopListening={stopListening}
                onCancelListening={cancelListening}
                onRetryTranscript={() => setCapturedTranscript(null)}
                onRecordResult={handleRecordTeachback}
                onReportTeachbackSummary={handleReportTeachbackSummary}
                onFinishAll={() => transitionTo("summary")}
                onBackToCarePlan={() => transitionTo("care_plan")}
                onDeleteSessionData={handleDeleteSessionData}
              />
            )}
          </>
        )}
      </div>

      {isClientMounted && standaloneDemo && (
        <DemoDrawer
          isOpen={demoOpen}
          onOpen={() => setDemoOpen(true)}
          onClose={() => setDemoOpen(false)}
          speechMode={speechMode}
          onChangeSpeechMode={handleChangeSpeechMode}
          simulateOutage={simulateOutage}
          onToggleOutage={handleToggleOutage}
          onJumpStage={handleJumpStage}
          onInjectTranscript={handleInjectTranscript}
        />
      )}
    </div>
  );
}
export default App;
