// purpose: Opt-in live Gemini 3.5 Flash-Lite evaluation script (exits 0 cleanly when GEMINI_API_KEY is absent).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countGraphemes } from '../backend/packages/refine/src/index.js';
import {
  GEMINI_DEFAULT_MODEL,
  GeminiRefine,
  createParserDrugMatcher,
  type GeminiFallbackEvent,
} from '../backend/workers/api/src/providers/refine/index.js';

interface EvalUtterance {
  id: string;
  lang: string;
  transcript: string;
}

async function main() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    console.log('live:gemini skipped (GEMINI_API_KEY not set). Exiting 0.');
    return;
  }

  const currentDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(currentDir, '..');
  const fixturePath = resolve(repoRoot, 'tests/fixtures/refine-eval.json');
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
    utterances: EvalUtterance[];
  };

  const fallbackEvents: Array<{ id: string; event: GeminiFallbackEvent }> = [];
  const drugMatcher = createParserDrugMatcher();

  const sample = fixture.utterances.slice(0, 6);
  const rows: string[] = [];
  let llmCount = 0;
  let fallbackCount = 0;
  let totalLatencyMs = 0;
  let totalTokensIn = 0;
  let totalTokensOut = 0;

  for (const item of sample) {
    let lastEvent: GeminiFallbackEvent | null = null;
    const adapter = new GeminiRefine({
      apiKey,
      model: process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL,
      drugMatcher,
      onFallback: (ev) => {
        lastEvent = ev;
        fallbackEvents.push({ id: item.id, event: ev });
      },
    });

    const t0 = performance.now();
    const res = await adapter.refine({
      transcript: item.transcript,
      skipShortOptimization: true,
    });
    const latencyMs = Math.round(performance.now() - t0);
    totalLatencyMs += latencyMs;
    totalTokensIn += res.usage.tokens_in;
    totalTokensOut += res.usage.tokens_out;

    if (res.source === 'llm') {
      llmCount += 1;
    } else {
      fallbackCount += 1;
    }

    rows.push(
      `| ${item.id} | ${item.lang} | ${res.source} | ${countGraphemes(res.clean_mr)} | ${res.checks.pass} | ${latencyMs} ms | ${res.usage.tokens_in}/${res.usage.tokens_out} | ${lastEvent ? lastEvent.reason : 'ok'} |`
    );
  }

  const reportDir = resolve(repoRoot, 'tests/live');
  mkdirSync(reportDir, { recursive: true });
  const reportPath = resolve(reportDir, 'gemini-report.md');

  const md = [
    '# Gemini Live Refine Report',
    '',
    `- **Model:** \`${process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL}\``,
    `- **Samples:** ${sample.length}`,
    `- **LLM Pass Rate:** ${llmCount}/${sample.length}`,
    `- **Fallback Count:** ${fallbackCount}/${sample.length}`,
    `- **Avg Latency:** ${Math.round(totalLatencyMs / Math.max(1, sample.length))} ms`,
    `- **Total Tokens (in/out):** ${totalTokensIn} / ${totalTokensOut}`,
    '',
    '| ID | Lang | Source | Clean Graphemes | Checks Pass | Latency | Tokens (in/out) | Note |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');

  writeFileSync(reportPath, md, 'utf8');
  console.log(`live:gemini completed (${llmCount}/${sample.length} llm). Report written to ${reportPath}`);
}

main().catch((err) => {
  console.error('live:gemini failed:', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
