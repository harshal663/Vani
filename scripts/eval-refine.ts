// purpose: Offline evaluation harness comparing RulesRefine and MockRefine across refine-eval.json and optional live transcript fixtures.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_DRUG_MATCHER,
  MockRefine,
  REFINE_HARD_CAP_GRAPHEMES,
  checkRefine,
  countGraphemes,
  extractNumbers,
  hasNegationMarker,
  rulesRefine,
  shouldSkipLlmRefine,
} from '../backend/packages/refine/src/index.js';
import { createParserDrugMatcher } from '../backend/workers/api/src/providers/refine/index.js';

interface EvalUtterance {
  id: string;
  lang: 'mr' | 'hi' | 'en' | 'mixed';
  transcript: string;
  mockFixtureId?: string;
  expectedFacts: {
    numbers: string[];
    drugs: string[];
    hasNegation: boolean;
    durationDays: number | null;
    hasAllergy: boolean;
  };
  reviewStatus?: string;
}

interface EvalFixtureFile {
  version: string;
  utterances: EvalUtterance[];
}

function loadEvalUtterances(repoRoot: string): EvalUtterance[] {
  const fixturePath = resolve(repoRoot, 'tests/fixtures/refine-eval.json');
  const parsed = JSON.parse(readFileSync(fixturePath, 'utf8')) as EvalFixtureFile;
  const list: EvalUtterance[] = [...parsed.utterances];

  const liveDir = resolve(repoRoot, 'tests/live/transcripts');
  if (existsSync(liveDir)) {
    const files = readdirSync(liveDir).filter((f) => f.endsWith('.json')).sort();
    for (const file of files) {
      const content = JSON.parse(readFileSync(join(liveDir, file), 'utf8')) as
        | EvalUtterance
        | EvalUtterance[]
        | { utterances?: EvalUtterance[] };
      if (Array.isArray(content)) {
        list.push(...content);
      } else if ('utterances' in content && Array.isArray(content.utterances)) {
        list.push(...content.utterances);
      } else if ('transcript' in content) {
        list.push(content as EvalUtterance);
      }
    }
  }

  return list;
}

function evaluateMode(
  mode: 'RulesRefine' | 'MockRefine',
  utterances: EvalUtterance[]
) {
  const drugMatcher = createParserDrugMatcher();
  const mock = new MockRefine({ drugMatcher });

  let expectedFactsTotal = 0;
  let recalledFactsTotal = 0;
  let hallucinatedUtterances = 0;
  let lengthCompliant = 0;
  let fallbackCount = 0;
  let tokensInTotal = 0;
  let tokensOutTotal = 0;
  let totalLatencyMs = 0;
  let fidelityPassCount = 0;

  for (const item of utterances) {
    const start = performance.now();
    let source: string;
    let cleanMr: string;
    let fields;
    let checks;
    let tokensIn = 0;
    let tokensOut = 0;
    let fellBack = false;

    if (mode === 'RulesRefine') {
      const shortSkip = shouldSkipLlmRefine(item.transcript);
      const res = rulesRefine(
        { transcript: item.transcript },
        { source: shortSkip ? 'rules-short' : 'rules', drugMatcher }
      );
      source = res.source;
      cleanMr = res.clean_mr;
      fields = res.fields;
      checks = res.checks;
      tokensIn = res.usage.tokens_in;
      tokensOut = res.usage.tokens_out;
      fellBack = res.source === 'rules';
    } else {
      const res = mock.refine({
        transcript: item.transcript,
        fixtureId: item.mockFixtureId,
        skipShortOptimization: Boolean(item.mockFixtureId),
      });
      source = res.source;
      cleanMr = res.clean_mr;
      fields = res.fields;
      checks = res.checks;
      tokensIn = res.usage.tokens_in;
      tokensOut = res.usage.tokens_out;
      fellBack = Boolean(res.candidateFailedCodes && res.candidateFailedCodes.length > 0);
    }

    const elapsed = performance.now() - start;
    totalLatencyMs += elapsed;
    tokensInTotal += tokensIn;
    tokensOutTotal += tokensOut;

    if (fellBack) fallbackCount += 1;
    if (checks.pass) fidelityPassCount += 1;
    if (countGraphemes(cleanMr) <= REFINE_HARD_CAP_GRAPHEMES) {
      lengthCompliant += 1;
    }

    const combinedOut = [
      cleanMr,
      fields.complaint ?? '',
      fields.duration_text ?? '',
      fields.duration_days !== null ? String(fields.duration_days) : '',
      ...fields.associated,
      ...fields.negatives,
      ...fields.allergies,
      ...fields.current_meds,
      fields.other ?? '',
    ].join(' ');

    const outNums = new Set(extractNumbers(combinedOut));
    const medOutDrugs = new Set(
      [...drugMatcher.findDrugs([...fields.current_meds, ...fields.allergies, fields.other ?? ''].join(' ')),
       ...DEFAULT_DRUG_MATCHER.findDrugs([...fields.current_meds, ...fields.allergies, fields.other ?? ''].join(' '))]
    );

    for (const num of item.expectedFacts.numbers) {
      expectedFactsTotal += 1;
      if (outNums.has(num)) recalledFactsTotal += 1;
    }
    for (const drug of item.expectedFacts.drugs) {
      expectedFactsTotal += 1;
      const found = Array.from(medOutDrugs).some((d) => d.toLowerCase() === drug.toLowerCase());
      if (found) recalledFactsTotal += 1;
    }
    if (item.expectedFacts.hasNegation) {
      expectedFactsTotal += 1;
      if (fields.negatives.length > 0 && hasNegationMarker(cleanMr)) {
        recalledFactsTotal += 1;
      }
    }
    if (item.expectedFacts.durationDays !== null) {
      expectedFactsTotal += 1;
      if (fields.duration_days === item.expectedFacts.durationDays) {
        recalledFactsTotal += 1;
      }
    }

    const rawCheck = checkRefine(item.transcript, { fields, clean_mr: cleanMr }, { drugMatcher });
    if (rawCheck.failures.includes('NUM_INVENTED') || rawCheck.failures.includes('DRUG_INVENTED')) {
      hallucinatedUtterances += 1;
    }
    void source;
  }

  const count = Math.max(1, utterances.length);
  const estCharsTokens = Math.round(
    utterances.reduce((sum, u) => sum + u.transcript.length, 0) / 4
  );

  return {
    mode,
    utterances: utterances.length,
    factRecallPct: Number(((recalledFactsTotal / Math.max(1, expectedFactsTotal)) * 100).toFixed(1)),
    hallucinatedFactsCount: hallucinatedUtterances,
    lengthCompliancePct: Number(((lengthCompliant / count) * 100).toFixed(1)),
    fidelityPassPct: Number(((fidelityPassCount / count) * 100).toFixed(1)),
    fallbackRatePct: Number(((fallbackCount / count) * 100).toFixed(1)),
    avgLatencyMs: Number((totalLatencyMs / count).toFixed(3)),
    tokensIn: tokensInTotal,
    tokensOut: tokensOutTotal,
    estimatedLlmTokensIfAllSent: estCharsTokens,
  };
}

function main() {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(currentDir, '..');
  const utterances = loadEvalUtterances(repoRoot);

  const rulesSummary = evaluateMode('RulesRefine', utterances);
  const mockSummary = evaluateMode('MockRefine', utterances);

  console.log(`Vani Refine Eval Harness (${utterances.length} utterances)`);
  console.table([rulesSummary, mockSummary]);

  if (rulesSummary.lengthCompliancePct < 100 || mockSummary.lengthCompliancePct < 100) {
    process.exitCode = 1;
  }
  if (rulesSummary.hallucinatedFactsCount > 0 || mockSummary.hallucinatedFactsCount > 0) {
    process.exitCode = 1;
  }
}

main();
