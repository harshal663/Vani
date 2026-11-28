const FORM_START_LOOKAHEAD =
  /(?:^|\s)(?:tab(?:let)?s?|cap(?:sule)?s?|syp|syrup|susp(?:ension)?|inj(?:ection)?|drop(?:s)?|inhaler|oint(?:ment)?|cream|gel|sachet|spray)\b/gi;

/**
 * Splits a multi-medicine prescription dictation into deterministic medicine segments.
 * Handles newlines, semicolons, numbered list prefixes, and explicit "and/aur + form" boundaries.
 */
export function identifyMedicineSegments(normalizedText: string): string[] {
  if (!normalizedText.trim()) return [];

  // First split by newlines and semicolons
  const roughLines = normalizedText
    .split(/[\n;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const segments: string[] = [];

  for (const line of roughLines) {
    // Strip leading list numbers like "1.", "2)", "Rx:"
    const cleaned = line
      .replace(/^\s*(?:rx\s*:?\s*)/i, '')
      .replace(/^\s*\d+\s*[.)]\s*/, '')
      .trim();
    if (!cleaned) continue;

    // Split inline boundaries like "... 5 days and Tab Cetirizine ..." or "... 5 din aur Cap ..."
    const inlineParts = cleaned.split(
      /\s+(?:and|aur|plus|,)\s+(?=(?:tab(?:let)?s?|cap(?:sule)?s?|syp|syrup|susp(?:ension)?|inj(?:ection)?|drop(?:s)?|inhaler|oint(?:ment)?|cream|gel|sachet|spray)\b)/i
    );

    for (const part of inlineParts) {
      // Also split if a sentence has two distinct form prefixes preceded by period
      const periodParts = part.split(/\.\s+(?=(?:tab(?:let)?s?|cap(?:sule)?s?|syp|syrup|susp(?:ension)?|inj(?:ection)?|drop(?:s)?|inhaler|oint(?:ment)?|cream|gel|sachet|spray)\b)/i);
      for (const p of periodParts) {
        const trimmed = p.replace(/^\s*\d+\s*[.)]\s*/, '').replace(/\.$/, '').trim();
        if (trimmed.length > 0) {
          // Ensure the regex isn't left stateful
          FORM_START_LOOKAHEAD.lastIndex = 0;
          segments.push(trimmed);
        }
      }
    }
  }

  return segments;
}
