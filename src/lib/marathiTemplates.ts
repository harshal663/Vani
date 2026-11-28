import type {
  DoseSlot,
  FoodRelation,
  MedForm,
  RxItem,
  RxVersion,
  TeachbackAnswer,
} from "../types/vani.ts";

export const CONSENT_VERSION = "mr-v1";

export const CONSENT_SPOKEN_TEXT =
  "नमस्कार. तुमचा त्रास आणि औषधांची माहिती डॉक्टर व तुम्हाला समजण्यासाठी तुमचा आवाज फक्त आत्तापुरता वापरला जाईल. आवाज साठवला जाणार नाही.";

export const INTAKE_PROMPTS = {
  chief: "तुम्हाला काय त्रास होत आहे?",
  q1: "हा त्रास किती दिवसांपासून आहे? ताप आहे का?",
  q2: "कोणत्या औषधाची ॲलर्जी आहे का? सध्या दुसऱ्या गोळ्या चालू आहेत का?",
} as const;

export const TEACHBACK_FEEDBACK = {
  pass: "शाब्बास! अगदी बरोबर सांगितले.",
  retryOnce: "काही हरकत नाही, आपण पुन्हा एकदा ऐकूया.",
  flagged:
    "कृपया ही गोळी घेण्यापूर्वी डॉक्टर किंवा फार्मसिस्टना विचारा. आम्ही डॉक्टरांना कळवले आहे.",
} as const;

export const SLOT_LABELS: Record<DoseSlot, string> = {
  M: "सकाळी",
  A: "दुपारी",
  N: "रात्री",
};

export const FOOD_LABELS: Record<FoodRelation, string> = {
  after: "जेवणानंतर",
  before: "जेवणापूर्वी",
  empty: "रिकाम्या पोटी",
  with: "जेवणासोबत",
};

export const FORM_LABELS: Record<MedForm, string> = {
  tablet: "गोळी",
  capsule: "कॅप्सूल",
  syrup: "औषध",
};

export interface SymptomOption {
  id: string;
  labelMr: string;
  labelEn: string;
}

export const SYMPTOM_OPTIONS: SymptomOption[] = [
  { id: "fever", labelMr: "ताप", labelEn: "Fever" },
  { id: "cough", labelMr: "खोकला", labelEn: "Cough" },
  { id: "sore_throat", labelMr: "घसा दुखणे", labelEn: "Sore Throat" },
  { id: "headache", labelMr: "डोकेदुखी", labelEn: "Headache" },
  { id: "stomach_pain", labelMr: "पोटदुखी", labelEn: "Stomach Pain" },
  { id: "bp_sugar", labelMr: "बीपी-शुगर", labelEn: "BP-Sugar" },
];

export const DURATION_CHIPS = ["१-२ दिवस", "३-५ दिवस", "१ आठवडा+"] as const;

const MARATHI_DIGITS = ["०", "१", "२", "३", "४", "५", "६", "७", "८", "९"];

export function toMarathiDigits(value: number | string): string {
  return String(value).replace(/\d/g, (d) => MARATHI_DIGITS[Number(d)] ?? d);
}

const SLOT_ORDER: DoseSlot[] = ["M", "A", "N"];

export function normalizeSlots(slots: DoseSlot[]): DoseSlot[] {
  const unique = new Set(slots);
  return SLOT_ORDER.filter((slot) => unique.has(slot));
}

export function formatTimingMr(slots: DoseSlot[]): string {
  const ordered = normalizeSlots(slots);
  const words = ordered.map((slot) => SLOT_LABELS[slot]);
  if (words.length === 0) return "";
  if (words.length === 1) return words[0];
  if (words.length === 2) return `${words[0]} आणि ${words[1]}`;
  return `${words.slice(0, -1).join(", ")} आणि ${words[words.length - 1]}`;
}

export function buildMedicineInstructionMr(item: RxItem): string {
  const drugName = `${item.drug} ${item.strength}`.trim();
  const form = FORM_LABELS[item.form];
  const timing = formatTimingMr(item.slots);
  const food = FOOD_LABELS[item.food];
  const days = toMarathiDigits(item.days);
  const prnPart = item.prn ? " गरज असल्यास." : "";
  return `${drugName} ही ${form} ${timing} ${food} घ्या. ${days} दिवस घ्यायची आहे.${prnPart}`;
}

export function buildTeachbackQuestionMr(item: RxItem): string {
  const form = FORM_LABELS[item.form];
  return `ही ${form} तुम्ही कधी घ्याल? सकाळी, दुपारी की रात्री? आणि जेवणापूर्वी की जेवणानंतर?`;
}

// Deterministic keyword normalization for Marathi Devanagari + common Romanized ASR variants
const MORNING_KEYWORDS = [
  "सकाळी",
  "सकाळची",
  "सकाळ",
  "उठल्यावर",
  "नाश्ता",
  "morning",
  "sakali",
  "sakal",
];

const AFTERNOON_KEYWORDS = [
  "दुपारी",
  "दुपारची",
  "दुपार",
  "afternoon",
  "dupari",
  "dupar",
];

const NIGHT_KEYWORDS = [
  "रात्रीची",
  "रात्री",
  "रात्र",
  "झोपताना",
  "संध्याकाळी",
  "संध्याकाळ",
  "night",
  "ratri",
  "ratra",
];

const TWICE_DAILY_KEYWORDS = [
  "दोनदा",
  "दोन वेळा",
  "सकाळ संध्याकाळ",
  "सकाळी संध्याकाळी",
  "twice",
  "2 times",
];

const THRICE_DAILY_KEYWORDS = [
  "तीनदा",
  "तीन वेळा",
  "तीनही वेळा",
  "सकाळ दुपार रात्र",
  "thrice",
  "3 times",
];

const EMPTY_STOMACH_KEYWORDS = [
  "रिकाम्या पोटी",
  "रिकाम्यापोटी",
  "उपाशीपोटी",
  "उपाशी पोटी",
  "उपाशी",
  "empty stomach",
  "empty",
];

const AFTER_FOOD_KEYWORDS = [
  "जेवणानंतर",
  "जेवल्यानंतर",
  "जेवल्यावर",
  "खाल्ल्यावर",
  "नाश्त्यानंतर",
  "नंतर",
  "after food",
  "after",
];

const BEFORE_FOOD_KEYWORDS = [
  "जेवणापूर्वी",
  "जेवणाआधी",
  "जेवायच्या आधी",
  "आधी",
  "पूर्वी",
  "before food",
  "before",
];

const WITH_FOOD_KEYWORDS = [
  "जेवणासोबत",
  "जेवताना",
  "जेवणाबरोबर",
  "with food",
  "with",
];

function containsAny(text: string, keywords: string[]): boolean {
  return keywords.some((kw) => text.includes(kw));
}

export function parseTeachbackTranscript(rawText: string): TeachbackAnswer {
  const normalized = rawText.trim().toLowerCase().replace(/[.,!?।]/g, " ");
  const detectedSlots: DoseSlot[] = [];

  if (containsAny(normalized, THRICE_DAILY_KEYWORDS)) {
    detectedSlots.push("M", "A", "N");
  } else {
    if (containsAny(normalized, TWICE_DAILY_KEYWORDS)) {
      detectedSlots.push("M", "N");
    }
    if (containsAny(normalized, MORNING_KEYWORDS)) detectedSlots.push("M");
    if (containsAny(normalized, AFTERNOON_KEYWORDS)) detectedSlots.push("A");
    if (containsAny(normalized, NIGHT_KEYWORDS)) detectedSlots.push("N");
  }

  let food: FoodRelation | null = null;
  if (containsAny(normalized, EMPTY_STOMACH_KEYWORDS)) {
    food = "empty";
  } else if (containsAny(normalized, AFTER_FOOD_KEYWORDS)) {
    food = "after";
  } else if (containsAny(normalized, BEFORE_FOOD_KEYWORDS)) {
    food = "before";
  } else if (containsAny(normalized, WITH_FOOD_KEYWORDS)) {
    food = "with";
  }

  return {
    slots: normalizeSlots(detectedSlots),
    food,
  };
}

export function evaluateTeachback(
  expected: RxItem,
  answer: TeachbackAnswer
): boolean {
  const expectedSlots = normalizeSlots(expected.slots);
  const actualSlots = normalizeSlots(answer.slots);

  if (expectedSlots.length !== actualSlots.length) return false;
  const slotsMatch = expectedSlots.every((slot, idx) => slot === actualSlots[idx]);
  if (!slotsMatch) return false;

  return answer.food === expected.food;
}

export function extractChiefSymptoms(text: string): string[] {
  const t = text.toLowerCase();
  const matched: string[] = [];
  if (t.includes("ताप") || t.includes("तापा") || t.includes("fever")) {
    matched.push("ताप");
  }
  if (t.includes("खोकला") || t.includes("खोक") || t.includes("cough")) {
    matched.push("खोकला");
  }
  if (t.includes("घसा") || t.includes("throat")) {
    matched.push("घसा दुखणे");
  }
  if (t.includes("डोक") || t.includes("headache")) {
    matched.push("डोकेदुखी");
  }
  if (t.includes("पोट") || t.includes("stomach")) {
    matched.push("पोटदुखी");
  }
  if (
    t.includes("बीपी") ||
    t.includes("bp") ||
    t.includes("शुगर") ||
    t.includes("sugar")
  ) {
    matched.push("बीपी-शुगर");
  }
  return matched;
}

export function extractQ1Details(text: string): {
  durationLabel: string | null;
  fever: "yes" | "no" | "unknown";
} {
  const t = text.toLowerCase();

  let durationLabel: string | null = null;
  if (t.includes("आठवड") || t.includes("week")) {
    durationLabel = "१ आठवडा+";
  } else if (
    t.includes("दोन दिवस") ||
    t.includes("२ दिवस") ||
    t.includes("2 दिवस") ||
    t.includes("कालपासून") ||
    t.includes("आजपासून") ||
    t.includes("१ दिवस")
  ) {
    durationLabel = "१-२ दिवस";
  } else if (
    t.includes("तीन दिवस") ||
    t.includes("चार दिवस") ||
    t.includes("पाच दिवस") ||
    t.includes("३") ||
    t.includes("४") ||
    t.includes("५")
  ) {
    durationLabel = "३-५ दिवस";
  } else {
    const match = t.match(/([०-९0-9]+)\s*(दिवस|दिन|days?)/);
    if (match) {
      durationLabel = `${toMarathiDigits(match[1])} दिवस`;
    }
  }

  let fever: "yes" | "no" | "unknown" = "unknown";
  const hasFeverWord = t.includes("ताप") || t.includes("fever");
  const hasNegation =
    t.includes("नाही") || t.includes("नव्हता") || t.includes("no");
  if (hasFeverWord && hasNegation) {
    fever = "no";
  } else if (hasFeverWord || t.includes("होय") || t.includes("हो")) {
    fever = "yes";
  } else if (hasNegation) {
    fever = "no";
  }

  return { durationLabel, fever };
}

export function extractQ2Details(text: string): {
  allergy: string | null;
  currentMeds: string | null;
} {
  const t = text.toLowerCase();
  const hasNegation =
    t.includes("नाही") || t.includes("काही नाही") || t.includes("no");

  const allergy =
    t.includes("ॲलर्जी") || t.includes("ऍलर्जी") || t.includes("allergy")
      ? hasNegation
        ? "नाही"
        : text.trim()
      : hasNegation
        ? "नाही"
        : null;

  const currentMeds =
    t.includes("गोळ्या") ||
    t.includes("औषध") ||
    t.includes("चालू") ||
    t.includes("बीपी") ||
    t.includes("शुगर")
      ? hasNegation && !t.includes("बीपी") && !t.includes("शुगर")
        ? "नाही"
        : text.trim()
      : hasNegation
        ? "नाही"
        : null;

  return { allergy, currentMeds };
}

export function buildWhatsAppShareUrl(
  rx: RxVersion,
  sessionToken: string
): string {
  const lines = [
    `वाणी (Vani) — औषधांची माहिती (आवृत्ती ${toMarathiDigits(rx.version)})`,
    "",
    ...rx.items.map(
      (item, idx) => `${toMarathiDigits(idx + 1)}. ${buildMedicineInstructionMr(item)}`
    ),
    "",
    `सत्र कोड: ${sessionToken}`,
  ];

  // Never include patient name or phone number in URL or shared text
  if (typeof window !== "undefined") {
    const cleanUrl = `${window.location.origin}/?s=${encodeURIComponent(sessionToken)}`;
    lines.push(`लिंक: ${cleanUrl}`);
  }

  return `https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`;
}
