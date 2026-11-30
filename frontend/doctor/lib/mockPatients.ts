export type PatientStatus = 'waiting' | 'in_consult' | 'done';

export interface MedicationItem {
  id: string;
  medicineName: string;
  dosage: string;
  frequency: string;
  duration: string;
  specialNotes: string;
}

export interface AllergyAlert {
  allergen: string;
  reaction: string;
  conflictKeywords: string[];
  suggestedAlternative?: {
    medicineName: string;
    dosage: string;
    reason: string;
  };
}

export interface SimulatedDictationScript {
  transcript: string;
  items: Omit<MedicationItem, 'id'>[];
}

export interface PatientRecord {
  id: string;
  queueNumber: string;
  name: string;
  age: number;
  gender: 'Female' | 'Male' | 'Other';
  location: string;
  contact: string;
  appointmentTime: string; // 24h HH:MM for sorting
  appointmentDisplay: string; // Formatted e.g. 09:15 AM
  slotGroup: 'morning' | 'afternoon';
  status: PatientStatus;
  createdAt?: number;
  intakeBadge?: string | null;
  urgentFlagCount?: number;
  avatarBg: string;
  avatarInitials: string;
  avatarTone: string;
  allergies: AllergyAlert[];
  chronicConditions: string[];
  chiefComplaint: {
    summary: string;
    patientQuoteDevanagari?: string;
    vitals: {
      bp: string;
      pulse: string;
      temp: string;
      spo2: string;
    };
    onset: string;
  };
  lastVisit: {
    date: string;
    diagnosis: string;
    notes: string;
  };
  previousPrescription: MedicationItem[];
  dictationDemo: SimulatedDictationScript;
  conflictDemo?: SimulatedDictationScript;
}

export const INITIAL_PATIENTS: PatientRecord[] = [
  {
    id: 'pt-01',
    queueNumber: '01',
    name: 'Asha Bhosale',
    age: 61,
    gender: 'Female',
    location: 'Sadashiv Peth, Pune',
    contact: '+91 98230 44102',
    appointmentTime: '09:00',
    appointmentDisplay: '09:00 AM',
    slotGroup: 'morning',
    status: 'done',
    avatarBg: '#e4e4d0',
    avatarTone: '#034f46',
    avatarInitials: 'AB',
    allergies: [
      {
        allergen: 'Aspirin / Salicylates',
        reaction: 'Gastric irritation & mild bronchospasm',
        conflictKeywords: ['aspirin', 'ecosprin', 'disprin'],
        suggestedAlternative: {
          medicineName: 'Clopidogrel',
          dosage: '75 mg',
          reason: 'Safe antiplatelet alternative for salicylate sensitivity',
        },
      },
    ],
    chronicConditions: ['Essential Hypertension', 'Hypothyroidism'],
    chiefComplaint: {
      summary: 'Routine blood pressure review and mild morning dizziness over the last 4 days.',
      patientQuoteDevanagari: 'सकाळी उठल्यावर थोडी चक्कर आल्यासारखी वाटते.',
      vitals: {
        bp: '134/84 mmHg',
        pulse: '74 bpm',
        temp: '98.4 °F',
        spo2: '98%',
      },
      onset: '4 days',
    },
    lastVisit: {
      date: '14 Oct 2026',
      diagnosis: 'Controlled Essential Hypertension',
      notes: 'TSH 3.1 mIU/L within target. Continue morning antihypertensive regimen and low-sodium diet.',
    },
    previousPrescription: [
      {
        id: 'prev-01-1',
        medicineName: 'Telmisartan',
        dosage: '40 mg',
        frequency: '1-0-0 (Morning)',
        duration: '30 days',
        specialNotes: 'Take before breakfast with water',
      },
      {
        id: 'prev-01-2',
        medicineName: 'Levothyroxine',
        dosage: '50 mcg',
        frequency: '1-0-0 (Empty stomach)',
        duration: '30 days',
        specialNotes: 'Wait 45 minutes before tea or food',
      },
    ],
    dictationDemo: {
      transcript:
        'Continue Telmisartan 40 mg once daily in the morning for 30 days. Add Betahistine 8 mg twice daily after meals for 7 days for postural dizziness.',
      items: [
        {
          medicineName: 'Telmisartan',
          dosage: '40 mg',
          frequency: '1-0-0',
          duration: '30 days',
          specialNotes: 'Continue morning dose; monitor home BP',
        },
        {
          medicineName: 'Betahistine',
          dosage: '8 mg',
          frequency: '1-0-1',
          duration: '7 days',
          specialNotes: 'Take after meals for dizziness',
        },
      ],
    },
  },
  {
    id: 'pt-02',
    queueNumber: '02',
    name: 'Meera Deshmukh',
    age: 54,
    gender: 'Female',
    location: 'Kothrud, Pune',
    contact: '+91 98224 11408',
    appointmentTime: '09:30',
    appointmentDisplay: '09:30 AM',
    slotGroup: 'morning',
    status: 'in_consult',
    avatarBg: '#f0d7ff',
    avatarTone: '#1a1a1a',
    avatarInitials: 'MD',
    allergies: [
      {
        allergen: 'Penicillin (Amoxicillin / Ampicillin)',
        reaction: 'Acute urticaria & throat tightness',
        conflictKeywords: ['amoxicillin', 'ampicillin', 'augmentin', 'penicillin', 'amoxyclav'],
        suggestedAlternative: {
          medicineName: 'Azithromycin',
          dosage: '500 mg',
          reason: 'Macrolide alternative with zero beta-lactam cross-reactivity',
        },
      },
    ],
    chronicConditions: ['Type 2 Diabetes Mellitus', 'Stage 1 Hypertension'],
    chiefComplaint: {
      summary:
        'Painful swallowing, low-grade fever (100.6 °F), and dry nocturnal cough for the past 3 days.',
      patientQuoteDevanagari: 'तीन दिवसांपासून घसा खूप दुखतोय आणि रात्री कोरडा खोकला येतोय.',
      vitals: {
        bp: '128/80 mmHg',
        pulse: '88 bpm',
        temp: '100.6 °F',
        spo2: '98%',
      },
      onset: '3 days',
    },
    lastVisit: {
      date: '02 Sep 2026',
      diagnosis: 'Type 2 Diabetes — Glycemic Follow-up',
      notes: 'HbA1c improved to 6.8%. Fasting glucose 112 mg/dL. Advised continued brisk walking and annual retinal exam.',
    },
    previousPrescription: [
      {
        id: 'prev-02-1',
        medicineName: 'Metformin SR',
        dosage: '500 mg',
        frequency: '1-0-1',
        duration: '30 days',
        specialNotes: 'After breakfast and dinner',
      },
      {
        id: 'prev-02-2',
        medicineName: 'Amlodipine',
        dosage: '5 mg',
        frequency: '1-0-0',
        duration: '30 days',
        specialNotes: 'Morning dose',
      },
    ],
    dictationDemo: {
      transcript:
        'Prescribe Amoxicillin 500 mg three times a day for 5 days for acute pharyngitis. Also add Paracetamol for fever after food for 3 days, and warm saline gargles twice daily.',
      items: [
        {
          medicineName: 'Amoxicillin',
          dosage: '500 mg',
          frequency: '1-1-1',
          duration: '5 days',
          specialNotes: 'After meals for bacterial pharyngitis',
        },
        {
          medicineName: 'Paracetamol',
          dosage: '',
          frequency: 'SOS (Max 3/day)',
          duration: '3 days',
          specialNotes: 'Take after food if temperature > 100 °F',
        },
        {
          medicineName: 'Warm Saline Gargles',
          dosage: '1 glass',
          frequency: '1-0-1',
          duration: '5 days',
          specialNotes: 'Luke-warm water with half tsp salt morning and bedtime',
        },
      ],
    },
  },
  {
    id: 'pt-03',
    queueNumber: '03',
    name: 'Raghavendra Kulkarni',
    age: 67,
    gender: 'Male',
    location: 'Shivajinagar, Pune',
    contact: '+91 98501 77320',
    appointmentTime: '10:15',
    appointmentDisplay: '10:15 AM',
    slotGroup: 'morning',
    status: 'waiting',
    avatarBg: '#e4e4d0',
    avatarTone: '#1a1a1a',
    avatarInitials: 'RK',
    allergies: [
      {
        allergen: 'Sulfa Drugs (Sulfamethoxazole)',
        reaction: 'Maculopapular rash',
        conflictKeywords: ['sulfa', 'septran', 'bactrim', 'sulfamethoxazole', 'cotrimoxazole'],
        suggestedAlternative: {
          medicineName: 'Nitrofurantoin SR',
          dosage: '100 mg',
          reason: 'Non-sulfa option for UTI coverage',
        },
      },
    ],
    chronicConditions: ['Bilateral Knee Osteoarthritis', 'Mild CKD (eGFR 54)'],
    chiefComplaint: {
      summary:
        'Bilateral knee stiffness lasting ~40 minutes on waking, discomfort while climbing stairs.',
      patientQuoteDevanagari: 'सकाळी उठल्यावर दोन्ही गुडघे जखडल्यासारखे वाटतात आणि जिना चढताना त्रास होतो.',
      vitals: {
        bp: '132/78 mmHg',
        pulse: '72 bpm',
        temp: '98.2 °F',
        spo2: '97%',
      },
      onset: '2 weeks (worsening)',
    },
    lastVisit: {
      date: '19 Aug 2026',
      diagnosis: 'Early Medial Compartment Osteoarthritis',
      notes: 'Renal function stable (creatinine 1.3 mg/dL). Strictly avoid systemic NSAIDs due to CKD.',
    },
    previousPrescription: [
      {
        id: 'prev-03-1',
        medicineName: 'Diclofenac Topical Gel',
        dosage: '1% w/w',
        frequency: '1-0-1 (Topical)',
        duration: '14 days',
        specialNotes: 'Apply gently around knee joint; do not massage aggressively',
      },
      {
        id: 'prev-03-2',
        medicineName: 'Calcium Citrate + Vit D3',
        dosage: '1000 mg / 400 IU',
        frequency: '0-1-0',
        duration: '30 days',
        specialNotes: 'After lunch',
      },
    ],
    dictationDemo: {
      transcript:
        'Prescribe Paracetamol 650 mg twice daily after food for 5 days, Diacerein 50 mg once daily at night for 30 days, and continue Diclofenac topical gel.',
      items: [
        {
          medicineName: 'Paracetamol',
          dosage: '650 mg',
          frequency: '1-0-1',
          duration: '5 days',
          specialNotes: 'Renal-safe analgesia; take after meals',
        },
        {
          medicineName: 'Diacerein',
          dosage: '50 mg',
          frequency: '0-0-1',
          duration: '30 days',
          specialNotes: 'Take after dinner',
        },
        {
          medicineName: 'Diclofenac Topical Gel',
          dosage: '',
          frequency: '1-0-1 (Local)',
          duration: '14 days',
          specialNotes: 'Apply thin layer over both knees',
        },
      ],
    },
  },
  {
    id: 'pt-04',
    queueNumber: '04',
    name: 'Ananya Joshi',
    age: 29,
    gender: 'Female',
    location: 'Aundh, Pune',
    contact: '+91 97654 30918',
    appointmentTime: '11:15',
    appointmentDisplay: '11:15 AM',
    slotGroup: 'morning',
    status: 'waiting',
    avatarBg: '#fcf8d8',
    avatarTone: '#5e5515',
    avatarInitials: 'AJ',
    allergies: [],
    chronicConditions: ['Seasonal Allergic Rhinitis'],
    chiefComplaint: {
      summary:
        'Recurring morning paroxysmal sneezing, clear rhinorrhea, and itchy watery eyes for 6 days.',
      patientQuoteDevanagari: 'सकाळी उठल्यावर सतत शिंका येतात आणि डोळे चुरचुरतात.',
      vitals: {
        bp: '112/72 mmHg',
        pulse: '78 bpm',
        temp: '98.4 °F',
        spo2: '99%',
      },
      onset: '6 days',
    },
    lastVisit: {
      date: '11 Nov 2025',
      diagnosis: 'Allergic Rhinitis — Mild Intermittent',
      notes: 'Responded well to non-sedating antihistamine and isotonic nasal spray.',
    },
    previousPrescription: [
      {
        id: 'prev-04-1',
        medicineName: 'Fexofenadine',
        dosage: '120 mg',
        frequency: '0-0-1',
        duration: '10 days',
        specialNotes: 'Non-drowsy; take at bedtime',
      },
    ],
    dictationDemo: {
      transcript:
        'Prescribe Fexofenadine 120 mg once nightly for 14 days and Fluticasone nasal spray 2 sprays each nostril once daily in the morning for 14 days.',
      items: [
        {
          medicineName: 'Fexofenadine',
          dosage: '120 mg',
          frequency: '0-0-1',
          duration: '14 days',
          specialNotes: 'Take at bedtime with water',
        },
        {
          medicineName: 'Fluticasone Nasal Spray',
          dosage: '50 mcg/spray',
          frequency: '2 puffs each nostril (Morning)',
          duration: '14 days',
          specialNotes: 'Aim away from nasal septum',
        },
      ],
    },
  },
  {
    id: 'pt-05',
    queueNumber: '05',
    name: 'Vikramaditya Patwardhan',
    age: 42,
    gender: 'Male',
    location: 'Deccan Gymkhana, Pune',
    contact: '+91 98902 65214',
    appointmentTime: '13:15',
    appointmentDisplay: '01:15 PM',
    slotGroup: 'afternoon',
    status: 'waiting',
    avatarBg: '#e4e4d0',
    avatarTone: '#1a1a1a',
    avatarInitials: 'VP',
    allergies: [
      {
        allergen: 'Ibuprofen / NSAIDs',
        reaction: 'Periorbital angioedema',
        conflictKeywords: ['ibuprofen', 'brufen', 'combiflam', 'naproxen', 'ketorolac'],
        suggestedAlternative: {
          medicineName: 'Paracetamol',
          dosage: '650 mg',
          reason: 'Safe antipyretic/analgesic without COX-1 angioedema risk',
        },
      },
    ],
    chronicConditions: ['Gastroesophageal Reflux Disease (GERD)'],
    chiefComplaint: {
      summary:
        'Post-prandial epigastric burning, sour eructation, and mild tension headache after long work hours.',
      patientQuoteDevanagari: 'जेवणानंतर छातीत जळजळ होते आणि संध्याकाळी डोके जड वाटते.',
      vitals: {
        bp: '124/78 mmHg',
        pulse: '76 bpm',
        temp: '98.6 °F',
        spo2: '99%',
      },
      onset: '5 days',
    },
    lastVisit: {
      date: '22 Jul 2026',
      diagnosis: 'Acute Gastritis / Reflux Flare',
      notes: 'Advised smaller dinner portions and 2-hour gap before lying down.',
    },
    previousPrescription: [
      {
        id: 'prev-05-1',
        medicineName: 'Pantoprazole',
        dosage: '40 mg',
        frequency: '1-0-0',
        duration: '14 days',
        specialNotes: '30 mins before breakfast',
      },
    ],
    dictationDemo: {
      transcript:
        'Prescribe Pantoprazole 40 mg before breakfast for 14 days, Sucralfate suspension 10 ml before dinner for 7 days, and Ibuprofen 400 mg for headache.',
      items: [
        {
          medicineName: 'Pantoprazole',
          dosage: '40 mg',
          frequency: '1-0-0',
          duration: '14 days',
          specialNotes: '30 minutes before breakfast',
        },
        {
          medicineName: 'Sucralfate Suspension',
          dosage: '10 ml',
          frequency: '0-0-1',
          duration: '7 days',
          specialNotes: 'Take 1 hour before dinner',
        },
        {
          medicineName: 'Ibuprofen',
          dosage: '400 mg',
          frequency: 'SOS',
          duration: '3 days',
          specialNotes: 'For tension headache',
        },
      ],
    },
  },
  {
    id: 'pt-06',
    queueNumber: '06',
    name: 'Suhasini Gokhale',
    age: 48,
    gender: 'Female',
    location: 'Karve Nagar, Pune',
    contact: '+91 98220 88451',
    appointmentTime: '14:30',
    appointmentDisplay: '02:30 PM',
    slotGroup: 'afternoon',
    status: 'waiting',
    avatarBg: '#cef5ca',
    avatarTone: '#114e0b',
    avatarInitials: 'SG',
    allergies: [],
    chronicConditions: ['Iron Deficiency Anemia (Resolved)', 'Vitamin D Insufficiency'],
    chiefComplaint: {
      summary:
        'Generalized fatigue over 3 weeks and mild calf cramps at night; brings recent CBC & Vit D reports.',
      patientQuoteDevanagari: 'गेल्या तीन आठवड्यांपासून खूप थकवा जाणवतो आणि रात्री पोटऱ्यांमध्ये गोळे येतात.',
      vitals: {
        bp: '118/76 mmHg',
        pulse: '80 bpm',
        temp: '98.3 °F',
        spo2: '99%',
      },
      onset: '3 weeks',
    },
    lastVisit: {
      date: '05 Jun 2026',
      diagnosis: 'Mild Vitamin D Insufficiency (18 ng/mL)',
      notes: 'Hemoglobin 12.1 g/dL. Completed 8-week loading dose; due for maintenance review.',
    },
    previousPrescription: [
      {
        id: 'prev-06-1',
        medicineName: 'Cholecalciferol (Vit D3)',
        dosage: '60,000 IU',
        frequency: 'Once weekly (Sunday)',
        duration: '8 weeks',
        specialNotes: 'Take after a fatty meal or milk',
      },
    ],
    dictationDemo: {
      transcript:
        'Prescribe Cholecalciferol 60,000 IU once monthly maintenance for 3 months, plus Magnesium Glycinate for nocturnal calf cramps at bedtime for 30 days.',
      items: [
        {
          medicineName: 'Cholecalciferol (Vit D3)',
          dosage: '60,000 IU',
          frequency: 'Once monthly',
          duration: '3 months',
          specialNotes: 'Take after lunch on the 1st of every month',
        },
        {
          medicineName: 'Magnesium Glycinate',
          dosage: '',
          frequency: '0-0-1',
          duration: '30 days',
          specialNotes: 'Take at bedtime for nocturnal cramps',
        },
      ],
    },
  },
];
