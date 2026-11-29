// purpose: Morning, afternoon, and night dose slot strip with optional interactive teach-back selection.
import { Check } from "lucide-react";
import type { DoseSlot } from "../types/vani.ts";
import { TRANSLATIONS, type Language } from "../lib/i18n.ts";

interface SunMoonStripProps {
  activeSlots: DoseSlot[];
  lang?: Language;
  interactive?: boolean;
  onToggleSlot?: (slot: DoseSlot) => void;
}

const SLOTS: DoseSlot[] = ["M", "A", "N"];

function SlotIcon({ slot }: { slot: DoseSlot }) {
  if (slot === "M") {
    return (
      <svg
        width="26"
        height="26"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 2v3" />
        <path d="m4.93 7.93 2.12 2.12" />
        <path d="m19.07 7.93-2.12 2.12" />
        <path d="M2 16h20" />
        <path d="M7 16a5 5 0 0 1 10 0" />
      </svg>
    );
  }
  if (slot === "A") {
    return (
      <svg
        width="26"
        height="26"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2" />
        <path d="M12 20v2" />
        <path d="m4.93 4.93 1.41 1.41" />
        <path d="m17.66 17.66 1.41 1.41" />
        <path d="M2 12h2" />
        <path d="M20 12h2" />
        <path d="m6.34 17.66-1.41 1.41" />
        <path d="m19.07 4.93-1.41 1.41" />
      </svg>
    );
  }
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </svg>
  );
}

export function SunMoonStrip({
  activeSlots,
  lang = "mr",
  interactive = false,
  onToggleSlot,
}: SunMoonStripProps) {
  const slotLabels = TRANSLATIONS[lang].carePlan.slotLabels;

  return (
    <div
      className="slot-strip"
      role={interactive ? "group" : undefined}
      aria-label="औषध घेण्याची वेळ"
    >
      {SLOTS.map((slot) => {
        const isActive = activeSlots.includes(slot);
        const className = `slot-cell ${isActive ? "is-active" : "is-inactive"}${
          interactive ? " is-interactive" : ""
        }`;

        if (interactive && onToggleSlot) {
          return (
            <button
              key={slot}
              type="button"
              data-testid={`teachback-slot-${slot}`}
              className={className}
              aria-pressed={isActive}
              onClick={() => onToggleSlot(slot)}
            >
              <SlotIcon slot={slot} />
              <span className="slot-label">{slotLabels[slot]}</span>
              {isActive && (
                <Check size={16} strokeWidth={2.5} aria-hidden="true" />
              )}
            </button>
          );
        }

        return (
          <div key={slot} className={className}>
            <SlotIcon slot={slot} />
            <span className="slot-label">{slotLabels[slot]}</span>
            {isActive ? (
              <Check size={16} strokeWidth={2.5} aria-hidden="true" />
            ) : (
              <span style={{ fontSize: "14px", opacity: 0.7 }} aria-hidden="true">
                —
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
