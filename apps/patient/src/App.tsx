"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  IntakeData,
  RxItem,
  RxVersion,
  SessionState,
  SpeechEngineMode,
  TeachbackResult,
  VoiceState,
} from "./types/vani.ts";
import { TRANSLATIONS, isDevanagari, type Language } from "./lib/i18n.ts";
import { CONSENT_VERSION } from "./lib/marathiTemplates.ts";
import { MOCK_RX_MEERA, MOCK_RX_V1, MOCK_RX_V2 } from "./lib/mockData.ts";
import { detectLiveSyncFromUrl, speechService } from "./lib/speechService.ts";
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

function resolveSessionToken(): string {
  if (typeof window === "undefined") return "vn_demo_8421";
  const params = new URLSearchParams(window.location.search);
  // Only accept pseudonymous token param; never store or display patient name/phone
  const raw = params.get("s") || params.get("token") || "";
  const sanitized = raw.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24);
  return sanitized || "vn_demo_8421";
}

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

export function App() {
  const [lang, setLang] = useState<Language>("mr");
  const [sessionToken, setSessionToken] = useState<string>("vn_demo_8421");
  const [liveSync, setLiveSync] = useState<boolean>(false);
  const [sessionState, setSessionState] = useState<SessionState>("consent");
  const [intake, setIntake] = useState<IntakeData>(INITIAL_INTAKE);
  const [rx, setRx] = useState<RxVersion>(MOCK_RX_V1);
  const [teachbackResults, setTeachbackResults] = useState<TeachbackResult[]>(
    []
  );
  const [teachbackKey, setTeachbackKey] = useState(0);
  const [deletedNotice, setDeletedNotice] = useState(false);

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
  const [demoOpen, setDemoOpen] = useState<boolean>(false);
  const [browserSpeechSupported, setBrowserSpeechSupported] =
    useState<boolean>(false);

  const voice = usePatientVoice(lang);
  const speechPlayback = useSpeechPlayback();

  const timerRef = useRef<number | null>(null);
  const wasBrowserListeningRef = useRef(false);

  const speechAvailable =
    !simulateOutage &&
    (speechMode === "browser"
      ? voice.isSupported || browserSpeechSupported
      : browserSpeechSupported);

  const t = TRANSLATIONS[lang];

  const hydrateBridgeSession = useCallback(async (token: string) => {
    setIsHydratingBridge(true);
    setSyncFailed(false);
    const snapshot = await speechService.fetchSessionSnapshot(token);
    setIsHydratingBridge(false);
    if (!snapshot.ok) {
      setSyncFailed(true);
      return;
    }
    setSyncFailed(false);
    if (snapshot.rx && Array.isArray(snapshot.rx.items) && snapshot.rx.items.length > 0) {
      setRx(snapshot.rx);
    }
  }, []);

  // Hydrate language, URL query params, bridge snapshot, and browser speech capabilities after mount
  useEffect(() => {
    const savedLang = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (savedLang === "mr" || savedLang === "hi" || savedLang === "en") {
      setLang(savedLang);
      speechService.setLanguage(savedLang);
    }

    const token = resolveSessionToken();
    const syncEnabled = detectLiveSyncFromUrl();
    setSessionToken(token);
    setLiveSync(syncEnabled);
    speechService.setLiveSync(syncEnabled);
    setDemoOpen(shouldAutoOpenDemo());
    setBrowserSpeechSupported(speechService.isSpeechRecognitionSupported());

    if (syncEnabled) {
      void hydrateBridgeSession(token);
    }
  }, [hydrateBridgeSession]);

  useEffect(() => {
    document.documentElement.lang = lang;
    speechService.setLanguage(lang);
  }, [lang]);

  useEffect(() => {
    setBrowserSpeechSupported(speechService.isSpeechRecognitionSupported());
  }, [speechMode, simulateOutage]);

  const clearElapsedTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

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

  // Worker / Live Doctor Sync prescription polling (every 2.5s)
  useEffect(() => {
    if (sessionState !== "waiting") return;
    return speechService.subscribeSessionUpdates(
      sessionToken,
      (lockedRx) => {
        setRx(lockedRx);
        setSyncFailed(false);
        setSessionState("care_plan");
      },
      (connected) => {
        setSyncFailed(!connected);
      }
    );
  }, [sessionState, sessionToken, speechMode, liveSync]);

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

  const handleToggleCardSpeak = useCallback(
    (item: RxItem) => {
      if (simulateOutage) return;
      speechService.stopSpeaking();
      setVoiceState("ready");
      const sentence = formatMedicineInstruction(item, lang);
      speechPlayback.toggle(item.id, sentence, lang);
    },
    [lang, simulateOutage, speechPlayback]
  );

  const startListening = useCallback(() => {
    setSpeechError(null);
    setCapturedTranscript(null);
    setInterimText("");
    setElapsedSec(0);
    clearElapsedTimer();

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
      onResult: (finalText) => {
        clearElapsedTimer();
        setVoiceState("processing");
        window.setTimeout(() => {
          setCapturedTranscript(finalText);
          setInterimText("");
          setVoiceState("ready");
        }, 220);
      },
      onCancel: () => {
        clearElapsedTimer();
        setInterimText("");
        setCapturedTranscript(null);
        setVoiceState("ready");
      },
      onError: (reason) => {
        clearElapsedTimer();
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
  }, [clearElapsedTimer, lang, simulateOutage, speechMode, speechPlayback, voice]);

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
    voice.cancelListening();
    speechService.cancelListening();
    setInterimText("");
    setCapturedTranscript(null);
    setVoiceState("ready");
  }, [clearElapsedTimer, voice]);

  const transitionTo = useCallback(
    (next: SessionState) => {
      clearElapsedTimer();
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
    [clearElapsedTimer, speechPlayback, voice]
  );

  const handleChangeLanguage = (nextLang: Language) => {
    speechPlayback.stop();
    speechService.stopSpeaking();
    setLang(nextLang);
    speechService.setLanguage(nextLang);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(LANG_STORAGE_KEY, nextLang);
    }
  };

  const handleAgreeConsent = () => {
    setDeletedNotice(false);
    void speechService.postConsent(sessionToken, CONSENT_VERSION);
    transitionTo("intake_chief");
  };

  const handleConfirmIntakeStep = (
    updated: Partial<IntakeData>,
    nextStage: SessionState
  ) => {
    const merged = { ...intake, ...updated };
    setIntake(merged);
    if (nextStage === "waiting") {
      void speechService.postIntake(sessionToken, merged);
    }
    transitionTo(nextStage);
  };

  const handleCompleteTapFallback = (updated: Partial<IntakeData>) => {
    const merged = { ...intake, ...updated };
    setIntake(merged);
    void speechService.postIntake(sessionToken, merged);
    transitionTo("waiting");
  };

  const handleRecordTeachback = (result: TeachbackResult) => {
    setTeachbackResults((prev) => {
      const rest = prev.filter((r) => r.rxId !== result.rxId);
      return [...rest, result];
    });
    void speechService.postTeachback(sessionToken, result);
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
    void speechService.postTeachback(sessionToken, {
      ...payload,
      language: lang,
    });
  };

  const handleDeleteSessionData = () => {
    void speechService.deleteSession(sessionToken);
    setIntake(INITIAL_INTAKE);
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

  const handleJumpStage = (
    stage: SessionState,
    rxVersion?: 1 | 2 | "meera"
  ) => {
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
      lang={lang}
      className={`app-backdrop${isDevanagari(lang) ? " devanagari-active" : ""}`}
    >
      <div className="app-shell">
        <TopBar
          state={sessionState}
          lang={lang}
          onChangeLanguage={handleChangeLanguage}
        />

        {syncFailed && (
          <div style={{ padding: "8px var(--s-4) 0" }}>
            <SyncBanner
              message={t.sync.disconnectedMsg}
              retryLabel={t.sync.retryBtn}
              onRetry={() => void hydrateBridgeSession(sessionToken)}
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
                deletedNotice={deletedNotice}
                onSpeak={(txt) => void speakAsync(txt)}
                onStopSpeaking={stopSpeaking}
                onAgree={handleAgreeConsent}
              />
            )}

            {(sessionState === "intake_chief" ||
              sessionState === "intake_q1" ||
              sessionState === "intake_q2") && (
              <IntakeScreen
                lang={lang}
                stage={sessionState}
                intake={intake}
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
                onCompleteTapFallback={handleCompleteTapFallback}
              />
            )}

            {sessionState === "waiting" && (
              <WaitingScreen
                lang={lang}
                sessionToken={sessionToken}
                intake={intake}
                liveSync={liveSync || speechMode === "worker"}
                onSimulateDoctorLock={() => {
                  setRx(MOCK_RX_V1);
                  transitionTo("care_plan");
                }}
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
                onToggleCardSpeak={handleToggleCardSpeak}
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
    </div>
  );
}
export default App;
