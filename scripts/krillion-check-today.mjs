// Check the actual public daily response and sheet, without starting a run.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { alignDay } from '../src/games/content/krillion/dataset.mjs';
import { assertAlignedPrompts } from './krillion-prompt-alignment.mjs';

export function checkDaily(today, sheet, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || today?.date !== date || today.stale !== false ||
      sheet?.date !== date || sheet.scoringVersion !== 2) {
    throw new Error('Daily prompt/sheet date, freshness, or scoring version mismatch');
  }
  // In addition to the browser check, reject potentially meaningful punctuation
  // edits rather than accepting them as formatting-only in the publisher.
  assertAlignedPrompts(today.prompts, sheet.prompts);
  for (const [index, row] of sheet.prompts.entries()) {
    if (!Array.isArray(row.answers) || row.answers.filter(answer =>
      Array.isArray(answer) && answer[1] === 'krillion').length !== 1) {
      throw new Error('Invalid rarity distribution at round ' + (index + 1));
    }
  }
  alignDay(today, sheet);
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [date, todayPath, sheetPath] = process.argv.slice(2);
  try {
    const [today,sheet] = await Promise.all([todayPath,sheetPath].map(path => readFile(path,'utf8').then(JSON.parse)));
    checkDaily(today,sheet,date);
    console.log('Daily book and answer sheet match all seven rounds for ' + date);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
