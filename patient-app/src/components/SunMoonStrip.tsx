'use client';

import { Check } from "lucide-react";
import type { DoseSlot } from "../types/vani.ts";
import { SLOT_LABELS } from "../lib/marathiTemplates.ts";

interface SunMoonStripProps {
  activeSlots: DoseSlot[];
  interactive?: boolean;
  onToggleSlot?: (slot: DoseSlot) => void;
}

const SLOTS: DoseSlot[] = ["M", "A", "N"];

function SlotIcon({ slot }: { slot: DoseSlot }) {
  if (slot === "M") {
    // Rising Morning Sun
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
    // Bright Noon Sun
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
  // Crescent Night Moon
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
  interactive = false,
  onToggleSlot,
}: SunMoonStripProps) {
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
              className={className}
              aria-pressed={isActive}
              onClick={() => onToggleSlot(slot)}
            >
              <SlotIcon slot={slot} />
              <span className="slot-label">{SLOT_LABELS[slot]}</span>
              {isActive && (
                <Check size={16} strokeWidth={2.5} aria-hidden="true" />
              )}
            </button>
          );
        }

        return (
          <div key={slot} className={className}>
            <SlotIcon slot={slot} />
            <span className="slot-label">{SLOT_LABELS[slot]}</span>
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
