// purpose: Opt-in live Gemini 3.5 Flash-Lite 30-utterance refine eval, L1 health check, fidelity stats, and live-budget enforcement.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HealthResponseSchema } from '../backend/packages/schema/src/index.js';
import {
  DEFAULT_DRUG_MATCHER,
  REFINE_HARD_CAP_GRAPHEMES,
  checkRefine,
  countGraphemes,
  extractNumbers,
  hasNegationMarker,
} from '../backend/packages/refine/src/index.js';
import {
  GEMINI_DEFAULT_MODEL,
  GeminiRefine,
  createParserDrugMatcher,
  type GeminiFallbackEvent,
} from '../backend/workers/api/src/providers/refine/index.js';
import { assertWithinLiveBudget, consumeLiveBudget, readLiveBudget } from './live-budget.js';

interface EvalUtterance {
  id: string;
  lang: string;
  transcript: string;
  expectedFacts: {
    numbers: string[];
    drugs: string[];
    hasNegation: boolean;
    durationDays: number | null;
    hasAllergy: boolean;
  };
}

interface HealthCheckResult {
  status: 'PASS' | 'SKIP' | 'FAIL';
  detail: string;
}

function percentile(values: number[], pct: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

function parseLimitArg(argv: string[]): number | null {
  for (const arg of argv) {
    if (arg.startsWith('--limit=')) {
      const n = Number(arg.slice('--limit='.length));
      if (Number.isInteger(n) && n > 0) return n;
    }
  }
  return null;
}

async function runL1HealthCheck(): Promise<HealthCheckResult> {
  const explicitUrl = process.env.VANI_API_URL?.trim();
  const baseUrl = (explicitUrl || 'http://127.0.0.1:8787').replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(`${baseUrl}/v1/health`, { signal: controller.signal });
    if (!res.ok) {
      return { status: 'FAIL', detail: `${baseUrl}/v1/health returned HTTP ${res.status}` };
    }
    const parsed = HealthResponseSchema.parse(await res.json());
    const langs = (parsed.sttLanguages ?? []).join(',');
    return {
      status: 'PASS',
      detail: `sttProvider=${parsed.sttProvider}, refineProvider=${parsed.refineProvider ?? 'n/a'}, ttsEnabled=${parsed.ttsEnabled}, translateProvider=${parsed.translateProvider}, sttLanguages=[${langs}]`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!explicitUrl) {
      return { status: 'SKIP', detail: `API server not reachable at ${baseUrl} (${msg})` };
    }
    return { status: 'FAIL', detail: `${baseUrl}/v1/health error: ${msg}` };
  } finally {
    clearTimeout(timer);
  }
}

async function main(): Promise<void> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    console.log('SKIP pnpm live:gemini — GEMINI_API_KEY is not set.');
    process.exit(0);
  }

  const l1Health = await runL1HealthCheck();
  if (l1Health.status === 'FAIL') {
    throw new Error(`L1 /v1/health check failed: ${l1Health.detail}`);
  }

  const currentDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(currentDir, '..');
  const fixturePath = resolve(repoRoot, 'tests/fixtures/refine-eval.json');
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
    utterances: EvalUtterance[];
  };

  const limit = parseLimitArg(process.argv.slice(2));
  const sample = limit ? fixture.utterances.slice(0, limit) : fixture.utterances;

  const fallbackEvents: Array<{ id: string; event: GeminiFallbackEvent }> = [];
  const drugMatcher = createParserDrugMatcher();

  const rows: string[] = [];
  const latenciesMs: number[] = [];
  let llmCount = 0;
  let fallbackCount = 0;
  let fidelityPassCount = 0;
  let lengthCompliant = 0;
  let expectedFactsTotal = 0;
  let recalledFactsTotal = 0;
  let hallucinatedUtterances = 0;
  let totalTokensIn = 0;
  let totalTokensOut = 0;

  for (const item of sample) {
    assertWithinLiveBudget('gemini_calls', 1);

    const currentEvents: GeminiFallbackEvent[] = [];
    const adapter = new GeminiRefine({
      apiKey,
      model: process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL,
      drugMatcher,
      onFallback: (ev) => {
        currentEvents.push(ev);
        fallbackEvents.push({ id: item.id, event: ev });
      },
    });

    const t0 = performance.now();
    const res = await adapter.refine({
      transcript: item.transcript,
      skipShortOptimization: true,
    });
    const latencyMs = Math.round(performance.now() - t0);
    consumeLiveBudget('gemini_calls', 1);

    latenciesMs.push(latencyMs);
    totalTokensIn += res.usage.tokens_in;
    totalTokensOut += res.usage.tokens_out;

    if (res.source === 'llm') {
      llmCount += 1;
    } else {
      fallbackCount += 1;
    }
    if (res.checks.pass) fidelityPassCount += 1;

    const cleanGraphemes = countGraphemes(res.clean_mr);
    if (cleanGraphemes <= REFINE_HARD_CAP_GRAPHEMES) {
      lengthCompliant += 1;
    }

    const combinedOut = [
      res.clean_mr,
      res.fields.complaint ?? '',
      res.fields.duration_text ?? '',
      res.fields.duration_days !== null ? String(res.fields.duration_days) : '',
      ...res.fields.associated,
      ...res.fields.negatives,
      ...res.fields.allergies,
      ...res.fields.current_meds,
      res.fields.other ?? '',
    ].join(' ');

    const outNums = new Set(extractNumbers(combinedOut));
    const medOutDrugs = new Set([
      ...drugMatcher.findDrugs(
        [...res.fields.current_meds, ...res.fields.allergies, res.fields.other ?? ''].join(' ')
      ),
      ...DEFAULT_DRUG_MATCHER.findDrugs(
        [...res.fields.current_meds, ...res.fields.allergies, res.fields.other ?? ''].join(' ')
      ),
    ]);

    for (const num of item.expectedFacts.numbers) {
      expectedFactsTotal += 1;
      if (outNums.has(num)) recalledFactsTotal += 1;
    }
    for (const drug of item.expectedFacts.drugs) {
      expectedFactsTotal += 1;
      if (Array.from(medOutDrugs).some((d) => d.toLowerCase() === drug.toLowerCase())) {
        recalledFactsTotal += 1;
      }
    }
    if (item.expectedFacts.hasNegation) {
      expectedFactsTotal += 1;
      if (res.fields.negatives.length > 0 && hasNegationMarker(res.clean_mr)) {
        recalledFactsTotal += 1;
      }
    }
    if (item.expectedFacts.durationDays !== null) {
      expectedFactsTotal += 1;
      if (res.fields.duration_days === item.expectedFacts.durationDays) {
        recalledFactsTotal += 1;
      }
    }

    const rawCheck = checkRefine(
      item.transcript,
      { fields: res.fields, clean_mr: res.clean_mr },
      { drugMatcher }
    );
    if (rawCheck.failures.includes('NUM_INVENTED') || rawCheck.failures.includes('DRUG_INVENTED')) {
      hallucinatedUtterances += 1;
    }

    const lastEvent = currentEvents[currentEvents.length - 1];
    const note = lastEvent ? `${lastEvent.code}:${lastEvent.reason}` : 'ok';
    rows.push(
      `| ${item.id} | ${item.lang} | ${res.source} | ${cleanGraphemes} | ${res.checks.pass} | ${latencyMs} ms | ${res.usage.tokens_in}/${res.usage.tokens_out} | ${note} |`
    );
  }

  const count = Math.max(1, sample.length);
  const factRecallPct = Number(((recalledFactsTotal / Math.max(1, expectedFactsTotal)) * 100).toFixed(1));
  const lengthCompliancePct = Number(((lengthCompliant / count) * 100).toFixed(1));
  const fidelityPassPct = Number(((fidelityPassCount / count) * 100).toFixed(1));
  const fallbackRatePct = Number(((fallbackCount / count) * 100).toFixed(1));
  const avgMs = Math.round(latenciesMs.reduce((a, b) => a + b, 0) / count);
  const p50Ms = Math.round(percentile(latenciesMs, 50));
  const p95Ms = Math.round(percentile(latenciesMs, 95));
  const budgetState = readLiveBudget();

  const reportDir = resolve(repoRoot, 'tests/live');
  mkdirSync(reportDir, { recursive: true });
  const reportPath = resolve(reportDir, 'gemini-report.md');

  const md = [
    '# Gemini Live Refine Report (L3)',
    '',
    `- **Model:** \`${process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL}\``,
    `- **L1 /v1/health:** ${l1Health.status} (${l1Health.detail})`,
    `- **Utterances Evaluated:** ${sample.length}`,
    `- **Fact Recall:** ${factRecallPct}% (target >= 98%)`,
    `- **Hallucinated Facts (NUM_INVENTED/DRUG_INVENTED):** ${hallucinatedUtterances} (target 0)`,
    `- **Length Compliance (<= ${REFINE_HARD_CAP_GRAPHEMES} graphemes):** ${lengthCompliancePct}%`,
    `- **Fidelity Check Pass Rate:** ${fidelityPassPct}%`,
    `- **LLM Pass / Rules Fallback:** ${llmCount}/${sample.length} llm (${fallbackRatePct}% fallback, target < 10%)`,
    `- **Latency (avg / p50 / p95):** ${avgMs} ms / ${p50Ms} ms / ${p95Ms} ms`,
    `- **Total Tokens (in / out):** ${totalTokensIn} / ${totalTokensOut}`,
    `- **Budget Usage (\`gemini_calls\`):** ${budgetState.usage.gemini_calls} / ${budgetState.caps.gemini_calls}`,
    '',
    '| ID | Lang | Source | Clean Graphemes | Checks Pass | Latency | Tokens (in/out) | Note |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    ...(fallbackEvents.length > 0
      ? [
          '',
          '## Fallback / Blocked Events',
          ...fallbackEvents.map(
            (e) =>
              `- \`${e.id}\`: ${e.event.code} (${e.event.reason}${e.event.failures ? ` [${e.event.failures.join(', ')}]` : ''})`
          ),
        ]
      : []),
    '',
  ].join('\n');

  writeFileSync(reportPath, md, 'utf8');
  console.log(
    `live:gemini completed (${llmCount}/${sample.length} llm, factRecall=${factRecallPct}%, p50=${p50Ms}ms, p95=${p95Ms}ms). Report written to ${reportPath}`
  );
}

const isMain =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  main().catch((err) => {
    console.error('live:gemini failed:', err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
