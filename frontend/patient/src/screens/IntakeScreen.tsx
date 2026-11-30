// purpose: Patient symptom intake screen supporting 3-step voice capture, tap fallback, and interactive chip confirmation.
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
import type {
  ConfirmDecision,
  IntakeData,
  IntakeEditAction,
  IntakeFunnelDraft,
  SessionState,
  TemplateLibrary,
  VoiceState,
} from "../types/vani.ts";
import { TRANSLATIONS, type Language } from "../lib/i18n.ts";
import {
  DURATION_CHIPS,
  SYMPTOM_OPTIONS,
  extractChiefSymptoms,
  extractQ1Details,
  extractQ2Details,
  toMarathiDigits,
} from "../lib/marathiTemplates.ts";
import {
  ChipConfirmCard,
  TranscriptConfirmCard,
} from "../components/TranscriptConfirmCard.tsx";
import { SkeletonLoader } from "../components/SkeletonLoader.tsx";
import { VoiceDock } from "../components/VoiceDock.tsx";

interface IntakeScreenProps {
  lang: Language;
  stage: Extract<
    SessionState,
    "intake_chief" | "intake_q1" | "intake_q2" | "intake_confirm"
  >;
  intake: IntakeData;
  funnelDraft: IntakeFunnelDraft | null;
  pendingEdits: IntakeEditAction[];
  templateLibrary: TemplateLibrary | null;
  isRefining: boolean;
  isConfirmingFunnel: boolean;
  voiceState: VoiceState;
  elapsedSec: number;
  audioLevel: number;
  levels?: number[];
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
  onFinalizeToRefine: (updated: Partial<IntakeData>) => void;
  onApplyChipEdit: (edit: IntakeEditAction) => void;
  onToggleFamilyAssist: (enabled: boolean) => void;
  onConfirmFunnel: (decision: ConfirmDecision) => void;
  onContinueUnconfirmed: () => void;
}

const SYMPTOM_LABEL_MAP: Record<Language, Record<string, string>> = {
  mr: {
    fever: "ताप",
    cough: "खोकला",
    sore_throat: "घसा दुखणे",
    headache: "डोकेदुखी",
    stomach_pain: "पोटदुखी",
    bp_sugar: "बीपी-शुगर",
  },
  hi: {
    fever: "बुखार",
    cough: "खांसी",
    sore_throat: "गले में दर्द",
    headache: "सिरदर्द",
    stomach_pain: "पेट दर्द",
    bp_sugar: "बीपी-शुगर",
  },
  en: {
    fever: "Fever",
    cough: "Cough",
    sore_throat: "Sore Throat",
    headache: "Headache",
    stomach_pain: "Stomach Pain",
    bp_sugar: "BP / Sugar",
  },
};

const DURATION_CHIPS_BY_LANG: Record<Language, readonly [string, string, string]> = {
  mr: DURATION_CHIPS,
  hi: ["1-2 दिन", "3-5 दिन", "1 सप्ताह+"],
  en: ["1-2 days", "3-5 days", "1 week+"],
};

const STEP_PREFIX: Record<Language, string> = {
  mr: "प्रश्न",
  hi: "सवाल",
  en: "Question",
};

const TAP_TOGGLE_LABELS: Record<Language, { open: string; close: string }> = {
  mr: { open: "बोलता येत नाही? चिन्हे निवडा", close: "चिन्हे बंद करा" },
  hi: { open: "बोलने में कठिनाई? चिह्न चुनें", close: "चिह्न बंद करें" },
  en: { open: "Prefer tapping? Choose icons", close: "Hide tap choices" },
};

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
  lang,
  stage,
  intake,
  funnelDraft,
  pendingEdits,
  templateLibrary,
  isRefining,
  isConfirmingFunnel,
  voiceState,
  elapsedSec,
  audioLevel,
  levels,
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
  onFinalizeToRefine,
  onApplyChipEdit,
  onToggleFamilyAssist,
  onConfirmFunnel,
  onContinueUnconfirmed,
}: IntakeScreenProps) {
  const t = TRANSLATIONS[lang].intake;
  const consentT = TRANSLATIONS[lang].consent;
  const voiceT = TRANSLATIONS[lang].voice;

  const [tapFallbackOpen, setTapFallbackOpen] = useState(!speechAvailable);
  const [selectedSymptoms, setSelectedSymptoms] = useState<string[]>(
    intake.chiefSymptoms
  );
  const [selectedDurationIdx, setSelectedDurationIdx] = useState<number | null>(
    intake.durationLabel
      ? DURATION_CHIPS.indexOf(
          intake.durationLabel as (typeof DURATION_CHIPS)[number]
        ) >= 0
        ? DURATION_CHIPS.indexOf(
            intake.durationLabel as (typeof DURATION_CHIPS)[number]
          )
        : 0
      : null
  );

  const promptText =
    stage === "intake_chief"
      ? t.chiefPrompt
      : stage === "intake_q1"
        ? t.q1Prompt
        : stage === "intake_q2"
          ? t.q2Prompt
          : t.chipConfirmTitle;

  const mockDefault =
    stage === "intake_chief"
      ? lang === "en"
        ? "I have fever and sore throat for two days"
        : lang === "hi"
          ? "दो दिन से बुखार है और गले में दर्द है"
          : "दोन दिवसांपासून ताप आहे आणि घसा दुखतोय"
      : stage === "intake_q1"
        ? lang === "en"
          ? "For two days, yes I have a fever"
          : lang === "hi"
            ? "दो दिन से बुखार है"
            : "दोन दिवसांपासून ताप आहे"
        : lang === "en"
          ? "No allergies and no other medicines"
          : lang === "hi"
            ? "कोई एलर्जी नहीं है, दूसरी गोलियां चालू नहीं हैं"
            : "कोणतीही ॲलर्जी नाही, सध्या दुसऱ्या गोळ्या चालू नाहीत";

  useEffect(() => {
    if (!speechAvailable) {
      setTapFallbackOpen(true);
    }
  }, [speechAvailable]);

  useEffect(() => {
    setSelectedSymptoms(intake.chiefSymptoms);
    setSelectedDurationIdx(
      intake.durationLabel
        ? DURATION_CHIPS.indexOf(
            intake.durationLabel as (typeof DURATION_CHIPS)[number]
          ) >= 0
          ? DURATION_CHIPS.indexOf(
              intake.durationLabel as (typeof DURATION_CHIPS)[number]
            )
          : 0
        : null
    );
  }, [intake.chiefSymptoms, intake.durationLabel, intake.chiefTranscript]);

  useEffect(() => {
    if (stage === "intake_confirm") {
      onStopSpeaking();
      return () => {
        onStopSpeaking();
      };
    }
    if (speechAvailable) {
      onSpeak(promptText);
    }
    return () => {
      onStopSpeaking();
    };
    // Auto-read question prompts only; NEVER auto-speak confirmation summary on intake_confirm
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  const toggleSymptom = (canonicalLabelMr: string) => {
    setSelectedSymptoms((prev) =>
      prev.includes(canonicalLabelMr)
        ? prev.filter((item) => item !== canonicalLabelMr)
        : [...prev, canonicalLabelMr]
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
    const noneLabel = lang === "mr" ? "नाही" : lang === "hi" ? "नहीं" : "None";
    onFinalizeToRefine({
      q2Transcript: text,
      allergy: q2.allergy ?? noneLabel,
      currentMeds: q2.currentMeds ?? noneLabel,
    });
  };

  const handleTapSubmit = () => {
    const hasFever = selectedSymptoms.includes("ताप");
    const chosenChips = DURATION_CHIPS_BY_LANG[lang];
    const durationText =
      selectedDurationIdx !== null
        ? chosenChips[selectedDurationIdx]
        : chosenChips[0];
    const localizedSymptomNames = SYMPTOM_OPTIONS.filter((opt) =>
      selectedSymptoms.includes(opt.labelMr)
    ).map((opt) => SYMPTOM_LABEL_MAP[lang][opt.id]);

    onFinalizeToRefine({
      chiefSymptoms: selectedSymptoms,
      chiefTranscript:
        localizedSymptomNames.length > 0
          ? localizedSymptomNames.join(", ")
          : intake.chiefTranscript,
      durationLabel: durationText,
      fever: hasFever ? "yes" : "no",
      q1Transcript: durationText,
      usedTapFallback: true,
    });
  };

  if (stage === "intake_confirm") {
    const durationPresets =
      templateLibrary?.durationPresets ?? DURATION_CHIPS_BY_LANG[lang];
    const presetSymptoms =
      templateLibrary?.presetSymptoms ??
      SYMPTOM_OPTIONS.map((opt) => SYMPTOM_LABEL_MAP[lang][opt.id]);

    return (
      <main className="main-stage" data-testid="intake-confirm-screen">
        {isRefining || !funnelDraft ? (
          <SkeletonLoader label={t.refiningLabel} />
        ) : (
          <ChipConfirmCard
            lang={lang}
            cleanMr={funnelDraft.cleanMr}
            chips={funnelDraft.chips}
            retries={funnelDraft.retries}
            hasEdits={pendingEdits.length > 0}
            familyAssist={funnelDraft.familyAssist}
            timedOutFallback={funnelDraft.timedOutFallback}
            isSubmitting={isConfirmingFunnel}
            durationPresets={durationPresets}
            presetSymptoms={presetSymptoms}
            onRemoveChip={(chipId) =>
              onApplyChipEdit({ op: "remove_chip", chipId })
            }
            onSelectDuration={(durationText) =>
              onApplyChipEdit({ op: "set_duration", durationText })
            }
            onAddSymptom={(value) =>
              onApplyChipEdit({ op: "add_symptom", value, kind: "associated" })
            }
            onToggleFamilyAssist={onToggleFamilyAssist}
            onApprove={() =>
              onConfirmFunnel(pendingEdits.length > 0 ? "edit" : "approve")
            }
            onReject={() => onConfirmFunnel("reject")}
            onContinueUnconfirmed={onContinueUnconfirmed}
          />
        )}
      </main>
    );
  }

  const stepNumRaw = stage === "intake_chief" ? "1 / 3" : stage === "intake_q1" ? "2 / 3" : "3 / 3";
  const stepNum = lang === "mr" ? toMarathiDigits(stepNumRaw) : stepNumRaw;
  const durationChips = DURATION_CHIPS_BY_LANG[lang];
  const effectiveErrorHint = !speechAvailable ? voiceT.unsupportedHint : speechError;

  return (
    <>
      <main className="main-stage" data-testid="intake-screen">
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
              color: "var(--ink)",
            }}
          >
            {STEP_PREFIX[lang]} {stepNum}
          </span>

          {voiceState === "vani_speaking" ? (
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <div className="speaking-chip" aria-live="polite">
                <span className="wave-bars" aria-hidden="true">
                  <span className="wave-bar" />
                  <span className="wave-bar" />
                  <span className="wave-bar" />
                </span>
                <span>{consentT.listeningLabel}</span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm-pill"
                onClick={onStopSpeaking}
                aria-label={consentT.stopBtn}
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
              <span>{t.replayBtn}</span>
            </button>
          )}
        </div>

        <h1 className="prompt-marathi">{promptText}</h1>

        {effectiveErrorHint && (
          <div className="semantic-box semantic-warning" role="status">
            <div className="semantic-header" style={{ fontSize: "18px" }}>
              <AlertCircle size={22} strokeWidth={2} aria-hidden="true" />
              <span>{effectiveErrorHint}</span>
            </div>
          </div>
        )}

        {capturedTranscript && voiceState !== "listening" && (
          <TranscriptConfirmCard
            transcript={capturedTranscript}
            label={t.confirmTitle}
            lang={lang}
            onReplay={() => onSpeak(capturedTranscript)}
            onRetry={onRetryTranscript}
            onConfirm={handleConfirmVoice}
          />
        )}

        {tapFallbackOpen && (
          <section
            className="paper-card"
            data-testid="tap-fallback-card"
            aria-label={t.tapFallbackTitle}
            style={{ display: "flex", flexDirection: "column", gap: "16px" }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
              <h2 className="section-title-mr" style={{ fontSize: "20px" }}>
                {t.tapFallbackTitle}
              </h2>
              <p className="body-mr" style={{ fontSize: "16px", color: "var(--ink)" }}>
                {t.tapFallbackHint}
              </p>
            </div>

            <div className="symptom-grid">
              {SYMPTOM_OPTIONS.map((opt) => {
                const selected = selectedSymptoms.includes(opt.labelMr);
                const label = SYMPTOM_LABEL_MAP[lang][opt.id] ?? opt.labelMr;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`symptom-opt-${opt.id}`}
                    className={`symptom-card${selected ? " is-selected" : ""}`}
                    aria-pressed={selected}
                    onClick={() => toggleSymptom(opt.labelMr)}
                  >
                    {getSymptomIcon(opt.id)}
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            <div>
              <p
                className="body-mr"
                style={{ fontWeight: 600, marginBottom: "8px" }}
              >
                {t.durationLabel}
              </p>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                  gap: "8px",
                }}
              >
                {durationChips.map((chip, idx) => {
                  const active = selectedDurationIdx === idx;
                  return (
                    <button
                      key={chip}
                      type="button"
                      data-testid={`duration-chip-${idx}`}
                      className={`choice-chip${active ? " is-selected" : ""}`}
                      aria-pressed={active}
                      onClick={() => setSelectedDurationIdx(idx)}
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
              data-testid="tap-fallback-submit"
              disabled={selectedSymptoms.length === 0}
              onClick={handleTapSubmit}
            >
              <span>{t.submitFallbackBtn}</span>
              <Check size={20} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </section>
        )}
      </main>

      <VoiceDock
        voiceState={voiceState}
        elapsedSec={elapsedSec}
        audioLevel={audioLevel}
        levels={levels}
        interimText={interimText}
        speechAvailable={speechAvailable}
        voiceErrorHint={speechError}
        labels={voiceT}
        speakingLabel={consentT.listeningLabel}
        onStartListening={onStartListening}
        onStopListening={() => onStopListening(mockDefault)}
        onCancelListening={onCancelListening}
        topSlot={
          voiceState !== "listening" ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm-pill"
              data-testid="tap-fallback-toggle"
              onClick={() => setTapFallbackOpen((v) => !v)}
            >
              {tapFallbackOpen
                ? TAP_TOGGLE_LABELS[lang].close
                : TAP_TOGGLE_LABELS[lang].open}
            </button>
          ) : undefined
        }
      />
    </>
  );
}
