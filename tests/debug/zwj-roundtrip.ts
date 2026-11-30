// purpose: Deterministic offline check for ZWJ (U+200D) and ZWNJ (U+200C) roundtrip across STT normalize, refine, parser, and DB storage.
import { normalizeTranscript } from '../../backend/workers/api/src/providers/stt/normalize.js';
import { normalizeDevanagariDigits } from '../../backend/packages/templates/src/intake-mapper.js';
import { normalizeRefineText } from '../../backend/packages/refine/src/rules-refine.js';
import { DEFAULT_DRUG_MATCHER } from '../../backend/packages/refine/src/checks.js';
import { lookupExactDrug } from '../../backend/packages/parser/src/dictionary.js';

const samples = [
  'मला अ\u200Dॅलर्जी आणि पुण्यार्\u200Dया डॉक्टरांची गोळी आहे.',
  'अ\u200Dॅमोक्सिसिलिन आणि पेनिसिलिन\u200Cची अ\u200Dॅलर्जी',
  'सूर्\u200Dया किंवा दुपार्\u200Dया वेळेस २ गोळ्या',
];

const results = samples.map((s) => {
  const sttNorm = normalizeTranscript({ text: s, durationSec: 2 });
  // Client speechService.ts returns (res.normalizedText ?? res.text).trim()
  const clientVisible = (sttNorm.normalizedText ?? sttNorm.text).trim();
  const dbTranscriptRawFromClient = clientVisible;
  const dbTranscriptNormFromClient = normalizeDevanagariDigits(clientVisible).normalize('NFC').trim();
  const dbTranscriptNormIfRawKept = normalizeDevanagariDigits(s).normalize('NFC').trim();

  return {
    input: s,
    inputHasZWJ: s.includes('\u200D'),
    inputHasZWNJ: s.includes('\u200C'),
    sttRawTextHasZWJ: sttNorm.text.includes('\u200D'),
    sttNormalizedTextHasZWJ: sttNorm.normalizedText.includes('\u200D'),
    sttNormalizedTextHasZWNJ: sttNorm.normalizedText.includes('\u200C'),
    sttNormalizedText: sttNorm.normalizedText,
    dbRawFromClientHasZWJ: dbTranscriptRawFromClient.includes('\u200D'),
    dbNormFromClientHasZWJ: dbTranscriptNormFromClient.includes('\u200D'),
    dbNormIfRawKeptHasZWJ: dbTranscriptNormIfRawKept.includes('\u200D'),
    refineDirectHasZWJ: normalizeRefineText(s).includes('\u200D'),
    refineAfterSttHasZWJ: normalizeRefineText(clientVisible).includes('\u200D'),
    drugsDirect: DEFAULT_DRUG_MATCHER.findDrugs(s),
    drugsAfterStt: DEFAULT_DRUG_MATCHER.findDrugs(clientVisible),
  };
});

const exactDrugWithZwj = lookupExactDrug('अ\u200Dॅमोक्सिसिलिन')?.entry.drugId ?? null;
const exactDrugStripped = lookupExactDrug('अॅमोक्सिसिलिन')?.entry.drugId ?? null;

console.log(JSON.stringify({ results, exactDrugWithZwj, exactDrugStripped }, null, 2));
