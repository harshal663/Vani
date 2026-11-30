// purpose: Execute consolidated B2 reproduction + direct Muse vs app comparison + parameter matrix within <=250s STT budget.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DRUG_DICTIONARY } from '../../backend/packages/parser/src/index.js';
import { buildKeywords } from '../../backend/workers/api/src/providers/stt/index.js';
import { assertWithinLiveBudget, consumeLiveBudget, readLiveBudget } from '../../scripts/live-budget.js';
import { runReproB2 } from './repro-b2.mjs';
import {
  analyzeWavBytes,
  callMuseDirect,
  computeCer,
  loadDotEnvIfNeeded,
  resampleLinearMonoPcm16Wav,
} from './stt-lab.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '../..');
const SAMPLES_DIR = resolve(REPO_ROOT, 'tests/live/samples');
const CAPTURES_DIR = resolve(REPO_ROOT, '.debug-captures');
const HARD_STT_CAP_SEC = 250;

interface SampleMeta {
  id: string;
  file: string;
  purpose: 'intake' | 'teachback';
  reference: string;
}

function loadSamples(): SampleMeta[] {
  const expected = JSON.parse(readFileSync(resolve(SAMPLES_DIR, 'expected.json'), 'utf8')) as {
    samples: Array<{ file: string; reference: string; purpose?: 'intake' | 'teachback' }>;
  };
  const wanted = [
    'synth-mr-01.wav',
    'synth-hi-01.wav',
    'synth-en-01.wav',
    'synth-mix-02.wav',
    'synth-tb-mr-01.wav',
    'synth-tb-en-01.wav',
  ];
  return wanted.map((file) => {
    const entry = expected.samples.find((s) => s.file === file);
    if (!entry) throw new Error(`Missing expected entry for ${file}`);
    return {
      id: file.replace(/\.wav$/, ''),
      file,
      purpose: entry.purpose ?? 'intake',
      reference: entry.reference,
    };
  });
}

async function runDirectVariant(params: {
  apiKey: string;
  label: string;
  sampleId: string;
  wavPath: string;
  reference: string;
  bias: string[] | null;
  keywordsMode: 'on' | 'off';
  purpose: 'intake' | 'teachback';
  targetRate?: 16000 | 24000;
}) {
  const rawBytes = new Uint8Array(readFileSync(params.wavPath));
  const initial = analyzeWavBytes(rawBytes);
  const workingBytes =
    params.targetRate && params.targetRate !== initial.stats.sampleRate
      ? resampleLinearMonoPcm16Wav(initial.samples, initial.stats.sampleRate, params.targetRate)
      : rawBytes;
  const active = analyzeWavBytes(workingBytes);

  const budgetBefore = readLiveBudget();
  if (budgetBefore.usage.stt_seconds + active.stats.durationSec > HARD_STT_CAP_SEC) {
    throw new Error(
      `Hard cap ${HARD_STT_CAP_SEC}s reached before ${params.label}/${params.sampleId}: ${budgetBefore.usage.stt_seconds} + ${active.stats.durationSec}`
    );
  }
  assertWithinLiveBudget('stt_seconds', active.stats.durationSec);

  const keywords =
    params.keywordsMode === 'on' ? buildKeywords(DRUG_DICTIONARY, params.purpose) : null;

  const res = await callMuseDirect({
    apiKey: params.apiKey,
    wavBytes: workingBytes,
    bias: params.bias,
    keywords,
  });
  const budgetAfter = consumeLiveBudget('stt_seconds', active.stats.durationSec);

  return {
    variant: params.label,
    sampleId: params.sampleId,
    rate: active.stats.sampleRate,
    bias: params.bias ?? 'OMITTED',
    keywordsCount: keywords?.length ?? 0,
    durationSec: active.stats.durationSec,
    ms: res.ms,
    detectedLanguage: res.detectedLanguage,
    turnsCount: res.turns.length,
    text: res.text,
    normalizedText: res.normalizedText,
    cerRaw: computeCer(params.reference, res.text),
    cerNorm: computeCer(params.reference, res.normalizedText),
    budgetSttSeconds: budgetAfter.usage.stt_seconds,
  };
}

async function main() {
  loadDotEnvIfNeeded();
  const apiKey = process.env.META_API_KEY?.trim() ?? '';
  if (!apiKey) throw new Error('META_API_KEY is missing');

  const samples = loadSamples();
  const byId = new Map(samples.map((s) => [s.id, s]));

  // 1. Run Playwright fake-mic capture on remaining 5 samples (synth-mr-01 already captured in .debug-captures/)
  const toCapture = samples
    .filter((s) => !existsSync(resolve(CAPTURES_DIR, `${s.id}.uploaded.wav`)))
    .map((s) => s.id);

  let appRuns: Array<Record<string, unknown>> = [];
  if (toCapture.length > 0) {
    console.error(`[matrix] Capturing via patient app: ${toCapture.join(', ')}`);
    appRuns = (await runReproB2(new Set(toCapture))) as Array<Record<string, unknown>>;
  }

  // 2. Direct Muse on ALL 6 uploaded WAVs captured from browser
  const directOnUploaded = [];
  for (const s of samples) {
    const uploadedPath = resolve(CAPTURES_DIR, `${s.id}.uploaded.wav`);
    const out = await runDirectVariant({
      apiKey,
      label: 'direct_on_uploaded_wav',
      sampleId: s.id,
      wavPath: uploadedPath,
      reference: s.reference,
      bias: ['Marathi', 'Hindi', 'English'],
      keywordsMode: 'on',
      purpose: 'intake', // Patient app intake screen uses purpose=intake
    });
    const stats = analyzeWavBytes(new Uint8Array(readFileSync(uploadedPath))).stats;
    directOnUploaded.push({ ...out, uploadedStats: stats });
  }

  // 3. Direct Muse on ALL 6 original WAVs (baseline: bias=M,H,E, keywords=on, 16kHz)
  const directOnOriginal = [];
  for (const s of samples) {
    const origPath = resolve(SAMPLES_DIR, s.file);
    const out = await runDirectVariant({
      apiKey,
      label: 'direct_on_original_16k_biasMHE_kwOn',
      sampleId: s.id,
      wavPath: origPath,
      reference: s.reference,
      bias: ['Marathi', 'Hindi', 'English'],
      keywordsMode: 'on',
      purpose: s.purpose,
    });
    const stats = analyzeWavBytes(new Uint8Array(readFileSync(origPath))).stats;
    directOnOriginal.push({ ...out, origStats: stats });
  }

  // 4. Parameter Matrix on original WAVs
  const matrixRuns = [];
  const coreIds = ['synth-mr-01', 'synth-mix-02', 'synth-tb-mr-01'];

  // A: keywords=off, bias=M,H,E, 16kHz (+ synth-tb-en-01)
  for (const id of [...coreIds, 'synth-tb-en-01']) {
    const s = byId.get(id)!;
    matrixRuns.push(
      await runDirectVariant({
        apiKey,
        label: 'orig_16k_biasMHE_kwOff',
        sampleId: s.id,
        wavPath: resolve(SAMPLES_DIR, s.file),
        reference: s.reference,
        bias: ['Marathi', 'Hindi', 'English'],
        keywordsMode: 'off',
        purpose: s.purpose,
      })
    );
  }

  // B: bias=['Marathi'], keywords=on, 16kHz
  for (const id of coreIds) {
    const s = byId.get(id)!;
    matrixRuns.push(
      await runDirectVariant({
        apiKey,
        label: 'orig_16k_biasMrOnly_kwOn',
        sampleId: s.id,
        wavPath: resolve(SAMPLES_DIR, s.file),
        reference: s.reference,
        bias: ['Marathi'],
        keywordsMode: 'on',
        purpose: s.purpose,
      })
    );
  }

  // C: bias=OMITTED, keywords=off, 16kHz (+ synth-tb-en-01)
  for (const id of [...coreIds, 'synth-tb-en-01']) {
    const s = byId.get(id)!;
    matrixRuns.push(
      await runDirectVariant({
        apiKey,
        label: 'orig_16k_biasOff_kwOff',
        sampleId: s.id,
        wavPath: resolve(SAMPLES_DIR, s.file),
        reference: s.reference,
        bias: null,
        keywordsMode: 'off',
        purpose: s.purpose,
      })
    );
  }

  // D: 24kHz upsampled, bias=M,H,E, keywords=on (mix-02 & tb-mr-01)
  for (const id of ['synth-mix-02', 'synth-tb-mr-01']) {
    const s = byId.get(id)!;
    matrixRuns.push(
      await runDirectVariant({
        apiKey,
        label: 'orig_24k_biasMHE_kwOn',
        sampleId: s.id,
        wavPath: resolve(SAMPLES_DIR, s.file),
        reference: s.reference,
        bias: ['Marathi', 'Hindi', 'English'],
        keywordsMode: 'on',
        purpose: s.purpose,
        targetRate: 24000,
      })
    );
  }

  // E: bias=['English'], keywords=off on synth-tb-en-01
  {
    const s = byId.get('synth-tb-en-01')!;
    matrixRuns.push(
      await runDirectVariant({
        apiKey,
        label: 'orig_16k_biasEnOnly_kwOff',
        sampleId: s.id,
        wavPath: resolve(SAMPLES_DIR, s.file),
        reference: s.reference,
        bias: ['English'],
        keywordsMode: 'off',
        purpose: s.purpose,
      })
    );
  }

  const finalBudget = readLiveBudget();
  const report = {
    generatedAt: new Date().toISOString(),
    budget: finalBudget,
    appRuns,
    directOnUploaded,
    directOnOriginal,
    matrixRuns,
  };

  const outPath = resolve(CAPTURES_DIR, 'b2-results.json');
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`Saved full B2 matrix results to ${outPath}`);
  console.log(`Final STT budget: ${finalBudget.usage.stt_seconds}/${HARD_STT_CAP_SEC}s`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack || err.message : err);
  process.exit(1);
});
