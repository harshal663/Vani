'use client';

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { RxItem, RxVersion, VoiceState } from "../types/vani.ts";
import {
  buildMedicineInstructionMr,
  buildWhatsAppShareUrl,
  toMarathiDigits,
} from "../lib/marathiTemplates.ts";
import { MedicineCard } from "../components/MedicineCard.tsx";

interface CarePlanScreenProps {
  rx: RxVersion;
  sessionToken: string;
  voiceState: VoiceState;
  speechAvailable: boolean;
  onSpeakAsync: (text: string) => Promise<boolean>;
  onStopSpeaking: () => void;
  onStartTeachBack: () => void;
  onDeleteSessionData: () => void;
}

export function CarePlanScreen({
  rx,
  sessionToken,
  voiceState,
  speechAvailable,
  onSpeakAsync,
  onStopSpeaking,
  onStartTeachBack,
  onDeleteSessionData,
}: CarePlanScreenProps) {
  const [speakingItemId, setSpeakingItemId] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const sequenceIdRef = useRef(0);

  const playAllSequentially = async () => {
    const seqId = ++sequenceIdRef.current;
    onStopSpeaking();

    if (!speechAvailable) return;

    for (const item of rx.items) {
      if (sequenceIdRef.current !== seqId) break;
      setSpeakingItemId(item.id);
      const sentence = buildMedicineInstructionMr(item);
      await onSpeakAsync(sentence);
    }

    if (sequenceIdRef.current === seqId) {
      setSpeakingItemId(null);
    }
  };

  const handleSpeakSingle = async (item: RxItem) => {
    const seqId = ++sequenceIdRef.current;
    onStopSpeaking();
    setSpeakingItemId(item.id);
    await onSpeakAsync(buildMedicineInstructionMr(item));
    if (sequenceIdRef.current === seqId) {
      setSpeakingItemId(null);
    }
  };

  const handleStopAll = () => {
    sequenceIdRef.current += 1;
    setSpeakingItemId(null);
    onStopSpeaking();
  };

  useEffect(() => {
    playAllSequentially();
    return () => {
      sequenceIdRef.current += 1;
      onStopSpeaking();
    };
    // Replay when prescription version updates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rx.version]);

  const isSpeaking = voiceState === "vani_speaking" || speakingItemId !== null;
  const shareUrl = buildWhatsAppShareUrl(rx, sessionToken);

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
          <h1 className="prompt-marathi" style={{ fontSize: "24px" }}>
            तुमची औषधे
          </h1>

          <span
            style={{
              padding: "4px 12px",
              borderRadius: "var(--r-pill)",
              backgroundColor:
                rx.amended || rx.version > 1
                  ? "var(--warning-bg)"
                  : "var(--canvas-deep)",
              color:
                rx.amended || rx.version > 1
                  ? "var(--warning)"
                  : "var(--ink)",
              border: "1px solid var(--border)",
              fontSize: "16px",
              fontWeight: 700,
            }}
          >
            आवृत्ती {toMarathiDigits(rx.version)}
            {rx.amended || rx.version > 1 ? " (अद्ययावत)" : ""}
          </span>
        </div>

        {isSpeaking && (
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div className="speaking-chip" aria-live="polite">
              <span className="wave-bars" aria-hidden="true">
                <span className="wave-bar" />
                <span className="wave-bar" />
                <span className="wave-bar" />
              </span>
              <span>वाणी औषधे वाचत आहे...</span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm-pill"
              onClick={handleStopAll}
            >
              <VolumeX size={18} strokeWidth={2} aria-hidden="true" />
              <span>थांबवा</span>
            </button>
          </div>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          {rx.items.map((item) => (
            <MedicineCard
              key={item.id}
              item={item}
              isSpeaking={speakingItemId === item.id}
              onSpeak={handleSpeakSingle}
            />
          ))}
        </div>

        {/* Utility Row: Family WhatsApp Share & Delete Data */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "12px",
            paddingTop: "8px",
          }}
        >
          <a
            href={shareUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-ghost btn-full"
          >
            <Share2 size={20} strokeWidth={2} aria-hidden="true" />
            <span>कुटुंबाला पाठवा</span>
          </a>

          <button
            type="button"
            className="link-quiet"
            onClick={() => setConfirmDeleteOpen(true)}
          >
            <Trash2 size={18} strokeWidth={2} aria-hidden="true" />
            <span>माझी माहिती हटवा</span>
          </button>
        </div>
      </main>

      <div className="bottom-dock">
        <div className="dock-cta-row">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={playAllSequentially}
            disabled={!speechAvailable}
            style={{ padding: "12px 10px" }}
          >
            <Volume2 size={20} strokeWidth={2} aria-hidden="true" />
            <span>सर्व पुन्हा ऐका</span>
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              handleStopAll();
              onStartTeachBack();
            }}
            style={{ padding: "12px 10px" }}
          >
            <span>तपासणी सुरू करा</span>
            <ArrowRight size={20} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      </div>

      {confirmDeleteOpen && (
        <div
          className="scrim"
          role="dialog"
          aria-modal="true"
          aria-label="माहिती हटवा"
          onClick={() => setConfirmDeleteOpen(false)}
        >
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <h2 className="section-title-mr">तुमची माहिती हटवायची का?</h2>
            <p className="body-mr">
              हे केल्यास या सत्रातील तुमचा त्रास आणि औषधांची माहिती फोनवरून व
              सर्व्हरवरून कायमची काढली जाईल.
            </p>
            <div className="dock-cta-row">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setConfirmDeleteOpen(false)}
              >
                रद्द करा
              </button>
              <button
                type="button"
                className="btn btn-danger-outline"
                onClick={() => {
                  setConfirmDeleteOpen(false);
                  handleStopAll();
                  onDeleteSessionData();
                }}
              >
                होय, हटवा
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
