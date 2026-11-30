// purpose: Transcript confirmation card and interactive intake fact-chip confirmation funnel card.
import { Check, Plus, RotateCcw, Users, Volume2, X } from "lucide-react";
import { getChipLabel } from "@vani/funnel";
import type { IntakeChip } from "../types/vani.ts";
import { TRANSLATIONS, toShortLang, type Language } from "../lib/i18n.ts";
import { getChipConfirmControlsState } from "../lib/intakeConfirmState.ts";

interface TranscriptConfirmCardProps {
  transcript: string;
  onReplay: () => void;
  onRetry: () => void;
  onConfirm: () => void;
  label?: string;
  lang?: Language;
}

export function TranscriptConfirmCard({
  transcript,
  onReplay,
  onRetry,
  onConfirm,
  label,
  lang = "mr",
}: TranscriptConfirmCardProps) {
  const intakeT = TRANSLATIONS[lang].intake;
  const displayLabel = label ?? intakeT.confirmTitle;

  return (
    <section
      className="paper-card"
      data-testid="transcript-confirm-card"
      aria-label={displayLabel}
    >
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
          {displayLabel}
        </span>
        <button
          type="button"
          className="btn btn-ghost-deep btn-sm-pill"
          onClick={onReplay}
          aria-label={intakeT.replayBtn}
        >
          <Volume2 size={20} strokeWidth={2} aria-hidden="true" />
          <span>{intakeT.replayBtn}</span>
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
          data-testid="retry-record-btn"
          onClick={onRetry}
          style={{ width: "100%", padding: "12px 8px" }}
        >
          <RotateCcw size={18} strokeWidth={2} aria-hidden="true" />
          <span>{intakeT.retryBtn}</span>
        </button>
        <button
          type="button"
          className="btn btn-primary"
          data-testid="confirm-approve-btn"
          onClick={onConfirm}
          style={{ width: "100%", padding: "12px 8px" }}
        >
          <span>{intakeT.confirmBtn}</span>
          <Check size={20} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}

export interface ChipConfirmCardProps {
  lang: Language;
  cleanMr: string;
  chips: IntakeChip[];
  retries: number;
  maxRetries?: number;
  hasEdits: boolean;
  familyAssist: boolean;
  timedOutFallback?: boolean;
  isSubmitting?: boolean;
  durationPresets: readonly string[];
  presetSymptoms: readonly string[];
  onReplay?: () => void;
  onRemoveChip: (chipId: string) => void;
  onSelectDuration: (durationText: string) => void;
  onAddSymptom: (symptom: string) => void;
  onToggleFamilyAssist: (enabled: boolean) => void;
  onApprove: () => void;
  onReject: () => void;
  onContinueUnconfirmed: () => void;
}

export function ChipConfirmCard({
  lang,
  cleanMr,
  chips,
  retries,
  maxRetries = 2,
  hasEdits,
  familyAssist,
  timedOutFallback = false,
  isSubmitting = false,
  durationPresets,
  presetSymptoms,
  onReplay,
  onRemoveChip,
  onSelectDuration,
  onAddSymptom,
  onToggleFamilyAssist,
  onApprove,
  onReject,
  onContinueUnconfirmed,
}: ChipConfirmCardProps) {
  const intakeT = TRANSLATIONS[lang].intake;
  const shortLang = toShortLang(lang);
  const { retriesLeft, isReRecordDisabled, isFallbackLocked } =
    getChipConfirmControlsState({
      timedOutFallback,
      retries,
      maxRetries,
    });

  const existingValues = new Set(chips.map((c) => c.value.trim().toLowerCase()));
  const activeDuration = chips.find((c) => c.kind === "duration")?.value.trim();

  return (
    <section
      className="paper-card"
      data-testid="chip-confirm-card"
      aria-label={intakeT.chipConfirmTitle}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          flexWrap: "wrap",
        }}
      >
        <div>
          <h2 className="section-title-mr" style={{ fontSize: "20px" }}>
            {intakeT.chipConfirmTitle}
          </h2>
          <p className="body-mr" style={{ fontSize: "15px", color: "var(--text-muted)" }}>
            {intakeT.chipConfirmHint}
          </p>
        </div>
        {onReplay && (
          <button
            type="button"
            className="btn btn-ghost-deep btn-sm-pill"
            data-testid="confirm-replay-btn"
            onClick={onReplay}
            aria-label={intakeT.replayBtn}
          >
            <Volume2 size={18} strokeWidth={2} aria-hidden="true" />
            <span>{intakeT.replayBtn}</span>
          </button>
        )}
      </div>

      {/* Polite visual/screen-reader readiness notice — zero patient speech/audio */}
      <div
        role="status"
        aria-live="polite"
        data-testid="confirm-ready-notice"
        style={{
          fontSize: "13px",
          fontWeight: 600,
          color: "var(--text-muted)",
          padding: "6px 10px",
          borderRadius: "var(--r-md)",
          backgroundColor: "var(--canvas)",
          border: "1px solid var(--border-soft)",
        }}
      >
        {intakeT.confirmReadyNotice}
      </div>

      {/* Refined Marathi story */}
      <div
        data-testid="refined-story-text"
        style={{
          padding: "14px 16px",
          borderRadius: "var(--r-lg)",
          backgroundColor: "var(--canvas)",
          border: "1px solid var(--border)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
            marginBottom: "6px",
          }}
        >
          <span style={{ fontSize: "13px", fontWeight: 700, color: "var(--text-muted)" }}>
            {hasEdits ? intakeT.editedTag : intakeT.confirmTitle}
          </span>
          <span style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-muted)" }}>
            {intakeT.retriesLeftLabel} {retriesLeft}
          </span>
        </div>
        <p className="transcript-mr" style={{ margin: 0 }}>
          “{cleanMr}”
        </p>
      </div>

      {/* Unconfirmed timeout / retry limit fallback banner */}
      {isFallbackLocked && (
        <div
          className="semantic-box semantic-warning"
          role="status"
          data-testid="unconfirmed-fallback-banner"
        >
          <p className="body-mr" style={{ color: "var(--warning)", fontWeight: 600 }}>
            {intakeT.unconfirmedFallbackNotice}
          </p>
          <button
            type="button"
            className="btn btn-primary btn-full"
            data-testid="unconfirmed-continue-btn"
            disabled={isSubmitting}
            onClick={onContinueUnconfirmed}
          >
            <span>{intakeT.continueToDoctorBtn}</span>
            <Check size={20} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Interactive Fact Chips */}
      {chips.length > 0 && (
        <div
          data-testid="fact-chips-list"
          style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}
        >
          {chips.map((chip) => {
            const label = getChipLabel(chip, shortLang);
            return (
              <div
                key={chip.id}
                data-testid={`chip-item-${chip.kind}`}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  padding: "6px 10px 6px 12px",
                  minHeight: "44px",
                  borderRadius: "var(--r-pill)",
                  backgroundColor: "var(--brand)",
                  border: "1px solid var(--border-strong)",
                  color: "var(--on-brand)",
                  fontSize: "15px",
                  fontWeight: 600,
                }}
              >
                <span>{label}</span>
                {chip.editable && !isFallbackLocked && (
                  <button
                    type="button"
                    data-testid={`chip-remove-${chip.id}`}
                    aria-label={`${intakeT.removeChipLabel} ${label}`}
                    onClick={() => onRemoveChip(chip.id)}
                    disabled={isSubmitting}
                    style={{
                      minWidth: "28px",
                      minHeight: "28px",
                      borderRadius: "var(--r-pill)",
                      backgroundColor: "var(--white)",
                      border: "1px solid var(--border)",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <X size={15} strokeWidth={2.4} aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!isFallbackLocked && (
        <>
          {/* Duration preset chips */}
          <div>
            <p
              className="body-mr"
              style={{ fontSize: "15px", fontWeight: 700, marginBottom: "8px" }}
            >
              {intakeT.changeDurationLabel}
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
              {durationPresets.map((preset, idx) => {
                const isSelected = activeDuration === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    data-testid={`duration-preset-${idx}`}
                    className={`choice-chip${isSelected ? " is-selected" : ""}`}
                    aria-pressed={isSelected}
                    disabled={isSubmitting}
                    onClick={() => onSelectDuration(preset)}
                    style={{ minHeight: "44px", padding: "6px 12px", fontSize: "15px" }}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Preset symptom quick-add chips */}
          <div>
            <p
              className="body-mr"
              style={{ fontSize: "15px", fontWeight: 700, marginBottom: "8px" }}
            >
              {intakeT.addSymptomLabel}
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
              {presetSymptoms.map((sym, idx) => {
                const alreadyAdded = existingValues.has(sym.trim().toLowerCase());
                return (
                  <button
                    key={sym}
                    type="button"
                    data-testid={`symptom-preset-${idx}`}
                    className={`choice-chip${alreadyAdded ? " is-selected" : ""}`}
                    disabled={isSubmitting || alreadyAdded}
                    onClick={() => onAddSymptom(sym)}
                    style={{ minHeight: "44px", padding: "6px 12px", fontSize: "15px" }}
                  >
                    <Plus size={15} strokeWidth={2.2} aria-hidden="true" />
                    <span>{sym}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Family-assist toggle */}
          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              padding: "10px 12px",
              borderRadius: "var(--r-lg)",
              backgroundColor: "var(--canvas)",
              border: "1px solid var(--border-soft)",
              cursor: "pointer",
              fontSize: "15px",
              fontWeight: 600,
              minHeight: "48px",
            }}
          >
            <input
              type="checkbox"
              data-testid="family-assist-toggle"
              checked={familyAssist}
              onChange={(e) => onToggleFamilyAssist(e.target.checked)}
              style={{ width: "20px", height: "20px" }}
            />
            <Users size={18} strokeWidth={2} aria-hidden="true" />
            <span>{intakeT.familyAssistLabel}</span>
          </label>

          {/* Confirm / Re-record Actions */}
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
              data-testid="retry-record-btn"
              disabled={isSubmitting || isReRecordDisabled}
              onClick={onReject}
              style={{ width: "100%", padding: "12px 8px" }}
            >
              <RotateCcw size={18} strokeWidth={2} aria-hidden="true" />
              <span>{intakeT.reRecordBtn}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              data-testid="confirm-approve-btn"
              disabled={isSubmitting}
              onClick={onApprove}
              style={{ width: "100%", padding: "12px 8px" }}
            >
              <span>{hasEdits ? intakeT.saveEditsBtn : intakeT.approveAllBtn}</span>
              <Check size={20} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </div>
        </>
      )}
    </section>
  );
}
