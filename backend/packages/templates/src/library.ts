// purpose: Reviewed-draft Marathi, Hindi, and English template libraries and chip label packs conforming to @vani/schema.
import {
  TemplateLibrarySchema,
  type IntakeChipKind,
  type LangCode,
  type TemplateLibrary,
} from '@vani/schema';

export const TEMPLATE_VERSION = '1.0.0-mr' as const;
export const CONSENT_VERSION = 'v1.0-mr' as const;
export const TIMING_JOINER_MR = 'आणि' as const;

export const TEMPLATE_VERSION_HI = '1.0.0-hi' as const;
export const CONSENT_VERSION_HI = 'v1.0-hi' as const;
export const TIMING_JOINER_HI = 'और' as const;

export const TEMPLATE_VERSION_EN = '1.0.0-en' as const;
export const CONSENT_VERSION_EN = 'v1.0-en' as const;
export const TIMING_JOINER_EN = 'and' as const;

export const TIMING_JOINERS: Record<LangCode, string> = {
  'mr-IN': TIMING_JOINER_MR,
  'hi-IN': TIMING_JOINER_HI,
  'en-IN': TIMING_JOINER_EN,
};

export const CHIP_LABELS: Record<LangCode, Record<IntakeChipKind, string>> = {
  'mr-IN': {
    complaint: 'मुख्य त्रास',
    duration: 'कालावधी',
    severity: 'तीव्रता',
    associated: 'सोबतची लक्षणे',
    negative: 'नकारार्थी',
    allergy: 'ॲलर्जी',
    medicine: 'सध्याची औषधे',
    other: 'इतर',
  },
  'hi-IN': {
    complaint: 'मुख्य समस्या',
    duration: 'अवधि',
    severity: 'गंभीरता',
    associated: 'साथ के लक्षण',
    negative: 'नहीं / नकार',
    allergy: 'एलर्जी',
    medicine: 'वर्तमान दवाएं',
    other: 'अन्य',
  },
  'en-IN': {
    complaint: 'Complaint',
    duration: 'Duration',
    severity: 'Severity',
    associated: 'Associated',
    negative: 'Denies',
    allergy: 'Allergy',
    medicine: 'Current meds',
    other: 'Other',
  },
};

export const MARATHI_TEMPLATES: TemplateLibrary = TemplateLibrarySchema.parse({
  lang: 'mr-IN',
  version: TEMPLATE_VERSION,
  reviewStatus: 'NEEDS_NATIVE_REVIEW',
  consentText: 'नमस्कार, तुमचा त्रास आणि औषधांची माहिती डॉक्टर आणि तुम्हाला समजण्यासाठी तुमचा आवाज फक्त आत्तापुरता वापरला जाईल, आवाज कुठेही साठवला जाणार नाही.',
  followupQuestions: [
    {
      id: 'q_duration',
      marathi: 'हा त्रास किती दिवसांपासून आहे?',
      english: 'Duration of problem?',
    },
    {
      id: 'q_fever',
      marathi: 'ताप आहे का?',
      english: 'Fever yes/no?',
    },
    {
      id: 'q_allergy',
      marathi: 'कोणत्या औषधाची ॲलर्जी आहे का?',
      english: 'Any medicine allergy?',
    },
    {
      id: 'q_meds',
      marathi: 'सध्या दुसरी कोणती औषधे चालू आहेत का?',
      english: 'Currently taking any other medicines?',
    },
  ],
  slots: {
    M: 'सकाळी',
    A: 'दुपारी',
    N: 'रात्री',
  },
  food: {
    before: 'जेवणापूर्वी',
    after: 'जेवणानंतर',
    with: 'जेवणासोबत',
    empty: 'रिकाम्या पोटी',
  },
  forms: {
    tablet: 'गोळी',
    capsule: 'कॅप्सूल',
    syrup: 'सिरप',
    suspension: 'सस्पेंशन',
    drops: 'थेंब',
    inhaler: 'इनहेलर',
    ointment: 'मलम',
    cream: 'क्रीम',
    gel: 'जेल',
    injection: 'इंजेक्शन',
    sachet: 'पुडी',
    spray: 'स्प्रे',
  },
  ifNeeded: 'गरज असल्यास',
  durationFrame: '{n} दिवस',
  sentenceFrame: '{drug} ही {form} {timing} {food} घ्या. {n} दिवस घ्यायची आहे.',
  teachbackFrame: 'ही {form} तुम्ही कधी घ्याल?',
  affirmations: {
    pass: 'शाब्बास! अगदी बरोबर सांगितले.',
    retryOnce: 'काही हरकत नाही, आपण पुन्हा एकदा ऐकूया.',
    needsHuman: 'कृपया ही गोळी घेण्यापूर्वी डॉक्टर किंवा फार्मासिस्टना विचारा.',
  },
  presetSymptoms: ['ताप', 'खोकला', 'सर्दी', 'डोकेदुखी', 'पोटदुखी', 'अंगदुखी', 'उलटी', 'चक्कर'],
  durationPresets: ['आजपासून', '२ दिवस', '३ दिवस', '५ दिवस', '१ आठवडा', '१ महिना'],
});

export const HINDI_TEMPLATES: TemplateLibrary = TemplateLibrarySchema.parse({
  lang: 'hi-IN',
  version: TEMPLATE_VERSION_HI,
  reviewStatus: 'NEEDS_NATIVE_REVIEW',
  consentText: 'नमस्कार, आपकी तकलीफ और दवाइयों की जानकारी डॉक्टर और आपको समझाने के लिए आपकी आवाज़ केवल अभी के लिए इस्तेमाल की जाएगी, आवाज़ कहीं सेव नहीं की जाएगी।',
  followupQuestions: [
    {
      id: 'q_duration',
      marathi: 'यह परेशानी कितने दिनों से है?',
      english: 'Duration of problem?',
    },
    {
      id: 'q_fever',
      marathi: 'क्या बुखार है?',
      english: 'Fever yes/no?',
    },
    {
      id: 'q_allergy',
      marathi: 'क्या किसी दवा से एलर्जी है?',
      english: 'Any medicine allergy?',
    },
    {
      id: 'q_meds',
      marathi: 'क्या अभी कोई अन्य दवाएं चल रही हैं?',
      english: 'Currently taking any other medicines?',
    },
  ],
  slots: {
    M: 'सुबह',
    A: 'दोपहर',
    N: 'रात',
  },
  food: {
    before: 'खाने से पहले',
    after: 'खाने के बाद',
    with: 'खाने के साथ',
    empty: 'खाली पेट',
  },
  forms: {
    tablet: 'गोली',
    capsule: 'कैप्सूल',
    syrup: 'सिरप',
    suspension: 'सस्पेंशन',
    drops: 'बूंदें',
    inhaler: 'इनहेलर',
    ointment: 'मलहम',
    cream: 'क्रीम',
    gel: 'जेल',
    injection: 'इंजेक्शन',
    sachet: 'पुड़िया',
    spray: 'स्प्रे',
  },
  ifNeeded: 'जरूरत पड़ने पर',
  durationFrame: '{n} दिन',
  sentenceFrame: '{drug} यह {form} {timing} {food} लें. {n} दिन तक लेनी है.',
  teachbackFrame: 'यह {form} आप कब लेंगे?',
  affirmations: {
    pass: 'बहुत बढ़िया! आपने बिल्कुल सही बताया।',
    retryOnce: 'कोई बात नहीं, आइए एक बार फिर से सुनते हैं।',
    needsHuman: 'कृपया यह दवा लेने से पहले डॉक्टर या फार्मासिस्ट से पूछें।',
  },
  presetSymptoms: ['बुखार', 'खांसी', 'जुकाम', 'सिरदर्द', 'पेट दर्द', 'बदन दर्द', 'उल्टी', 'चक्कर'],
  durationPresets: ['आज से', '२ दिन', '३ दिन', '५ दिन', '१ सप्ताह', '१ महीना'],
});

export const ENGLISH_TEMPLATES: TemplateLibrary = TemplateLibrarySchema.parse({
  lang: 'en-IN',
  version: TEMPLATE_VERSION_EN,
  reviewStatus: 'NEEDS_NATIVE_REVIEW',
  consentText: 'Hello, your voice is used only right now so the doctor and you can understand your symptoms and medicines, and no audio is stored.',
  followupQuestions: [
    {
      id: 'q_duration',
      marathi: 'How many days have you had this problem?',
      english: 'Duration of problem?',
    },
    {
      id: 'q_fever',
      marathi: 'Do you have a fever?',
      english: 'Fever yes/no?',
    },
    {
      id: 'q_allergy',
      marathi: 'Do you have any medicine allergy?',
      english: 'Any medicine allergy?',
    },
    {
      id: 'q_meds',
      marathi: 'Are you currently taking any other medicines?',
      english: 'Currently taking any other medicines?',
    },
  ],
  slots: {
    M: 'morning',
    A: 'afternoon',
    N: 'night',
  },
  food: {
    before: 'before food',
    after: 'after food',
    with: 'with food',
    empty: 'on an empty stomach',
  },
  forms: {
    tablet: 'tablet',
    capsule: 'capsule',
    syrup: 'syrup',
    suspension: 'suspension',
    drops: 'drops',
    inhaler: 'inhaler',
    ointment: 'ointment',
    cream: 'cream',
    gel: 'gel',
    injection: 'injection',
    sachet: 'sachet',
    spray: 'spray',
  },
  ifNeeded: 'as needed',
  durationFrame: '{n} days',
  sentenceFrame: 'Take {drug} {form} {timing} {food}. Continue for {n} days.',
  teachbackFrame: 'When will you take this {form}?',
  affirmations: {
    pass: 'Well done! You explained that correctly.',
    retryOnce: 'No problem, let us listen once more.',
    needsHuman: 'Please ask the doctor or pharmacist before taking this medicine.',
  },
  presetSymptoms: ['Fever', 'Cough', 'Cold', 'Headache', 'Stomach pain', 'Body ache', 'Vomiting', 'Dizziness'],
  durationPresets: ['Since today', '2 days', '3 days', '5 days', '1 week', '1 month'],
});

const TEMPLATE_LIBRARIES: Record<LangCode, TemplateLibrary> = {
  'mr-IN': MARATHI_TEMPLATES,
  'hi-IN': HINDI_TEMPLATES,
  'en-IN': ENGLISH_TEMPLATES,
};

export function getTemplateLibrary(lang: LangCode = 'mr-IN'): TemplateLibrary {
  return TEMPLATE_LIBRARIES[lang] ?? MARATHI_TEMPLATES;
}

export function getChipLabels(lang: LangCode = 'mr-IN'): Record<IntakeChipKind, string> {
  return CHIP_LABELS[lang] ?? CHIP_LABELS['mr-IN'];
}

export function getChipLabel(kind: IntakeChipKind, lang: LangCode = 'mr-IN'): string {
  return getChipLabels(lang)[kind];
}
