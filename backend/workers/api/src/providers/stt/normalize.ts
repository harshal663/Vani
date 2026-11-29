// purpose: Deterministic transcript normalizer (NFC, zero-width strip, Devanagari->ASCII digits, turns, detectedLanguage).
import type { SttTurn } from '@vani/schema';

const DEVANAGARI_DIGITS: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

const ZERO_WIDTH_REGEX = /[\u200B-\u200D\u2060\uFEFF]/g;

export interface RawTranscriptInput {
  text: string;
  turns?: readonly Partial<SttTurn>[];
  detectedLanguage?: string | null;
  durationSec?: number;
}

export interface NormalizedTranscript {
  text: string;
  normalizedText: string;
  detectedLanguage: string | null;
  turns: SttTurn[];
}

export function normalizeTextForMatching(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(ZERO_WIDTH_REGEX, '')
    .replace(/[०-९]/g, (digit) => DEVANAGARI_DIGITS[digit] ?? digit)
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeTranscript(input: RawTranscriptInput): NormalizedTranscript {
  const rawText = input.text.trim();
  const normalizedText = normalizeTextForMatching(rawText);

  const detectedLanguage =
    typeof input.detectedLanguage === 'string' && input.detectedLanguage.trim().length > 0
      ? input.detectedLanguage.trim()
      : null;

  let turns: SttTurn[] = [];
  if (Array.isArray(input.turns) && input.turns.length > 0) {
    for (const turn of input.turns) {
      const turnText = typeof turn?.text === 'string' ? turn.text.trim() : '';
      if (!turnText) continue;
      const startMs = Math.max(0, Math.round(Number(turn.startMs ?? 0)));
      const rawEndMs = Math.round(Number(turn.endMs ?? startMs));
      const endMs = Math.max(startMs, rawEndMs);
      const speaker =
        typeof turn.speaker === 'string' && turn.speaker.trim().length > 0
          ? turn.speaker.trim()
          : null;
      turns.push({
        startMs,
        endMs,
        text: turnText,
        speaker,
      });
    }
  }

  if (turns.length === 0 && rawText.length > 0) {
    const durationMs = Math.max(0, Math.round((input.durationSec ?? 0) * 1000));
    turns = [
      {
        startMs: 0,
        endMs: durationMs,
        text: rawText,
        speaker: null,
      },
    ];
  }

  return {
    text: rawText,
    normalizedText,
    detectedLanguage,
    turns,
  };
}
