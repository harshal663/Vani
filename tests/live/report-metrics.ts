// purpose: Collect live E2E step latencies (p50/p95), CER, synthetic/real origin labels, and budget usage into tests/live/e2e-report.md.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLiveBudget } from '../../scripts/live-budget.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
export const E2E_REPORT_PATH = resolve(THIS_DIR, 'e2e-report.md');

export type SampleOrigin = 'synthetic' | 'real';

export interface LatencySample {
  stage: string;
  ms: number;
  origin: SampleOrigin;
}

export interface CerSample {
  label: string;
  cer: number;
  origin: SampleOrigin;
}

export interface CheckRecord {
  id: string;
  status: 'PASS' | 'FAIL' | 'SKIP';
  detail: string;
  origin: SampleOrigin;
}

export function computePercentile(values: readonly number[], pct: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

export class LiveMetricsCollector {
  private readonly latencies: LatencySample[] = [];
  private readonly cers: CerSample[] = [];
  private readonly checks: CheckRecord[] = [];
  private readonly startedAtIso = new Date().toISOString();

  recordLatency(stage: string, ms: number, origin: SampleOrigin = 'synthetic'): void {
    this.latencies.push({ stage, ms: Math.round(ms), origin });
  }

  recordCer(label: string, cer: number, origin: SampleOrigin = 'synthetic'): void {
    this.cers.push({ label, cer: Number(cer.toFixed(4)), origin });
  }

  recordCheck(
    id: string,
    status: 'PASS' | 'FAIL' | 'SKIP',
    detail: string,
    origin: SampleOrigin = 'synthetic'
  ): void {
    this.checks.push({ id, status, detail, origin });
  }

  buildMarkdown(): string {
    const budget = readLiveBudget();
    const stages = Array.from(new Set(this.latencies.map((l) => l.stage)));
    const allMs = this.latencies.map((l) => l.ms);
    const overallP50 = Math.round(computePercentile(allMs, 50));
    const overallP95 = Math.round(computePercentile(allMs, 95));

    const stageRows = stages.map((stage) => {
      const subset = this.latencies.filter((l) => l.stage === stage);
      const vals = subset.map((s) => s.ms);
      const origins = Array.from(new Set(subset.map((s) => s.origin))).join(',');
      return `| ${stage} | ${origins} | ${vals.length} | ${Math.round(computePercentile(vals, 50))} ms | ${Math.round(computePercentile(vals, 95))} ms |`;
    });

    const cerVals = this.cers.map((c) => c.cer);
    const medianCer = cerVals.length > 0 ? computePercentile(cerVals, 50).toFixed(3) : 'n/a';

    const cerRows = this.cers.map(
      (c) => `| ${c.label} | ${c.origin} | ${c.cer.toFixed(3)} |`
    );

    const checkRows = this.checks.map(
      (c) => `| ${c.id} | ${c.origin} | ${c.status} | ${c.detail.replace(/\|/g, '\\|')} |`
    );

    return [
      '# Vani Go-Live E2E Verification Report',
      '',
      `- **Generated:** ${this.startedAtIso}`,
      `- **Overall Latency (p50 / p95):** ${overallP50} ms / ${overallP95} ms`,
      `- **Median CER:** ${medianCer}`,
      `- **Budget Usage:** stt=${budget.usage.stt_seconds}/${budget.caps.stt_seconds}s, gemini=${budget.usage.gemini_calls}/${budget.caps.gemini_calls}, tts=${budget.usage.tts_chars}/${budget.caps.tts_chars} chars, translate=${budget.usage.translate_chars}/${budget.caps.translate_chars} chars`,
      '',
      '## Stage Latencies',
      '| Stage | Origin | Count | p50 | p95 |',
      '| --- | --- | --- | --- | --- |',
      ...(stageRows.length > 0 ? stageRows : ['| (none) | - | 0 | 0 ms | 0 ms |']),
      '',
      '## CER Summary',
      '| Sample | Origin | Normalized CER |',
      '| --- | --- | --- |',
      ...(cerRows.length > 0 ? cerRows : ['| (none) | - | n/a |']),
      '',
      '## Assertions & Negative Probes',
      '| Check | Origin | Status | Detail |',
      '| --- | --- | --- | --- |',
      ...(checkRows.length > 0 ? checkRows : ['| (none) | - | SKIP | - |']),
      '',
    ].join('\n');
  }

  writeReport(targetPath: string = E2E_REPORT_PATH): string {
    mkdirSync(dirname(targetPath), { recursive: true });
    const md = this.buildMarkdown();
    writeFileSync(targetPath, md, 'utf8');
    return targetPath;
  }
}
