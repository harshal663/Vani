// purpose: Patient teach-back verification quiz supporting tap and voice in mr/hi/en with 2-strike escalation.
/**
 * data-testid hooks:
 * - teachback-screen: Main quiz container for active teach-back
 * - teachback-med-index: Medicine progress badge ("Medicine 1 / N")
 * - teachback-tap-card: Interactive tap-on-strip card
 * - teachback-tap-toggle: Button in VoiceDock to toggle tap card
 * - teachback-slot-M | teachback-slot-A | teachback-slot-N: Dose slot buttons (via SunMoonStrip)
 * - teachback-food-after | teachback-food-before | teachback-food-empty | teachback-food-with: Food timing chips
 * - teachback-submit-btn: Submit tap answer button
 * - teachback-pass-banner: Correct answer confirmation banner
 * - teachback-retry-banner: 1st-miss simplified replay & retry banner
 * - teachback-needs-human-banner: 2nd-miss per-medicine review banner (patient still advances)
 * - teachback-next-btn: Advance to next medicine or finish to summary
 * - teachback-summary-screen: Final summary screen after all medicines complete
 * - teachback-escalation-card: EscalationCard shown in summary when >= 1 medicine is flagged
 * - teachback-reminder-setup: ReminderSetup shown in summary when all medicines pass
 */
import { useEffect, useReducer, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Hand,
  RefreshCw,
  RotateCcw,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { scoreTeachbackAnswer } from "@vani/templates";
import type { TtsAudioState } from "../lib/ttsClient.ts";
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
import { TRANSLATIONS, toLangCode, type Language } from "../lib/i18n.ts";
import {
  downloadPrescriptionICS,
  type IcsMedicineInput,
} from "../lib/icsGenerator.ts";
import {
  areSameItemIds,
  createInitialTeachbackState,
  resolveTeachbackAttempt,
  teachbackReducer,
} from "../lib/teachbackState.ts";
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
  ttsEnabled?: boolean;
  questionAudioStates?: Record<string, TtsAudioState>;
  onPlayQuestionAudio?: (item: RxItem, itemIndex: number) => Promise<boolean>;
  onReplayQuestionAudio?: (item: RxItem, itemIndex: number) => Promise<boolean>;
  onPreloadQuestionAudio?: (item: RxItem, itemIndex: number) => void;
  onPlayAffirmationAudio?: (
    promptId: "teachback_pass" | "teachback_retry" | "teachback_needs_human"
  ) => Promise<boolean>;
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

function formatResultAnswer(
  res: TeachbackResult,
  lang: Language
): string | undefined {
  if (res.lastTranscript && res.lastTranscript.trim().length > 0) {
    return res.lastTranscript;
  }
  if (
    res.lastAnswer &&
    res.lastAnswer.slots.length > 0 &&
    res.lastAnswer.food
  ) {
    const foodLabels = TRANSLATIONS[lang].carePlan.foodLabels;
    return `${formatSlotsText(res.lastAnswer.slots, lang)} · ${foodLabels[res.lastAnswer.food]}`;
  }
  return undefined;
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
  ttsEnabled = false,
  questionAudioStates = {},
  onPlayQuestionAudio,
  onReplayQuestionAudio,
  onPreloadQuestionAudio,
  onPlayAffirmationAudio,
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

  const itemIds = rx.items.map((item) => item.id);
  const [state, dispatch] = useReducer(
    teachbackReducer,
    { rxVersion: rx.version, itemIds },
    createInitialTeachbackState
  );

  // Synchronously reconcile reducer state when rx.version or rx.items changes (e.g. amendment v2).
  const needsRxSync =
    state.rxVersion !== rx.version || !areSameItemIds(state.rxItemIds, itemIds);
  const activeState = needsRxSync
    ? teachbackReducer(state, {
        type: "SYNC_RX_VERSION",
        rxVersion: rx.version,
        itemIds,
      })
    : state;

  if (needsRxSync) {
    dispatch({
      type: "SYNC_RX_VERSION",
      rxVersion: rx.version,
      itemIds,
    });
  }

  const [tapModeOpen, setTapModeOpen] = useState(!speechAvailable);
  const requestSeqRef = useRef(0);
  const submitGuardRef = useRef(false);
  const completedVersionRef = useRef<number | null>(null);

  const currentItem = rx.items[activeState.medIndex] ?? rx.items[0];
  const currentItemIdx = currentItem ? (currentItem.idx ?? activeState.medIndex) : 0;
  const questionAudioKey = currentItem
    ? `teachback:${rx.version}:${currentItemIdx}:${currentItem.id}`
    : "";
  const rawQuestionAudioState: TtsAudioState = questionAudioKey
    ? questionAudioStates[questionAudioKey] ?? "idle"
    : "idle";
  const questionAudioState: TtsAudioState =
    rawQuestionAudioState !== "idle"
      ? rawQuestionAudioState
      : voiceState === "vani_speaking"
        ? "playing"
        : "idle";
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

  // Release synchronous double-tap guard after React commits state changes.
  useEffect(() => {
    if (!activeState.isSubmitting) {
      submitGuardRef.current = false;
    }
  }, [
    activeState.isSubmitting,
    activeState.attempts,
    activeState.medIndex,
    activeState.phase,
    activeState.rxVersion,
  ]);

  // Speak question prompt or preload TTS in background (never auto-play <audio> on mount; never mutate quiz state).
  useEffect(() => {
    if (mode !== "teachback" || !currentItem) return;

    if (ttsEnabled) {
      if (onPreloadQuestionAudio) {
        onPreloadQuestionAudio(currentItem, currentItemIdx);
        const nextItem = rx.items[activeState.medIndex + 1];
        if (nextItem) {
          onPreloadQuestionAudio(nextItem, nextItem.idx ?? activeState.medIndex + 1);
        }
      }
      return () => {
        onStopSpeaking();
      };
    }

    if (activeState.phase !== "asking" || activeState.attempts !== 0) return;

    if (speechAvailable) {
      void onSpeakAsync(questionText);
    }
    return () => {
      onStopSpeaking();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, currentItem?.id, activeState.rxVersion, lang, speechAvailable, ttsEnabled]);

  const toggleTapSlot = (slot: DoseSlot) => {
    dispatch({ type: "TOGGLE_TAP_SLOT", slot });
  };

  const evaluateAnswer = async (
    answer: TeachbackAnswer,
    rawTranscript?: string
  ) => {
    if (
      submitGuardRef.current ||
      activeState.isSubmitting ||
      (activeState.phase !== "asking" && activeState.phase !== "retry_once") ||
      !currentItem
    ) {
      return;
    }
    submitGuardRef.current = true;

    const submittedVersion = rx.version;
    const submittedItem = currentItem;
    const priorAttempts = activeState.attempts;
    const submittedMedIndex = activeState.medIndex;
    const totalMedicines = rx.items.length;
    const requestId = ++requestSeqRef.current;

    dispatch({
      type: "BEGIN_SUBMIT",
      requestId,
      rxVersion: submittedVersion,
    });

    const scored = scoreTeachbackAnswer({
      expectedSlots: submittedItem.slots,
      expectedFood: submittedItem.food,
      answerSlots: rawTranscript ? undefined : answer.slots,
      answerFood: rawTranscript ? undefined : answer.food,
      transcript: rawTranscript ?? null,
      attempt: priorAttempts + 1,
      lang: toLangCode(lang),
    });

    const resolvedAnswer: TeachbackAnswer = rawTranscript
      ? { slots: scored.resolvedSlots, food: scored.resolvedFood }
      : answer;
    const medLabel = `${submittedItem.drug} ${submittedItem.strength}`.trim();

    dispatch({
      type: "RESOLVE_ATTEMPT",
      requestId,
      rxVersion: submittedVersion,
      rxId: submittedItem.id,
      drugLabel: medLabel,
      isCorrect: scored.pass,
      lastAnswer: resolvedAnswer,
      lastTranscript: rawTranscript,
    });

    const transition = resolveTeachbackAttempt({
      isCorrect: scored.pass,
      priorAttempts,
      medIndex: submittedMedIndex,
      totalMedicines,
    });

    onRecordResult({
      rxId: submittedItem.id,
      drug: medLabel,
      attempts: transition.nextAttempts,
      outcome: transition.outcome,
      lastTranscript: rawTranscript,
      lastAnswer: resolvedAnswer,
    });

    if (transition.phase === "pass") {
      if (ttsEnabled && onPlayAffirmationAudio) {
        void onPlayAffirmationAudio("teachback_pass");
      } else if (speechAvailable) {
        void onSpeakAsync(tbT.passTitle);
      }
      return;
    }

    if (transition.phase === "retry_once") {
      if (ttsEnabled && onPlayAffirmationAudio) {
        void onPlayAffirmationAudio("teachback_retry");
      } else if (speechAvailable) {
        const simplifiedInstruction = formatMedicineInstruction(
          submittedItem,
          lang
        );
        void onSpeakAsync(`${tbT.retryTitle}. ${simplifiedInstruction}`);
      }
      return;
    }

    if (ttsEnabled && onPlayAffirmationAudio) {
      void onPlayAffirmationAudio("teachback_needs_human");
    } else if (speechAvailable) {
      void onSpeakAsync(`${escT.title}. ${escT.body}`);
    }
  };

  const handleConfirmSpoken = () => {
    const text = (capturedTranscript ?? "").trim();
    if (!text) return;
    onRetryTranscript();
    void evaluateAnswer({ slots: [], food: null }, text);
  };

  const handleSubmitTap = () => {
    if (activeState.tapSlots.length === 0 || !activeState.tapFood) return;
    void evaluateAnswer({
      slots: activeState.tapSlots,
      food: activeState.tapFood,
    });
  };

  const handleNextMedicine = () => {
    onStopSpeaking();
    onRetryTranscript();

    if (activeState.medIndex + 1 < rx.items.length) {
      dispatch({ type: "NEXT_MEDICINE", totalMedicines: rx.items.length });
      return;
    }

    if (
      activeState.completedOnce ||
      completedVersionRef.current === rx.version
    ) {
      return;
    }
    completedVersionRef.current = rx.version;
    dispatch({ type: "MARK_COMPLETED", rxVersion: rx.version });

    const missedForReport = rx.items.flatMap((item) => {
      const res = activeState.outcomesByRxId[item.id];
      if (res?.outcome !== "flagged") return [];
      return [
        {
          medicineName: res.drug || `${item.drug} ${item.strength}`.trim(),
          attempts: res.attempts,
          lastAnswer: formatResultAnswer(res, lang),
          reason: "teachback_2_strikes",
        },
      ];
    });

    if (missedForReport.length > 0) {
      onReportTeachbackSummary({
        status: "needs_followup",
        missedMedicines: missedForReport,
        completedAt: new Date().toISOString(),
      });
    } else {
      onReportTeachbackSummary({
        status: "passed",
        completedAt: new Date().toISOString(),
      });
    }

    onFinishAll();
  };

  const shareUrl = buildLocalizedWhatsAppShareUrl(rx, sessionToken, lang);

  // Summary screen after all medicines complete: EscalationCard if any flagged, else ReminderSetup
  if (mode === "summary") {
    const scheduleLines = buildDailyScheduleLines(rx.items, lang);
    const icsMeds = rx.items.map(toIcsInput);
    const effectiveOutcomes: Record<string, TeachbackResult> =
      Object.keys(activeState.outcomesByRxId).length > 0
        ? activeState.outcomesByRxId
        : Object.fromEntries(results.map((r) => [r.rxId, r]));

    const missedMedicines: MissedMedicineItem[] = rx.items.flatMap((item) => {
      const res = effectiveOutcomes[item.id];
      if (res?.outcome !== "flagged") return [];
      return [
        {
          medicineName: res.drug || `${item.drug} ${item.strength}`.trim(),
          attempts: res.attempts,
          lastAnswer: formatResultAnswer(res, lang),
        },
      ];
    });
    const hasAnyFlagged = missedMedicines.length > 0;

    return (
      <>
        <main className="main-stage" data-testid="teachback-summary-screen">
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <h1 className="prompt-marathi">
              {hasAnyFlagged ? escT.title : tbT.summaryTitle}
            </h1>
            <p className="body-mr">
              {hasAnyFlagged ? escT.body : tbT.summaryPassedBody}
            </p>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {rx.items.map((item) => {
              const res = effectiveOutcomes[item.id];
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
                      <AlertTriangle
                        size={24}
                        strokeWidth={2.2}
                        aria-hidden="true"
                      />
                    ) : (
                      <CheckCircle2
                        size={24}
                        strokeWidth={2.2}
                        aria-hidden="true"
                      />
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
                    {isFlagged ? escT.badgeLabel : labels.passedLabel}
                  </p>
                </div>
              );
            })}
          </div>

          {hasAnyFlagged ? (
            <EscalationCard
              testId="teachback-escalation-card"
              missedMedicines={missedMedicines}
              badgeLabel={escT.badgeLabel}
              title={escT.title}
              body={escT.body}
              callClinicLabel={escT.callClinicBtn}
              shareWhatsAppLabel={escT.shareWhatsAppBtn}
              clinicPhone={escT.clinicPhone}
              whatsappUrl={shareUrl}
            />
          ) : (
            <ReminderSetup
              testId="teachback-reminder-setup"
              title={remT.title}
              subtitle={remT.subtitle}
              scheduleHeading={remT.scheduleHeading}
              enableAlertsLabel={remT.enableAlertsBtn}
              alertsEnabledLabel={remT.alertsEnabledLabel}
              alertsDeniedLabel={remT.alertsDeniedLabel}
              alertsUnsupportedLabel={remT.alertsUnsupportedLabel}
              addCalendarLabel={remT.addCalendarBtn}
              scheduleLines={scheduleLines}
              onDownloadCalendar={() =>
                downloadPrescriptionICS(sessionToken, icsMeds)
              }
            />
          )}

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

  if (!currentItem) {
    return (
      <>
        <main className="main-stage" data-testid="teachback-screen">
          <p className="body-mr">{tbT.summaryPassedBody}</p>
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

  const isFinishedThisMed =
    activeState.phase === "pass" || activeState.phase === "needs_human";
  const hasMoreMeds = activeState.medIndex + 1 < rx.items.length;

  return (
    <>
      <main className="main-stage" data-testid="teachback-screen">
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
            data-testid="teachback-med-index"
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
            {labels.medBadge} {formatDigits(activeState.medIndex + 1, lang)} /{" "}
            {formatDigits(rx.items.length, lang)}
          </span>

          <div
            className="audio-controls-row"
            data-testid="teachback-question-audio-controls"
            data-audio-state={questionAudioState}
          >
            {questionAudioState === "playing" ? (
              <>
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
                  data-testid="teachback-stop-btn"
                  onClick={onStopSpeaking}
                  aria-label={t.consent.stopBtn}
                >
                  <VolumeX size={18} strokeWidth={2} aria-hidden="true" />
                  <span>{t.consent.stopBtn}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-ghost btn-sm-pill"
                data-testid="teachback-play-btn"
                aria-busy={questionAudioState === "loading"}
                onClick={() => {
                  if (ttsEnabled && onPlayQuestionAudio) {
                    void onPlayQuestionAudio(currentItem, currentItemIdx);
                  } else {
                    void onSpeakAsync(questionText);
                  }
                }}
                disabled={!ttsEnabled && !speechAvailable}
              >
                <Volume2 size={20} strokeWidth={2} aria-hidden="true" />
                <span>
                  {questionAudioState === "loading"
                    ? cpT.loadingAudioLabel
                    : tbT.playQuestionBtn}
                </span>
              </button>
            )}

            <button
              type="button"
              className="btn btn-ghost btn-sm-pill"
              data-testid="teachback-replay-btn"
              onClick={() => {
                if (ttsEnabled && onReplayQuestionAudio) {
                  void onReplayQuestionAudio(currentItem, currentItemIdx);
                } else {
                  void onSpeakAsync(questionText);
                }
              }}
              disabled={!ttsEnabled && !speechAvailable}
            >
              <RotateCcw size={18} strokeWidth={2} aria-hidden="true" />
              <span>{tbT.replayQuestionBtn}</span>
            </button>
          </div>
        </div>

        {(questionAudioState === "error" || (!ttsEnabled && !speechAvailable)) && (
          <div
            role="status"
            data-testid="teachback-audio-unavailable"
            className="audio-status-note is-unavailable"
          >
            <VolumeX size={16} strokeWidth={2} aria-hidden="true" />
            <span>{cpT.audioUnavailableNote}</span>
          </div>
        )}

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

          {activeState.revealStripDuringReplay && (
            <div
              style={{
                marginTop: "16px",
                display: "flex",
                flexDirection: "column",
                gap: "10px",
              }}
            >
              <SunMoonStrip activeSlots={currentItem.slots} lang={lang} />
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
          <p
            className="body-mr"
            style={{ fontSize: "16px", color: "var(--ink)" }}
          >
            {tbT.questionHint}
          </p>
        </div>

        {/* Outcome Banners */}
        {activeState.phase === "pass" && (
          <div
            className="semantic-box semantic-success"
            role="status"
            data-testid="teachback-pass-banner"
          >
            <div className="semantic-header">
              <CheckCircle2 size={24} strokeWidth={2.4} aria-hidden="true" />
              <span>{tbT.passTitle}</span>
            </div>
            <p className="body-mr" style={{ color: "var(--success)" }}>
              {tbT.passBody}
            </p>
          </div>
        )}

        {activeState.phase === "retry_once" && (
          <div
            className="semantic-box semantic-warning"
            role="status"
            data-testid="teachback-retry-banner"
          >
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

        {activeState.phase === "needs_human" && (
          <div
            className="semantic-box semantic-danger"
            role="status"
            data-testid="teachback-needs-human-banner"
          >
            <div className="semantic-header">
              <AlertTriangle size={22} strokeWidth={2.2} aria-hidden="true" />
              <span>{escT.badgeLabel}</span>
            </div>
            <p
              className="body-mr"
              style={{ color: "var(--danger)", fontWeight: 600 }}
            >
              {escT.title}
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
              lang={lang}
              onReplay={() => void onSpeakAsync(capturedTranscript)}
              onRetry={onRetryTranscript}
              onConfirm={handleConfirmSpoken}
            />
          )}

        {/* Interactive Tap-on-Strip Fallback */}
        {!isFinishedThisMed && tapModeOpen && (
          <section
            className="paper-card"
            data-testid="teachback-tap-card"
            aria-label={labels.tapHeading}
            style={{ display: "flex", flexDirection: "column", gap: "16px" }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <Hand size={20} strokeWidth={2} aria-hidden="true" />
              <strong style={{ fontSize: "19px" }}>{labels.tapHeading}</strong>
            </div>

            <SunMoonStrip
              activeSlots={activeState.tapSlots}
              lang={lang}
              interactive
              onToggleSlot={toggleTapSlot}
            />

            <div className="food-grid">
              {FOOD_OPTIONS.map((food) => {
                const selected = activeState.tapFood === food;
                return (
                  <button
                    key={food}
                    type="button"
                    data-testid={`teachback-food-${food}`}
                    className={`choice-chip${selected ? " is-selected" : ""}`}
                    aria-pressed={selected}
                    onClick={() =>
                      dispatch({ type: "SET_TAP_FOOD", food })
                    }
                  >
                    {cpT.foodLabels[food]}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className="btn btn-primary btn-full"
              data-testid="teachback-submit-btn"
              disabled={
                activeState.isSubmitting ||
                activeState.tapSlots.length === 0 ||
                !activeState.tapFood
              }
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
            data-testid="teachback-next-btn"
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
                data-testid="teachback-tap-toggle"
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
