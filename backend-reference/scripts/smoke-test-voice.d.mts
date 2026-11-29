export const TEST_SENTENCE_MR: string;

export class SmokeTestError extends Error {
  readonly code: string;
  constructor(code: string, message: string);
}

export function computeCurrentMonthKey(date?: Date): string;
export function loadDevVarsObject(devVarsPath?: string): Record<string, string>;
export function locateLocalD1SqliteFile(d1Dir?: string): string;

export function reserveLocalD1Quota(params: {
  sqlitePath: string;
  service: 'tts' | 'stt' | 'translation';
  units: number;
  limitUnits: number;
  unitLabel: 'characters' | 'billable_seconds';
  monthKey?: string;
}): {
  monthKey: string;
  service: string;
  reservedUnits: number;
  usedUnits: number;
  limitUnits: number;
  remainingUnits: number;
};

export function runSmokeTest(options?: {
  authorized?: boolean;
  wantTts?: boolean;
  wantStt?: boolean;
  wavPath?: string;
  env?: Record<string, string | undefined>;
  sqlitePath?: string;
  d1Dir?: string;
  fetchImpl?: typeof fetch;
  ttsTimeoutMs?: number;
  sttTimeoutMs?: number;
  outputMp3Path?: string;
  nowMs?: number;
  monthKey?: string;
}): Promise<Record<string, unknown>>;
