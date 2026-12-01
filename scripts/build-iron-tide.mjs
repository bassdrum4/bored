import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { assembleIronTide } from '../src/games/content/iron-tide/assemble.mjs';

const shell = new URL('../src/games/content/iron-tide.html', import.meta.url);
const sources = new URL('./iron-tide/', shell);
export async function buildIronTide() {
  return assembleIronTide(await readFile(shell, 'utf8'), file => readFile(new URL(file, sources), 'utf8'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = process.argv[2];
  if (!output) throw new Error('Usage: node scripts/build-iron-tide.mjs OUTPUT_HTML');
  await writeFile(output, await buildIronTide(), 'utf8');
}
