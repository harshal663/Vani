import { Calendar, Pause, Volume2 } from "lucide-react";
import type { DoseSlot, FoodRelation, MedForm, RxItem, RxVersion } from "../types/vani.ts";
import { TRANSLATIONS, type Language } from "../lib/i18n.ts";
import {
  buildMedicineInstructionMr,
  buildTeachbackQuestionMr,
  buildWhatsAppShareUrl,
  normalizeSlots,
  toMarathiDigits,
} from "../lib/marathiTemplates.ts";
import { SunMoonStrip } from "./SunMoonStrip.tsx";

const FORM_LABELS_BY_LANG: Record<Language, Record<MedForm, string>> = {
  mr: { tablet: "गोळी", capsule: "कॅप्सूल", syrup: "औषध" },
  hi: { tablet: "गोली", capsule: "कैप्सूल", syrup: "दवाई" },
  en: { tablet: "tablet", capsule: "capsule", syrup: "syrup" },
};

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
  if (lang === "mr") {
    return buildMedicineInstructionMr(item);
  }
  const drugName = `${item.drug} ${item.strength}`.trim();
  const form = FORM_LABELS_BY_LANG[lang][item.form];
  const timing = formatSlotsText(item.slots, lang);
  const food = TRANSLATIONS[lang].carePlan.foodLabels[item.food];

  if (lang === "hi") {
    const prnPart = item.prn ? " ज़रूरत पड़ने पर।" : "";
    return `${drugName} यह ${form} ${timing} ${food} लें। ${item.days} दिन लेनी है।${prnPart}`;
  }

  const prnPart = item.prn ? " As needed." : "";
  return `Take ${drugName} ${form} (${timing}), ${food.toLowerCase()}, for ${item.days} days.${prnPart}`;
}

export function formatTeachbackQuestion(item: RxItem, lang: Language): string {
  if (lang === "mr") {
    return buildTeachbackQuestionMr(item);
  }
  const form = FORM_LABELS_BY_LANG[lang][item.form];
  if (lang === "hi") {
    return `यह ${form} आप कब लेंगे? सुबह, दोपहर या रात? और खाने से पहले या खाने के बाद?`;
  }
  return `When will you take this ${form}? Morning, afternoon, or night — and before or after food?`;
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
  lang?: Language;
  isSpeaking?: boolean;
  onSpeak: (item: RxItem) => void;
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
  lang = "mr",
  isSpeaking = false,
  onSpeak,
}: MedicineCardProps) {
  const t = TRANSLATIONS[lang].carePlan;
  const sentence = formatMedicineInstruction(item, lang);

  return (
    <article
      className={`rx-card${isSpeaking ? " is-speaking" : ""}`}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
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

        <button
          type="button"
          className={`btn ${isSpeaking ? "btn-primary" : "btn-ghost-deep"} btn-sm-pill`}
          onClick={() => onSpeak(item)}
          aria-pressed={isSpeaking}
          aria-label={`${item.drug} ${isSpeaking ? t.pauseCardBtn : t.listenCardBtn}`}
          style={{ flexShrink: 0 }}
        >
          {isSpeaking ? (
            <>
              <Pause size={20} strokeWidth={2} aria-hidden="true" />
              <span>{t.pauseCardBtn}</span>
            </>
          ) : (
            <>
              <Volume2 size={20} strokeWidth={2} aria-hidden="true" />
              <span>{t.listenCardBtn}</span>
            </>
          )}
        </button>
      </div>

      {/* Sun / Afternoon / Moon Strip */}
      <SunMoonStrip activeSlots={item.slots} />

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
