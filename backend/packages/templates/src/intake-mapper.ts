// purpose: Deterministic Marathi/Hindi/English intake keyword matchers, Devanagari digit normalizer, urgent-flag detector, and 4-line brief builder.
import type { ShortLangCode, UrgentFlag, UrgentFlagCategory } from '@vani/schema';

const DEVANAGARI_DIGIT_MAP: Record<string, string> = {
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

const MARATHI_NUMBER_WORDS: ReadonlyArray<readonly [RegExp, number]> = [
  [/(?:^|\s)(?:एक|ek|one)(?=\s|$)/g, 1],
  [/(?:^|\s)(?:दोन|दोन्ही|दो|do|two)(?=\s|$)/g, 2],
  [/(?:^|\s)(?:तीन|teen|three)(?=\s|$)/g, 3],
  [/(?:^|\s)(?:चार|char|chaar|four)(?=\s|$)/g, 4],
  [/(?:^|\s)(?:पाच|पांच|पाँच|panch|paach|five)(?=\s|$)/g, 5],
  [/(?:^|\s)(?:सहा|छह|छः|chhah|chhe|six)(?=\s|$)/g, 6],
  [/(?:^|\s)(?:सात|saat|seven)(?=\s|$)/g, 7],
  [/(?:^|\s)(?:आठ|aath|eight)(?=\s|$)/g, 8],
  [/(?:^|\s)(?:नऊ|नौ|nau|nine)(?=\s|$)/g, 9],
  [/(?:^|\s)(?:दहा|दस|das|ten)(?=\s|$)/g, 10],
];

export function normalizeDevanagariDigits(text: string): string {
  return text.normalize('NFC').replace(/[०-९]/g, (ch) => DEVANAGARI_DIGIT_MAP[ch] ?? ch);
}

function normalizeText(text: string): string {
  return normalizeDevanagariDigits(text)
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[.,!?।,;:"()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractDurationMr(text: string): string | null {
  const norm = normalizeText(text);
  if (!norm) return null;

  // Check explicit numeric ranges like "1-2 दिवस" or "3 ते 5 दिवस"
  const rangeMatch = norm.match(
    /(\d+)\s*(?:-|ते|से|to)\s*(\d+)\s*(?:दिवसां?पासून|दिवस|दिनों|दिन|days?|d)(?=$|\s)/
  );
  if (rangeMatch) {
    return `${rangeMatch[1]}-${rangeMatch[2]} days`;
  }

  // Check weeks
  const weekNumMatch = norm.match(
    /(\d+)\s*(?:आठवड[ाे्या]*(?:पासून)?|सप्ताह|हफ्ते|हफ्ता|weeks?|hafte?)(?=$|\s)/
  );
  if (weekNumMatch) {
    const n = Number(weekNumMatch[1]);
    return n === 1 ? '1 week' : `${n} weeks`;
  }
  if (/(?:आठवडा\+|1\s*week\+|ek\s*hafta|एक\s*आठवडा|एक\s*सप्ताह|एक\s*हफ्ता|आठवड्यापासून|आठवड्यातून)/.test(norm)) {
    return norm.includes('+') ? '1+ week' : '1 week';
  }
  if (/आठवड|सप्ताह|हफ्त/.test(norm) || /(?:^|\s)week(?=$|\s)/.test(norm)) {
    return '1 week';
  }

  // Check months
  const monthMatch = norm.match(/(\d+)\s*(?:महिन[ाे्या]*(?:पासून)?|महीने|महीना|months?|mahine?)(?=$|\s)/);
  if (monthMatch) {
    const n = Number(monthMatch[1]);
    return n === 1 ? '1 month' : `${n} months`;
  }
  if (/(?:एक\s*महिना|एक\s*महीना|महिन्यापासून)/.test(norm)) {
    return '1 month';
  }

  // Check numeric days
  const dayNumMatch = norm.match(
    /(\d+)\s*(?:दिवसां?पासून|दिवसां?चा|दिवसां?ची|दिवस|दिनों|दिन|days?|din|d)(?=$|\s)/
  );
  if (dayNumMatch) {
    const n = Number(dayNumMatch[1]);
    return n === 1 ? '1 day' : `${n} days`;
  }

  // Check Marathi/Hindi/English word numbers followed by days
  for (const [pattern, value] of MARATHI_NUMBER_WORDS) {
    pattern.lastIndex = 0;
    const withDays = new RegExp(
      `${pattern.source}\\s*(?:दिवसां?पासून|दिवस|दिनों|दिन|din|days?)`
    );
    if (withDays.test(norm)) {
      return value === 1 ? '1 day' : `${value} days`;
    }
  }

  if (/कालपासून|कल\s*से|kal\s*se|yesterday/.test(norm)) {
    return '1 day';
  }
  if (/आजपासून|आज\s*से|aaj\s*se|since\s+today|today/.test(norm)) {
    return 'today';
  }

  return null;
}

export function extractFeverMr(text: string): 'yes' | 'no' | 'unknown' {
  const norm = normalizeText(text);
  if (!norm) return 'unknown';

  const padded = ` ${norm} `;
  const hasUncertain =
    /माहित नाही|आठवत नाही|सांगता येत नाही|कळत नाही|पता नहीं|मालूम नहीं|याद नहीं|don'?t know|not sure/.test(norm);
  if (hasUncertain) return 'unknown';

  const feverKeywords = '(?:ताप|तापाचा|तापाची|अंग गरम|गरम वाटत|बुखार|ज्वर|बदन गरम|शरीर गरम|fever|temperature|bukhar|tap)';
  const negWords = '(?:नाही|नाहीये|नव्हता|नव्हती|नसतो|नसते|नको|नहीं|नही|no|not|nahi|naahi|nahin)';

  const feverNegatedAfter = new RegExp(`${feverKeywords}(?:\\s+(?:येत|आलेला|आला|वाटत|आ रहा|आ रही|है))?\\s+${negWords}`);
  const feverNegatedBefore = new RegExp(`${negWords}\\s+(?:having\\s+)?${feverKeywords}`);

  if (feverNegatedAfter.test(norm) || feverNegatedBefore.test(norm)) {
    return 'no';
  }

  const feverPositive = new RegExp(`(?:^|\\s)${feverKeywords}(?=\\s|$)`);
  if (feverPositive.test(padded)) {
    return 'yes';
  }

  if (/^(?:होय|हो|हो\s+आहे|हाँ|हां|जी|जी\s+हाँ|yes|yeah|yep|ha|haan)$/.test(norm) || /\s(?:होय|हो|हाँ|हां|yes|yeah|yep|ha|haan)\s/.test(padded)) {
    return 'yes';
  }

  if (
    /^(?:नाही|नाहीये|नव्हता|नव्हती|काही नाही|नहीं|कोई नहीं|no|nope|nahi|naahi|nahin|none)$/.test(norm) ||
    /\s(?:नाही|नाहीये|नव्हता|नव्हती|काही नाही|नहीं|no|nope|nahi|naahi|nahin)\s/.test(padded)
  ) {
    return 'no';
  }

  return 'unknown';
}

export function extractAllergyMr(text: string): string | null {
  const normalizedRaw = normalizeDevanagariDigits(text).trim();
  const norm = normalizeText(text);
  if (!norm) return null;

  const padded = ` ${norm} `;

  // Uncertainty or explicit negation -> no reported allergy
  if (
    /माहित नाही|आठवत नाही|पता नहीं|मालूम नहीं|don'?t know|not sure/.test(norm) ||
    /^(?:नाही|नाहीये|काही नाही|कोणतीही नाही|कोणत्याही औषधाची ॲलर्जी नाही|कोणत्याही औषधाची ऍलर्जी नाही|ॲलर्जी नाही|ऍलर्जी नाही|किसी दवा से एलर्जी नहीं|कोई एलर्जी नहीं|एलर्जी नहीं|allergy नाही|allergy nahi|no allergy|no allergies|none|nothing|no|nahi|naahi|नहीं)$/.test(
      norm
    ) ||
    /(?:ॲलर्जी|ऍलर्जी|एलर्जी|allergy)\s+(?:नाही|नाहीये|नव्हती|नहीं|nahi|no|none)/.test(norm) ||
    /(?:no|not|without)\s+(?:any\s+)?(?:drug\s+|medicine\s+)?allerg(?:y|ies)/.test(norm)
  ) {
    return null;
  }

  // Extract substance before "ची ॲलर्जी" / "ची ऍलर्जी" / "से एलर्जी"
  const mrSubstance = normalizedRaw.match(
    /(?:मला\s+|मुझे\s+)?([^\s,।.]+(?:\s+[^\s,।.]+)?)\s*(?:ची|चा|चे|की|का|से|la|chi)\s*(?:ॲलर्जी|ऍलर्जी|एलर्जी)/i
  );
  if (mrSubstance?.[1]) {
    const candidate = mrSubstance[1].trim();
    if (!/^(?:कोणत्याही|कोणत्या|औषधाची|कशाची|काय|किसी|दवा|कोई)$/.test(candidate)) {
      return candidate;
    }
  }

  // Extract substance around English "allergy"
  const enAfter = normalizedRaw.match(/allerg(?:y|ic)\s+(?:to\s+)?([a-zA-Z0-9\u0900-\u097F\- ]+)/i);
  if (enAfter?.[1]) {
    const cleaned = enAfter[1].replace(/\b(?:is|hai|aahe|आहे|है)\b/gi, '').trim();
    if (cleaned) return cleaned;
  }
  const enBefore = normalizedRaw.match(/([a-zA-Z0-9\u0900-\u097F\-]+)\s+allerg(?:y|ies)/i);
  if (enBefore?.[1] && !/^(?:no|any|drug|medicine|food)$/i.test(enBefore[1])) {
    return enBefore[1].trim();
  }

  // Reaction / allergy mention with substance in free text
  if (/\s(?:ॲलर्जी|ऍलर्जी|एलर्जी|allerg(?:y|ic)|पुरळ|खुजली|दाने|rash|सूज)\s/.test(padded)) {
    return normalizedRaw.replace(/[।.]+$/, '').trim();
  }

  return null;
}

export function extractCurrentMedsMr(text: string): string | null {
  const normalizedRaw = normalizeDevanagariDigits(text).trim();
  const norm = normalizeText(text);
  if (!norm) return null;

  if (
    /^(?:नाही|काही नाही|कोणतीही नाही|गोळ्या चालू नाहीत|औषध चालू नाही|नहीं|कोई दवा नहीं|दवा नहीं चल रही|दवाई बंद है|no|none|nothing|nahi|no meds|no medicines)$/.test(
      norm
    ) ||
    /(?:गोळ्या|औषधे?|गोलियाँ|गोलियां|दवाएं?|दवाई|meds?|medicines?)\s+(?:चालू\s+|चल रही\s+)?(?:नाहीत?|नसतात|नहीं|nahi|no)/.test(
      norm
    )
  ) {
    return null;
  }

  if (
    /(?:गोळ्या|औषध|दवा|दवाई|दवाएं|गोलियाँ|गोलियां|बीपी|शुगर|bp|sugar|tablet|capsule|insulin|metformin|amlodipine|चालू|चल रही)/.test(
      norm
    )
  ) {
    return normalizedRaw.replace(/[।.]+$/, '').trim();
  }

  return null;
}

interface UrgentRule {
  category: UrgentFlagCategory;
  defaultLang: ShortLangCode;
  pattern: RegExp;
  inherentNegation?: boolean;
}

const URGENT_NEGATION_PRE =
  /(?:^|\s)(?:no|not|without|denies|denied|never|rule out|नाही|नाहीये|नव्हते|नव्हती|नको|नहीं|नही|nahi|naahi|nahin)\s+(?:any\s+|history\s+of\s+)?$/;
const URGENT_NEGATION_POST =
  /^\s+(?:नाही|नाहीत|नाहीये|नव्हते|नव्हती|नको|नहीं|नही|nahi|naahi|nahin|not\s+present|absent)(?=$|\s)/;

const URGENT_RULES: readonly UrgentRule[] = [
  // chest_pain
  {
    category: 'chest_pain',
    defaultLang: 'mr',
    pattern: /(?:छातीत\s+दुखत[^\s]*|छातीत\s+दुखणे|छाती\s+दुखते|छातीत\s+जडपणा|छातीत\s+दाब|छातीत\s+कळ|छातीत\s+वेदना|हृदयात\s+दुखत[^\s]*)/,
  },
  {
    category: 'chest_pain',
    defaultLang: 'hi',
    pattern: /(?:सीने\s+में\s+दर्द|छाती\s+में\s+दर्द|सीने\s+में\s+जकड़न|सीने\s+में\s+दबाव|छाती\s+में\s+जकड़न|सीना\s+दुख\s+रहा|दिल\s+में\s+दर्द)/,
  },
  {
    category: 'chest_pain',
    defaultLang: 'en',
    pattern: /(?:chest\s+pain|pain\s+in\s+(?:the\s+)?chest|chest\s+tightness|chest\s+pressure|chest\s+heaviness|crushing\s+chest)/,
  },

  // breathlessness (put inherent-negation phrases before negation check)
  {
    category: 'breathlessness',
    defaultLang: 'mr',
    inherentNegation: true,
    pattern: /(?:श्वास\s+घेता\s+येत\s+नाही|श्वास\s+घ्यायला\s+त्रास|श्वास\s+घेण्यास\s+त्रास|श्वास\s+लागत[^\s]*|श्वास\s+कोंडतो|दम\s+लागतो|दम\s+लागणे|दम\s+लागत\s+आहे|धाप\s+लागते|धाप\s+लागणे|श्वास\s+अडकतो)/,
  },
  {
    category: 'breathlessness',
    defaultLang: 'hi',
    inherentNegation: true,
    pattern: /(?:सांस\s+नहीं\s+आ\s+रही|सांस\s+लेने\s+में\s+(?:तकलीफ|दिक्कत|परेशानी)|सांस\s+फूल\s*रही|सांस\s+फूलना|सांस\s+अटकना|दम\s+घुटना)/,
  },
  {
    category: 'breathlessness',
    defaultLang: 'en',
    inherentNegation: true,
    pattern: /(?:can'?t\s+breathe|cannot\s+breathe|unable\s+to\s+breathe|hard\s+to\s+breathe)/,
  },
  {
    category: 'breathlessness',
    defaultLang: 'en',
    pattern: /(?:breathlessness|breathless|shortness\s+of\s+breath|difficulty\s+breathing|trouble\s+breathing|gasping\s+for\s+air|labored\s+breathing)/,
  },

  // bleeding
  {
    category: 'bleeding',
    defaultLang: 'mr',
    pattern: /(?:रक्तस्त्राव|रक्तस्राव|रक्त\s+पडते|रक्त\s+येते|रक्त\s+येत\s+आहे|रक्ताची\s+उलटी|लघवीतून\s+रक्त|संडासातून\s+रक्त|नाकातून\s+रक्त|तोंडातून\s+रक्त|खोकल्यातून\s+रक्त)/,
  },
  {
    category: 'bleeding',
    defaultLang: 'hi',
    pattern: /(?:खून\s+बह\s+रहा|खून\s+आ\s+रहा|खून\s+निकल\s+रहा|खून\s+की\s+उल्टी|पेशाब\s+में\s+खून|मल\s+में\s+खून|नाक\s+से\s+खून|मुंह\s+से\s+खून)/,
  },
  {
    category: 'bleeding',
    defaultLang: 'en',
    pattern: /(?:bleeding|hemorrhage|haemorrhage|coughing\s+up\s+blood|vomiting\s+blood|blood\s+in\s+urine|blood\s+in\s+stool|heavy\s+blood\s+loss|spitting\s+blood)/,
  },

  // loss_of_consciousness
  {
    category: 'loss_of_consciousness',
    defaultLang: 'mr',
    pattern: /(?:बेशुद्ध[^\s]*|चक्कर\s+येऊन\s+पडल[ाी]|शुद्ध\s+हरपली|भान\s+हरपले|मूर्च्छा)/,
  },
  {
    category: 'loss_of_consciousness',
    defaultLang: 'hi',
    pattern: /(?:बेहोश[^\s]*|चक्कर\s+खाकर\s+गिर[ाी]|सुध\s+खो\s+दी|मूर्छित)/,
  },
  {
    category: 'loss_of_consciousness',
    defaultLang: 'en',
    pattern: /(?:loss\s+of\s+consciousness|lost\s+consciousness|unconscious|fainted|fainting|passed\s+out|blacked\s+out|syncope|collapsed)/,
  },

  // severe_pain
  {
    category: 'severe_pain',
    defaultLang: 'mr',
    pattern: /(?:असह्य\s+वेदना|असह्य\s+दुखत[^\s]*|खूप\s+तीव्र\s+वेदना|प्रचंड\s+वेदना|खूप\s+जोरात\s+दुखत[^\s]*|सहन\s+न\s+होणारे\s+दुखणे|भयंकर\s+दुखत[^\s]*)/,
  },
  {
    category: 'severe_pain',
    defaultLang: 'hi',
    pattern: /(?:असहनीय\s+दर्द|बहुत\s+ते[जज़]\s+दर्द|ते[जज़]\s+दर्द|भयंकर\s+दर्द|अत्यधिक\s+दर्द|सहन\s+से\s+बाहर\s+दर्द)/,
  },
  {
    category: 'severe_pain',
    defaultLang: 'en',
    pattern: /(?:severe\s+pain|excruciating\s+pain|unbearable\s+pain|extreme\s+pain|worst\s+pain|intense\s+pain|agonizing\s+pain)/,
  },

  // self_harm_mention
  {
    category: 'self_harm_mention',
    defaultLang: 'mr',
    inherentNegation: true,
    pattern: /(?:आत्महत्य[^\s]*|जीव\s+द्यावासा\s+वाटतो|जीव\s+देण्याचा\s+विचार|स्वतःला\s+इजा|स्वतःला\s+मारून|जगायचे\s+नाही)/,
  },
  {
    category: 'self_harm_mention',
    defaultLang: 'hi',
    inherentNegation: true,
    pattern: /(?:खुदकुशी|खुद\s+को\s+नुकसान|जान\s+देने\s+का\s+मन|जान\s+दे\s+दूं|मर\s+जाने\s+का\s+मन|जीना\s+नहीं\s+चाहता|जीना\s+नहीं\s+चाहती|खुद\s+को\s+चोट)/,
  },
  {
    category: 'self_harm_mention',
    defaultLang: 'en',
    pattern: /(?:suicidal|suicide|self[\s-]harm|kill\s+myself|end\s+my\s+life|hurt\s+myself|harm\s+myself|want\s+to\s+die)/,
  },
];

function inferDevanagariSourceLang(fullText: string, fallback: ShortLangCode): ShortLangCode {
  if (fallback === 'en') return 'en';
  const hasMrMarkers = /(?:^|\s)(?:आहे|आहेत|नाही|नाहीये|मला|माझा|माझी|दुखत|येते|येत|झाले|पासून|पाहिजे)(?=$|\s)/.test(
    fullText
  );
  const hasHiMarkers = /(?:^|\s)(?:है|हैं|नहीं|मुझे|मेरा|मेरी|रहा|रही|रहे|दर्द|हूँ|हूं)(?=$|\s)/.test(
    fullText
  );
  if (hasMrMarkers && !hasHiMarkers) return 'mr';
  if (hasHiMarkers && !hasMrMarkers) return 'hi';
  return fallback;
}

/**
 * Deterministic red-flag keyword detector across Marathi, Hindi, and English.
 * Doctor attention flag only — never diagnostic.
 */
export function detectUrgentFlags(text: string): UrgentFlag[] {
  const normalized = normalizeDevanagariDigits(text).trim();
  if (!normalized) return [];

  const clauses = normalized
    .split(/[,;।.!?|\n]+/)
    .map((c) => normalizeText(c))
    .filter(Boolean);

  const wholeNorm = normalizeText(normalized);
  const flags: UrgentFlag[] = [];
  const seenCategories = new Set<UrgentFlagCategory>();

  for (const clause of clauses) {
    for (const rule of URGENT_RULES) {
      if (seenCategories.has(rule.category)) continue;
      const match = rule.pattern.exec(clause);
      if (!match) continue;

      const before = clause.slice(0, match.index);
      const after = clause.slice(match.index + match[0].length);

      // Guard against explicit negations in the same clause unless the phrase itself is inherently negated (e.g. "can't breathe")
      const isNegated =
        URGENT_NEGATION_PRE.test(before) ||
        (!rule.inherentNegation && URGENT_NEGATION_POST.test(after));

      // Guard against "आत्महत्या नाही" / "आत्महत्येचे विचार नाहीत"
      const selfHarmExplicitlyNegated =
        rule.category === 'self_harm_mention' &&
        /(?:नाही|नाहीत|नहीं|no|not|never)(?=$|\s)/.test(after);

      if (isNegated || selfHarmExplicitlyNegated) {
        continue;
      }

      seenCategories.add(rule.category);
      flags.push({
        category: rule.category,
        matchedTerm: match[0].trim(),
        sourceLang: inferDevanagariSourceLang(wholeNorm, rule.defaultLang),
        reviewStatus: 'NEEDS_CLINICAL_REVIEW',
      });
    }
  }

  return flags;
}

export interface ClinicalBriefInput {
  transcriptMr: string;
  chiefComplaint?: string;
  duration?: string | null;
  fever?: 'yes' | 'no' | 'unknown';
  allergy?: string | null;
  currentMeds?: string | null;
  translated?: boolean;
  translationLabel?: string;
}

export interface ClinicalBriefLinesResult {
  lines: [string, string, string, string];
  briefText: string;
  translationLabel: string;
  patientReportedDisclaimer: string;
}

export const PATIENT_REPORTED_DISCLAIMER =
  'Patient-reported, unverified. Machine brief — not a diagnosis.' as const;

export function buildClinicalBriefLines(input: ClinicalBriefInput): ClinicalBriefLinesResult {
  const translated = Boolean(input.translated);
  const translationLabel =
    input.translationLabel ?? (translated ? 'Machine-translated' : 'Marathi (untranslated)');

  const complaintSource = (input.chiefComplaint ?? input.transcriptMr).trim();
  const complaint = complaintSource || 'not specified';
  const duration = input.duration ?? extractDurationMr(input.transcriptMr);
  const fever = input.fever ?? extractFeverMr(input.transcriptMr);
  const allergy = input.allergy ?? null;
  const currentMeds = input.currentMeds ?? null;

  const line1 = `${translationLabel}: ${complaint}`;
  const line2 = `Duration: ${duration ?? 'not specified'}`;
  const line3 = `Fever: ${fever}`;

  const fourthParts: string[] = [];
  if (allergy) fourthParts.push(`Allergy: ${allergy}`);
  if (currentMeds) fourthParts.push(`Current meds: ${currentMeds}`);
  const line4 = `Allergies/Meds (patient-reported, unverified): ${
    fourthParts.length > 0 ? fourthParts.join('; ') : 'none reported'
  }`;

  const lines: [string, string, string, string] = [line1, line2, line3, line4];
  return {
    lines,
    briefText: lines.join(' | '),
    translationLabel,
    patientReportedDisclaimer: PATIENT_REPORTED_DISCLAIMER,
  };
}
