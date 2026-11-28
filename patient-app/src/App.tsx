'use client';

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  IntakeData,
  RxVersion,
  SessionState,
  SpeechEngineMode,
  TeachbackResult,
  VoiceState,
} from "./types/vani.ts";
import { CONSENT_VERSION } from "./lib/marathiTemplates.ts";
import { MOCK_RX_V1, MOCK_RX_V2 } from "./lib/mockData.ts";
import { speechService } from "./lib/speechService.ts";
import { TopBar } from "./components/TopBar.tsx";
import { DemoDrawer } from "./components/DemoDrawer.tsx";
import { ConsentScreen } from "./screens/ConsentScreen.tsx";
import { IntakeScreen } from "./screens/IntakeScreen.tsx";
import { WaitingScreen } from "./screens/WaitingScreen.tsx";
import { CarePlanScreen } from "./screens/CarePlanScreen.tsx";
import { TeachBackScreen } from "./screens/TeachBackScreen.tsx";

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

export function App() {
  const [sessionToken, setSessionToken] = useState<string>("vn_demo_8421");
  const [sessionState, setSessionState] = useState<SessionState>("consent");
  const [intake, setIntake] = useState<IntakeData>(INITIAL_INTAKE);
  const [rx, setRx] = useState<RxVersion>(MOCK_RX_V1);
  const [teachbackResults, setTeachbackResults] = useState<TeachbackResult[]>(
    []
  );
  const [deletedNotice, setDeletedNotice] = useState(false);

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
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    setSessionToken(resolveSessionToken());
    setDemoOpen(shouldAutoOpenDemo());
  }, []);

  const timerRef = useRef<number | null>(null);
  const speechAvailable =
    mounted && !simulateOutage && speechService.isSpeechRecognitionSupported();

  const clearElapsedTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearElapsedTimer();
      speechService.stopSpeaking();
      speechService.cancelListening();
    };
  }, [clearElapsedTimer]);

  // Worker mode live prescription push (WS + 5s polling fallback)
  useEffect(() => {
    if (sessionState !== "waiting") return;
    return speechService.subscribeSessionUpdates(sessionToken, (lockedRx) => {
      setRx(lockedRx);
      setSessionState("care_plan");
    });
  }, [sessionState, sessionToken]);

  const speakAsync = useCallback(async (text: string): Promise<boolean> => {
    speechService.cancelListening();
    setVoiceState("vani_speaking");
    const ok = await speechService.speak(text, {
      onStart: () => setVoiceState("vani_speaking"),
      onEnd: () =>
        setVoiceState((prev) => (prev === "vani_speaking" ? "ready" : prev)),
    });
    setVoiceState((prev) => (prev === "vani_speaking" ? "ready" : prev));
    return ok;
  }, []);

  const stopSpeaking = useCallback(() => {
    speechService.stopSpeaking();
    setVoiceState((prev) => (prev === "vani_speaking" ? "ready" : prev));
  }, []);

  const startListening = useCallback(() => {
    setSpeechError(null);
    setCapturedTranscript(null);
    setInterimText("");
    setElapsedSec(0);
    clearElapsedTimer();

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
        if (reason === "permission_denied") {
          setSpeechError("माइकची परवानगी नाही — खालील चिन्हे निवडा.");
        } else if (reason === "timeout") {
          setSpeechError("आवाज ऐकू आला नाही — पुन्हा प्रयत्न करा किंवा चिन्हे निवडा.");
        } else {
          setSpeechError("आवाज सेवा उपलब्ध नाही — खालील चिन्हे निवडा.");
        }
      },
    });
  }, [clearElapsedTimer]);

  const stopListening = useCallback((mockDefault?: string) => {
    setVoiceState("processing");
    speechService.stopListening(mockDefault);
  }, []);

  const cancelListening = useCallback(() => {
    clearElapsedTimer();
    speechService.cancelListening();
    setInterimText("");
    setCapturedTranscript(null);
    setVoiceState("ready");
  }, [clearElapsedTimer]);

  const transitionTo = useCallback(
    (next: SessionState) => {
      clearElapsedTimer();
      speechService.stopSpeaking();
      speechService.cancelListening();
      setCapturedTranscript(null);
      setInterimText("");
      setSpeechError(null);
      setVoiceState("ready");
      setSessionState(next);
    },
    [clearElapsedTimer]
  );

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

  const handleDeleteSessionData = () => {
    void speechService.deleteSession(sessionToken);
    setIntake(INITIAL_INTAKE);
    setTeachbackResults([]);
    setDeletedNotice(true);
    transitionTo("consent");
  };

  const handleChangeSpeechMode = (mode: SpeechEngineMode) => {
    setSpeechMode(mode);
    speechService.setMode(mode);
  };

  const handleToggleOutage = (down: boolean) => {
    setSimulateOutage(down);
    speechService.setSimulateOutage(down);
    if (down) {
      setVoiceState("ready");
    }
  };

  const handleJumpStage = (stage: SessionState, rxVersion?: 1 | 2) => {
    if (rxVersion === 1) setRx(MOCK_RX_V1);
    if (rxVersion === 2) setRx(MOCK_RX_V2);
    if (stage === "teachback") {
      setTeachbackResults([]);
    }
    transitionTo(stage);
  };

  const handleInjectTranscript = (text: string) => {
    speechService.stopSpeaking();
    speechService.cancelListening();
    setVoiceState("ready");
    setSpeechError(null);
    setCapturedTranscript(text);
  };

  return (
    <div className="app-backdrop">
      <div className="app-shell">
        <TopBar state={sessionState} />

        {sessionState === "consent" && (
          <ConsentScreen
            voiceState={voiceState}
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
            stage={sessionState}
            intake={intake}
            voiceState={voiceState}
            elapsedSec={elapsedSec}
            audioLevel={audioLevel}
            interimText={interimText}
            capturedTranscript={capturedTranscript}
            speechAvailable={speechAvailable}
            speechError={speechError}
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
            sessionToken={sessionToken}
            intake={intake}
            onSimulateDoctorLock={() => {
              setRx(MOCK_RX_V1);
              transitionTo("care_plan");
            }}
          />
        )}

        {sessionState === "care_plan" && (
          <CarePlanScreen
            rx={rx}
            sessionToken={sessionToken}
            voiceState={voiceState}
            speechAvailable={speechAvailable}
            onSpeakAsync={speakAsync}
            onStopSpeaking={stopSpeaking}
            onStartTeachBack={() => {
              setTeachbackResults([]);
              transitionTo("teachback");
            }}
            onDeleteSessionData={handleDeleteSessionData}
          />
        )}

        {(sessionState === "teachback" || sessionState === "summary") && (
          <TeachBackScreen
            mode={sessionState}
            rx={rx}
            sessionToken={sessionToken}
            results={teachbackResults}
            voiceState={voiceState}
            elapsedSec={elapsedSec}
            audioLevel={audioLevel}
            interimText={interimText}
            capturedTranscript={capturedTranscript}
            speechAvailable={speechAvailable}
            onSpeakAsync={speakAsync}
            onStopSpeaking={stopSpeaking}
            onStartListening={startListening}
            onStopListening={stopListening}
            onCancelListening={cancelListening}
            onRetryTranscript={() => setCapturedTranscript(null)}
            onRecordResult={handleRecordTeachback}
            onFinishAll={() => transitionTo("summary")}
            onBackToCarePlan={() => transitionTo("care_plan")}
            onDeleteSessionData={handleDeleteSessionData}
          />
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
