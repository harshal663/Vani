'use client';

import { Check, RotateCcw, Volume2 } from "lucide-react";

interface TranscriptConfirmCardProps {
  transcript: string;
  onReplay: () => void;
  onRetry: () => void;
  onConfirm: () => void;
  label?: string;
}

export function TranscriptConfirmCard({
  transcript,
  onReplay,
  onRetry,
  onConfirm,
  label = "तुम्ही सांगितले:",
}: TranscriptConfirmCardProps) {
  return (
    <section className="paper-card" aria-label="तुमचे उत्तर तपासा">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          marginBottom: "12px",
          flexWrap: "wrap",
        }}
      >
        <span style={{ fontSize: "18px", fontWeight: 600, color: "var(--ink)" }}>
          {label}
        </span>
        <button
          type="button"
          className="btn btn-ghost-deep btn-sm-pill"
          onClick={onReplay}
          aria-label="ऐका"
        >
          <Volume2 size={20} strokeWidth={2} aria-hidden="true" />
          <span>ऐका</span>
        </button>
      </div>

      <p className="transcript-mr" style={{ marginBottom: "20px" }}>
        “{transcript}”
      </p>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
          gap: "10px",
        }}
      >
        <button
          type="button"
          className="btn btn-ghost-deep"
          onClick={onRetry}
          style={{ width: "100%", padding: "12px 8px" }}
        >
          <RotateCcw size={18} strokeWidth={2} aria-hidden="true" />
          <span>पुन्हा बोला</span>
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={onConfirm}
          style={{ width: "100%", padding: "12px 8px" }}
        >
          <span>बरोबर आहे</span>
          <Check size={20} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
