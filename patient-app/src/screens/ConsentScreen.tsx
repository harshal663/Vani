'use client';

import { useEffect } from "react";
import { Check, ShieldCheck, Volume2, VolumeX } from "lucide-react";
import type { VoiceState } from "../types/vani.ts";
import { CONSENT_SPOKEN_TEXT } from "../lib/marathiTemplates.ts";

interface ConsentScreenProps {
  voiceState: VoiceState;
  speechAvailable: boolean;
  deletedNotice?: boolean;
  onSpeak: (text: string) => void;
  onStopSpeaking: () => void;
  onAgree: () => void;
}

export function ConsentScreen({
  voiceState,
  speechAvailable,
  deletedNotice,
  onSpeak,
  onStopSpeaking,
  onAgree,
}: ConsentScreenProps) {
  const isSpeaking = voiceState === "vani_speaking";

  useEffect(() => {
    if (speechAvailable) {
      onSpeak(CONSENT_SPOKEN_TEXT);
    }
    return () => {
      onStopSpeaking();
    };
    // Run once when entering consent screen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <main className="main-stage">
        {deletedNotice && (
          <div className="semantic-box semantic-success" role="status">
            <div className="semantic-header">
              <Check size={22} strokeWidth={2.5} aria-hidden="true" />
              <span>तुमची माहिती हटवली आहे ✓</span>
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
              <span>वाणी बोलत आहे...</span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm-pill"
              onClick={onStopSpeaking}
            >
              <VolumeX size={20} strokeWidth={2} aria-hidden="true" />
              <span>थांबवा</span>
            </button>
          </div>
        ) : (
          <div>
            <button
              type="button"
              className="btn btn-ghost btn-sm-pill"
              onClick={() => onSpeak(CONSENT_SPOKEN_TEXT)}
              disabled={!speechAvailable}
            >
              <Volume2 size={20} strokeWidth={2} aria-hidden="true" />
              <span>संमती ऐका</span>
            </button>
          </div>
        )}

        <h1 className="prompt-marathi">सुरू करण्यापूर्वी संमती</h1>

        <section className="paper-card" aria-label="संमती संदेश">
          <p className="body-mr" style={{ fontWeight: 500, fontSize: "20px" }}>
            “{CONSENT_SPOKEN_TEXT}”
          </p>
        </section>

        <section className="white-card" aria-label="गोपनीयता माहिती">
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
            <span>तुमची गोपनीयता सुरक्षित आहे</span>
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
            <li>तुमचे नाव किंवा फोन नंबर घेतला जात नाही.</li>
            <li>तुमचा आवाज साठवला जात नाही; बोलणे पूर्ण होताच तो काढला जातो.</li>
            <li>३० दिवसांनंतर सत्राची सर्व माहिती आपोआप हटवली जाते.</li>
          </ul>
        </section>
      </main>

      <div className="bottom-dock">
        <button
          type="button"
          className="btn btn-primary btn-full"
          onClick={onAgree}
          style={{ minHeight: "56px", fontSize: "20px" }}
        >
          <span>होय, सुरू करा</span>
          <Check size={22} strokeWidth={2.5} aria-hidden="true" />
        </button>
      </div>
    </>
  );
}
