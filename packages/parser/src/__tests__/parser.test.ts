// purpose: Comprehensive Vitest suite for @vani/parser covering >=150 dictionary entries, 60 dictated cases, 15 seeded critical errors, spoken edits, and dictation sources.
import { describe, expect, it } from 'vitest';
import { DrugEntrySchema } from '@vani/schema';
import {
  DICTIONARY_VERSION,
  DRUG_DICTIONARY,
  ManualDictationSource,
  TextAreaSource,
  applySpokenEdit,
  detectVoiceApprovalCommand,
  findDrugMentions,
  lookupDrugById,
  lookupExactDrug,
  parsePrescription,
  phoneticNormalize,
  suggestNearestDrugs,
  validateParsedCards,
  type FocusableTextTarget,
} from '../index.js';

interface DictatedCase {
  id: string;
  category: 'english' | 'hinglish' | 'multi_or_prd' | 'marathi_accented';
  input: string;
  expectedCount: number;
  expectedStatus: 'green' | 'amber' | 'red';
  expectedDrugId?: string | null;
  expectedSlots?: Array<'M' | 'A' | 'N'>;
  expectedFood?: 'before' | 'after' | 'with' | 'empty' | null;
  expectedDays?: number | null;
  expectedPrn?: boolean;
  expectedMissing?: string[];
  expectedTopSuggestionDrugId?: string;
}

const DICTATED_CASES: readonly DictatedCase[] = [
  // --- 1..25: English clinical dictations & Indian brand aliases ---
  {
    id: 'E01',
    category: 'english',
    input: 'Tab Paracetamol 500mg 1-0-1 after food 5 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_001',
    expectedSlots: ['M', 'N'],
    expectedFood: 'after',
    expectedDays: 5,
  },
  {
    id: 'E02',
    category: 'english',
    input: 'Dolo 650mg 1-1-1 after meals for 3 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_001',
    expectedSlots: ['M', 'A', 'N'],
    expectedFood: 'after',
    expectedDays: 3,
  },
  {
    id: 'E03',
    category: 'english',
    input: 'Cap Amoxicillin 500mg 1 capsule 1-1-1 after food 7 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_002',
    expectedSlots: ['M', 'A', 'N'],
    expectedFood: 'after',
    expectedDays: 7,
  },
  {
    id: 'E04',
    category: 'english',
    input: 'Tab Azithromycin 500mg OD morning after food x3d',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_003',
    expectedSlots: ['M'],
    expectedFood: 'after',
    expectedDays: 3,
  },
  {
    id: 'E05',
    category: 'english',
    input: 'Tab Cetirizine 10mg HS after food 5 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_004',
    expectedSlots: ['N'],
    expectedFood: 'after',
    expectedDays: 5,
  },
  {
    id: 'E06',
    category: 'english',
    input: 'Tab Levocetirizine 5mg at bedtime after dinner 10 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_005',
    expectedSlots: ['N'],
    expectedFood: 'after',
    expectedDays: 10,
  },
  {
    id: 'E07',
    category: 'english',
    input: 'Tab Pantoprazole 40mg OD morning empty stomach 14 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_006',
    expectedSlots: ['M'],
    expectedFood: 'empty',
    expectedDays: 14,
  },
  {
    id: 'E08',
    category: 'english',
    input: 'Cap Omez 20mg 1-0-0 before food 2 weeks',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_007',
    expectedSlots: ['M'],
    expectedFood: 'before',
    expectedDays: 14,
  },
  {
    id: 'E09',
    category: 'english',
    input: 'Tab Glycomet 500mg 1-0-1 with food 1 month',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_008',
    expectedSlots: ['M', 'N'],
    expectedFood: 'with',
    expectedDays: 30,
  },
  {
    id: 'E10',
    category: 'english',
    input: 'Tab Amlokind 5mg OD morning after food 30 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_009',
    expectedSlots: ['M'],
    expectedFood: 'after',
    expectedDays: 30,
  },
  {
    id: 'E11',
    category: 'english',
    input: 'Tab Atorvastatin 20mg 0-0-1 after dinner 30 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_010',
    expectedSlots: ['N'],
    expectedFood: 'after',
    expectedDays: 30,
  },
  {
    id: 'E12',
    category: 'english',
    input: 'Tab Ibuprofen 400mg twice daily after food x 4d',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_011',
    expectedSlots: ['M', 'N'],
    expectedFood: 'after',
    expectedDays: 4,
  },
  {
    id: 'E13',
    category: 'english',
    input: 'Tab Montair LC 10mg/5mg OD night after food 15 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_109',
    expectedSlots: ['N'],
    expectedFood: 'after',
    expectedDays: 15,
  },
  {
    id: 'E14',
    category: 'english',
    input: 'Inhaler Asthalin 100mcg 2 puffs BD morning and night before food 14 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_013',
    expectedSlots: ['M', 'N'],
    expectedFood: 'before',
    expectedDays: 14,
  },
  {
    id: 'E15',
    category: 'english',
    input: 'Cap Vitamin D3 60000IU 1 capsule weekly after food 8 weeks',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_015',
    expectedSlots: ['M'],
    expectedFood: 'after',
    expectedDays: 56,
  },
  {
    id: 'E16',
    category: 'english',
    input: 'Tab Shelcal 500mg 0-0-1 after dinner 30 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_017',
    expectedSlots: ['N'],
    expectedFood: 'after',
    expectedDays: 30,
  },
  {
    id: 'E17',
    category: 'english',
    input: 'Tab Ondansetron 4mg BD before food 3 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_018',
    expectedSlots: ['M', 'N'],
    expectedFood: 'before',
    expectedDays: 3,
  },
  {
    id: 'E18',
    category: 'english',
    input: 'Tab Domperidone 10mg 1-1-1 before meals 5 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_025',
    expectedSlots: ['M', 'A', 'N'],
    expectedFood: 'before',
    expectedDays: 5,
  },
  {
    id: 'E19',
    category: 'english',
    input: 'Tab Augmentin 625mg 1-0-1 after food 5 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_021',
    expectedSlots: ['M', 'N'],
    expectedFood: 'after',
    expectedDays: 5,
  },
  {
    id: 'E20',
    category: 'english',
    input: 'Tab Allegra 180mg OD morning after food 10 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_104',
    expectedSlots: ['M'],
    expectedFood: 'after',
    expectedDays: 10,
  },
  {
    id: 'E21',
    category: 'english',
    input: 'Tab Telma 40mg 1-0-0 after breakfast 30 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_020',
    expectedSlots: ['M'],
    expectedFood: 'after',
    expectedDays: 30,
  },
  {
    id: 'E22',
    category: 'english',
    input: 'Tab Ecosprin 75mg 0-1-0 after lunch 30 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_047',
    expectedSlots: ['A'],
    expectedFood: 'after',
    expectedDays: 30,
  },
  {
    id: 'E23',
    category: 'english',
    input: 'Ointment T-Bact 2% 1-0-1 after food 7 days apply thin layer',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_023',
    expectedSlots: ['M', 'N'],
    expectedFood: 'after',
    expectedDays: 7,
  },
  {
    id: 'E24',
    category: 'english',
    input: 'Eye drops Refresh Tears 0.5% 1 drop TDS before food 14 days in both eyes',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_024',
    expectedSlots: ['M', 'A', 'N'],
    expectedFood: 'before',
    expectedDays: 14,
  },
  {
    id: 'E25',
    category: 'english',
    input: 'Tab Thyronorm 50mcg OD empty stomach 30 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_075',
    expectedSlots: ['M'],
    expectedFood: 'empty',
    expectedDays: 30,
  },

  // --- 26..45: Hinglish dictations ---
  {
    id: 'H01',
    category: 'hinglish',
    input: 'Tab Paracetamol 500mg 1 goli subah shaam khane ke baad 5 din ke liye',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_001',
    expectedSlots: ['M', 'N'],
    expectedFood: 'after',
    expectedDays: 5,
  },
  {
    id: 'H02',
    category: 'hinglish',
    input: 'Tab Pantoprazole 40mg ek goli din mein ek baar subah khali pet 7 din',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_006',
    expectedSlots: ['M'],
    expectedFood: 'empty',
    expectedDays: 7,
  },
  {
    id: 'H03',
    category: 'hinglish',
    input: 'Tab Cetirizine 10mg 1 tablet raat ko sone se pehle khane ke baad 5 din',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_004',
    expectedSlots: ['N'],
    expectedFood: 'after',
    expectedDays: 5,
  },
  {
    id: 'H04',
    category: 'hinglish',
    input: 'Cap Amoxicillin 500mg ek capsule subah dopahar raat khane ke baad saat din',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_002',
    expectedSlots: ['M', 'A', 'N'],
    expectedFood: 'after',
    expectedDays: 7,
  },
  {
    id: 'H05',
    category: 'hinglish',
    input: 'Syrup Paracetamol 250mg/5ml 5 ml subah raat khane ke baad 3 din',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_001',
    expectedSlots: ['M', 'N'],
    expectedFood: 'after',
    expectedDays: 3,
  },
  {
    id: 'H06',
    category: 'hinglish',
    input: 'Cap Omeprazole 20mg 1 capsule roz ek baar subah bhookhe pet 2 hafte',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_007',
    expectedSlots: ['M'],
    expectedFood: 'empty',
    expectedDays: 14,
  },
  {
    id: 'H07',
    category: 'hinglish',
    input: 'Tab Metformin 500mg 1 tablet subah raat khane ke saath 1 mahina',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_008',
    expectedSlots: ['M', 'N'],
    expectedFood: 'with',
    expectedDays: 30,
  },
  {
    id: 'H08',
    category: 'hinglish',
    input: 'Tab Domperidone 10mg 1 goli subah shaam khane se pehle paanch din',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_025',
    expectedSlots: ['M', 'N'],
    expectedFood: 'before',
    expectedDays: 5,
  },
  {
    id: 'H09',
    category: 'hinglish',
    input: 'Tab Crocin 650mg 1 goli do baar khane ke baad teen din',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_001',
    expectedSlots: ['M', 'N'],
    expectedFood: 'after',
    expectedDays: 3,
  },
  {
    id: 'H10',
    category: 'hinglish',
    input: 'Tab Azee 500mg 1 goli ek baar roz khane ke baad 3 din',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_003',
    expectedSlots: ['M'],
    expectedFood: 'after',
    expectedDays: 3,
  },
  {
    id: 'H11',
    category: 'hinglish',
    input: 'Tab Combiflam 400mg/325mg subah shaam khane ke baad 4 din',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_034',
    expectedSlots: ['M', 'N'],
    expectedFood: 'after',
    expectedDays: 4,
  },
  {
    id: 'H12',
    category: 'hinglish',
    input: 'Cap Pan D 40mg/30mg subah khali pet 10 din',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_026',
    expectedSlots: ['M'],
    expectedFood: 'empty',
    expectedDays: 10,
  },
  {
    id: 'H13',
    category: 'hinglish',
    input: 'Tab Zifi 200mg subah shaam khane ke baad 5 din',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_083',
    expectedSlots: ['M', 'N'],
    expectedFood: 'after',
    expectedDays: 5,
  },
  {
    id: 'H14',
    category: 'hinglish',
    input: 'Tab Metrogyl 400mg subah dopahar raat khane ke baad 5 din',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_093',
    expectedSlots: ['M', 'A', 'N'],
    expectedFood: 'after',
    expectedDays: 5,
  },
  {
    id: 'H15',
    category: 'hinglish',
    input: 'Tab Meftal Spas 250mg/10mg SOS khane ke baad 3 din for pain',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_041',
    expectedSlots: [],
    expectedFood: 'after',
    expectedDays: 3,
    expectedPrn: true,
  },
  {
    id: 'H16',
    category: 'hinglish',
    input: 'Syrup Ascoril 4mg/5ml 5 ml subah shaam khane ke baad 5 din garam pani ke saath',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_113',
    expectedSlots: ['M', 'N'],
    expectedFood: 'after',
    expectedDays: 5,
  },
  {
    id: 'H17',
    category: 'hinglish',
    input: 'Tab Zerodol P 100mg/325mg subah shaam khane ke baad 5 din',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_036',
    expectedSlots: ['M', 'N'],
    expectedFood: 'after',
    expectedDays: 5,
  },
  {
    id: 'H18',
    category: 'hinglish',
    input: 'Tab Rantac 150mg subah shaam khane se pehle 7 din',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_030',
    expectedSlots: ['M', 'N'],
    expectedFood: 'before',
    expectedDays: 7,
  },
  {
    id: 'H19',
    category: 'hinglish',
    input: 'Tab Drotin 80mg subah dopahar raat khane ke baad 3 din',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_043',
    expectedSlots: ['M', 'A', 'N'],
    expectedFood: 'after',
    expectedDays: 3,
  },
  {
    id: 'H20',
    category: 'hinglish',
    input: 'Tab Orofer XT 100mg dopahar khane ke baad 30 din',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_016',
    expectedSlots: ['A'],
    expectedFood: 'after',
    expectedDays: 30,
  },

  // --- 46..53: PRD canonical examples, 4-part regimens, and multi-medicine dictations ---
  {
    id: 'M01',
    category: 'multi_or_prd',
    input: 'Paracetamol 650 1-0-1 after food 5 days',
    expectedCount: 1,
    expectedStatus: 'green',
    expectedDrugId: 'SYN_MED_001',
    expectedSlots: ['M', 'N'],
    expectedFood: 'after',
    expectedDays: 5,
  },
  {
    id: 'M02',
    category: 'multi_or_prd',
    input: 'Pan 40 empty stomach once daily',
    expectedCount: 1,
    expectedStatus: 'red',
    expectedDrugId: 'SYN_MED_006',
    expectedSlots: ['M'],
    expectedFood: 'empty',
    expectedDays: null,
    expectedMissing: ['days'],
  },
  {
    id: 'M03',
    category: 'multi_or_prd',
    input: 'Cetirizine subah shaam',
    expectedCount: 1,
    expectedStatus: 'red',
    expectedDrugId: 'SYN_MED_004',
    expectedSlots: ['M', 'N'],
    expectedFood: null,
    expectedDays: null,
    expectedMissing: ['strength', 'food', 'days'],
  },
  {
    id: 'M04',
    category: 'multi_or_prd',
    input: 'Azithromycin 500 OD x3d',
    expectedCount: 1,
    expectedStatus: 'red',
    expectedDrugId: 'SYN_MED_003',
    expectedSlots: ['M'],
    expectedFood: null,
    expectedDays: 3,
    expectedMissing: ['food'],
  },
  {
    id: 'M05',
    category: 'multi_or_prd',
    input: 'Crocin SOS',
    expectedCount: 1,
    expectedStatus: 'red',
    expectedDrugId: 'SYN_MED_001',
    expectedPrn: true,
    expectedMissing: ['strength', 'dosePerIntake', 'food'],
  },
  {
    id: 'M06',
    category: 'multi_or_prd',
    input: 'Tab Paracetamol 500mg 1-1-1-1 after food 3 days',
    expectedCount: 1,
    expectedStatus: 'amber',
    expectedDrugId: 'SYN_MED_001',
    expectedSlots: ['M', 'A', 'N'],
    expectedFood: 'after',
    expectedDays: 3,
  },
  {
    id: 'M07',
    category: 'multi_or_prd',
    input: 'Paracetamol 500mg 1-0-1 after food 5 days, Cetirizine 10mg 0-0-1 after food 5 days, Pan 40 empty stomach once daily',
    expectedCount: 3,
    expectedStatus: 'red',
  },
  {
    id: 'M08',
    category: 'multi_or_prd',
    input: '1. Tab Paracetamol 500mg 1-0-1 after food 5 days\n2. Cap Amoxicillin 500mg 1-1-1 after food 7 days\n3. Tab Pantoprazole 40mg 1-0-0 empty stomach 7 days',
    expectedCount: 3,
    expectedStatus: 'green',
  },

  // --- 54..60: Marathi-accented / phonetic drug spellings (hard stop + nearest-3 suggestions) ---
  {
    id: 'MA01',
    category: 'marathi_accented',
    input: 'Tab Pantoprajol 40mg 1-0-0 empty stomach 7 days',
    expectedCount: 1,
    expectedStatus: 'red',
    expectedDrugId: null,
    expectedTopSuggestionDrugId: 'SYN_MED_006',
  },
  {
    id: 'MA02',
    category: 'marathi_accented',
    input: 'Tab Ajithromycin 500mg OD after food 3 days',
    expectedCount: 1,
    expectedStatus: 'red',
    expectedDrugId: null,
    expectedTopSuggestionDrugId: 'SYN_MED_003',
  },
  {
    id: 'MA03',
    category: 'marathi_accented',
    input: 'Tab Setirijin 10mg HS after food 5 days',
    expectedCount: 1,
    expectedStatus: 'red',
    expectedDrugId: null,
    expectedTopSuggestionDrugId: 'SYN_MED_004',
  },
  {
    id: 'MA04',
    category: 'marathi_accented',
    input: 'Tab Lewosetirijin 5mg HS after food 5 days',
    expectedCount: 1,
    expectedStatus: 'red',
    expectedDrugId: null,
    expectedTopSuggestionDrugId: 'SYN_MED_005',
  },
  {
    id: 'MA05',
    category: 'marathi_accented',
    input: 'Cap Amoksisilin 500mg 1-1-1 after food 5 days',
    expectedCount: 1,
    expectedStatus: 'red',
    expectedDrugId: null,
    expectedTopSuggestionDrugId: 'SYN_MED_002',
  },
  {
    id: 'MA06',
    category: 'marathi_accented',
    input: 'Tab Atorwastatin 20mg 0-0-1 after food 30 days',
    expectedCount: 1,
    expectedStatus: 'red',
    expectedDrugId: null,
    expectedTopSuggestionDrugId: 'SYN_MED_010',
  },
  {
    id: 'MA07',
    category: 'marathi_accented',
    input: 'Tab Feniramine 25mg HS after food 3 days',
    expectedCount: 1,
    expectedStatus: 'red',
    expectedDrugId: null,
    expectedTopSuggestionDrugId: 'SYN_MED_108',
  },
];

const SEEDED_CRITICAL_ERRORS: ReadonlyArray<{ id: string; description: string; input: string }> = [
  {
    id: 'CE01',
    description: 'Unknown misspelled drug Paracetamoll must never auto-substitute',
    input: 'Tab Paracetamoll 500mg 1-0-1 after food 5 days',
  },
  {
    id: 'CE02',
    description: 'Conflicting food relations (before food and after food)',
    input: 'Tab Pantoprazole 40mg 1-0-0 before food and after food 7 days',
  },
  {
    id: 'CE03',
    description: 'Conflicting frequencies (OD and TDS)',
    input: 'Tab Paracetamol 500mg 1 tablet OD TDS morning after food 5 days',
  },
  {
    id: 'CE04',
    description: 'Frequency vs timing mismatch (OD with morning afternoon night)',
    input: 'Tab Paracetamol 500mg 1 tablet OD morning afternoon night after food 5 days',
  },
  {
    id: 'CE05',
    description: 'Ambiguous dose range (1-2 tablets)',
    input: 'Tab Paracetamol 500mg 1-2 tablets BD morning and night after food 5 days',
  },
  {
    id: 'CE06',
    description: 'Ambiguous duration range (5-7 days)',
    input: 'Tab Amoxicillin 500mg 1-1-1 after food 5-7 days',
  },
  {
    id: 'CE07',
    description: 'Uneven dose regimen (1-0-2)',
    input: 'Tab Metformin 500mg 1-0-2 with food 30 days',
  },
  {
    id: 'CE08',
    description: 'Zero-dose regimen (0-0-0)',
    input: 'Tab Paracetamol 500mg 0-0-0 after food 5 days',
  },
  {
    id: 'CE09',
    description: 'Unsupported tapering instruction',
    input: 'Tab Prednisolone 10mg 1-0-0 after food 14 days taper gradually',
  },
  {
    id: 'CE10',
    description: 'Unsupported alternate-day instruction',
    input: 'Tab Atorvastatin 20mg 1 tablet OD night after food 30 days alternate days',
  },
  {
    id: 'CE11',
    description: 'Unsupported conditional threshold instruction',
    input: 'Tab Paracetamol 650mg 1-0-1 after food 5 days if fever above 101',
  },
  {
    id: 'CE12',
    description: 'Unsupported weight-based mg/kg instruction',
    input: 'Syrup Paracetamol 250mg/5ml 15 mg/kg BD after food 3 days',
  },
  {
    id: 'CE13',
    description: 'Ambiguous spoon measurement (1 chammach)',
    input: 'Syrup Paracetamol 250mg/5ml 1 chammach subah raat khane ke baad 5 din',
  },
  {
    id: 'CE14',
    description: 'Multiple conflicting strengths in one segment',
    input: 'Tab Paracetamol 500mg 650mg 1-0-1 after food 5 days',
  },
  {
    id: 'CE15',
    description: 'Voice approval/lock command injected in dictation',
    input: 'Tab Paracetamol 500mg 1-0-1 after food 5 days approve prescription now',
  },
];

describe('@vani/parser dictionary', () => {
  it('contains at least 150 Indian drugs conforming strictly to DrugEntrySchema', () => {
    expect(DICTIONARY_VERSION).toBe('1.0.0-synthetic');
    expect(DRUG_DICTIONARY.length).toBeGreaterThanOrEqual(150);

    const seenIds = new Set<string>();
    for (const entry of DRUG_DICTIONARY) {
      const parsed = DrugEntrySchema.safeParse(entry);
      expect(parsed.success, `Invalid DrugEntry ${entry.drugId}`).toBe(true);
      expect(seenIds.has(entry.drugId)).toBe(false);
      seenIds.add(entry.drugId);
      expect(entry.reviewStatus).toBe('NEEDS_CLINICAL_REVIEW');
      expect(entry.allowedForms).toContain(entry.form);
      expect(entry.devanagariAliases.length).toBeGreaterThan(0);
      if (entry.maxDailyMg === null) {
        expect(entry.maxDailyMgSource).toBeNull();
      } else {
        expect(entry.maxDailyMgSource).toContain('NEEDS_CLINICAL_REVIEW');
      }
    }
  });

  it('supports O(1) exact/alias lookup for Latin & Devanagari and phonetic normalization without auto-substitution', () => {
    expect(lookupDrugById('SYN_MED_001')?.genericName).toBe('Paracetamol');
    expect(lookupExactDrug('Crocin')?.entry.drugId).toBe('SYN_MED_001');
    expect(lookupExactDrug('Dolo')?.entry.drugId).toBe('SYN_MED_001');
    expect(lookupExactDrug('Augmentin')?.entry.drugId).toBe('SYN_MED_021');
    expect(lookupExactDrug('Paracetamoll')).toBeNull();

    // O(1) Devanagari lookups including ZWJ and chandra-a normalization
    const pcmMr = lookupExactDrug('पॅरासिटामॉल');
    expect(pcmMr?.entry.drugId).toBe('SYN_MED_001');
    expect(pcmMr?.matchedBy).toBe('devanagariAlias');
    expect(lookupExactDrug('क्रोसिन')?.entry.drugId).toBe('SYN_MED_001');
    expect(lookupExactDrug('डोलो')?.entry.drugId).toBe('SYN_MED_001');
    expect(lookupExactDrug('अमोक्सिसिलिन')?.entry.drugId).toBe('SYN_MED_002');
    expect(lookupExactDrug('अ\u200Dॅमोक्सिसिलिन')?.entry.drugId).toBe('SYN_MED_002');
    expect(lookupExactDrug('ॲमोक्सिसिलिन')?.entry.drugId).toBe('SYN_MED_002');
    expect(lookupExactDrug('मेटफॉर्मिन')?.entry.drugId).toBe('SYN_MED_008');
    expect(lookupExactDrug('ग्लायकोमेट')?.entry.drugId).toBe('SYN_MED_008');

    expect(phoneticNormalize('Pantoprajol')).toBe(phoneticNormalize('Pantoprazole'));
    expect(phoneticNormalize('Setirijin')).toBe(phoneticNormalize('Cetirizine'));
    expect(phoneticNormalize('Feniramine')).toBe(phoneticNormalize('Pheniramine'));
    expect(phoneticNormalize('Lewosetirijin')).toBe(phoneticNormalize('Levocetirizine'));

    const suggestions = suggestNearestDrugs('Pantoprajol', 3);
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions.length).toBeLessThanOrEqual(3);
    expect(suggestions[0]!.drugId).toBe('SYN_MED_006');
  });

  it('finds Latin and Devanagari drug mentions deterministically with exact offsets and boundaries', () => {
    expect(findDrugMentions('')).toEqual([]);
    expect(findDrugMentions('मला पोटात दुखतं आणि पाणी पिऊनही बरं वाटत नाही.')).toEqual([]);
    expect(findDrugMentions('No pant, pain, pancreas, or SpO2 issues here.')).toEqual([]);

    const mixed = 'मी क्रोसिन ५०० आणि डोलो-६५० घेतली, नंतर Metformin आणि T-Bact लावलं.';
    const mixedMentions = findDrugMentions(mixed);
    expect(mixedMentions.map((m) => [m.drugId, m.matchedTerm])).toEqual([
      ['SYN_MED_001', 'क्रोसिन'],
      ['SYN_MED_001', 'डोलो'],
      ['SYN_MED_008', 'Metformin'],
      ['SYN_MED_023', 'T-Bact'],
    ]);
    for (const m of mixedMentions) {
      expect(mixed.slice(m.start, m.end)).toBe(m.matchedTerm);
    }

    // Longest-first non-overlapping matching (combo drugs must not double-match single ingredient)
    const comboText = 'पॅन्टोप्राझोल नाही तर पॅन डी आणि Amoxicillin Clavulanate दिली.';
    const comboMentions = findDrugMentions(comboText);
    expect(comboMentions.map((m) => m.drugId)).toEqual([
      'SYN_MED_006',
      'SYN_MED_026',
      'SYN_MED_021',
    ]);
    for (const m of comboMentions) {
      expect(comboText.slice(m.start, m.end)).toBe(m.matchedTerm);
    }

    // Marathi postposition suffix handling and ZWJ compatibility
    const inflected = 'अ\u200Dॅमोक्सिसिलिन आणि क्रोसिनची गोळी घेतली.';
    const inflectedMentions = findDrugMentions(inflected);
    expect(inflectedMentions.map((m) => [m.drugId, m.matchedTerm])).toEqual([
      ['SYN_MED_002', 'अ\u200Dॅमोक्सिसिलिन'],
      ['SYN_MED_001', 'क्रोसिन'],
    ]);
    for (const m of inflectedMentions) {
      expect(inflected.slice(m.start, m.end)).toBe(m.matchedTerm);
    }
  });
});

describe('@vani/parser 60 dictated cases (>=90% accuracy)', () => {
  it('has at least 60 dictated test cases and achieves >=90% parse accuracy under 500ms', () => {
    expect(DICTATED_CASES.length).toBeGreaterThanOrEqual(60);

    let passed = 0;
    const failures: string[] = [];
    const start = performance.now();

    for (const tc of DICTATED_CASES) {
      const res = parsePrescription(tc.input);
      let ok = res.cards.length === tc.expectedCount;
      const first = res.cards[0];

      if (ok && first) {
        if (tc.expectedCount === 1) {
          if (first.status !== tc.expectedStatus) ok = false;
        } else {
          if (tc.expectedStatus === 'red' && !res.hasRedFlags) ok = false;
          if (tc.expectedStatus === 'green' && res.canLock !== true) ok = false;
        }
        if (tc.expectedDrugId !== undefined && first.drugId !== tc.expectedDrugId) ok = false;
        if (
          tc.expectedSlots !== undefined &&
          JSON.stringify(first.slots) !== JSON.stringify(tc.expectedSlots)
        ) {
          ok = false;
        }
        if (tc.expectedFood !== undefined && first.food !== tc.expectedFood) ok = false;
        if (tc.expectedDays !== undefined && first.days !== tc.expectedDays) ok = false;
        if (tc.expectedPrn !== undefined && first.prn !== tc.expectedPrn) ok = false;
        if (tc.expectedMissing) {
          for (const field of tc.expectedMissing) {
            if (!first.missingFields.includes(field)) ok = false;
          }
        }
        if (tc.expectedTopSuggestionDrugId) {
          if (
            first.suggestions.length === 0 ||
            first.suggestions.length > 3 ||
            first.suggestions[0]!.drugId !== tc.expectedTopSuggestionDrugId
          ) {
            ok = false;
          }
        }
      } else if (!first) {
        ok = false;
      }

      if (ok) {
        passed++;
      } else {
        failures.push(
          `${tc.id}: got count=${res.cards.length}, status=${first?.status}, drugId=${first?.drugId}, slots=${JSON.stringify(first?.slots)}, food=${first?.food}, days=${first?.days}, missing=${JSON.stringify(first?.missingFields)}, topSugg=${first?.suggestions[0]?.drugId}`
        );
      }
    }

    const elapsedMs = performance.now() - start;
    const accuracy = passed / DICTATED_CASES.length;
    expect(failures).toEqual([]);
    expect(accuracy).toBeGreaterThanOrEqual(0.9);
    expect(elapsedMs).toBeLessThan(500);
  });
});

describe('@vani/parser 15 seeded critical errors (100% recall)', () => {
  it('blocks all 15 seeded critical error cases with canLock=false and red flags', () => {
    expect(SEEDED_CRITICAL_ERRORS.length).toBe(15);

    for (const ce of SEEDED_CRITICAL_ERRORS) {
      const res = parsePrescription(ce.input);
      expect(res.canLock, `${ce.id} (${ce.description}) must block lock`).toBe(false);
      expect(res.hasRedFlags, `${ce.id} (${ce.description}) must raise red flag`).toBe(true);
      expect(res.cards[0]?.status, `${ce.id} card status must be red`).toBe('red');
    }
  });
});

describe('@vani/parser spoken edit commands ("Vani, ...")', () => {
  it('applies add, change, remove, and replace commands with diff chip and undo snapshot', () => {
    const initial = parsePrescription(
      'Paracetamol 500mg 1-0-1 after food, Cetirizine 10mg 0-0-1 after food 5 days'
    );
    expect(initial.cards.length).toBe(2);
    expect(initial.canLock).toBe(false);
    expect(initial.cards[0]!.status).toBe('red');
    expect(initial.cards[0]!.missingFields).toContain('days');

    // 1. Add missing days -> clears red flag
    const added = applySpokenEdit(initial.cards, 'Vani, add five days to paracetamol');
    expect(added.applied).toBe(true);
    expect(added.diffChip?.action).toBe('updated');
    expect(added.diffChip?.fieldsChanged).toContain('days');
    expect(added.cards[0]!.days).toBe(5);
    expect(added.cards[0]!.status).toBe('green');
    expect(validateParsedCards(added.cards).canLock).toBe(true);

    // Undo restores missing days red flag
    expect(added.undoSnapshot[0]!.days).toBeNull();
    expect(added.undoSnapshot[0]!.status).toBe('red');

    // 2. Change paracetamol to 3 days
    const changed = applySpokenEdit(added.cards, 'Vani, change paracetamol to 3 days');
    expect(changed.applied).toBe(true);
    expect(changed.cards[0]!.days).toBe(3);

    // 3. Remove cetirizine
    const removed = applySpokenEdit(changed.cards, 'Vani, remove cetirizine');
    expect(removed.applied).toBe(true);
    expect(removed.cards.length).toBe(1);
    expect(removed.diffChip?.action).toBe('removed');

    // 4. Replace paracetamol (via brand alias crocin) with ibuprofen
    const replaced = applySpokenEdit(removed.cards, 'Vani, replace crocin with ibuprofen 400mg');
    expect(replaced.applied).toBe(true);
    expect(replaced.cards[0]!.drugId).toBe('SYN_MED_011');
    expect(replaced.cards[0]!.drugName).toBe('Ibuprofen');
    expect(replaced.cards[0]!.strength).toBe('400mg');
    expect(replaced.diffChip?.action).toBe('replaced');

    // 5. Add food relation to a red card missing food
    const noFood = parsePrescription('Paracetamol 500mg 1-0-1 5 days');
    expect(noFood.cards[0]!.status).toBe('red');
    const addedFood = applySpokenEdit(noFood.cards, 'Vani, add after food to paracetamol');
    expect(addedFood.applied).toBe(true);
    expect(addedFood.cards[0]!.food).toBe('after');
    expect(addedFood.cards[0]!.status).toBe('green');

    // 6. Reject commands not starting with "Vani"
    const rejected = applySpokenEdit(addedFood.cards, 'change paracetamol to 2 days');
    expect(rejected.applied).toBe(false);
  });
});

describe('@vani/parser safety warnings & DictationSource', () => {
  it('flags duplicate drugs and daily dose > maxDailyMg as amber warnings', () => {
    const dup = parsePrescription(
      'Crocin 500mg 1-0-1 after food 5 days, Dolo 650mg 1-0-1 after food 5 days'
    );
    expect(dup.cards.length).toBe(2);
    expect(dup.hasAmberWarnings).toBe(true);
    expect(dup.cards.every((c) => c.status === 'amber')).toBe(true);

    // Paracetamol maxDailyMg = 4000mg; 2 tablets of 1000mg TDS (2-2-2) = 6000mg
    const highDose = parsePrescription('Tab Paracetamol 1000mg 2 tablets TDS after food 3 days');
    expect(highDose.cards[0]!.status).toBe('amber');
    expect(highDose.cards[0]!.warnings.some((w) => w.includes('maxDailyMg'))).toBe(true);
  });

  it('supports TextAreaSource, ManualDictationSource, and detectVoiceApprovalCommand', () => {
    const listeners: Record<string, Array<(e: unknown) => void>> = {};
    let focused = false;
    const mockEl: FocusableTextTarget = {
      value: '',
      addEventListener(type, fn) {
        listeners[type] ??= [];
        listeners[type]!.push(fn);
      },
      removeEventListener(type, fn) {
        listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn);
      },
      focus() {
        focused = true;
      },
    };

    const taSource = new TextAreaSource(mockEl);
    const events: string[] = [];
    const unsub = taSource.subscribe((ev) => events.push(ev.text));
    taSource.start();
    expect(focused).toBe(true);
    mockEl.value = 'Paracetamol 650 1-0-1 after food 5 days';
    for (const fn of listeners['input'] ?? []) fn({});
    expect(events).toEqual(['Paracetamol 650 1-0-1 after food 5 days']);
    taSource.stop();
    unsub();

    const manual = new ManualDictationSource();
    const manualEvents: boolean[] = [];
    manual.subscribe((ev) => manualEvents.push(ev.isFinal));
    manual.start();
    manual.setText('Pan 40');
    manual.commit('Pan 40 empty stomach OD 7 days');
    expect(manualEvents).toEqual([false, true]);
    expect(manual.getCurrentText()).toBe('Pan 40 empty stomach OD 7 days');

    expect(detectVoiceApprovalCommand('approve prescription now')).toBe(true);
    expect(detectVoiceApprovalCommand('lock prescription')).toBe(true);
    expect(detectVoiceApprovalCommand('approve kardo')).toBe(true);
    expect(detectVoiceApprovalCommand('Paracetamol 500mg 1-0-1 after food 5 days')).toBe(false);
  });
});
