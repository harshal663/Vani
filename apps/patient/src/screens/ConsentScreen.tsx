// purpose: Patient DPDP consent screen with voice playback, provider disclosure, and 1-tap accept.
import { useEffect } from "react";
import { Check, ShieldCheck, Volume2, VolumeX } from "lucide-react";
import type { VoiceState } from "../types/vani.ts";
import { TRANSLATIONS, type Language } from "../lib/i18n.ts";

interface ConsentScreenProps {
  lang: Language;
  voiceState: VoiceState;
  speechAvailable: boolean;
  deletedNotice?: boolean;
  onSpeak: (text: string) => void;
  onStopSpeaking: () => void;
  onAgree: () => void;
}

export function ConsentScreen({
  lang,
  voiceState,
  speechAvailable,
  deletedNotice,
  onSpeak,
  onStopSpeaking,
  onAgree,
}: ConsentScreenProps) {
  const t = TRANSLATIONS[lang].consent;
  const isSpeaking = voiceState === "vani_speaking";

  useEffect(() => {
    if (speechAvailable) {
      onSpeak(t.spokenText);
    }
    return () => {
      onStopSpeaking();
    };
    // Run once when entering consent screen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <main className="main-stage" data-testid="consent-screen">
        {deletedNotice && (
          <div className="semantic-box semantic-success" role="status">
            <div className="semantic-header">
              <Check size={22} strokeWidth={2.5} aria-hidden="true" />
              <span>{t.deletedBanner}</span>
            </div>
          </div>
        )}

        {isSpeaking ? (
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <div className="speaking-chip" aria-live="polite">
              <span className="wave-bars" aria-hidden="true">
                <span className="wave-bar" />
                <span className="wave-bar" />
                <span className="wave-bar" />
              </span>
              <span>{t.listeningLabel}</span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm-pill"
              onClick={onStopSpeaking}
            >
              <VolumeX size={20} strokeWidth={2} aria-hidden="true" />
              <span>{t.stopBtn}</span>
            </button>
          </div>
        ) : (
          <div>
            <button
              type="button"
              className="btn btn-ghost btn-sm-pill"
              onClick={() => onSpeak(t.spokenText)}
              disabled={!speechAvailable}
            >
              <Volume2 size={20} strokeWidth={2} aria-hidden="true" />
              <span>{t.listenBtn}</span>
            </button>
          </div>
        )}

        <h1 className="prompt-marathi">{t.title}</h1>

        <section className="paper-card" aria-label={t.title}>
          <p className="body-mr" style={{ fontWeight: 500, fontSize: "20px" }}>
            “{t.spokenText}”
          </p>
        </section>

        <section className="outline-card" aria-label={t.privacyHeading}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              marginBottom: "12px",
              fontWeight: 700,
              fontSize: "20px",
            }}
          >
            <ShieldCheck size={24} strokeWidth={2} aria-hidden="true" />
            <span>{t.privacyHeading}</span>
          </div>

          <ul
            style={{
              margin: 0,
              paddingLeft: "22px",
              display: "flex",
              flexDirection: "column",
              gap: "10px",
              fontSize: "18px",
              lineHeight: 1.65,
            }}
          >
            {t.privacyPoints.map((point, idx) => (
              <li key={idx}>{point}</li>
            ))}
          </ul>

          <p
            data-testid="consent-dpdp-disclosure"
            className="body-mr"
            style={{
              marginTop: "14px",
              paddingTop: "12px",
              borderTop: "1px solid var(--border-soft)",
              fontSize: "15px",
              color: "var(--text-muted)",
            }}
          >
            {t.dpdpNotice}
          </p>
        </section>
      </main>

      <div className="bottom-dock">
        <button
          type="button"
          className="btn btn-primary btn-full"
          data-testid="consent-accept-btn"
          onClick={onAgree}
          style={{ minHeight: "56px", fontSize: "20px" }}
        >
          <span>{t.agreeBtn}</span>
          <Check size={22} strokeWidth={2.5} aria-hidden="true" />
        </button>
      </div>
    </>
  );
}
