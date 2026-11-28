export function normalizePrescriptionText(rawText: string): string {
  return rawText
    .replace(/\r\n/g, '\n')
    .replace(/[•▪◦]/g, '\n')
    .replace(/[–—]/g, '-')
    .replace(/\u00A0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

export function tokenizeSegment(segment: string): string[] {
  return segment
    .toLowerCase()
    .replace(/[,;()]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0);
}
