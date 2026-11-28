'use client';

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Hand,
  RefreshCw,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import type {
  DoseSlot,
  FoodRelation,
  RxVersion,
  SessionState,
  TeachbackAnswer,
  TeachbackResult,
  VoiceState,
} from "../types/vani.ts";
import {
  FOOD_LABELS,
  TEACHBACK_FEEDBACK,
  buildMedicineInstructionMr,
  buildTeachbackQuestionMr,
  buildWhatsAppShareUrl,
  evaluateTeachback,
  parseTeachbackTranscript,
  toMarathiDigits,
} from "../lib/marathiTemplates.ts";
import { MedFormIcon } from "../components/MedicineCard.tsx";
import { SunMoonStrip } from "../components/SunMoonStrip.tsx";
import { TranscriptConfirmCard } from "../components/TranscriptConfirmCard.tsx";
import { VoiceDock } from "../components/VoiceDock.tsx";

interface TeachBackScreenProps {
  mode: Extract<SessionState, "teachback" | "summary">;
  rx: RxVersion;
  sessionToken: string;
  results: TeachbackResult[];
  voiceState: VoiceState;
  elapsedSec: number;
  audioLevel: number;
  interimText: string;
  capturedTranscript: string | null;
  speechAvailable: boolean;
  onSpeakAsync: (text: string) => Promise<boolean>;
  onStopSpeaking: () => void;
  onStartListening: () => void;
  onStopListening: (mockDefault?: string) => void;
  onCancelListening: () => void;
  onRetryTranscript: () => void;
  onRecordResult: (result: TeachbackResult) => void;
  onFinishAll: () => void;
  onBackToCarePlan: () => void;
  onDeleteSessionData: () => void;
}

const FOOD_OPTIONS: FoodRelation[] = ["after", "before", "empty", "with"];

export function TeachBackScreen({
  mode,
  rx,
  sessionToken,
  results,
  voiceState,
  elapsedSec,
  audioLevel,
  interimText,
  capturedTranscript,
  speechAvailable,
  onSpeakAsync,
  onStopSpeaking,
  onStartListening,
  onStopListening,
  onCancelListening,
  onRetryTranscript,
  onRecordResult,
  onFinishAll,
  onBackToCarePlan,
  onDeleteSessionData,
}: TeachBackScreenProps) {
  const [medIndex, setMedIndex] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [phase, setPhase] = useState<
    "asking" | "pass" | "retry_once" | "flagged"
  >("asking");
  const [tapModeOpen, setTapModeOpen] = useState(!speechAvailable);
  const [tapSlots, setTapSlots] = useState<DoseSlot[]>([]);
  const [tapFood, setTapFood] = useState<FoodRelation | null>(null);
  const [revealStripDuringReplay, setRevealStripDuringReplay] = useState(false);

  const currentItem = rx.items[medIndex] ?? rx.items[0];
  const questionText = currentItem
    ? buildTeachbackQuestionMr(currentItem)
    : "";

  const mockDefaultAnswer =
    currentItem?.id === "rx-pan40"
      ? "सकाळी रिकाम्या पोटी"
      : "सकाळी आणि रात्री जेवणानंतर";

  useEffect(() => {
    if (!speechAvailable) {
      setTapModeOpen(true);
    }
  }, [speechAvailable]);

  useEffect(() => {
    if (mode !== "teachback" || !currentItem) return;
    setPhase("asking");
    setAttempts(0);
    setTapSlots([]);
    setTapFood(null);
    setRevealStripDuringReplay(false);

    if (speechAvailable) {
      onSpeakAsync(questionText);
    }
    return () => {
      onStopSpeaking();
    };
    // Ask question when moving to a new medicine
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [medIndex, mode]);

  const toggleTapSlot = (slot: DoseSlot) => {
    setTapSlots((prev) =>
      prev.includes(slot) ? prev.filter((s) => s !== slot) : [...prev, slot]
    );
  };

  const evaluateAnswer = async (
    answer: TeachbackAnswer,
    rawTranscript?: string
  ) => {
    if (!currentItem) return;
    const isCorrect = evaluateTeachback(currentItem, answer);
    const nextAttempts = attempts + 1;
    setAttempts(nextAttempts);

    if (isCorrect) {
      const outcome = attempts === 0 ? "pass" : "pass_after_replay";
      setPhase("pass");
      setRevealStripDuringReplay(true);
      onRecordResult({
        rxId: currentItem.id,
        drug: `${currentItem.drug} ${currentItem.strength}`,
        attempts: nextAttempts,
        outcome,
        lastTranscript: rawTranscript,
        lastAnswer: answer,
      });
      await onSpeakAsync(TEACHBACK_FEEDBACK.pass);
      return;
    }

    // Wrong answer
    if (attempts === 0) {
      // 1st Miss: Replay instruction once + reveal strip briefly + ask again
      setPhase("retry_once");
      setRevealStripDuringReplay(true);
      onRecordResult({
        rxId: currentItem.id,
        drug: `${currentItem.drug} ${currentItem.strength}`,
        attempts: nextAttempts,
        outcome: "retry_once",
        lastTranscript: rawTranscript,
        lastAnswer: answer,
      });
      await onSpeakAsync(TEACHBACK_FEEDBACK.retryOnce);
      await onSpeakAsync(buildMedicineInstructionMr(currentItem));
      setRevealStripDuringReplay(false);
      setTapSlots([]);
      setTapFood(null);
      await onSpeakAsync(questionText);
    } else {
      // 2nd Miss: Red flag & notify clinic
      setPhase("flagged");
      setRevealStripDuringReplay(true);
      onRecordResult({
        rxId: currentItem.id,
        drug: `${currentItem.drug} ${currentItem.strength}`,
        attempts: nextAttempts,
        outcome: "flagged",
        lastTranscript: rawTranscript,
        lastAnswer: answer,
      });
      await onSpeakAsync(TEACHBACK_FEEDBACK.flagged);
    }
  };

  const handleConfirmSpoken = () => {
    const text = (capturedTranscript ?? "").trim();
    if (!text) return;
    const parsed = parseTeachbackTranscript(text);
    onRetryTranscript();
    void evaluateAnswer(parsed, text);
  };

  const handleSubmitTap = () => {
    if (tapSlots.length === 0 || !tapFood) return;
    void evaluateAnswer({ slots: tapSlots, food: tapFood });
  };

  const handleNextMedicine = () => {
    onStopSpeaking();
    onRetryTranscript();
    if (medIndex + 1 < rx.items.length) {
      setMedIndex((idx) => idx + 1);
    } else {
      onFinishAll();
    }
  };

  if (mode === "summary") {
    const shareUrl = buildWhatsAppShareUrl(rx, sessionToken);
    return (
      <>
        <main className="main-stage">
          <h1 className="prompt-marathi">तपासणी पूर्ण झाली</h1>

          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {rx.items.map((item) => {
              const res = results.find((r) => r.rxId === item.id);
              const isFlagged = res?.outcome === "flagged";
              return (
                <div
                  key={item.id}
                  className={`semantic-box ${
                    isFlagged ? "semantic-danger" : "semantic-success"
                  }`}
                >
                  <div className="semantic-header">
                    {isFlagged ? (
                      <AlertTriangle size={24} strokeWidth={2.2} aria-hidden="true" />
                    ) : (
                      <CheckCircle2 size={24} strokeWidth={2.2} aria-hidden="true" />
                    )}
                    <span>
                      {item.drug} {item.strength}
                    </span>
                  </div>
                  <p
                    className="body-mr"
                    style={{
                      color: isFlagged ? "var(--danger)" : "var(--success)",
                      fontWeight: 600,
                    }}
                  >
                    {isFlagged
                      ? "डॉक्टर किंवा फार्मसिस्टना विचारा"
                      : "समजले ✓"}
                  </p>
                </div>
              );
            })}
          </div>

          <a
            href={shareUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-ghost btn-full"
          >
            <Share2 size={20} strokeWidth={2} aria-hidden="true" />
            <span>कुटुंबाला पाठवा</span>
          </a>

          <div style={{ display: "flex", justifyContent: "center" }}>
            <button
              type="button"
              className="link-quiet"
              onClick={onDeleteSessionData}
            >
              <Trash2 size={18} strokeWidth={2} aria-hidden="true" />
              <span>माझी माहिती हटवा</span>
            </button>
          </div>
        </main>

        <div className="bottom-dock">
          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={onBackToCarePlan}
          >
            <span>पुन्हा औषधे पहा</span>
          </button>
        </div>
      </>
    );
  }

  const isFinishedThisMed = phase === "pass" || phase === "flagged";
  const hasMoreMeds = medIndex + 1 < rx.items.length;

  return (
    <>
      <main className="main-stage">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "10px",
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
            औषध {toMarathiDigits(medIndex + 1)} /{" "}
            {toMarathiDigits(rx.items.length)}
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
              onClick={() => onSpeakAsync(questionText)}
              disabled={!speechAvailable}
            >
              <Volume2 size={20} strokeWidth={2} aria-hidden="true" />
              <span>पुन्हा ऐका</span>
            </button>
          )}
        </div>

        {/* Target Medicine Header Card (answers hidden initially) */}
        <section className="white-card" aria-label="तपासणीचे औषध">
          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            <div
              style={{
                width: "48px",
                height: "48px",
                borderRadius: "var(--r-lg)",
                backgroundColor: "var(--canvas)",
                border: "1px solid var(--border)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <MedFormIcon form={currentItem.form} />
            </div>
            <div>
              <h1
                style={{
                  margin: 0,
                  fontSize: "22px",
                  fontWeight: 700,
                  fontFamily: "var(--font-body)",
                  color: "var(--ink-darkest)",
                }}
              >
                {currentItem.drug} {currentItem.strength}
              </h1>
            </div>
          </div>

          {revealStripDuringReplay && (
            <div style={{ marginTop: "16px", display: "flex", flexDirection: "column", gap: "10px" }}>
              <SunMoonStrip activeSlots={currentItem.slots} />
              <p className="body-mr" style={{ fontWeight: 600 }}>
                {buildMedicineInstructionMr(currentItem)}
              </p>
            </div>
          )}
        </section>

        <h2 className="prompt-marathi" style={{ fontSize: "23px" }}>
          {questionText}
        </h2>

        {/* Outcome Banners */}
        {phase === "pass" && (
          <div className="semantic-box semantic-success" role="status">
            <div className="semantic-header">
              <CheckCircle2 size={24} strokeWidth={2.4} aria-hidden="true" />
              <span>{TEACHBACK_FEEDBACK.pass}</span>
            </div>
          </div>
        )}

        {phase === "retry_once" && (
          <div className="semantic-box semantic-warning" role="status">
            <div className="semantic-header">
              <RefreshCw size={22} strokeWidth={2.2} aria-hidden="true" />
              <span>{TEACHBACK_FEEDBACK.retryOnce}</span>
            </div>
            <p className="body-mr" style={{ color: "var(--warning)" }}>
              कृपया पुन्हा एकदा सांगा किंवा खाली स्पर्श करून निवडा.
            </p>
          </div>
        )}

        {phase === "flagged" && (
          <div className="semantic-box semantic-danger" role="alert">
            <div className="semantic-header">
              <AlertTriangle size={24} strokeWidth={2.2} aria-hidden="true" />
              <span>डॉक्टर किंवा फार्मसिस्टना विचारा</span>
            </div>
            <p className="body-mr" style={{ color: "var(--danger)", fontWeight: 500 }}>
              {TEACHBACK_FEEDBACK.flagged}
            </p>
          </div>
        )}

        {/* Spoken Answer Confirmation Card */}
        {!isFinishedThisMed &&
          capturedTranscript &&
          voiceState !== "listening" && (
            <TranscriptConfirmCard
              transcript={capturedTranscript}
              onReplay={() => onSpeakAsync(capturedTranscript)}
              onRetry={onRetryTranscript}
              onConfirm={handleConfirmSpoken}
            />
          )}

        {/* Interactive Tap-on-Strip Fallback (TB-2) */}
        {!isFinishedThisMed && tapModeOpen && (
          <section
            className="paper-card"
            aria-label="स्पर्श करून उत्तर द्या"
            style={{ display: "flex", flexDirection: "column", gap: "16px" }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <Hand size={20} strokeWidth={2} aria-hidden="true" />
              <strong style={{ fontSize: "19px" }}>
                वेळ आणि जेवण निवडा
              </strong>
            </div>

            <SunMoonStrip
              activeSlots={tapSlots}
              interactive
              onToggleSlot={toggleTapSlot}
            />

            <div className="food-grid">
              {FOOD_OPTIONS.map((food) => {
                const selected = tapFood === food;
                return (
                  <button
                    key={food}
                    type="button"
                    className={`choice-chip${selected ? " is-selected" : ""}`}
                    aria-pressed={selected}
                    onClick={() => setTapFood(food)}
                  >
                    {FOOD_LABELS[food]}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className="btn btn-primary btn-full"
              disabled={tapSlots.length === 0 || !tapFood}
              onClick={handleSubmitTap}
            >
              <span>उत्तर तपासा</span>
              <Check size={20} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </section>
        )}
      </main>

      {isFinishedThisMed ? (
        <div className="bottom-dock">
          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={handleNextMedicine}
          >
            <span>{hasMoreMeds ? "पुढचे औषध" : "सारांश पहा"}</span>
            <ArrowRight size={20} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <VoiceDock
          voiceState={voiceState}
          elapsedSec={elapsedSec}
          audioLevel={audioLevel}
          interimText={interimText}
          speechAvailable={speechAvailable}
          onStartListening={onStartListening}
          onStopListening={() => onStopListening(mockDefaultAnswer)}
          onCancelListening={onCancelListening}
          topSlot={
            voiceState !== "listening" ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm-pill"
                onClick={() => setTapModeOpen((v) => !v)}
              >
                {tapModeOpen
                  ? "स्पर्श पर्याय बंद करा"
                  : "स्पर्श करून उत्तर द्या"}
              </button>
            ) : undefined
          }
        />
      )}
    </>
  );
}
