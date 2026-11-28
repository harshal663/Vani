'use client';

import { Calendar, Volume2 } from "lucide-react";
import type { FoodRelation, MedForm, RxItem } from "../types/vani.ts";
import {
  FOOD_LABELS,
  buildMedicineInstructionMr,
  toMarathiDigits,
} from "../lib/marathiTemplates.ts";
import { SunMoonStrip } from "./SunMoonStrip.tsx";

interface MedicineCardProps {
  item: RxItem;
  isSpeaking?: boolean;
  onSpeak: (item: RxItem) => void;
}

export function MedFormIcon({ form }: { form: MedForm }) {
  if (form === "syrup") {
    return (
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M9 3h6" />
        <path d="M10 3v3l-3 3v10a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2V9l-3-3V3" />
        <path d="M7 14h10" />
      </svg>
    );
  }
  if (form === "capsule") {
    return (
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z" />
        <path d="m8.5 8.5 7 7" />
      </svg>
    );
  }
  // Tablet
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8" />
      <path d="M7 12h10" />
    </svg>
  );
}

export function FoodRelationIcon({ food }: { food: FoodRelation }) {
  if (food === "empty") {
    // Empty plate
    return (
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="8" />
        <path d="M5 19 19 5" />
      </svg>
    );
  }
  // Plate & spoon/fork icon for before/after/with food
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="3" />
      <path d="M3 7v10" />
      <path d="M21 7v10" />
    </svg>
  );
}

export function MedicineCard({
  item,
  isSpeaking = false,
  onSpeak,
}: MedicineCardProps) {
  const sentence = buildMedicineInstructionMr(item);

  return (
    <article
      className={`white-card${isSpeaking ? " white-card-active" : ""}`}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: "12px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0 }}>
          <div
            style={{
              width: "48px",
              height: "48px",
              borderRadius: "var(--r-lg)",
              backgroundColor: "var(--canvas)",
              border: "1px solid var(--border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <MedFormIcon form={item.form} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h2
              style={{
                margin: 0,
                fontSize: "20px",
                fontWeight: 700,
                lineHeight: 1.35,
                fontFamily: "var(--font-body)",
                color: "var(--ink-darkest)",
                wordBreak: "break-word",
              }}
            >
              {item.drug} {item.strength}
            </h2>
          </div>
        </div>

        <button
          type="button"
          className="btn btn-ghost-deep btn-sm-pill"
          onClick={() => onSpeak(item)}
          aria-label={`${item.drug} सूचना ऐका`}
          style={{ flexShrink: 0 }}
        >
          <Volume2 size={20} strokeWidth={2} aria-hidden="true" />
          <span>ऐका</span>
        </button>
      </div>

      {/* Sun / Afternoon / Moon Strip */}
      <SunMoonStrip activeSlots={item.slots} />

      {/* Food & Duration Row */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "10px",
          alignItems: "center",
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "8px",
            padding: "8px 12px",
            borderRadius: "var(--r-md)",
            backgroundColor: "var(--canvas)",
            border: "1px solid var(--border)",
            fontSize: "18px",
            fontWeight: 600,
          }}
        >
          <FoodRelationIcon food={item.food} />
          <span>{FOOD_LABELS[item.food]}</span>
        </div>

        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "8px",
            padding: "8px 12px",
            borderRadius: "var(--r-md)",
            backgroundColor: "var(--canvas)",
            border: "1px solid var(--border)",
            fontSize: "18px",
            fontWeight: 600,
          }}
        >
          <Calendar size={20} strokeWidth={2} aria-hidden="true" />
          <span>{toMarathiDigits(item.days)} दिवस</span>
        </div>
      </div>

      {/* Deterministic Marathi Sentence */}
      <p
        className="body-mr"
        style={{
          paddingTop: "10px",
          borderTop: "1px solid var(--border-soft)",
          fontWeight: 500,
        }}
      >
        {sentence}
      </p>
    </article>
  );
}
