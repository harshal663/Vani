import { contentHashSync, TEMPLATE_VERSION } from '@vani/shared';
import { lookupMedicineById } from '@vani/dictionary';
import type {
  DurationUnit,
  FoodRelation,
  FrequencyCode,
  MedicineForm,
  PrescriptionItem,
  QuantityUnit,
  TeachbackQuestionCategory,
  TimingSlot,
} from '@vani/schema';

export const CLINICAL_LANGUAGE_REVIEW_NOTICE =
  'Marathi medication templates require native Marathi speaker and qualified pharmacist review before real clinical deployment.';

/**
 * Fixed non-sensitive UI prompt library (eligible for static asset caching).
 */
export const FIXED_MARATHI_PROMPTS = {
  UI_PATIENT_CONFIRM_INTERPRETATION: {
    id: 'UI_PATIENT_CONFIRM_INTERPRETATION',
    text: 'मी तुमची नोंद वाचून दाखवली आहे. ही नोंद तुमच्या म्हणण्याप्रमाणे बरोबर आहे का? बरोबर असल्यास मंजूर करा, किंवा सुधारणा करा.',
    version: TEMPLATE_VERSION,
  },
  UI_CONSENT_REQUIRED: {
    id: 'UI_CONSENT_REQUIRED',
    text: 'आवाज नोंदवण्यापूर्वी कृपया तुमची संमती द्या.',
    version: TEMPLATE_VERSION,
  },
  UI_TEACHBACK_WELCOME: {
    id: 'UI_TEACHBACK_WELCOME',
    text: 'नमस्कार. डॉक्टरांनी मंजूर केलेल्या औषधांची माहिती आता आपण मराठीत नीट समजावून घेऊया.',
    version: TEMPLATE_VERSION,
  },
  UI_TEACHBACK_AFFIRM_FIRST: {
    id: 'UI_TEACHBACK_AFFIRM_FIRST',
    text: 'खूप छान! तुमचे उत्तर अगदी बरोबर आहे.',
    version: TEMPLATE_VERSION,
  },
  UI_TEACHBACK_AFFIRM_RETRY: {
    id: 'UI_TEACHBACK_AFFIRM_RETRY',
    text: 'बरोबर! आता तुम्हाला ही सूचना नीट समजली आहे.',
    version: TEMPLATE_VERSION,
  },
  UI_TEACHBACK_UNCERTAIN_RECOGNITION: {
    id: 'UI_TEACHBACK_UNCERTAIN_RECOGNITION',
    text: 'तुमचा आवाज नीट स्पष्ट ओळखता आला नाही. कृपया पुन्हा स्पष्ट बोला किंवा स्क्रीनवरील योग्य पर्याय निवडा.',
    version: TEMPLATE_VERSION,
  },
  UI_TEACHBACK_HUMAN_ASSISTANCE: {
    id: 'UI_TEACHBACK_HUMAN_ASSISTANCE',
    text: 'या औषधाबद्दल डॉक्टर किंवा फार्मासिस्ट यांच्याशी बोलून खात्री करून घ्या. तुम्ही इतर प्रश्नांची उत्तरे पुढे देऊ शकता किंवा नंतर पुन्हा प्रयत्न करू शकता.',
    version: TEMPLATE_VERSION,
  },
  UI_TEACHBACK_COMPLETED_FULL: {
    id: 'UI_TEACHBACK_COMPLETED_FULL',
    text: 'अभिनंदन! मंजूर औषधांच्या सर्व सूचना तुम्हाला नीट समजल्या आहेत.',
    version: TEMPLATE_VERSION,
  },
  UI_TEACHBACK_COMPLETED_NEEDS_HELP: {
    id: 'UI_TEACHBACK_COMPLETED_NEEDS_HELP',
    text: 'सराव पूर्ण झाला आहे, परंतु काही प्रश्नांसाठी डॉक्टर किंवा फार्मासिस्ट यांचे मार्गदर्शन आवश्यक आहे.',
    version: TEMPLATE_VERSION,
  },
} as const;

export type FixedPromptId = keyof typeof FIXED_MARATHI_PROMPTS;

const FORM_MR: Record<MedicineForm, string> = {
  tablet: 'गोळी',
  capsule: 'कॅप्सूल',
  syrup: 'सिरप',
  suspension: 'सस्पेंशन औषध',
  drops: 'थेंब',
  inhaler: 'इनहेलर',
  ointment: 'मलम',
  cream: 'क्रीम',
  gel: 'जेल',
  injection: 'इंजेक्शन',
  sachet: 'पुडी',
  spray: 'स्प्रे',
};

const UNIT_MR: Record<QuantityUnit, string> = {
  tablet: 'गोळी',
  capsule: 'कॅप्सूल',
  ml: 'मिली',
  drop: 'थेंब',
  puff: 'पफ',
  sachet: 'पुडी',
  application: 'वेळा लावणे',
  unit: 'युनिट',
};

const TIMING_MR: Record<TimingSlot, string> = {
  morning: 'सकाळी',
  afternoon: 'दुपारी',
  evening: 'संध्याकाळी',
  night: 'रात्री',
};

const FREQUENCY_MR: Record<FrequencyCode, string> = {
  OD: 'दिवसातून एकदा',
  BD: 'दिवसातून दोनदा',
  TDS: 'दिवसातून तीनदा',
  QID: 'दिवसातून चारदा',
  HS: 'रात्री झोपण्यापूर्वी',
  STAT: 'तात्काळ एकदा',
  SOS: 'गरज पडल्यास',
  WEEKLY: 'आठवड्यातून एकदा',
};

const FOOD_MR: Record<FoodRelation, string> = {
  before_food: 'जेवणापूर्वी',
  after_food: 'जेवणानंतर',
  with_food: 'जेवणासोबत',
  empty_stomach: 'उपाशीपोटी',
  anytime: 'कधीही (जेवणाची अट नाही)',
};

const DURATION_UNIT_MR: Record<DurationUnit, string> = {
  days: 'दिवस',
  weeks: 'आठवडे',
  months: 'महिने',
};

export function formatMarathiQuantity(qty: number, unit: QuantityUnit): string {
  const numStr = qty === 0.5 ? 'अर्धी' : String(qty);
  return `${numStr} ${UNIT_MR[unit]}`;
}

export function formatMarathiTiming(timing: TimingSlot[]): string {
  if (timing.length === 0) return '';
  return timing.map((t) => TIMING_MR[t]).join(' आणि ');
}

export function formatMarathiFrequency(freq: FrequencyCode): string {
  return FREQUENCY_MR[freq];
}

export function formatMarathiFoodRelation(food: FoodRelation): string {
  return FOOD_MR[food];
}

export function formatMarathiDuration(value: number, unit: DurationUnit): string {
  return `${value} ${DURATION_UNIT_MR[unit]}`;
}

export function getMarathiMedicineName(item: Pick<PrescriptionItem, 'medicineId' | 'displayName'>): string {
  if (item.medicineId) {
    const entry = lookupMedicineById(item.medicineId);
    if (entry) return entry.marathiDisplayName;
  }
  return item.displayName ?? 'औषध';
}

export interface RenderedPrescriptionInstruction {
  itemId: string;
  medicineName: string;
  marathiText: string;
  templateId: string;
  templateVersion: string;
}

/**
 * Generates Marathi patient instruction strictly from an APPROVED structured prescription item.
 * Never alters or invents medical instructions.
 */
export function renderApprovedPrescriptionItemMarathi(item: PrescriptionItem): RenderedPrescriptionInstruction {
  const mrName = getMarathiMedicineName(item);
  const strengthPart = item.strength ? ` (${item.strength})` : '';
  const formPart = item.medicineForm ? ` ${FORM_MR[item.medicineForm]}` : '';
  const qtyPart =
    item.prescribedQuantity !== null && item.quantityUnit
      ? formatMarathiQuantity(item.prescribedQuantity, item.quantityUnit)
      : '';
  const freqPart = item.frequency ? formatMarathiFrequency(item.frequency) : '';
  const timingPart = item.timing.length > 0 ? ` (${formatMarathiTiming(item.timing)})` : '';
  const foodPart = item.foodRelation ? formatMarathiFoodRelation(item.foodRelation) : '';
  const durationPart = item.duration
    ? `${formatMarathiDuration(item.duration.value, item.duration.unit)} घ्या`
    : 'घ्या';

  const baseSentence = `${mrName}${strengthPart}${formPart}: ${qtyPart} ${freqPart}${timingPart}, ${foodPart}, ${durationPart}.`;
  const specialPart = item.specialInstructions
    ? ` विशेष सूचना: ${item.specialInstructions}.`
    : '';

  return {
    itemId: item.itemId,
    medicineName: item.displayName ?? mrName,
    marathiText: `${baseSentence}${specialPart}`.replace(/\s+/g, ' ').trim(),
    templateId: 'RX_ITEM_INSTRUCTION_V1',
    templateVersion: TEMPLATE_VERSION,
  };
}

export function renderApprovedPrescriptionSummaryMarathi(items: PrescriptionItem[]): {
  instructions: RenderedPrescriptionInstruction[];
  fullSummaryMarathi: string;
  templateVersion: string;
} {
  const instructions = items.map((item) => renderApprovedPrescriptionItemMarathi(item));
  const numbered = instructions.map((inst, idx) => `${idx + 1}. ${inst.marathiText}`).join(' ');
  return {
    instructions,
    fullSummaryMarathi: `${FIXED_MARATHI_PROMPTS.UI_TEACHBACK_WELCOME.text} ${numbered}`.trim(),
    templateVersion: TEMPLATE_VERSION,
  };
}

export function renderTeachbackQuestionMarathi(
  category: TeachbackQuestionCategory,
  medicineNameMarathi: string
): { questionTextMarathi: string; templateId: string; templateVersion: string } {
  switch (category) {
    case 'MEDICINE_IDENTIFICATION':
      return {
        questionTextMarathi: `तुमच्या मंजूर प्रिस्क्रिप्शनमधील या औषधाचे नाव काय आहे?`,
        templateId: 'TB_Q_MED_ID_V1',
        templateVersion: TEMPLATE_VERSION,
      };
    case 'PRESCRIBED_QUANTITY':
      return {
        questionTextMarathi: `${medicineNameMarathi} हे औषध एका वेळी किती प्रमाणात घ्यायचे आहे?`,
        templateId: 'TB_Q_QTY_V1',
        templateVersion: TEMPLATE_VERSION,
      };
    case 'TIMING':
      return {
        questionTextMarathi: `${medicineNameMarathi} हे औषध दिवसातील कोणत्या वेळी घ्यायचे आहे?`,
        templateId: 'TB_Q_TIMING_V1',
        templateVersion: TEMPLATE_VERSION,
      };
    case 'FREQUENCY':
      return {
        questionTextMarathi: `${medicineNameMarathi} हे औषध दिवसातून किती वेळा घ्यायचे आहे?`,
        templateId: 'TB_Q_FREQ_V1',
        templateVersion: TEMPLATE_VERSION,
      };
    case 'FOOD_RELATION':
      return {
        questionTextMarathi: `${medicineNameMarathi} हे औषध जेवणापूर्वी घ्यायचे आहे की जेवणानंतर?`,
        templateId: 'TB_Q_FOOD_V1',
        templateVersion: TEMPLATE_VERSION,
      };
    case 'DURATION':
      return {
        questionTextMarathi: `${medicineNameMarathi} हे औषध एकूण किती दिवस किंवा आठवडे घ्यायचे आहे?`,
        templateId: 'TB_Q_DURATION_V1',
        templateVersion: TEMPLATE_VERSION,
      };
  }
}

export function renderTeachbackReexplanationMarathi(approvedInstructionMarathi: string): string {
  return `काळजी करू नका, आपण पुन्हा एकदा डॉक्टरांची मंजूर सूचना ऐकूया: ${approvedInstructionMarathi}`;
}

export function buildAudioContentHash(params: {
  scope: string;
  text: string;
  voiceName: string;
  templateVersion: string;
}): string {
  return contentHashSync(
    `${params.scope}|${params.voiceName}|${params.templateVersion}|${params.text.trim()}`
  );
}
