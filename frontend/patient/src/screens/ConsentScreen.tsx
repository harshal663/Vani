// purpose: Patient DPDP consent screen with voice/TTS prompt playback, provider disclosure, and 1-tap accept.
import { useEffect } from "react";
import { Check, RotateCcw, ShieldCheck, Volume2, VolumeX } from "lucide-react";
import type { VoiceState } from "../types/vani.ts";
import { TRANSLATIONS, type Language } from "../lib/i18n.ts";
import type { TtsAudioState } from "../lib/ttsClient.ts";

interface ConsentScreenProps {
  lang: Language;
  voiceState: VoiceState;
  speechAvailable?: boolean;
  ttsEnabled?: boolean;
  audioUnavailable?: boolean;
  audioState?: TtsAudioState;
  deletedNotice?: boolean;
  onSpeak?: (text: string) => void;
  onPlayPrompt?: () => Promise<boolean> | void;
  onReplayPrompt?: () => Promise<boolean> | void;
  onPreloadPrompt?: () => void;
  onStopSpeaking: () => void;
  onAgree: () => void;
}

export function ConsentScreen({
  lang,
  voiceState,
  audioUnavailable = false,
  audioState = "idle",
  deletedNotice,
  onPlayPrompt,
  onReplayPrompt,
  onPreloadPrompt,
  onStopSpeaking,
  onAgree,
}: ConsentScreenProps) {
  const t = TRANSLATIONS[lang].consent;
  const cpT = TRANSLATIONS[lang].carePlan;
  const effectiveAudioState: TtsAudioState =
    audioState !== "idle"
      ? audioState
      : voiceState === "vani_speaking"
        ? "playing"
        : "idle";
  const isSpeaking =
    effectiveAudioState === "playing" || voiceState === "vani_speaking";
  const isLoading = effectiveAudioState === "loading";
  const canPlayPromptAudio = !audioUnavailable && Boolean(onPlayPrompt);
  const showUnavailable = audioUnavailable || effectiveAudioState === "error";

  useEffect(() => {
    if (!audioUnavailable) {
      onPreloadPrompt?.();
    }
    return () => {
      onStopSpeaking();
    };
    // Preload real <audio> consent clip when entering consent screen or language changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, audioUnavailable]);

  const handlePlay = () => {
    if (!canPlayPromptAudio) return;
    void onPlayPrompt?.();
  };

  const handleReplay = () => {
    if (!canPlayPromptAudio) return;
    void (onReplayPrompt ?? onPlayPrompt)?.();
  };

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

        <div
          className="audio-controls-row"
          data-testid="consent-audio-controls"
          data-audio-state={effectiveAudioState}
        >
          {isSpeaking ? (
            <>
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
                data-testid="consent-stop-btn"
                onClick={onStopSpeaking}
              >
                <VolumeX size={20} strokeWidth={2} aria-hidden="true" />
                <span>{t.stopBtn}</span>
              </button>
            </>
          ) : (
              <button
                type="button"
                className="btn btn-ghost btn-sm-pill"
                data-testid="consent-play-btn"
                onClick={handlePlay}
                disabled={!canPlayPromptAudio}
                aria-busy={isLoading}
              >
                <Volume2 size={20} strokeWidth={2} aria-hidden="true" />
                <span>{isLoading ? cpT.loadingAudioLabel : t.listenBtn}</span>
              </button>
            )}

            <button
              type="button"
              className="btn btn-ghost btn-sm-pill"
              data-testid="consent-replay-btn"
              onClick={handleReplay}
              disabled={!canPlayPromptAudio}
            >
            <RotateCcw size={18} strokeWidth={2} aria-hidden="true" />
            <span>{cpT.replayCardBtn}</span>
          </button>
        </div>

        {showUnavailable && (
          <div
            role="status"
            data-testid="consent-audio-unavailable"
            className="audio-status-note is-unavailable"
          >
            <VolumeX size={16} strokeWidth={2} aria-hidden="true" />
            <span>{cpT.audioUnavailableNote}</span>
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
