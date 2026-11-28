export interface IcsMedicineInput {
  name: string;
  dosage: string;
  frequency: string;
  durationDays?: number;
  timing?: string[];
}

interface SlotDefinition {
  key: "M" | "A" | "N";
  label: string;
  hour: number;
  minute: number;
}

const SLOTS: Record<"M" | "A" | "N", SlotDefinition> = {
  M: { key: "M", label: "Morning", hour: 8, minute: 0 },
  A: { key: "A", label: "Afternoon", hour: 13, minute: 0 },
  N: { key: "N", label: "Night", hour: 21, minute: 0 },
};

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function formatLocalDateTime(date: Date, hour: number, minute: number): string {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  return `${year}${month}${day}T${pad2(hour)}${pad2(minute)}00`;
}

function formatUtcTimestamp(date: Date): string {
  const year = date.getUTCFullYear();
  const month = pad2(date.getUTCMonth() + 1);
  const day = pad2(date.getUTCDate());
  const hour = pad2(date.getUTCHours());
  const minute = pad2(date.getUTCMinutes());
  const second = pad2(date.getUTCSeconds());
  return `${year}${month}${day}T${hour}${minute}${second}Z`;
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function slugifyUidPart(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "med";
}

function resolveMedicineSlots(med: IcsMedicineInput): SlotDefinition[] {
  const found = new Set<"M" | "A" | "N">();

  if (Array.isArray(med.timing)) {
    for (const raw of med.timing) {
      const token = raw.trim().toLowerCase();
      if (
        token === "m" ||
        token.includes("morning") ||
        token.includes("08:00") ||
        token.includes("सकाळी") ||
        token.includes("सुबह")
      ) {
        found.add("M");
      } else if (
        token === "a" ||
        token.includes("afternoon") ||
        token.includes("13:00") ||
        token.includes("दुपारी") ||
        token.includes("दोपहर")
      ) {
        found.add("A");
      } else if (
        token === "n" ||
        token.includes("night") ||
        token.includes("21:00") ||
        token.includes("bedtime") ||
        token.includes("रात्री") ||
        token.includes("रात")
      ) {
        found.add("N");
      }
    }
  }

  if (found.size === 0 && med.frequency) {
    const freq = med.frequency.trim().toLowerCase();
    const dashMatch = freq.match(/^(\d)\s*[-/]\s*(\d)\s*[-/]\s*(\d)$/);
    if (dashMatch) {
      if (Number(dashMatch[1]) > 0) found.add("M");
      if (Number(dashMatch[2]) > 0) found.add("A");
      if (Number(dashMatch[3]) > 0) found.add("N");
    } else if (freq.includes("tid") || freq.includes("thrice") || freq.includes("3 times")) {
      found.add("M");
      found.add("A");
      found.add("N");
    } else if (freq.includes("bd") || freq.includes("bid") || freq.includes("twice")) {
      found.add("M");
      found.add("N");
    } else if (freq.includes("hs") || freq.includes("night") || freq.includes("bedtime")) {
      found.add("N");
    } else if (freq.includes("afternoon")) {
      found.add("A");
    } else {
      found.add("M");
    }
  }

  if (found.size === 0) {
    found.add("M");
  }

  const ordered: ("M" | "A" | "N")[] = ["M", "A", "N"];
  return ordered.filter((k) => found.has(k)).map((k) => SLOTS[k]);
}

/**
 * Generates an RFC 5545 compliant `.ics` calendar string containing daily recurring
 * medication VEVENTs and VALARM reminders at 08:00 (Morning), 13:00 (Afternoon), and 21:00 (Night).
 */
export function generatePrescriptionICS(
  patientName: string,
  medicines: IcsMedicineInput[]
): string {
  const now = new Date();
  const dtStamp = formatUtcTimestamp(now);
  const safePatient = patientName.trim() || "Patient";

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Vani//Patient Care//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(`Vani Medicines - ${safePatient}`)}`,
  ];

  medicines.forEach((med, medIndex) => {
    const durationDays =
      typeof med.durationDays === "number" && Number.isFinite(med.durationDays) && med.durationDays > 0
        ? Math.round(med.durationDays)
        : 5;
    const slots = resolveMedicineSlots(med);

    for (const slot of slots) {
      const dtStart = formatLocalDateTime(now, slot.hour, slot.minute);
      const dtEnd = formatLocalDateTime(now, slot.hour, slot.minute + 15);
      const uid = `vani-${medIndex + 1}-${slugifyUidPart(med.name)}-${slot.key.toLowerCase()}@vani.health`;
      const summary = `${med.name}${med.dosage ? ` (${med.dosage})` : ""} - ${slot.label}`;
      const description = [
        `Patient: ${safePatient}`,
        `Medicine: ${med.name}${med.dosage ? ` ${med.dosage}` : ""}`,
        `Schedule: ${slot.label} (${pad2(slot.hour)}:${pad2(slot.minute)})`,
        med.frequency ? `Frequency: ${med.frequency}` : "",
        `Duration: ${durationDays} days`,
      ]
        .filter(Boolean)
        .join("\n");

      lines.push(
        "BEGIN:VEVENT",
        `UID:${uid}`,
        `DTSTAMP:${dtStamp}`,
        `DTSTART:${dtStart}`,
        `DTEND:${dtEnd}`,
        `RRULE:FREQ=DAILY;COUNT=${durationDays}`,
        `SUMMARY:${escapeIcsText(summary)}`,
        `DESCRIPTION:${escapeIcsText(description)}`,
        "STATUS:CONFIRMED",
        "BEGIN:VALARM",
        "TRIGGER:-PT0M",
        "ACTION:DISPLAY",
        `DESCRIPTION:${escapeIcsText(`Time to take ${med.name}${med.dosage ? ` (${med.dosage})` : ""}`)}`,
        "END:VALARM",
        "END:VEVENT"
      );
    }
  });

  lines.push("END:VCALENDAR", "");
  return lines.join("\r\n");
}

/**
 * Triggers a browser `.ics` file download for the generated prescription calendar.
 */
export function downloadPrescriptionICS(
  patientName: string,
  medicines: IcsMedicineInput[]
): void {
  if (typeof document === "undefined" || typeof URL === "undefined") {
    return;
  }

  const icsContent = generatePrescriptionICS(patientName, medicines);
  const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = "vani-prescription.ics";
  link.style.display = "none";

  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
