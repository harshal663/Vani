import { CheckCircle2, Clock, Stethoscope } from "lucide-react";
import type { IntakeData } from "../types/vani.ts";
import { TRANSLATIONS, type Language } from "../lib/i18n.ts";

interface WaitingScreenProps {
  lang: Language;
  sessionToken: string;
  intake: IntakeData;
  liveSync?: boolean;
  onSimulateDoctorLock: () => void;
}

const SUMMARY_LABELS: Record<
  Language,
  {
    chief: string;
    fever: string;
    yes: string;
    no: string;
    recordedFallback: string;
  }
> = {
  mr: {
    chief: "मुख्य त्रास",
    fever: "ताप",
    yes: "होय",
    no: "नाही",
    recordedFallback: "लक्षणे नोंदवली आहेत",
  },
  hi: {
    chief: "मुख्य तकलीफ़",
    fever: "बुखार",
    yes: "हाँ",
    no: "नहीं",
    recordedFallback: "लक्षण दर्ज किए गए हैं",
  },
  en: {
    chief: "Main symptoms",
    fever: "Fever",
    yes: "Yes",
    no: "No",
    recordedFallback: "Symptoms recorded",
  },
};

export function WaitingScreen({
  lang,
  sessionToken,
  intake,
  liveSync = false,
  onSimulateDoctorLock,
}: WaitingScreenProps) {
  const t = TRANSLATIONS[lang].waiting;
  const intakeT = TRANSLATIONS[lang].intake;
  const labels = SUMMARY_LABELS[lang];

  const symptomsText =
    intake.chiefTranscript ||
    (intake.chiefSymptoms.length > 0
      ? intake.chiefSymptoms.join(", ")
      : labels.recordedFallback);

  return (
    <>
      <main className="main-stage">
        <div className="semantic-box semantic-success" role="status">
          <div className="semantic-header">
            <CheckCircle2 size={26} strokeWidth={2.3} aria-hidden="true" />
            <span>{t.sentHeading}</span>
          </div>
          <p className="body-mr" style={{ color: "var(--success)" }}>
            {t.sentBody}
          </p>
        </div>

        <section className="paper-card" aria-label={t.recordedTitle}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
              marginBottom: "12px",
            }}
          >
            <strong style={{ fontSize: "20px" }}>{t.recordedTitle}</strong>
            <span
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: "14px",
                padding: "4px 10px",
                borderRadius: "var(--r-pill)",
                backgroundColor: "var(--canvas)",
                border: "1px solid var(--border)",
                color: "var(--ink)",
              }}
            >
              {sessionToken}
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <p className="body-mr">
              <strong>{labels.chief}:</strong> {symptomsText}
            </p>
            {intake.durationLabel && (
              <p className="body-mr">
                <strong>{intakeT.durationLabel}:</strong> {intake.durationLabel}
              </p>
            )}
            {intake.fever !== "unknown" && (
              <p className="body-mr">
                <strong>{labels.fever}:</strong>{" "}
                {intake.fever === "yes" ? labels.yes : labels.no}
              </p>
            )}
            {intake.allergy && (
              <p className="body-mr">
                <strong>{intakeT.allergyLabel}:</strong> {intake.allergy}
              </p>
            )}
          </div>
        </section>

        <section
          className="outline-card"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "14px",
          }}
        >
          <Clock size={28} strokeWidth={2} aria-hidden="true" />
          <p className="body-mr" style={{ fontWeight: 500 }}>
            {t.waitNotice}
          </p>
        </section>

        {liveSync && (
          <div
            role="status"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              alignSelf: "flex-start",
              padding: "6px 12px",
              borderRadius: "var(--r-pill)",
              backgroundColor: "var(--white)",
              border: "1px solid var(--border)",
              fontFamily: "var(--font-body)",
              fontSize: "14px",
              fontWeight: 600,
              color: "var(--ink)",
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: "8px",
                height: "8px",
                borderRadius: "var(--r-pill)",
                backgroundColor: "var(--success)",
                flexShrink: 0,
              }}
            />
            <span>{t.liveSyncActive}</span>
          </div>
        )}
      </main>

      <div className="bottom-dock">
        <button
          type="button"
          className="btn btn-brand btn-full"
          onClick={onSimulateDoctorLock}
        >
          <Stethoscope size={22} strokeWidth={2} aria-hidden="true" />
          <span>{t.demoLockBtn}</span>
        </button>
      </div>
    </>
  );
}
