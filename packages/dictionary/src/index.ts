import { DICTIONARY_VERSION } from '@vani/shared';
import type { DictionarySuggestion, MedicineForm, QuantityUnit } from '@vani/schema';

export interface SyntheticMedicineEntry {
  medicineId: string;
  displayName: string;
  marathiDisplayName: string;
  genericName: string;
  aliases: string[];
  forms: MedicineForm[];
  availableStrengths: string[];
  defaultUnitByForm: Partial<Record<MedicineForm, QuantityUnit>>;
  syntheticOnly: true;
}

/**
 * Synthetic medicine dictionary for development and demonstration ONLY.
 * Must be replaced by a professionally reviewed clinical formulary before real medical use.
 */
export const SYNTHETIC_MEDICINE_DICTIONARY: readonly SyntheticMedicineEntry[] = [
  {
    medicineId: 'SYN_MED_001',
    displayName: 'Paracetamol',
    marathiDisplayName: 'पॅरासिटामॉल',
    genericName: 'Paracetamol',
    aliases: ['pcm', 'dolo', 'crocin', 'calpol', 'acetaminophen', 'para'],
    forms: ['tablet', 'syrup', 'suspension', 'drops'],
    availableStrengths: ['500mg', '650mg', '250mg/5ml', '125mg/5ml', '100mg/ml'],
    defaultUnitByForm: { tablet: 'tablet', syrup: 'ml', suspension: 'ml', drops: 'drop' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_002',
    displayName: 'Amoxicillin',
    marathiDisplayName: 'अ‍ॅमोक्सिसिलिन',
    genericName: 'Amoxicillin',
    aliases: ['amox', 'mox', 'novamox', 'almox'],
    forms: ['capsule', 'tablet', 'syrup', 'suspension'],
    availableStrengths: ['250mg', '500mg', '125mg/5ml', '250mg/5ml'],
    defaultUnitByForm: { capsule: 'capsule', tablet: 'tablet', syrup: 'ml', suspension: 'ml' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_003',
    displayName: 'Azithromycin',
    marathiDisplayName: 'अ‍ॅझिथ्रोमायसिन',
    genericName: 'Azithromycin',
    aliases: ['azithro', 'azee', 'azithral', 'zithromax'],
    forms: ['tablet', 'suspension', 'syrup'],
    availableStrengths: ['250mg', '500mg', '200mg/5ml'],
    defaultUnitByForm: { tablet: 'tablet', suspension: 'ml', syrup: 'ml' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_004',
    displayName: 'Cetirizine',
    marathiDisplayName: 'सेटिरिझिन',
    genericName: 'Cetirizine',
    aliases: ['ctz', 'cetzine', 'okacet', 'alerid', 'zyrtec'],
    forms: ['tablet', 'syrup'],
    availableStrengths: ['5mg', '10mg', '5mg/5ml'],
    defaultUnitByForm: { tablet: 'tablet', syrup: 'ml' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_005',
    displayName: 'Levocetirizine',
    marathiDisplayName: 'लेव्होसेटिरिझिन',
    genericName: 'Levocetirizine',
    aliases: ['levocet', 'lcz', 'xyzal', '1-al'],
    forms: ['tablet', 'syrup'],
    availableStrengths: ['5mg', '2.5mg/5ml'],
    defaultUnitByForm: { tablet: 'tablet', syrup: 'ml' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_006',
    displayName: 'Pantoprazole',
    marathiDisplayName: 'पॅन्टोप्राझोल',
    genericName: 'Pantoprazole',
    aliases: ['pan', 'pantocid', 'pantodac', 'panto'],
    forms: ['tablet', 'capsule'],
    availableStrengths: ['20mg', '40mg'],
    defaultUnitByForm: { tablet: 'tablet', capsule: 'capsule' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_007',
    displayName: 'Omeprazole',
    marathiDisplayName: 'ओमेप्राझोल',
    genericName: 'Omeprazole',
    aliases: ['omez', 'omep', 'ocid'],
    forms: ['capsule', 'tablet'],
    availableStrengths: ['20mg', '40mg'],
    defaultUnitByForm: { capsule: 'capsule', tablet: 'tablet' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_008',
    displayName: 'Metformin',
    marathiDisplayName: 'मेटफॉर्मिन',
    genericName: 'Metformin',
    aliases: ['glycomet', 'glucophage', 'met'],
    forms: ['tablet'],
    availableStrengths: ['500mg', '850mg', '1000mg'],
    defaultUnitByForm: { tablet: 'tablet' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_009',
    displayName: 'Amlodipine',
    marathiDisplayName: 'अ‍ॅम्लोडिपिन',
    genericName: 'Amlodipine',
    aliases: ['amlo', 'amlokind', 'amlopres', 'stamlo'],
    forms: ['tablet'],
    availableStrengths: ['2.5mg', '5mg', '10mg'],
    defaultUnitByForm: { tablet: 'tablet' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_010',
    displayName: 'Atorvastatin',
    marathiDisplayName: 'अ‍ॅटोर्वास्टॅटिन',
    genericName: 'Atorvastatin',
    aliases: ['atorva', 'lipitor', 'tonact', 'storvas'],
    forms: ['tablet'],
    availableStrengths: ['10mg', '20mg', '40mg'],
    defaultUnitByForm: { tablet: 'tablet' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_011',
    displayName: 'Ibuprofen',
    marathiDisplayName: 'आयबुप्रोफेन',
    genericName: 'Ibuprofen',
    aliases: ['brufen', 'ibu', 'advil'],
    forms: ['tablet', 'syrup', 'suspension'],
    availableStrengths: ['200mg', '400mg', '100mg/5ml'],
    defaultUnitByForm: { tablet: 'tablet', syrup: 'ml', suspension: 'ml' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_012',
    displayName: 'Montelukast',
    marathiDisplayName: 'मॉन्टेल्युकास्ट',
    genericName: 'Montelukast',
    aliases: ['montair', 'romilast', 'montek'],
    forms: ['tablet'],
    availableStrengths: ['4mg', '5mg', '10mg'],
    defaultUnitByForm: { tablet: 'tablet' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_013',
    displayName: 'Salbutamol',
    marathiDisplayName: 'साल्ब्युटामॉल',
    genericName: 'Salbutamol',
    aliases: ['asthalin', 'albuterol', 'ventolin'],
    forms: ['inhaler', 'syrup', 'tablet'],
    availableStrengths: ['100mcg', '2mg/5ml', '2mg', '4mg'],
    defaultUnitByForm: { inhaler: 'puff', syrup: 'ml', tablet: 'tablet' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_014',
    displayName: 'Oral Rehydration Salts',
    marathiDisplayName: 'ओआरएस पावडर',
    genericName: 'Oral Rehydration Salts',
    aliases: ['ors', 'electral', 'enerzal'],
    forms: ['sachet'],
    availableStrengths: ['21.8g', '4.2g'],
    defaultUnitByForm: { sachet: 'sachet' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_015',
    displayName: 'Vitamin D3',
    marathiDisplayName: 'व्हिटॅमिन डी३',
    genericName: 'Cholecalciferol',
    aliases: ['cholecalciferol', 'uprise d3', 'd3', 'calcirol'],
    forms: ['capsule', 'sachet', 'drops', 'tablet'],
    availableStrengths: ['60000iu', '1000iu', '2000iu', '800iu/ml'],
    defaultUnitByForm: { capsule: 'capsule', sachet: 'sachet', drops: 'drop', tablet: 'tablet' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_016',
    displayName: 'Ferrous Ascorbate',
    marathiDisplayName: 'आयर्न गोळी',
    genericName: 'Ferrous Ascorbate',
    aliases: ['orofer', 'iron', 'autrin', 'dexorange'],
    forms: ['tablet', 'syrup', 'capsule'],
    availableStrengths: ['100mg', '30mg/5ml'],
    defaultUnitByForm: { tablet: 'tablet', syrup: 'ml', capsule: 'capsule' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_017',
    displayName: 'Calcium Carbonate',
    marathiDisplayName: 'कॅल्शियम गोळी',
    genericName: 'Calcium Carbonate',
    aliases: ['shelcal', 'calcium', 'gemcal'],
    forms: ['tablet', 'syrup'],
    availableStrengths: ['500mg', '250mg'],
    defaultUnitByForm: { tablet: 'tablet', syrup: 'ml' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_018',
    displayName: 'Ondansetron',
    marathiDisplayName: 'ओन्डेनसेट्रॉन',
    genericName: 'Ondansetron',
    aliases: ['emeset', 'ondem', 'vomikind'],
    forms: ['tablet', 'syrup'],
    availableStrengths: ['4mg', '8mg', '2mg/5ml'],
    defaultUnitByForm: { tablet: 'tablet', syrup: 'ml' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_019',
    displayName: 'Diclofenac',
    marathiDisplayName: 'डायक्लोफेनाक',
    genericName: 'Diclofenac',
    aliases: ['voveran', 'volini', 'diclo'],
    forms: ['tablet', 'gel', 'ointment'],
    availableStrengths: ['50mg', '1%', '75mg'],
    defaultUnitByForm: { tablet: 'tablet', gel: 'application', ointment: 'application' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_020',
    displayName: 'Telmisartan',
    marathiDisplayName: 'टेल्मिसार्टन',
    genericName: 'Telmisartan',
    aliases: ['telma', 'telmikind', 'telsar'],
    forms: ['tablet'],
    availableStrengths: ['20mg', '40mg', '80mg'],
    defaultUnitByForm: { tablet: 'tablet' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_021',
    displayName: 'Amoxicillin Clavulanate',
    marathiDisplayName: 'अ‍ॅमोक्सिसिलिन क्लॅव्हुलानेट',
    genericName: 'Amoxicillin + Clavulanic Acid',
    aliases: ['augmentin', 'moxikind cv', 'clavam', 'amoxyclav'],
    forms: ['tablet', 'syrup', 'suspension'],
    availableStrengths: ['625mg', '375mg', '228.5mg/5ml'],
    defaultUnitByForm: { tablet: 'tablet', syrup: 'ml', suspension: 'ml' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_022',
    displayName: 'Cough Syrup Dextromethorphan',
    marathiDisplayName: 'खोकल्याचे सिरप',
    genericName: 'Dextromethorphan',
    aliases: ['dextromethorphan', 'benadryl dr', 'tusq dx', 'alex'],
    forms: ['syrup'],
    availableStrengths: ['10mg/5ml', '15mg/5ml'],
    defaultUnitByForm: { syrup: 'ml' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_023',
    displayName: 'Mupirocin',
    marathiDisplayName: 'म्युपिरोसिन मलम',
    genericName: 'Mupirocin',
    aliases: ['t-bact', 'tbact', 'bactroban'],
    forms: ['ointment', 'cream'],
    availableStrengths: ['2%'],
    defaultUnitByForm: { ointment: 'application', cream: 'application' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_024',
    displayName: 'Carboxymethylcellulose',
    marathiDisplayName: 'डोळ्याचे थेंब',
    genericName: 'Carboxymethylcellulose',
    aliases: ['refresh tears', 'cmc eye drops', 'lubricating eye drops'],
    forms: ['drops'],
    availableStrengths: ['0.5%', '1%'],
    defaultUnitByForm: { drops: 'drop' },
    syntheticOnly: true,
  },
  {
    medicineId: 'SYN_MED_025',
    displayName: 'Domperidone',
    marathiDisplayName: 'डॉमपेरिडोन',
    genericName: 'Domperidone',
    aliases: ['domstal', 'domdt', 'vomistop'],
    forms: ['tablet', 'suspension'],
    availableStrengths: ['10mg', '1mg/ml'],
    defaultUnitByForm: { tablet: 'tablet', suspension: 'ml' },
    syntheticOnly: true,
  },
] as const;

export function getDictionaryVersion(): string {
  return DICTIONARY_VERSION;
}

export function normalizeMedicineLookupKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ExactMedicineMatch {
  entry: SyntheticMedicineEntry;
  matchedBy: 'displayName' | 'genericName' | 'alias';
  matchedTerm: string;
}

export function lookupExactMedicine(query: string): ExactMedicineMatch | null {
  const norm = normalizeMedicineLookupKey(query);
  if (!norm) return null;

  for (const entry of SYNTHETIC_MEDICINE_DICTIONARY) {
    if (normalizeMedicineLookupKey(entry.displayName) === norm) {
      return { entry, matchedBy: 'displayName', matchedTerm: entry.displayName };
    }
    if (normalizeMedicineLookupKey(entry.genericName) === norm) {
      return { entry, matchedBy: 'genericName', matchedTerm: entry.genericName };
    }
    for (const alias of entry.aliases) {
      if (normalizeMedicineLookupKey(alias) === norm) {
        return { entry, matchedBy: 'alias', matchedTerm: alias };
      }
    }
  }
  return null;
}

export function lookupMedicineById(medicineId: string): SyntheticMedicineEntry | null {
  return SYNTHETIC_MEDICINE_DICTIONARY.find((e) => e.medicineId === medicineId) ?? null;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n]!;
}

/**
 * Computes candidate suggestions ONLY for human doctor confirmation.
 * NEVER used to automatically substitute an unknown medicine name.
 */
export function suggestMedicines(query: string, maxSuggestions = 3): DictionarySuggestion[] {
  const norm = normalizeMedicineLookupKey(query);
  if (norm.length < 2) return [];

  const scored: DictionarySuggestion[] = [];

  for (const entry of SYNTHETIC_MEDICINE_DICTIONARY) {
    const candidates = [entry.displayName, entry.genericName, ...entry.aliases];
    let bestScore = 0;
    let bestReason = '';

    for (const cand of candidates) {
      const cNorm = normalizeMedicineLookupKey(cand);
      if (!cNorm) continue;
      const dist = levenshteinDistance(norm, cNorm);
      const maxLen = Math.max(norm.length, cNorm.length);
      let score = maxLen > 0 ? 1 - dist / maxLen : 0;
      let reason = `Similar spelling to ${cand}`;

      if (cNorm.startsWith(norm) || norm.startsWith(cNorm)) {
        score = Math.max(score, 0.72);
        reason = `Prefix match with ${cand}`;
      }

      if (score > bestScore) {
        bestScore = score;
        bestReason = reason;
      }
    }

    if (bestScore >= 0.45) {
      scored.push({
        medicineId: entry.medicineId,
        displayName: entry.displayName,
        genericName: entry.genericName,
        availableStrengths: [...entry.availableStrengths],
        form: entry.forms[0]!,
        score: Number(bestScore.toFixed(2)),
        reason: `${bestReason} (requires explicit doctor confirmation)`,
      });
    }
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, maxSuggestions);
}

/**
 * Returns all dictionary phrases sorted longest-first for deterministic segment matching.
 */
export function getAllKnownMedicineTerms(): Array<{ term: string; entry: SyntheticMedicineEntry; matchedBy: 'displayName' | 'genericName' | 'alias' }> {
  const list: Array<{ term: string; entry: SyntheticMedicineEntry; matchedBy: 'displayName' | 'genericName' | 'alias' }> = [];
  for (const entry of SYNTHETIC_MEDICINE_DICTIONARY) {
    list.push({ term: normalizeMedicineLookupKey(entry.displayName), entry, matchedBy: 'displayName' });
    const genNorm = normalizeMedicineLookupKey(entry.genericName);
    if (genNorm !== normalizeMedicineLookupKey(entry.displayName)) {
      list.push({ term: genNorm, entry, matchedBy: 'genericName' });
    }
    for (const alias of entry.aliases) {
      list.push({ term: normalizeMedicineLookupKey(alias), entry, matchedBy: 'alias' });
    }
  }
  return list.sort((a, b) => b.term.length - a.term.length);
}
