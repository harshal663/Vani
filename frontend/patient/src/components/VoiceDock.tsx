// purpose: Sticky deep-green voice console dock with mic trigger, live level meter, timer, and cancel action.
import type { ReactNode } from "react";
import { AlertCircle, Check, Mic, Square, Volume2, X } from "lucide-react";
import type { VoiceState } from "../types/vani.ts";
import { TRANSLATIONS, type TranslationBundle } from "../lib/i18n.ts";

interface VoiceDockProps {
  voiceState: VoiceState;
  elapsedSec: number;
  audioLevel: number;
  levels?: number[];
  interimText?: string;
  speechAvailable: boolean;
  voiceErrorHint?: string | null;
  labels?: TranslationBundle["voice"];
  speakingLabel?: string;
  onStartListening: () => void;
  onStopListening: () => void;
  onCancelListening: () => void;
  topSlot?: ReactNode;
}

const FALLBACK_FACTORS = [0.55, 0.85, 1.0, 0.75, 0.92, 0.68, 0.88, 0.5];

function formatTimer(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${rem.toString().padStart(2, "0")}`;
}

export function VoiceDock({
  voiceState,
  elapsedSec,
  audioLevel,
  levels,
  interimText,
  speechAvailable,
  voiceErrorHint,
  labels = TRANSLATIONS.mr.voice,
  speakingLabel,
  onStartListening,
  onStopListening,
  onCancelListening,
  topSlot,
}: VoiceDockProps) {
  const isListening = voiceState === "listening";
  const isSpeaking = voiceState === "vani_speaking";
  const isProcessing = voiceState === "processing";
  const isDisabled = !speechAvailable || isSpeaking || isProcessing;

  const barHeights =
    levels && levels.length > 0
      ? levels.map((lvl) =>
          Math.max(4, Math.round(4 + Math.min(1, Math.max(0, lvl)) * 20))
        )
      : FALLBACK_FACTORS.map((factor) =>
          Math.max(4, Math.round(4 + Math.min(1, Math.max(0, audioLevel)) * factor * 20))
        );

  return (
    <div className="bottom-dock">
      {topSlot}

      {voiceErrorHint && (
        <div
          className="semantic-box semantic-warning"
          role="status"
          aria-live="polite"
          style={{ width: "100%", padding: "10px 14px" }}
        >
          <div className="semantic-header" style={{ fontSize: "16px", lineHeight: 1.45 }}>
            <AlertCircle size={20} strokeWidth={2} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>{voiceErrorHint}</span>
          </div>
        </div>
      )}

      <div className="voice-console">
        <div className="voice-dock-stage">
          {isListening && interimText && (
            <p
              className="body-mr voice-interim-text"
              style={{
                textAlign: "center",
                padding: "0 8px",
                fontWeight: 500,
              }}
              aria-live="polite"
            >
              “{interimText}”
            </p>
          )}

          {isListening && (
            <div className="listening-meta" aria-live="polite">
              <div className="level-meter" aria-hidden="true">
                {barHeights.map((h, i) => (
                  <span
                    key={i}
                    className="level-bar"
                    style={{ height: `${h}px` }}
                  />
                ))}
              </div>
              <span className="timer-mono">{formatTimer(elapsedSec)} / 1:00</span>
            </div>
          )}

          {isProcessing && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: "8px",
              }}
              aria-live="polite"
            >
              <div className="processing-bar" aria-hidden="true">
                <div className="processing-bar-fill" />
              </div>
              <p className="mic-label">{labels.processing}</p>
            </div>
          )}

          <div
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "24px",
              padding: "4px 0",
            }}
          >
            {isListening && (
              <button
                type="button"
                className="btn voice-console-cancel"
                data-testid="voice-cancel-btn"
                onClick={onCancelListening}
                aria-label={labels.cancel}
                style={{ whiteSpace: "nowrap", flexShrink: 0 }}
              >
                <X size={20} strokeWidth={2.2} aria-hidden="true" />
                <span>{labels.cancel}</span>
              </button>
            )}

            <div className="mic-btn-wrap">
              {isListening && (
                <span className="mic-pulse-ring" aria-hidden="true" />
              )}
              <button
                type="button"
                data-testid="voice-mic-btn"
                className={`mic-btn${isListening ? " is-listening" : ""}`}
                disabled={isDisabled && !isListening}
                onClick={isListening ? onStopListening : onStartListening}
                aria-label={
                  isListening
                    ? labels.stopDone
                    : isSpeaking
                      ? speakingLabel || labels.processing
                      : labels.pressToSpeak
                }
              >
                {isListening ? (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <Square size={18} fill="currentColor" strokeWidth={2} />
                    <Check size={20} strokeWidth={2.5} />
                  </div>
                ) : isSpeaking ? (
                  <Volume2 size={28} strokeWidth={2} />
                ) : (
                  <Mic size={30} strokeWidth={2} />
                )}
              </button>
            </div>

            {isListening && (
              <button
                type="button"
                className="btn btn-ghost-deep btn-sm-pill"
                data-testid="voice-stop-btn"
                onClick={onStopListening}
                aria-label={labels.stopDone}
                style={{ whiteSpace: "nowrap", flexShrink: 0 }}
              >
                <Square size={16} fill="currentColor" strokeWidth={2} aria-hidden="true" />
                <span>{labels.stopDone}</span>
              </button>
            )}
          </div>

          {!isProcessing && (
            <p className="mic-label">
              {isListening
                ? labels.stopDone
                : isSpeaking
                  ? speakingLabel || labels.listening
                  : !speechAvailable
                    ? labels.micUnavailable
                    : labels.pressToSpeak}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
