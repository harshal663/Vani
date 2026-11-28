'use client';

import type { ReactNode } from "react";
import { Check, Mic, Square, Volume2, X } from "lucide-react";
import type { VoiceState } from "../types/vani.ts";

interface VoiceDockProps {
  voiceState: VoiceState;
  elapsedSec: number;
  audioLevel: number;
  interimText?: string;
  speechAvailable: boolean;
  onStartListening: () => void;
  onStopListening: () => void;
  onCancelListening: () => void;
  topSlot?: ReactNode;
}

function formatTimer(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${rem.toString().padStart(2, "0")}`;
}

export function VoiceDock({
  voiceState,
  elapsedSec,
  audioLevel,
  interimText,
  speechAvailable,
  onStartListening,
  onStopListening,
  onCancelListening,
  topSlot,
}: VoiceDockProps) {
  const isListening = voiceState === "listening";
  const isSpeaking = voiceState === "vani_speaking";
  const isProcessing = voiceState === "processing";
  const isDisabled = !speechAvailable || isSpeaking || isProcessing;

  const barHeights = [
    Math.max(4, Math.round(audioLevel * 14)),
    Math.max(6, Math.round(audioLevel * 18)),
    Math.max(5, Math.round(audioLevel * 16)),
    Math.max(4, Math.round(audioLevel * 12)),
  ];

  return (
    <div className="bottom-dock">
      {topSlot}

      <div className="voice-dock-stage">
        {isListening && interimText && (
          <p
            className="body-mr"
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
          <div className="fathom-console-pill" aria-live="polite">
            <div className="level-meter" aria-hidden="true">
              {barHeights.map((h, i) => (
                <span
                  key={i}
                  className="level-bar"
                  style={{
                    height: `${h}px`,
                    backgroundColor: "var(--glow)",
                  }}
                />
              ))}
            </div>
            <span
              className="font-data"
              style={{ fontSize: "12px", fontWeight: 600, color: "var(--glow)" }}
            >
              LIVE
            </span>
            <span
              className="timer-mono"
              style={{ color: "var(--on-fathom)" }}
            >
              {formatTimer(elapsedSec)} / 1:00
            </span>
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
            <p className="mic-label">समजून घेत आहे...</p>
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
              className="btn btn-ghost"
              onClick={onCancelListening}
              aria-label="रद्द करा"
              style={{ whiteSpace: "nowrap", flexShrink: 0 }}
            >
              <X size={20} strokeWidth={2.2} aria-hidden="true" />
              <span>रद्द करा</span>
            </button>
          )}

          <div className="mic-btn-wrap">
            {isListening && (
              <span className="mic-pulse-ring" aria-hidden="true" />
            )}
            <button
              type="button"
              className={`mic-btn${isListening ? " is-listening" : ""}`}
              disabled={isDisabled && !isListening}
              onClick={isListening ? onStopListening : onStartListening}
              aria-label={
                isListening
                  ? "थांबा आणि पूर्ण करा"
                  : isSpeaking
                    ? "वाणी बोलत आहे"
                    : "बोलण्यासाठी दाबा"
              }
            >
              {isListening ? (
                <>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <Square size={20} fill="currentColor" strokeWidth={2} />
                    <Check size={22} strokeWidth={2.5} />
                  </div>
                </>
              ) : isSpeaking ? (
                <Volume2 size={30} strokeWidth={2} />
              ) : (
                <Mic size={32} strokeWidth={2} />
              )}
            </button>
          </div>
        </div>

        {!isProcessing && (
          <p className="mic-label">
            {isListening
              ? "थांबा ✓"
              : isSpeaking
                ? "वाणी बोलत आहे..."
                : !speechAvailable
                  ? "माइक उपलब्ध नाही — खालील पर्याय वापरा"
                  : "बोलण्यासाठी दाबा"}
          </p>
        )}
      </div>
    </div>
  );
}
