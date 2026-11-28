'use client';

import { useEffect, useState } from "react";
import {
  Activity,
  AlertCircle,
  Brain,
  Check,
  Droplet,
  HeartPulse,
  Thermometer,
  Volume2,
  VolumeX,
  Wind,
} from "lucide-react";
import type { IntakeData, SessionState, VoiceState } from "../types/vani.ts";
import {
  DURATION_CHIPS,
  INTAKE_PROMPTS,
  SYMPTOM_OPTIONS,
  extractChiefSymptoms,
  extractQ1Details,
  extractQ2Details,
} from "../lib/marathiTemplates.ts";
import { TranscriptConfirmCard } from "../components/TranscriptConfirmCard.tsx";
import { VoiceDock } from "../components/VoiceDock.tsx";

interface IntakeScreenProps {
  stage: Extract<SessionState, "intake_chief" | "intake_q1" | "intake_q2">;
  intake: IntakeData;
  voiceState: VoiceState;
  elapsedSec: number;
  audioLevel: number;
  interimText: string;
  capturedTranscript: string | null;
  speechAvailable: boolean;
  speechError: string | null;
  onSpeak: (text: string) => void;
  onStopSpeaking: () => void;
  onStartListening: () => void;
  onStopListening: (mockDefault?: string) => void;
  onCancelListening: () => void;
  onRetryTranscript: () => void;
  onConfirmStep: (updated: Partial<IntakeData>, nextStage: SessionState) => void;
  onCompleteTapFallback: (updated: Partial<IntakeData>) => void;
}

function getSymptomIcon(id: string) {
  switch (id) {
    case "fever":
      return <Thermometer size={24} strokeWidth={2} aria-hidden="true" />;
    case "cough":
      return <Wind size={24} strokeWidth={2} aria-hidden="true" />;
    case "sore_throat":
      return <Activity size={24} strokeWidth={2} aria-hidden="true" />;
    case "headache":
      return <Brain size={24} strokeWidth={2} aria-hidden="true" />;
    case "stomach_pain":
      return <HeartPulse size={24} strokeWidth={2} aria-hidden="true" />;
    case "bp_sugar":
    default:
      return <Droplet size={24} strokeWidth={2} aria-hidden="true" />;
  }
}

export function IntakeScreen({
  stage,
  intake,
  voiceState,
  elapsedSec,
  audioLevel,
  interimText,
  capturedTranscript,
  speechAvailable,
  speechError,
  onSpeak,
  onStopSpeaking,
  onStartListening,
  onStopListening,
  onCancelListening,
  onRetryTranscript,
  onConfirmStep,
  onCompleteTapFallback,
}: IntakeScreenProps) {
  const [tapFallbackOpen, setTapFallbackOpen] = useState(!speechAvailable);
  const [selectedSymptoms, setSelectedSymptoms] = useState<string[]>(
    intake.chiefSymptoms
  );
  const [selectedDuration, setSelectedDuration] = useState<string | null>(
    intake.durationLabel
  );

  const promptText =
    stage === "intake_chief"
      ? INTAKE_PROMPTS.chief
      : stage === "intake_q1"
        ? INTAKE_PROMPTS.q1
        : INTAKE_PROMPTS.q2;

  const mockDefault =
    stage === "intake_chief"
      ? "दोन दिवसांपासून ताप आहे आणि घसा दुखतोय"
      : stage === "intake_q1"
        ? "दोन दिवसांपासून ताप आहे"
        : "कोणतीही ॲलर्जी नाही, सध्या दुसऱ्या गोळ्या चालू नाहीत";

  useEffect(() => {
    if (!speechAvailable) {
      setTapFallbackOpen(true);
    }
  }, [speechAvailable]);

  useEffect(() => {
    if (speechAvailable) {
      onSpeak(promptText);
    }
    return () => {
      onStopSpeaking();
    };
    // Speak whenever the intake sub-step changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  const toggleSymptom = (labelMr: string) => {
    setSelectedSymptoms((prev) =>
      prev.includes(labelMr)
        ? prev.filter((item) => item !== labelMr)
        : [...prev, labelMr]
    );
  };

  const handleConfirmVoice = () => {
    const text = (capturedTranscript ?? "").trim();
    if (!text) return;

    if (stage === "intake_chief") {
      const syms = extractChiefSymptoms(text);
      onConfirmStep(
        {
          chiefTranscript: text,
          chiefSymptoms: syms.length > 0 ? syms : selectedSymptoms,
        },
        "intake_q1"
      );
      return;
    }

    if (stage === "intake_q1") {
      const q1 = extractQ1Details(text);
      onConfirmStep(
        {
          q1Transcript: text,
          durationLabel: q1.durationLabel,
          fever: q1.fever,
        },
        "intake_q2"
      );
      return;
    }

    const q2 = extractQ2Details(text);
    onConfirmStep(
      {
        q2Transcript: text,
        allergy: q2.allergy ?? "नाही",
        currentMeds: q2.currentMeds ?? "नाही",
      },
      "waiting"
    );
  };

  const handleTapSubmit = () => {
    const hasFever = selectedSymptoms.includes("ताप");
    onCompleteTapFallback({
      chiefSymptoms: selectedSymptoms,
      chiefTranscript:
        selectedSymptoms.length > 0
          ? selectedSymptoms.join(", ")
          : intake.chiefTranscript,
      durationLabel: selectedDuration ?? "१-२ दिवस",
      fever: hasFever ? "yes" : "no",
      q1Transcript: selectedDuration
        ? `${selectedDuration}${hasFever ? ", ताप आहे" : ""}`
        : intake.q1Transcript,
      usedTapFallback: true,
    });
  };

  const stepNum =
    stage === "intake_chief" ? "१ / ३" : stage === "intake_q1" ? "२ / ३" : "३ / ३";

  return (
    <>
      <main className="main-stage">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            flexWrap: "wrap",
          }}
        >
          <span
            style={{
              fontSize: "16px",
              fontWeight: 700,
              padding: "4px 12px",
              borderRadius: "var(--r-pill)",
              backgroundColor: "var(--canvas-deep)",
              border: "1px solid var(--border)",
            }}
          >
            प्रश्न {stepNum}
          </span>

          {voiceState === "vani_speaking" ? (
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <div className="speaking-chip" aria-live="polite">
                <span className="wave-bars" aria-hidden="true">
                  <span className="wave-bar" />
                  <span className="wave-bar" />
                  <span className="wave-bar" />
                </span>
                <span>वाणी बोलत आहे...</span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm-pill"
                onClick={onStopSpeaking}
                aria-label="थांबवा"
              >
                <VolumeX size={18} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-ghost btn-sm-pill"
              onClick={() => onSpeak(promptText)}
              disabled={!speechAvailable}
            >
              <Volume2 size={20} strokeWidth={2} aria-hidden="true" />
              <span>पुन्हा ऐका</span>
            </button>
          )}
        </div>

        <h1 className="prompt-marathi">{promptText}</h1>

        {(!speechAvailable || speechError) && (
          <div className="semantic-box semantic-warning" role="status">
            <div className="semantic-header" style={{ fontSize: "18px" }}>
              <AlertCircle size={22} strokeWidth={2} aria-hidden="true" />
              <span>
                {!speechAvailable
                  ? "आवाज सेवा उपलब्ध नाही — खालील चिन्हे निवडून पुढे जा."
                  : speechError}
              </span>
            </div>
          </div>
        )}

        {capturedTranscript && voiceState !== "listening" && (
          <TranscriptConfirmCard
            transcript={capturedTranscript}
            onReplay={() => onSpeak(capturedTranscript)}
            onRetry={onRetryTranscript}
            onConfirm={handleConfirmVoice}
          />
        )}

        {tapFallbackOpen && (
          <section
            className="paper-card"
            aria-label="लक्षणे आणि कालावधी निवडा"
            style={{ display: "flex", flexDirection: "column", gap: "16px" }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "8px",
              }}
            >
              <h2 className="section-title-mr" style={{ fontSize: "20px" }}>
                त्रास निवडा (स्पर्श करा)
              </h2>
            </div>

            <div className="symptom-grid">
              {SYMPTOM_OPTIONS.map((opt) => {
                const selected = selectedSymptoms.includes(opt.labelMr);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`symptom-card${selected ? " is-selected" : ""}`}
                    aria-pressed={selected}
                    onClick={() => toggleSymptom(opt.labelMr)}
                  >
                    {getSymptomIcon(opt.id)}
                    <span>{opt.labelMr}</span>
                  </button>
                );
              })}
            </div>

            <div>
              <p
                className="body-mr"
                style={{ fontWeight: 600, marginBottom: "8px" }}
              >
                किती दिवसांपासून?
              </p>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                  gap: "8px",
                }}
              >
                {DURATION_CHIPS.map((chip) => {
                  const active = selectedDuration === chip;
                  return (
                    <button
                      key={chip}
                      type="button"
                      className={`choice-chip${active ? " is-selected" : ""}`}
                      aria-pressed={active}
                      onClick={() => setSelectedDuration(chip)}
                      style={{ fontSize: "16px", padding: "8px 6px" }}
                    >
                      {chip}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              className="btn btn-primary btn-full"
              disabled={selectedSymptoms.length === 0}
              onClick={handleTapSubmit}
            >
              <span>डॉक्टरांना पाठवा</span>
              <Check size={20} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </section>
        )}
      </main>

      <VoiceDock
        voiceState={voiceState}
        elapsedSec={elapsedSec}
        audioLevel={audioLevel}
        interimText={interimText}
        speechAvailable={speechAvailable}
        onStartListening={onStartListening}
        onStopListening={() => onStopListening(mockDefault)}
        onCancelListening={onCancelListening}
        topSlot={
          voiceState !== "listening" ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm-pill"
              onClick={() => setTapFallbackOpen((v) => !v)}
            >
              {tapFallbackOpen
                ? "चिन्हे बंद करा"
                : "बोलता येत नाही? चिन्हे निवडा"}
            </button>
          ) : undefined
        }
      />
    </>
  );
}
