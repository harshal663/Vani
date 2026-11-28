import { X } from "lucide-react";
import type { SessionState, SpeechEngineMode } from "../types/vani.ts";
import { DEMO_TRANSCRIPT_PRESETS } from "../lib/mockData.ts";

interface DemoDrawerProps {
  isOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
  speechMode: SpeechEngineMode;
  onChangeSpeechMode: (mode: SpeechEngineMode) => void;
  simulateOutage: boolean;
  onToggleOutage: (down: boolean) => void;
  onJumpStage: (stage: SessionState, rxVersion?: 1 | 2 | "meera") => void;
  onInjectTranscript: (text: string) => void;
}

export function DemoDrawer({
  isOpen,
  onOpen,
  onClose,
  speechMode,
  onChangeSpeechMode,
  simulateOutage,
  onToggleOutage,
  onJumpStage,
  onInjectTranscript,
}: DemoDrawerProps) {
  return (
    <>
      {!isOpen && (
        <button
          type="button"
          className="demo-fab"
          onClick={onOpen}
          aria-label="Demo Controls उघडा"
        >
          Demo
        </button>
      )}

      {isOpen && (
        <div
          className="scrim"
          role="dialog"
          aria-modal="true"
          aria-label="Demo Controls"
          onClick={onClose}
        >
          <div
            className="modal-sheet"
            onClick={(e) => e.stopPropagation()}
            style={{ fontFamily: "var(--font-body)" }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "12px",
              }}
            >
              <strong style={{ fontSize: "19px" }}>
                Demo Controls (Reviewer)
              </strong>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={onClose}
                aria-label="बंद करा"
              >
                <X size={20} strokeWidth={2} />
              </button>
            </div>

            {/* Speech Mode & Outage Toggle */}
            <div className="paper-card" style={{ padding: "14px" }}>
              <div
                style={{
                  fontWeight: 700,
                  marginBottom: "8px",
                  fontSize: "16px",
                }}
              >
                Speech Engine & Fault Injection
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "12px" }}>
                {(["browser", "mock", "worker"] as SpeechEngineMode[]).map(
                  (m) => (
                    <button
                      key={m}
                      type="button"
                      className={`btn ${
                        speechMode === m ? "btn-primary" : "btn-ghost-deep"
                      }`}
                      style={{ minHeight: "48px", padding: "8px 14px", fontSize: "15px" }}
                      onClick={() => onChangeSpeechMode(m)}
                    >
                      {m}
                    </button>
                  )
                )}
              </div>

              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  minHeight: "48px",
                  cursor: "pointer",
                  fontSize: "16px",
                  fontWeight: 600,
                }}
              >
                <input
                  type="checkbox"
                  checked={simulateOutage}
                  onChange={(e) => onToggleOutage(e.target.checked)}
                  style={{ width: "22px", height: "22px" }}
                />
                <span>Simulate Speech Service Down</span>
              </label>
            </div>

            {/* Jump to Stage */}
            <div>
              <div
                style={{
                  fontWeight: 700,
                  marginBottom: "8px",
                  fontSize: "16px",
                }}
              >
                Jump to Stage
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: "8px",
                }}
              >
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ fontSize: "15px" }}
                  onClick={() => {
                    onJumpStage("consent");
                    onClose();
                  }}
                >
                  1. Consent
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ fontSize: "15px" }}
                  onClick={() => {
                    onJumpStage("intake_chief");
                    onClose();
                  }}
                >
                  2. Intake
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ fontSize: "15px" }}
                  onClick={() => {
                    onJumpStage("waiting");
                    onClose();
                  }}
                >
                  2b. Waiting
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ fontSize: "15px" }}
                  onClick={() => {
                    onJumpStage("care_plan", 1);
                    onClose();
                  }}
                >
                  3. Care Plan v1
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ fontSize: "15px" }}
                  onClick={() => {
                    onJumpStage("care_plan", 2);
                    onClose();
                  }}
                >
                  3b. Plan v2 (Amended)
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ fontSize: "15px" }}
                  onClick={() => {
                    onJumpStage("care_plan", "meera");
                    onClose();
                  }}
                >
                  3c. Meera (Doctor Rx)
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ fontSize: "15px" }}
                  onClick={() => {
                    onJumpStage("teachback", 1);
                    onClose();
                  }}
                >
                  4. Teach-Back
                </button>
              </div>
            </div>

            {/* Inject Preset Marathi Transcripts */}
            <div>
              <div
                style={{
                  fontWeight: 700,
                  marginBottom: "8px",
                  fontSize: "16px",
                }}
              >
                Inject Marathi Transcript (No Mic Needed)
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {DEMO_TRANSCRIPT_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="btn btn-ghost"
                    style={{
                      justifyContent: "flex-start",
                      textAlign: "left",
                      fontSize: "15px",
                      padding: "10px 14px",
                    }}
                    onClick={() => {
                      onInjectTranscript(preset.text);
                      onClose();
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
