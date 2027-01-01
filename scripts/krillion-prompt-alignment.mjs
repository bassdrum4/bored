// Keep this conservative comparison in sync with Bored's daily canary.
// Normalize presentation only: preserve words, numbers and internal punctuation
// (e.g. C++ is not C, 3+ is not 3, and 2.5 is not 25).
export function promptKey(text) {
  if (typeof text !== 'string') return '';
  return text.normalize('NFC').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/\s+/gu, ' ').trim().toLowerCase()
    .replace(/([\p{L}\p{N}\)'"])\s*[.!?]$/u, '$1').trim();
}

// The deployed browser also uses this ASCII comparison. A revision must
// satisfy both guards until the browser's format is changed separately.
const browserKey = text => String(text).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function assertReferencePrompts(prompts) {
  if (!Array.isArray(prompts) || prompts.length !== 7 ||
      prompts.some(p => typeof p?.id !== 'string' || !p.id.trim() || !/[\p{L}\p{N}]/u.test(promptKey(p.text))) ||
      new Set(prompts.map(p => p.id)).size !== 7) {
    throw new Error('Reference must serve seven nonempty prompts with distinct IDs');
  }
}

export function assertAlignedPrompts(reference, rows) {
  assertReferencePrompts(reference);
  if (!Array.isArray(rows) || rows.length !== 7) throw new Error('Answer sheet must cover seven rounds');
  for (let index = 0; index < 7; index++) {
    const row = rows[index], prompt = reference[index];
    if (promptKey(row?.text) !== promptKey(prompt.text) ||
        browserKey(row?.text) !== browserKey(prompt.text) ||
        (row?.id != null && String(row.id) !== prompt.id)) {
      throw new Error('Prompt mismatch at round ' + (index + 1) + '; review before changing the published sheet');
    }
  }
}
