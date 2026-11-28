'use client';

import { CheckCircle2, Clock, Stethoscope } from "lucide-react";
import type { IntakeData } from "../types/vani.ts";

interface WaitingScreenProps {
  sessionToken: string;
  intake: IntakeData;
  onSimulateDoctorLock: () => void;
}

export function WaitingScreen({
  sessionToken,
  intake,
  onSimulateDoctorLock,
}: WaitingScreenProps) {
  const symptomsText =
    intake.chiefSymptoms.length > 0
      ? intake.chiefSymptoms.join(", ")
      : intake.chiefTranscript || "लक्षणे नोंदवली आहेत";

  return (
    <>
      <main className="main-stage">
        <div className="semantic-box semantic-success" role="status">
          <div className="semantic-header">
            <CheckCircle2 size={26} strokeWidth={2.3} aria-hidden="true" />
            <span>तुमची माहिती डॉक्टरांना पाठवली आहे ✓</span>
          </div>
          <p className="body-mr" style={{ color: "var(--success)" }}>
            कृपया थोडा वेळ थांबा. डॉक्टर तपासणी करून औषधांची यादी पाठवतील.
          </p>
        </div>

        <section className="paper-card" aria-label="नोंदवलेली माहिती">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
              marginBottom: "12px",
            }}
          >
            <strong style={{ fontSize: "20px" }}>नोंदवलेला त्रास</strong>
            <span
              className="font-data"
              style={{
                fontSize: "13px",
                fontWeight: 500,
                padding: "4px 10px",
                borderRadius: "var(--r-sm)",
                backgroundColor: "var(--canvas)",
                border: "1px solid var(--border-soft)",
              }}
            >
              #{sessionToken}
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <p className="body-mr">
              <strong>मुख्य त्रास:</strong> {symptomsText}
            </p>
            {intake.durationLabel && (
              <p className="body-mr">
                <strong>कालावधी:</strong> {intake.durationLabel}
              </p>
            )}
            {intake.fever !== "unknown" && (
              <p className="body-mr">
                <strong>ताप:</strong> {intake.fever === "yes" ? "होय" : "नाही"}
              </p>
            )}
            {intake.allergy && (
              <p className="body-mr">
                <strong>ॲलर्जी:</strong> {intake.allergy}
              </p>
            )}
          </div>
        </section>

        <section
          className="white-card"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "14px",
          }}
        >
          <Clock size={28} strokeWidth={2} aria-hidden="true" />
          <p className="body-mr" style={{ fontWeight: 500 }}>
            औषधे तयार झाल्यावर येथे आपोआप दिसतील व वाणी तुम्हाला समजावून सांगेल.
          </p>
        </section>
      </main>

      <div className="bottom-dock">
        <button
          type="button"
          className="btn btn-brand btn-full"
          onClick={onSimulateDoctorLock}
        >
          <Stethoscope size={22} strokeWidth={2} aria-hidden="true" />
          <span>डॉक्टरांनी औषधे पाठवली (Demo Lock)</span>
        </button>
      </div>
    </>
  );
}
