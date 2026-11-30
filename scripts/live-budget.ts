// purpose: Enforce and persist live provider spend/usage caps in git-ignored .live-budget.json.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const DEFAULT_BUDGET_FILE = resolve(REPO_ROOT, '.live-budget.json');

export type LiveBudgetMetric = 'stt_seconds' | 'gemini_calls' | 'tts_chars' | 'translate_chars';

export interface LiveBudgetCaps {
  stt_seconds: number;
  gemini_calls: number;
  tts_chars: number;
  translate_chars: number;
}

export interface LiveBudgetUsage {
  stt_seconds: number;
  gemini_calls: number;
  tts_chars: number;
  translate_chars: number;
}

export interface LiveBudgetState {
  caps: LiveBudgetCaps;
  usage: LiveBudgetUsage;
}

function parseCap(envVal: string | undefined, fallback: number): number {
  const num = Number(envVal);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

export function getLiveBudgetCaps(env: Record<string, string | undefined> = process.env): LiveBudgetCaps {
  return {
    stt_seconds: parseCap(env.LIVE_MAX_STT_SECONDS, 900),
    gemini_calls: parseCap(env.LIVE_MAX_GEMINI_CALLS, 100),
    tts_chars: parseCap(env.LIVE_MAX_TTS_CHARS, 30000),
    translate_chars: parseCap(env.LIVE_MAX_TRANSLATE_CHARS, 30000),
  };
}

export function readLiveBudget(
  filePath: string = DEFAULT_BUDGET_FILE,
  env: Record<string, string | undefined> = process.env
): LiveBudgetState {
  const caps = getLiveBudgetCaps(env);
  if (!existsSync(filePath)) {
    return {
      caps,
      usage: { stt_seconds: 0, gemini_calls: 0, tts_chars: 0, translate_chars: 0 },
    };
  }
  const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<LiveBudgetState>;
  return {
    caps,
    usage: {
      stt_seconds: Number(parsed.usage?.stt_seconds ?? 0),
      gemini_calls: Number(parsed.usage?.gemini_calls ?? 0),
      tts_chars: Number(parsed.usage?.tts_chars ?? 0),
      translate_chars: Number(parsed.usage?.translate_chars ?? 0),
    },
  };
}

export function assertWithinLiveBudget(
  metric: LiveBudgetMetric,
  increment: number,
  filePath: string = DEFAULT_BUDGET_FILE,
  env: Record<string, string | undefined> = process.env
): LiveBudgetState {
  if (!Number.isFinite(increment) || increment < 0) {
    throw new Error(`Invalid live budget increment for ${metric}: ${increment}`);
  }
  const state = readLiveBudget(filePath, env);
  const projected = state.usage[metric] + increment;
  const cap = state.caps[metric];
  if (projected > cap) {
    throw new Error(
      `Live budget cap exceeded for ${metric}: projected ${projected} > cap ${cap}. Abort live call.`
    );
  }
  return state;
}

export function consumeLiveBudget(
  metric: LiveBudgetMetric,
  increment: number,
  filePath: string = DEFAULT_BUDGET_FILE,
  env: Record<string, string | undefined> = process.env
): LiveBudgetState {
  const state = assertWithinLiveBudget(metric, increment, filePath, env);
  state.usage[metric] = Number((state.usage[metric] + increment).toFixed(3));
  writeFileSync(filePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  return state;
}
