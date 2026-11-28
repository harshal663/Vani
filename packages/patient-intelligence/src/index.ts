import { normalizeWhitespace } from '@vani/shared';
import { SYNTHETIC_MEDICINE_DICTIONARY } from '@vani/dictionary';
import type {
  DraftStatus,
  PatientImproveOperation,
  PatientSymptom,
} from '@vani/schema';

interface SymptomPattern {
  key: string;
  marathiLabel: string;
  englishLabel: string;
  patterns: RegExp[];
}

const SYMPTOM_CATALOG: readonly SymptomPattern[] = [
  {
    key: 'fever',
    marathiLabel: 'ताप',
    englishLabel: 'fever',
    patterns: [/ताप/u, /\btaap\b/i, /\bfever\b/i, /अंग\s+गरम/u],
  },
  {
    key: 'headache',
    marathiLabel: 'डोकेदुखी',
    englishLabel: 'headache',
    patterns: [/डोकेदुखी/u, /डोक[ंे]\s+दुख/u, /\bdokedukhi\b/i, /\bheadache\b/i],
  },
  {
    key: 'cough',
    marathiLabel: 'खोकला',
    englishLabel: 'cough',
    patterns: [/खोकला/u, /खोकल/u, /\bkhokla\b/i, /\bcough\b/i],
  },
  {
    key: 'cold',
    marathiLabel: 'सर्दी',
    englishLabel: 'cold / runny nose',
    patterns: [/सर्दी/u, /नाक\s+गळ/u, /\bsardi\b/i, /\bcold\b/i],
  },
  {
    key: 'sore_throat',
    marathiLabel: 'घसादुखी',
    englishLabel: 'sore throat',
    patterns: [/घसादुखी/u, /घसा\s+दुख/u, /घशात\s+खवखव/u, /\bghasadukhi\b/i, /\bsore\s+throat\b/i],
  },
  {
    key: 'stomach_pain',
    marathiLabel: 'पोटदुखी',
    englishLabel: 'stomach pain',
    patterns: [/पोटदुखी/u, /पोट\s+दुख/u, /पोटात\s+दुख/u, /\bpotdukhi\b/i, /\bstomach\s+pain\b/i],
  },
  {
    key: 'nausea_vomiting',
    marathiLabel: 'उलटी / मळमळ',
    englishLabel: 'nausea / vomiting',
    patterns: [/उलट[ी्या]/u, /मळमळ/u, /\bulti\b/i, /\bvomiting\b/i, /\bnausea\b/i],
  },
  {
    key: 'dizziness',
    marathiLabel: 'चक्कर येणे',
    englishLabel: 'dizziness',
    patterns: [/चक्कर/u, /\bchakkar\b/i, /\bdizziness\b/i],
  },
  {
    key: 'body_ache',
    marathiLabel: 'अंगदुखी',
    englishLabel: 'body ache',
    patterns: [/अंगदुखी/u, /अंग\s+दुख/u, /\bangdukhi\b/i, /\bbody\s+ache\b/i],
  },
  {
    key: 'fatigue',
    marathiLabel: 'थकवा / अशक्तपणा',
    englishLabel: 'fatigue / weakness',
    patterns: [/थकवा/u, /अशक्तपणा/u, /कमजोरी/u, /\bthakva\b/i, /\bweakness\b/i],
  },
  {
    key: 'breathlessness',
    marathiLabel: 'श्वास लागणे / दम लागणे',
    englishLabel: 'shortness of breath',
    patterns: [/श्वास\s+लाग/u, /दम\s+लाग/u, /श्वास\s+घ्यायला\s+त्रास/u, /\bbreathlessness\b/i],
  },
  {
    key: 'diarrhea',
    marathiLabel: 'जुलाब',
    englishLabel: 'loose motions / diarrhea',
    patterns: [/जुलाब/u, /पातळ\s+संडास/u, /\bjulab\b/i, /\bdiarrhea\b/i],
  },
  {
    key: 'rash_itching',
    marathiLabel: 'खाज / पुरळ',
    englishLabel: 'itching / rash',
    patterns: [/खाज/u, /पुरळ/u, /\bkhaj\b/i, /\brash\b/i],
  },
  {
    key: 'chest_pain',
    marathiLabel: 'छातीत दुखणे',
    englishLabel: 'chest pain',
    patterns: [/छातीत\s+दुख/u, /छाती\s+दुख/u, /\bchest\s+pain\b/i],
  },
  {
    key: 'acidity',
    marathiLabel: 'पित्त / जळजळ',
    englishLabel: 'acidity / heartburn',
    patterns: [/पित्त/u, /छातीत\s+जळजळ/u, /पोटात\s+जळजळ/u, /\bacidity\b/i],
  },
];

const MARATHI_NUM_MAP: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

function convertDevanagariDigits(text: string): string {
  return text.replace(/[०-९]/gu, (d) => MARATHI_NUM_MAP[d] ?? d);
}

const NEGATION_REGEX = /(?:नाही|नाहीये|नाहीत|नसून|नव्हता|नव्हती|\bnahi\b|\bno\b|\bnot\b)/iu;
const UNCERTAINTY_REGEX = /(?:कदाचित|वाटत[ंे]|असाव[ंा]|नक्की\s+माहित\s+नाही|नक्की\s+नाही|थोडासा|थोडं|\bkadachit\b|\bmaybe\b|\bnot\s+sure\b)/iu;

const DURATION_PATTERNS: readonly RegExp[] = [
  /((?:\d+|एक|दोन|तीन|चार|पाच|सहा|सात|आठ|दहा|पंधरा)\s*(?:दिवसांपासून|दिवसापासून|दिवस|आठवड्यांपासून|आठवड्यापासून|आठवडे|महिन्यांपासून|महिन्यापासून|महिने|तासांपासून|तास))/iu,
  /(कालपासून|परवापासून|आज\s+सकाळपासून|आजपासून|रात्रीपासून)/iu,
  /(\b(?:\d+|one|two|three|four|five|six|seven|ten)\s*(?:days?|weeks?|months?|hours?|divas|divsanpasun|athavde)\b)/i,
  /(\bkalpasun\b|\bparvapasun\b|\bsince\s+yesterday\b|\bsince\s+morning\b)/i,
];

const ALLERGY_MENTION_PATTERNS: readonly RegExp[] = [
  /(?:अ‍ॅलर्जी|ॲलर्जी|एलर्जी|allergy|चालत\s+नाही)/iu,
];

const KNOWN_ALLERGENS: Array<{ regex: RegExp; mr: string; en: string }> = [
  { regex: /(?:पेनिसिलिन|penicillin)/iu, mr: 'पेनिसिलिन', en: 'Penicillin' },
  { regex: /(?:सल्फा|sulfa)/iu, mr: 'सल्फा औषधे', en: 'Sulfa drugs' },
  { regex: /(?:धूळ|धुळीची|dust)/iu, mr: 'धूळ', en: 'Dust' },
  { regex: /(?:पॅरासिटामॉल|paracetamol)/iu, mr: 'पॅरासिटामॉल', en: 'Paracetamol' },
  { regex: /(?:अ‍ॅस्पिरिन|aspirin)/iu, mr: 'अ‍ॅस्पिरिन', en: 'Aspirin' },
  { regex: /(?:शेंगदाणे|peanuts?)/iu, mr: 'शेंगदाणे', en: 'Peanuts' },
  { regex: /(?:दूध|milk)/iu, mr: 'दूध', en: 'Milk' },
];

export interface PatientInterpretationResult {
  originalMarathiTranscript: string;
  interpretedMarathiNote: string;
  chiefComplaint: string | null;
  explicitlyReportedSymptoms: PatientSymptom[];
  explicitlyReportedDuration: string | null;
  patientReportedAllergies: string[];
  patientReportedCurrentMedicines: string[];
  unknownFields: string[];
  interpretationWarnings: string[];
  draftStatus: DraftStatus;
}

function splitClauses(text: string): string[] {
  return text
    .split(/[।.,;\n]+|\s+आणि\s+|\s+पण\s+|\s+परंतु\s+/u)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
}

/**
 * Deterministic Marathi patient transcript interpretation.
 * Preserves original meaning, uncertainty, negation, duration, and explicitly reported symptoms.
 * Never fabricates information or infers a diagnosis.
 */
export function interpretPatientTranscript(rawTranscript: string): PatientInterpretationResult {
  const originalMarathiTranscript = normalizeWhitespace(rawTranscript);
  const digitNormalized = convertDevanagariDigits(originalMarathiTranscript);
  const clauses = splitClauses(digitNormalized);

  const symptomsByKey = new Map<string, PatientSymptom>();
  const warnings: string[] = [];

  for (const clause of clauses) {
    const clauseNegated = NEGATION_REGEX.test(clause);
    const clauseUncertain = UNCERTAINTY_REGEX.test(clause);

    for (const sym of SYMPTOM_CATALOG) {
      if (sym.patterns.some((p) => p.test(clause))) {
        const existing = symptomsByKey.get(sym.key);
        if (existing && existing.negated !== clauseNegated) {
          warnings.push(
            `Contradictory statements detected for "${sym.marathiLabel}" in transcript; preserved without assuming confirmed status.`
          );
          symptomsByKey.set(sym.key, {
            text: sym.marathiLabel,
            normalizedKey: sym.key,
            negated: false,
            uncertain: true,
          });
        } else if (!existing) {
          symptomsByKey.set(sym.key, {
            text: sym.marathiLabel,
            normalizedKey: sym.key,
            negated: clauseNegated,
            uncertain: clauseUncertain,
          });
        }
      }
    }
  }

  const explicitlyReportedSymptoms = [...symptomsByKey.values()];

  // Extract explicit duration
  let explicitlyReportedDuration: string | null = null;
  for (const pat of DURATION_PATTERNS) {
    const match = digitNormalized.match(pat);
    if (match && match[1]) {
      explicitlyReportedDuration = match[1].trim();
      break;
    }
  }

  // Extract patient-reported allergies
  const patientReportedAllergies: string[] = [];
  for (const clause of clauses) {
    if (ALLERGY_MENTION_PATTERNS.some((p) => p.test(clause))) {
      const hasKnownAllergen = KNOWN_ALLERGENS.filter((a) => a.regex.test(clause));
      if (hasKnownAllergen.length > 0) {
        for (const a of hasKnownAllergen) {
          if (NEGATION_REGEX.test(clause) && !/चालत\s+नाही/u.test(clause)) {
            patientReportedAllergies.push(`${a.mr} ची अ‍ॅलर्जी नाही (रुग्णाने सांगितले)`);
          } else {
            patientReportedAllergies.push(a.mr);
          }
        }
      } else if (/कोणतीही\s+अ‍ॅलर्जी\s+नाही|कोणतीही\s+ॲलर्जी\s+नाही|अ‍ॅलर्जी\s+नाही|allergy\s+nahi|no\s+allerg/iu.test(clause)) {
        patientReportedAllergies.push('कोणतीही ज्ञात अ‍ॅलर्जी नाही (रुग्णाने सांगितले)');
      } else {
        patientReportedAllergies.push(clause);
      }
    }
  }

  // Extract patient-reported current medicines
  const patientReportedCurrentMedicines: string[] = [];
  const medSet = new Set<string>();
  for (const entry of SYNTHETIC_MEDICINE_DICTIONARY) {
    const checks = [entry.displayName, entry.marathiDisplayName, ...entry.aliases];
    for (const term of checks) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = /^[a-z0-9\s-]+$/i.test(term)
        ? new RegExp(`\\b${escaped}\\b`, 'i')
        : new RegExp(escaped, 'u');
      if (regex.test(digitNormalized)) {
        // Avoid treating an allergen mention as current medicine
        const allergyClauseMatch = clauses.some(
          (c) => regex.test(c) && ALLERGY_MENTION_PATTERNS.some((p) => p.test(c))
        );
        if (!allergyClauseMatch && !medSet.has(entry.marathiDisplayName)) {
          medSet.add(entry.marathiDisplayName);
          patientReportedCurrentMedicines.push(`${entry.marathiDisplayName} (${entry.displayName})`);
        }
        break;
      }
    }
  }
  // Also capture explicit Marathi statements of ongoing medicine if not in dictionary
  for (const clause of clauses) {
    if (/(?:सध्या.*?(?:गोळी|औषध).*?घेत|बीपीची\s+गोळी|शुगरची\s+गोळी|मधुमेहाची\s+गोळी)/u.test(clause)) {
      if (patientReportedCurrentMedicines.length === 0) {
        patientReportedCurrentMedicines.push(clause);
      }
    }
  }

  // Chief complaint = first positive (non-negated) symptom, or null if none reliably matched
  const positiveSymptoms = explicitlyReportedSymptoms.filter((s) => !s.negated);
  const chiefComplaint =
    positiveSymptoms.length > 0
      ? positiveSymptoms.map((s) => (s.uncertain ? `${s.text} (अनिश्चित)` : s.text)).slice(0, 2).join(', ')
      : null;

  // Track unknown fields honestly — NEVER fabricate
  const unknownFields: string[] = [];
  if (!chiefComplaint) unknownFields.push('chiefComplaint');
  if (explicitlyReportedSymptoms.length === 0) unknownFields.push('explicitlyReportedSymptoms');
  if (!explicitlyReportedDuration) unknownFields.push('explicitlyReportedDuration');
  if (patientReportedAllergies.length === 0) unknownFields.push('patientReportedAllergies');
  if (patientReportedCurrentMedicines.length === 0) unknownFields.push('patientReportedCurrentMedicines');

  if (explicitlyReportedSymptoms.some((s) => s.uncertain)) {
    warnings.push('रुग्णाने काही लक्षणांबद्दल अनिश्चितता व्यक्त केली आहे; ती निश्चित तथ्य मानली नाहीत.');
  }
  if (explicitlyReportedSymptoms.length === 0) {
    warnings.push('विशिष्ट लक्षणे निश्चितपणे ओळखता आली नाहीत; मूळ मराठी विधान जसेच्या तसे जतन केले आहे.');
  }

  const interpretedMarathiNote = buildInterpretedMarathiNote({
    originalMarathiTranscript,
    chiefComplaint,
    explicitlyReportedSymptoms,
    explicitlyReportedDuration,
    patientReportedAllergies,
    patientReportedCurrentMedicines,
  });

  const draftStatus: DraftStatus =
    warnings.some((w) => w.includes('Contradictory')) ? 'NEEDS_CLARIFICATION' : 'READY_FOR_APPROVAL';

  return {
    originalMarathiTranscript,
    interpretedMarathiNote,
    chiefComplaint,
    explicitlyReportedSymptoms,
    explicitlyReportedDuration,
    patientReportedAllergies,
    patientReportedCurrentMedicines,
    unknownFields,
    interpretationWarnings: warnings,
    draftStatus,
  };
}

export function buildInterpretedMarathiNote(fields: {
  originalMarathiTranscript: string;
  chiefComplaint: string | null;
  explicitlyReportedSymptoms: PatientSymptom[];
  explicitlyReportedDuration: string | null;
  patientReportedAllergies: string[];
  patientReportedCurrentMedicines: string[];
}): string {
  const parts: string[] = [];

  const positive = fields.explicitlyReportedSymptoms.filter((s) => !s.negated);
  const negated = fields.explicitlyReportedSymptoms.filter((s) => s.negated);

  if (positive.length > 0) {
    const symptomList = positive
      .map((s) => (s.uncertain ? `${s.text} (कदाचित/अनिश्चित)` : s.text))
      .join(', ');
    parts.push(`रुग्णाने सांगितलेली लक्षणे: ${symptomList}.`);
  } else {
    parts.push(`रुग्णाचे मूळ विधान: "${fields.originalMarathiTranscript}".`);
  }

  if (negated.length > 0) {
    parts.push(`नसलेली लक्षणे (रुग्णानुसार): ${negated.map((s) => s.text).join(', ')}.`);
  }

  if (fields.explicitlyReportedDuration) {
    parts.push(`कालावधी: ${fields.explicitlyReportedDuration}.`);
  } else {
    parts.push('कालावधी: सांगितलेला नाही.');
  }

  if (fields.patientReportedAllergies.length > 0) {
    parts.push(`अ‍ॅलर्जी: ${fields.patientReportedAllergies.join(', ')}.`);
  }

  if (fields.patientReportedCurrentMedicines.length > 0) {
    parts.push(`सध्याची औषधे: ${fields.patientReportedCurrentMedicines.join(', ')}.`);
  }

  return parts.join(' ');
}

export interface PatientImprovementOutcome {
  interpretation: PatientInterpretationResult;
  needsClarification: boolean;
  clarificationPromptMarathi: string | null;
  changedFields: string[];
  operationApplied: PatientImproveOperation;
}

/**
 * Processes explicit patient IMPROVE corrections without silently merging contradictory data.
 */
export function applyPatientImprovement(
  current: PatientInterpretationResult,
  correctionText: string,
  requestedOperation?: PatientImproveOperation
): PatientImprovementOutcome {
  const cleanCorrection = normalizeWhitespace(correctionText);
  const operation: PatientImproveOperation = requestedOperation ?? 'APPEND';

  // Full replacement explicitly replaces the draft cleanly
  if (operation === 'REPLACE_ALL') {
    const replaced = interpretPatientTranscript(cleanCorrection);
    return {
      interpretation: replaced,
      needsClarification: false,
      clarificationPromptMarathi: null,
      changedFields: ['originalMarathiTranscript', 'interpretedMarathiNote', 'explicitlyReportedSymptoms', 'explicitlyReportedDuration'],
      operationApplied: 'REPLACE_ALL',
    };
  }

  const correctionParsed = interpretPatientTranscript(cleanCorrection);
  const changedFields: string[] = [];

  if (operation === 'CORRECT_DURATION') {
    const newDuration = correctionParsed.explicitlyReportedDuration ?? cleanCorrection;
    const updated: PatientInterpretationResult = {
      ...current,
      originalMarathiTranscript: `${current.originalMarathiTranscript} | दुरुस्ती: ${cleanCorrection}`,
      explicitlyReportedDuration: newDuration,
      unknownFields: current.unknownFields.filter((f) => f !== 'explicitlyReportedDuration'),
      draftStatus: 'READY_FOR_APPROVAL',
    };
    updated.interpretedMarathiNote = buildInterpretedMarathiNote(updated);
    return {
      interpretation: updated,
      needsClarification: false,
      clarificationPromptMarathi: null,
      changedFields: ['explicitlyReportedDuration', 'interpretedMarathiNote'],
      operationApplied: 'CORRECT_DURATION',
    };
  }

  if (operation === 'ADD_ALLERGY') {
    const allergies =
      correctionParsed.patientReportedAllergies.length > 0
        ? correctionParsed.patientReportedAllergies
        : [cleanCorrection];
    const mergedAllergies = Array.from(new Set([...current.patientReportedAllergies, ...allergies]));
    const updated: PatientInterpretationResult = {
      ...current,
      originalMarathiTranscript: `${current.originalMarathiTranscript} | अ‍ॅलर्जी: ${cleanCorrection}`,
      patientReportedAllergies: mergedAllergies,
      unknownFields: current.unknownFields.filter((f) => f !== 'patientReportedAllergies'),
      draftStatus: 'READY_FOR_APPROVAL',
    };
    updated.interpretedMarathiNote = buildInterpretedMarathiNote(updated);
    return {
      interpretation: updated,
      needsClarification: false,
      clarificationPromptMarathi: null,
      changedFields: ['patientReportedAllergies', 'interpretedMarathiNote'],
      operationApplied: 'ADD_ALLERGY',
    };
  }

  if (operation === 'ADD_MEDICINE') {
    const meds =
      correctionParsed.patientReportedCurrentMedicines.length > 0
        ? correctionParsed.patientReportedCurrentMedicines
        : [cleanCorrection];
    const mergedMeds = Array.from(new Set([...current.patientReportedCurrentMedicines, ...meds]));
    const updated: PatientInterpretationResult = {
      ...current,
      originalMarathiTranscript: `${current.originalMarathiTranscript} | सध्याची औषधे: ${cleanCorrection}`,
      patientReportedCurrentMedicines: mergedMeds,
      unknownFields: current.unknownFields.filter((f) => f !== 'patientReportedCurrentMedicines'),
      draftStatus: 'READY_FOR_APPROVAL',
    };
    updated.interpretedMarathiNote = buildInterpretedMarathiNote(updated);
    return {
      interpretation: updated,
      needsClarification: false,
      clarificationPromptMarathi: null,
      changedFields: ['patientReportedCurrentMedicines', 'interpretedMarathiNote'],
      operationApplied: 'ADD_MEDICINE',
    };
  }

  if (operation === 'REMOVE_SYMPTOM') {
    const toRemoveKeys = new Set(
      correctionParsed.explicitlyReportedSymptoms.map((s) => s.normalizedKey).filter(Boolean)
    );
    const remaining = current.explicitlyReportedSymptoms.filter(
      (s) => !toRemoveKeys.has(s.normalizedKey) && !cleanCorrection.includes(s.text)
    );
    const positiveRemaining = remaining.filter((s) => !s.negated);
    const updated: PatientInterpretationResult = {
      ...current,
      originalMarathiTranscript: `${current.originalMarathiTranscript} | वगळले: ${cleanCorrection}`,
      explicitlyReportedSymptoms: remaining,
      chiefComplaint: positiveRemaining.length > 0 ? positiveRemaining.map((s) => s.text).slice(0, 2).join(', ') : null,
      draftStatus: 'READY_FOR_APPROVAL',
    };
    updated.interpretedMarathiNote = buildInterpretedMarathiNote(updated);
    return {
      interpretation: updated,
      needsClarification: false,
      clarificationPromptMarathi: null,
      changedFields: ['explicitlyReportedSymptoms', 'chiefComplaint', 'interpretedMarathiNote'],
      operationApplied: 'REMOVE_SYMPTOM',
    };
  }

  // APPEND or CLARIFY: detect contradictions before merging!
  const contradictions: string[] = [];

  for (const newSym of correctionParsed.explicitlyReportedSymptoms) {
    const existing = current.explicitlyReportedSymptoms.find((s) => s.normalizedKey === newSym.normalizedKey);
    if (existing && existing.negated !== newSym.negated) {
      contradictions.push(
        `लक्षण "${newSym.text}" बद्दल विरोधाभास आहे (पूर्वी: ${existing.negated ? 'नाही' : 'आहे'}, आता: ${newSym.negated ? 'नाही' : 'आहे'}).`
      );
    }
  }

  if (
    current.explicitlyReportedDuration &&
    correctionParsed.explicitlyReportedDuration &&
    current.explicitlyReportedDuration !== correctionParsed.explicitlyReportedDuration
  ) {
    contradictions.push(
      `कालावधीबद्दल विरोधाभास आहे (पूर्वी: "${current.explicitlyReportedDuration}", आता: "${correctionParsed.explicitlyReportedDuration}").`
    );
  }

  if (contradictions.length > 0) {
    const clarificationPrompt =
      'तुमच्या नवीन माहितीमध्ये पूर्वीच्या नोंदीशी विरोधाभास आहे. कृपया स्पष्ट करा किंवा संपूर्ण नवीन नोंद पुन्हा सांगा.';
    const updated: PatientInterpretationResult = {
      ...current,
      interpretationWarnings: Array.from(new Set([...current.interpretationWarnings, ...contradictions])),
      draftStatus: 'NEEDS_CLARIFICATION',
    };
    return {
      interpretation: updated,
      needsClarification: true,
      clarificationPromptMarathi: clarificationPrompt,
      changedFields: ['interpretationWarnings', 'draftStatus'],
      operationApplied: 'CLARIFY',
    };
  }

  // Non-contradictory APPEND merge
  const mergedSymptoms = [...current.explicitlyReportedSymptoms];
  for (const s of correctionParsed.explicitlyReportedSymptoms) {
    if (!mergedSymptoms.some((e) => e.normalizedKey === s.normalizedKey)) {
      mergedSymptoms.push(s);
      changedFields.push('explicitlyReportedSymptoms');
    }
  }

  const mergedDuration = current.explicitlyReportedDuration ?? correctionParsed.explicitlyReportedDuration;
  if (!current.explicitlyReportedDuration && correctionParsed.explicitlyReportedDuration) {
    changedFields.push('explicitlyReportedDuration');
  }

  const mergedAllergies = Array.from(
    new Set([...current.patientReportedAllergies, ...correctionParsed.patientReportedAllergies])
  );
  if (mergedAllergies.length !== current.patientReportedAllergies.length) {
    changedFields.push('patientReportedAllergies');
  }

  const mergedMedicines = Array.from(
    new Set([...current.patientReportedCurrentMedicines, ...correctionParsed.patientReportedCurrentMedicines])
  );
  if (mergedMedicines.length !== current.patientReportedCurrentMedicines.length) {
    changedFields.push('patientReportedCurrentMedicines');
  }

  const positive = mergedSymptoms.filter((s) => !s.negated);
  const chiefComplaint =
    positive.length > 0
      ? positive.map((s) => (s.uncertain ? `${s.text} (अनिश्चित)` : s.text)).slice(0, 2).join(', ')
      : current.chiefComplaint;

  const unknownFields: string[] = [];
  if (!chiefComplaint) unknownFields.push('chiefComplaint');
  if (mergedSymptoms.length === 0) unknownFields.push('explicitlyReportedSymptoms');
  if (!mergedDuration) unknownFields.push('explicitlyReportedDuration');
  if (mergedAllergies.length === 0) unknownFields.push('patientReportedAllergies');
  if (mergedMedicines.length === 0) unknownFields.push('patientReportedCurrentMedicines');

  const mergedTranscript = `${current.originalMarathiTranscript} ${cleanCorrection}`.trim();
  const updated: PatientInterpretationResult = {
    originalMarathiTranscript: mergedTranscript,
    interpretedMarathiNote: '',
    chiefComplaint,
    explicitlyReportedSymptoms: mergedSymptoms,
    explicitlyReportedDuration: mergedDuration,
    patientReportedAllergies: mergedAllergies,
    patientReportedCurrentMedicines: mergedMedicines,
    unknownFields,
    interpretationWarnings: current.interpretationWarnings.filter((w) => !w.includes('विरोधाभास')),
    draftStatus: 'READY_FOR_APPROVAL',
  };
  updated.interpretedMarathiNote = buildInterpretedMarathiNote(updated);
  changedFields.push('originalMarathiTranscript', 'interpretedMarathiNote');

  return {
    interpretation: updated,
    needsClarification: false,
    clarificationPromptMarathi: null,
    changedFields: Array.from(new Set(changedFields)),
    operationApplied: operation,
  };
}

/**
 * Deterministic mock English clinical brief builder for zero-cost development mode.
 * Clearly labeled as synthetic/machine-translated and patient-reported.
 */
export function buildMockEnglishClinicalBrief(interpretation: PatientInterpretationResult): string {
  const symMap = new Map(SYMPTOM_CATALOG.map((s) => [s.key, s.englishLabel]));
  const positive = interpretation.explicitlyReportedSymptoms
    .filter((s) => !s.negated)
    .map((s) => `${symMap.get(s.normalizedKey ?? '') ?? s.text}${s.uncertain ? ' (patient uncertain)' : ''}`);
  const negated = interpretation.explicitlyReportedSymptoms
    .filter((s) => s.negated)
    .map((s) => symMap.get(s.normalizedKey ?? '') ?? s.text);

  const lines: string[] = ['[SIMULATED MACHINE TRANSLATION — PATIENT-REPORTED, NOT A DIAGNOSIS]'];
  lines.push(
    positive.length > 0
      ? `Reported symptoms: ${positive.join(', ')}.`
      : `Patient statement (Marathi preserved): "${interpretation.originalMarathiTranscript}".`
  );
  if (negated.length > 0) {
    lines.push(`Explicitly denied symptoms: ${negated.join(', ')}.`);
  }
  lines.push(
    interpretation.explicitlyReportedDuration
      ? `Reported duration: ${interpretation.explicitlyReportedDuration}.`
      : 'Reported duration: Not stated.'
  );
  if (interpretation.patientReportedAllergies.length > 0) {
    lines.push(`Patient-reported allergies: ${interpretation.patientReportedAllergies.join(', ')}.`);
  }
  if (interpretation.patientReportedCurrentMedicines.length > 0) {
    lines.push(`Patient-reported current medicines: ${interpretation.patientReportedCurrentMedicines.join(', ')}.`);
  }
  return lines.join(' ');
}
