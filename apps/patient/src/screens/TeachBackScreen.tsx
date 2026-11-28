import { useEffect, useState } from "react";
import {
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
  RxItem,
  RxVersion,
  SessionState,
  TeachbackAnswer,
  TeachbackResult,
  VoiceState,
} from "../types/vani.ts";
import { TRANSLATIONS, type Language } from "../lib/i18n.ts";
import {
  downloadPrescriptionICS,
  type IcsMedicineInput,
} from "../lib/icsGenerator.ts";
import {
  evaluateTeachback,
  normalizeSlots,
  parseTeachbackTranscript,
} from "../lib/marathiTemplates.ts";
import { resolveTeachbackAttempt } from "../lib/teachbackState.ts";
import {
  MedFormIcon,
  buildLocalizedWhatsAppShareUrl,
  formatDigits,
  formatMedicineInstruction,
  formatSlotsText,
  formatTeachbackQuestion,
} from "../components/MedicineCard.tsx";
import { SunMoonStrip } from "../components/SunMoonStrip.tsx";
import { TranscriptConfirmCard } from "../components/TranscriptConfirmCard.tsx";
import { VoiceDock } from "../components/VoiceDock.tsx";
import {
  EscalationCard,
  type MissedMedicineItem,
} from "../components/EscalationCard.tsx";
import { ReminderSetup } from "../components/ReminderSetup.tsx";

interface TeachBackScreenProps {
  lang: Language;
  mode: Extract<SessionState, "teachback" | "summary">;
  rx: RxVersion;
  sessionToken: string;
  results: TeachbackResult[];
  voiceState: VoiceState;
  elapsedSec: number;
  audioLevel: number;
  levels?: number[];
  interimText: string;
  capturedTranscript: string | null;
  speechAvailable: boolean;
  speechError: string | null;
  onSpeakAsync: (text: string) => Promise<boolean>;
  onStopSpeaking: () => void;
  onStartListening: () => void;
  onStopListening: (mockDefault?: string) => void;
  onCancelListening: () => void;
  onRetryTranscript: () => void;
  onRecordResult: (result: TeachbackResult) => void;
  onReportTeachbackSummary: (payload: {
    result?: TeachbackResult;
    status: "passed" | "needs_followup";
    missedMedicines?: Array<{
      medicineName: string;
      attempts: number;
      lastAnswer?: string;
      reason?: string;
    }>;
    completedAt?: string;
  }) => void;
  onFinishAll: () => void;
  onBackToCarePlan: () => void;
  onDeleteSessionData: () => void;
}

const FOOD_OPTIONS: FoodRelation[] = ["after", "before", "empty", "with"];

const HI_MORNING = ["सुबह", "सवेरे", "नाश्ते"];
const HI_AFTERNOON = ["दोपहर"];
const HI_NIGHT = ["रात", "सोते समय", "शाम"];
const HI_TWICE = ["दो बार", "सुबह शाम"];
const HI_THRICE = ["तीन बार", "तीनों समय"];
const HI_EMPTY = ["खाली पेट"];
const HI_AFTER = ["खाने के बाद", "भोजन के बाद"];
const HI_BEFORE = ["खाने से पहले", "भोजन से पहले"];
const HI_WITH = ["खाने के साथ", "भोजन के साथ"];

function parseLocalizedTeachback(rawText: string, lang: Language): TeachbackAnswer {
  const base = parseTeachbackTranscript(rawText);
  if (lang !== "hi") {
    return base;
  }

  const normalized = rawText.trim().toLowerCase().replace(/[.,!?।]/g, " ");
  const slots = new Set<DoseSlot>(base.slots);

  if (HI_THRICE.some((kw) => normalized.includes(kw))) {
    slots.add("M");
    slots.add("A");
    slots.add("N");
  } else {
    if (HI_TWICE.some((kw) => normalized.includes(kw))) {
      slots.add("M");
      slots.add("N");
    }
    if (HI_MORNING.some((kw) => normalized.includes(kw))) slots.add("M");
    if (HI_AFTERNOON.some((kw) => normalized.includes(kw))) slots.add("A");
    if (HI_NIGHT.some((kw) => normalized.includes(kw))) slots.add("N");
  }

  let food: FoodRelation | null = base.food;
  if (HI_EMPTY.some((kw) => normalized.includes(kw))) {
    food = "empty";
  } else if (HI_AFTER.some((kw) => normalized.includes(kw))) {
    food = "after";
  } else if (HI_BEFORE.some((kw) => normalized.includes(kw))) {
    food = "before";
  } else if (HI_WITH.some((kw) => normalized.includes(kw))) {
    food = "with";
  }

  return {
    slots: normalizeSlots(Array.from(slots)),
    food,
  };
}

function buildDailyScheduleLines(items: RxItem[], lang: Language): string[] {
  const slotDefs: Array<{ key: DoseSlot; time: string }> = [
    { key: "M", time: "08:00" },
    { key: "A", time: "13:00" },
    { key: "N", time: "21:00" },
  ];
  const slotLabels = TRANSLATIONS[lang].carePlan.slotLabels;

  return slotDefs
    .map(({ key, time }) => {
      const meds = items
        .filter((item) => item.slots.includes(key))
        .map((item) => `${item.drug} ${item.strength}`.trim());
      if (meds.length === 0) return null;
      return `${time} · ${slotLabels[key]} — ${meds.join(", ")}`;
    })
    .filter((line): line is string => Boolean(line));
}

function toIcsInput(item: RxItem): IcsMedicineInput {
  return {
    name: item.drug,
    dosage: item.strength,
    frequency: `${item.slots.includes("M") ? 1 : 0}-${
      item.slots.includes("A") ? 1 : 0
    }-${item.slots.includes("N") ? 1 : 0}`,
    durationDays: item.days,
    timing: item.slots,
  };
}

const SCREEN_LABELS: Record<
  Language,
  {
    medBadge: string;
    tapBtnOpen: string;
    tapBtnClose: string;
    tapHeading: string;
    checkAnswerBtn: string;
    backToPlanBtn: string;
    passedLabel: string;
  }
> = {
  mr: {
    medBadge: "औषध",
    tapBtnOpen: "स्पर्श करून उत्तर द्या",
    tapBtnClose: "स्पर्श पर्याय बंद करा",
    tapHeading: "वेळ आणि जेवण निवडा",
    checkAnswerBtn: "उत्तर तपासा",
    backToPlanBtn: "पुन्हा औषधे पहा",
    passedLabel: "समजले ✓",
  },
  hi: {
    medBadge: "दवाई",
    tapBtnOpen: "टैप करके उत्तर दें",
    tapBtnClose: "टैप विकल्प बंद करें",
    tapHeading: "समय और भोजन चुनें",
    checkAnswerBtn: "उत्तर जाँचें",
    backToPlanBtn: "दवाइयाँ फिर देखें",
    passedLabel: "समझ आ गया ✓",
  },
  en: {
    medBadge: "Medicine",
    tapBtnOpen: "Answer by tapping",
    tapBtnClose: "Hide tap choices",
    tapHeading: "Choose timing & food",
    checkAnswerBtn: "Check answer",
    backToPlanBtn: "Back to medicine plan",
    passedLabel: "Understood ✓",
  },
};

export function TeachBackScreen({
  lang,
  mode,
  rx,
  sessionToken,
  results,
  voiceState,
  elapsedSec,
  audioLevel,
  levels,
  interimText,
  capturedTranscript,
  speechAvailable,
  speechError,
  onSpeakAsync,
  onStopSpeaking,
  onStartListening,
  onStopListening,
  onCancelListening,
  onRetryTranscript,
  onRecordResult,
  onReportTeachbackSummary,
  onFinishAll,
  onBackToCarePlan,
  onDeleteSessionData,
}: TeachBackScreenProps) {
  const t = TRANSLATIONS[lang];
  const tbT = t.teachback;
  const escT = t.escalation;
  const remT = t.reminders;
  const cpT = t.carePlan;
  const voiceT = t.voice;
  const labels = SCREEN_LABELS[lang];

  const [medIndex, setMedIndex] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [phase, setPhase] = useState<"asking" | "pass" | "retry_once">("asking");
  const [escalatedMissed, setEscalatedMissed] = useState<
    MissedMedicineItem[] | null
  >(null);
  const [tapModeOpen, setTapModeOpen] = useState(!speechAvailable);
  const [tapSlots, setTapSlots] = useState<DoseSlot[]>([]);
  const [tapFood, setTapFood] = useState<FoodRelation | null>(null);
  const [revealStripDuringReplay, setRevealStripDuringReplay] = useState(false);

  const currentItem = rx.items[medIndex] ?? rx.items[0];
  const questionText = currentItem
    ? formatTeachbackQuestion(currentItem, lang)
    : "";

  const mockDefaultAnswer =
    currentItem?.id === "rx-pan40"
      ? lang === "en"
        ? "Morning empty stomach"
        : lang === "hi"
          ? "सुबह खाली पेट"
          : "सकाळी रिकाम्या पोटी"
      : lang === "en"
        ? "Morning and night after food"
        : lang === "hi"
          ? "सुबह और रात खाने के बाद"
          : "सकाळी आणि रात्री जेवणानंतर";

  useEffect(() => {
    if (!speechAvailable) {
      setTapModeOpen(true);
    }
  }, [speechAvailable]);

  useEffect(() => {
    if (mode !== "teachback" || !currentItem || escalatedMissed) return;
    setPhase("asking");
    setAttempts(0);
    setTapSlots([]);
    setTapFood(null);
    setRevealStripDuringReplay(false);

    if (speechAvailable) {
      void onSpeakAsync(questionText);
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
    const transition = resolveTeachbackAttempt({
      isCorrect,
      priorAttempts: attempts,
      medIndex,
      totalMedicines: rx.items.length,
    });
    const nextAttempts = transition.nextAttempts;
    setAttempts(nextAttempts);

    const medLabel = `${currentItem.drug} ${currentItem.strength}`.trim();

    if (transition.phase === "pass") {
      setPhase("pass");
      setRevealStripDuringReplay(transition.shouldRevealStrip);

      const passResult: TeachbackResult = {
        rxId: currentItem.id,
        drug: medLabel,
        attempts: nextAttempts,
        outcome: transition.outcome,
        lastTranscript: rawTranscript,
        lastAnswer: answer,
      };
      onRecordResult(passResult);

      if (transition.nextStatus === "passed") {
        onReportTeachbackSummary({
          result: passResult,
          status: "passed",
          completedAt: new Date().toISOString(),
        });
      }

      await onSpeakAsync(tbT.passTitle);
      return;
    }

    // 1st Incorrect Answer -> warning banner + simplified localized explanation + TTS replay, allow 1 retry
    if (transition.phase === "retry_once") {
      setPhase("retry_once");
      setRevealStripDuringReplay(transition.shouldRevealStrip);
      onRecordResult({
        rxId: currentItem.id,
        drug: medLabel,
        attempts: nextAttempts,
        outcome: transition.outcome,
        lastTranscript: rawTranscript,
        lastAnswer: answer,
      });

      const simplifiedInstruction = formatMedicineInstruction(currentItem, lang);
      setTapSlots([]);
      setTapFood(null);
      await onSpeakAsync(`${tbT.retryTitle}. ${simplifiedInstruction}`);
      return;
    }

    // 2nd Incorrect Answer for the same medicine -> immediately exit quiz loop & show EscalationCard
    const tapSummary =
      answer.slots.length > 0 && answer.food
        ? `${formatSlotsText(answer.slots, lang)} · ${cpT.foodLabels[answer.food]}`
        : undefined;
    const missedItem: MissedMedicineItem = {
      medicineName: medLabel,
      attempts: nextAttempts,
      lastAnswer: rawTranscript || tapSummary,
    };

    const flaggedResult: TeachbackResult = {
      rxId: currentItem.id,
      drug: medLabel,
      attempts: nextAttempts,
      outcome: transition.outcome,
      lastTranscript: rawTranscript,
      lastAnswer: answer,
    };

    onRecordResult(flaggedResult);
    onReportTeachbackSummary({
      result: flaggedResult,
      status: "needs_followup",
      missedMedicines: [
        {
          ...missedItem,
          reason: "teachback_2_strikes",
        },
      ],
    });
    setEscalatedMissed([missedItem]);
    await onSpeakAsync(`${escT.title}. ${escT.body}`);
  };

  const handleConfirmSpoken = () => {
    const text = (capturedTranscript ?? "").trim();
    if (!text) return;
    const parsed = parseLocalizedTeachback(text, lang);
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

  const shareUrl = buildLocalizedWhatsAppShareUrl(rx, sessionToken, lang);

  // 2-strike immediate escalation exit
  if (escalatedMissed) {
    return (
      <>
        <main className="main-stage">
          <EscalationCard
            missedMedicines={escalatedMissed}
            badgeLabel={escT.badgeLabel}
            title={escT.title}
            body={escT.body}
            callClinicLabel={escT.callClinicBtn}
            shareWhatsAppLabel={escT.shareWhatsAppBtn}
            clinicPhone={escT.clinicPhone}
            whatsappUrl={shareUrl}
          />

          <div style={{ display: "flex", justifyContent: "center" }}>
            <button
              type="button"
              className="link-quiet"
              onClick={onDeleteSessionData}
            >
              <Trash2 size={18} strokeWidth={2} aria-hidden="true" />
              <span>{cpT.deleteDataBtn}</span>
            </button>
          </div>
        </main>

        <div className="bottom-dock">
          <button
            type="button"
            className="btn btn-ghost btn-full"
            onClick={() => {
              onStopSpeaking();
              onBackToCarePlan();
            }}
          >
            <span>{labels.backToPlanBtn}</span>
          </button>
        </div>
      </>
    );
  }

  // All questions passed -> Summary + ReminderSetup
  if (mode === "summary") {
    const scheduleLines = buildDailyScheduleLines(rx.items, lang);
    const icsMeds = rx.items.map(toIcsInput);

    return (
      <>
        <main className="main-stage">
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <h1 className="prompt-marathi">{tbT.summaryTitle}</h1>
            <p className="body-mr">{tbT.summaryPassedBody}</p>
          </div>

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
                    <CheckCircle2 size={24} strokeWidth={2.2} aria-hidden="true" />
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
                    {labels.passedLabel}
                  </p>
                </div>
              );
            })}
          </div>

          <ReminderSetup
            title={remT.title}
            subtitle={remT.subtitle}
            scheduleHeading={remT.scheduleHeading}
            enableAlertsLabel={remT.enableAlertsBtn}
            alertsEnabledLabel={remT.alertsEnabledLabel}
            alertsDeniedLabel={remT.alertsDeniedLabel}
            alertsUnsupportedLabel={remT.alertsUnsupportedLabel}
            addCalendarLabel={remT.addCalendarBtn}
            scheduleLines={scheduleLines}
            onDownloadCalendar={() => downloadPrescriptionICS(sessionToken, icsMeds)}
          />

          <a
            href={shareUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-ghost btn-full"
          >
            <Share2 size={20} strokeWidth={2} aria-hidden="true" />
            <span>{cpT.shareFamilyBtn}</span>
          </a>

          <div style={{ display: "flex", justifyContent: "center" }}>
            <button
              type="button"
              className="link-quiet"
              onClick={onDeleteSessionData}
            >
              <Trash2 size={18} strokeWidth={2} aria-hidden="true" />
              <span>{cpT.deleteDataBtn}</span>
            </button>
          </div>
        </main>

        <div className="bottom-dock">
          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={onBackToCarePlan}
          >
            <span>{labels.backToPlanBtn}</span>
          </button>
        </div>
      </>
    );
  }

  const isFinishedThisMed = phase === "pass";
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
              color: "var(--ink)",
            }}
          >
            {labels.medBadge} {formatDigits(medIndex + 1, lang)} /{" "}
            {formatDigits(rx.items.length, lang)}
          </span>

          {voiceState === "vani_speaking" ? (
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <div className="speaking-chip" aria-live="polite">
                <span className="wave-bars" aria-hidden="true">
                  <span className="wave-bar" />
                  <span className="wave-bar" />
                  <span className="wave-bar" />
                </span>
                <span>{t.consent.listeningLabel}</span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm-pill"
                onClick={onStopSpeaking}
                aria-label={t.consent.stopBtn}
              >
                <VolumeX size={18} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-ghost btn-sm-pill"
              onClick={() => void onSpeakAsync(questionText)}
              disabled={!speechAvailable}
            >
              <Volume2 size={20} strokeWidth={2} aria-hidden="true" />
              <span>{t.intake.replayBtn}</span>
            </button>
          )}
        </div>

        {/* Target Medicine Header Card */}
        <section className="paper-card" aria-label={labels.medBadge}>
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
            <div
              style={{
                marginTop: "16px",
                display: "flex",
                flexDirection: "column",
                gap: "10px",
              }}
            >
              <SunMoonStrip activeSlots={currentItem.slots} />
              <p className="body-mr" style={{ fontWeight: 600 }}>
                {formatMedicineInstruction(currentItem, lang)}
              </p>
            </div>
          )}
        </section>

        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
          <h2 className="prompt-marathi" style={{ fontSize: "23px" }}>
            {questionText}
          </h2>
          <p className="body-mr" style={{ fontSize: "16px", color: "var(--ink)" }}>
            {tbT.questionHint}
          </p>
        </div>

        {/* Outcome Banners */}
        {phase === "pass" && (
          <div className="semantic-box semantic-success" role="status">
            <div className="semantic-header">
              <CheckCircle2 size={24} strokeWidth={2.4} aria-hidden="true" />
              <span>{tbT.passTitle}</span>
            </div>
            <p className="body-mr" style={{ color: "var(--success)" }}>
              {tbT.passBody}
            </p>
          </div>
        )}

        {phase === "retry_once" && (
          <div className="semantic-box semantic-warning" role="status">
            <div className="semantic-header">
              <RefreshCw size={22} strokeWidth={2.2} aria-hidden="true" />
              <span>{tbT.retryTitle}</span>
            </div>
            <p className="body-mr" style={{ color: "var(--warning)" }}>
              {tbT.retryBody}
            </p>
            <p
              className="body-mr"
              style={{ color: "var(--ink)", fontWeight: 700 }}
            >
              {formatMedicineInstruction(currentItem, lang)}
            </p>
          </div>
        )}

        {/* Spoken Answer Confirmation Card */}
        {!isFinishedThisMed &&
          capturedTranscript &&
          voiceState !== "listening" && (
            <TranscriptConfirmCard
              transcript={capturedTranscript}
              label={t.intake.confirmTitle}
              onReplay={() => void onSpeakAsync(capturedTranscript)}
              onRetry={onRetryTranscript}
              onConfirm={handleConfirmSpoken}
            />
          )}

        {/* Interactive Tap-on-Strip Fallback */}
        {!isFinishedThisMed && tapModeOpen && (
          <section
            className="paper-card"
            aria-label={labels.tapHeading}
            style={{ display: "flex", flexDirection: "column", gap: "16px" }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <Hand size={20} strokeWidth={2} aria-hidden="true" />
              <strong style={{ fontSize: "19px" }}>{labels.tapHeading}</strong>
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
                    {cpT.foodLabels[food]}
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
              <span>{labels.checkAnswerBtn}</span>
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
            <span>{hasMoreMeds ? tbT.nextMedBtn : tbT.finishBtn}</span>
            <ArrowRight size={20} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <VoiceDock
          voiceState={voiceState}
          elapsedSec={elapsedSec}
          audioLevel={audioLevel}
          levels={levels}
          interimText={interimText}
          speechAvailable={speechAvailable}
          voiceErrorHint={speechError}
          labels={voiceT}
          speakingLabel={t.consent.listeningLabel}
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
                {tapModeOpen ? labels.tapBtnClose : labels.tapBtnOpen}
              </button>
            ) : undefined
          }
        />
      )}
    </>
  );
}
