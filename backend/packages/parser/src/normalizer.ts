// purpose: Deterministic prescription dictation text normalizer and tokenizer.

export function normalizePrescriptionText(rawText: string): string {
  return rawText
    .normalize('NFC')
    .replace(/\r\n/g, '\n')
    .replace(/[•▪◦]/g, '\n')
    .replace(/[–—]/g, '-')
    .replace(/½/g, '0.5')
    .replace(/\u00A0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

export function tokenizeSegment(segment: string): string[] {
  return segment
    .normalize('NFC')
    .toLowerCase()
    .replace(/[,;()।॥]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0);
}
