// purpose: Medicine card rendering deterministic @vani/templates sentences, SunMoonStrip, TTS Play/Replay controls, and WhatsApp share URLs.
import { Calendar, Pause, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { composePrescriptionSentence, composeTeachbackQuestion } from "@vani/templates";
import type { DoseSlot, FoodRelation, MedForm, RxItem, RxVersion } from "../types/vani.ts";
import { TRANSLATIONS, toLangCode, type Language } from "../lib/i18n.ts";
import type { TtsAudioState } from "../lib/ttsClient.ts";
import {
  buildWhatsAppShareUrl,
  normalizeSlots,
  toMarathiDigits,
} from "../lib/marathiTemplates.ts";
import { SunMoonStrip } from "./SunMoonStrip.tsx";

export function formatDigits(value: number | string, lang: Language): string {
  return lang === "mr" ? toMarathiDigits(value) : String(value);
}

export function formatSlotsText(slots: DoseSlot[], lang: Language): string {
  const ordered = normalizeSlots(slots);
  const slotMap = TRANSLATIONS[lang].carePlan.slotLabels;
  const words = ordered.map((slot) => slotMap[slot]);
  if (words.length === 0) return "";
  if (words.length === 1) return words[0];
  const joinWord = lang === "mr" ? "आणि" : lang === "hi" ? "और" : "and";
  if (words.length === 2) return `${words[0]} ${joinWord} ${words[1]}`;
  return `${words.slice(0, -1).join(", ")} ${joinWord} ${words[words.length - 1]}`;
}

export function formatMedicineInstruction(item: RxItem, lang: Language): string {
  if (lang === "mr" && item.marathiText && item.marathiText.trim().length > 0) {
    return item.marathiText;
  }
  return composePrescriptionSentence(
    {
      drugName: `${item.drug} ${item.strength}`.trim(),
      form: item.rawForm ?? item.form,
      slots: item.slots,
      food: item.food,
      days: item.daysNullable !== undefined ? item.daysNullable : item.days,
      prn: item.prn,
    },
    toLangCode(lang)
  );
}

export function formatTeachbackQuestion(item: RxItem, lang: Language): string {
  return composeTeachbackQuestion(
    { form: item.rawForm ?? item.form },
    toLangCode(lang)
  );
}

export function buildLocalizedWhatsAppShareUrl(
  rx: RxVersion,
  sessionToken: string,
  lang: Language
): string {
  if (lang === "mr") {
    return buildWhatsAppShareUrl(rx, sessionToken);
  }
  const header =
    lang === "hi"
      ? `वाणी (Vani) — दवाइयों की जानकारी (संस्करण ${rx.version})`
      : `Vani — Medicine Plan (Version ${rx.version})`;
  const sessionLabel = lang === "hi" ? "सत्र कोड" : "Session";
  const linkLabel = lang === "hi" ? "लिंक" : "Link";

  const lines = [
    header,
    "",
    ...rx.items.map(
      (item, idx) => `${idx + 1}. ${formatMedicineInstruction(item, lang)}`
    ),
    "",
    `${sessionLabel}: ${sessionToken}`,
  ];

  if (typeof window !== "undefined") {
    const cleanUrl = `${window.location.origin}/?s=${encodeURIComponent(sessionToken)}`;
    lines.push(`${linkLabel}: ${cleanUrl}`);
  }

  return `https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`;
}

interface MedicineCardProps {
  item: RxItem;
  itemIndex?: number;
  lang?: Language;
  isSpeaking?: boolean;
  audioState?: TtsAudioState;
  ttsEnabled?: boolean;
  speechAvailable?: boolean;
  onSpeak: (item: RxItem, itemIndex: number) => void;
  onReplay?: (item: RxItem, itemIndex: number) => void;
}

export function MedFormIcon({ form }: { form: MedForm }) {
  if (form === "syrup") {
    return (
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M9 3h6" />
        <path d="M10 3v3l-3 3v10a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2V9l-3-3V3" />
        <path d="M7 14h10" />
      </svg>
    );
  }
  if (form === "capsule") {
    return (
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z" />
        <path d="m8.5 8.5 7 7" />
      </svg>
    );
  }
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8" />
      <path d="M7 12h10" />
    </svg>
  );
}

export function FoodRelationIcon({ food }: { food: FoodRelation }) {
  if (food === "empty") {
    return (
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="8" />
        <path d="M5 19 19 5" />
      </svg>
    );
  }
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="3" />
      <path d="M3 7v10" />
      <path d="M21 7v10" />
    </svg>
  );
}

export function MedicineCard({
  item,
  itemIndex = 0,
  lang = "mr",
  isSpeaking = false,
  audioState = "idle",
  ttsEnabled = false,
  speechAvailable = true,
  onSpeak,
  onReplay,
}: MedicineCardProps) {
  const t = TRANSLATIONS[lang].carePlan;
  const sentence = formatMedicineInstruction(item, lang);
  const effectiveAudioState: TtsAudioState =
    audioState !== "idle" ? audioState : isSpeaking ? "playing" : "idle";
  const isPlaying = effectiveAudioState === "playing";
  const isLoading = effectiveAudioState === "loading";
  const showUnavailable =
    effectiveAudioState === "error" || (!ttsEnabled && !speechAvailable);
  const resolvedItemIdx = item.idx ?? itemIndex;

  return (
    <article
      className={`rx-card${isPlaying ? " is-speaking" : ""}`}
      data-testid="medicine-plan-card"
      data-item-index={resolvedItemIdx}
      data-audio-state={effectiveAudioState}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "12px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0 }}>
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
            <MedFormIcon form={item.form} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h2
              style={{
                margin: 0,
                fontSize: "20px",
                fontWeight: 700,
                lineHeight: 1.35,
                fontFamily: "var(--font-body)",
                color: "var(--ink-darkest)",
                wordBreak: "break-word",
              }}
            >
              {item.drug} {item.strength}
            </h2>
          </div>
        </div>

        <div
          className="audio-controls-row"
          data-testid={`rx-card-audio-controls-${resolvedItemIdx}`}
          data-audio-state={effectiveAudioState}
        >
          <button
            type="button"
            className={`btn ${isPlaying ? "btn-primary" : "btn-ghost-deep"} btn-sm-pill`}
            data-testid={`rx-card-play-${resolvedItemIdx}`}
            onClick={() => onSpeak(item, resolvedItemIdx)}
            aria-pressed={isPlaying}
            aria-busy={isLoading}
            aria-label={`${item.drug} ${isPlaying ? t.pauseCardBtn : t.listenCardBtn}`}
            disabled={!ttsEnabled && !speechAvailable}
          >
            {isPlaying ? (
              <>
                <Pause size={20} strokeWidth={2} aria-hidden="true" />
                <span>{t.pauseCardBtn}</span>
              </>
            ) : (
              <>
                <Volume2 size={20} strokeWidth={2} aria-hidden="true" />
                <span>{isLoading ? t.loadingAudioLabel : t.listenCardBtn}</span>
              </>
            )}
          </button>

          <button
            type="button"
            className="btn btn-ghost btn-sm-pill"
            data-testid={`rx-card-replay-${resolvedItemIdx}`}
            onClick={() => (onReplay ? onReplay(item, resolvedItemIdx) : onSpeak(item, resolvedItemIdx))}
            aria-label={`${item.drug} ${t.replayCardBtn}`}
            disabled={!ttsEnabled && !speechAvailable}
          >
            <RotateCcw size={18} strokeWidth={2} aria-hidden="true" />
            <span>{t.replayCardBtn}</span>
          </button>
        </div>

        {showUnavailable && (
          <div
            role="status"
            data-testid={`rx-card-audio-unavailable-${resolvedItemIdx}`}
            className="audio-status-note is-unavailable"
          >
            <VolumeX size={16} strokeWidth={2} aria-hidden="true" />
            <span>{t.audioUnavailableNote}</span>
          </div>
        )}
      </div>

      {/* Sun / Afternoon / Moon Strip */}
      <SunMoonStrip activeSlots={item.slots} lang={lang} />

      {/* Food & Duration Row */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "10px",
          alignItems: "center",
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "8px",
            padding: "8px 12px",
            borderRadius: "var(--r-md)",
            backgroundColor: "var(--canvas)",
            border: "1px solid var(--border)",
            fontSize: "18px",
            fontWeight: 600,
            color: "var(--ink)",
          }}
        >
          <FoodRelationIcon food={item.food} />
          <span>{t.foodLabels[item.food]}</span>
        </div>

        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "8px",
            padding: "8px 12px",
            borderRadius: "var(--r-md)",
            backgroundColor: "var(--canvas)",
            border: "1px solid var(--border)",
            fontSize: "18px",
            fontWeight: 600,
            color: "var(--ink)",
          }}
        >
          <Calendar size={20} strokeWidth={2} aria-hidden="true" />
          <span>
            {formatDigits(item.days, lang)} {t.daysUnit}
          </span>
        </div>
      </div>

      {/* Deterministic Instruction Sentence */}
      <p
        className="body-mr"
        style={{
          paddingTop: "10px",
          borderTop: "1px solid var(--border-soft)",
          fontWeight: 500,
          color: "var(--ink)",
        }}
      >
        {sentence}
      </p>
    </article>
  );
}
