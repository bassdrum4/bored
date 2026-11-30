// The day's answer sheet, read from a community mirror of the reference site's
// own public reveal data: github.com/Microhx/krillion-answers. The reference
// stopped answering /api/reveal, and the mirror publishes the same sheet every
// morning, so the game fetches it at play time instead of vendoring a copy
// that would be stale by tomorrow.
const BASE = 'https://raw.githubusercontent.com/Microhx/krillion-answers/main/data/daily/';
const ROUNDS = 7;
// A heavy day is a few megabytes per round; anything far past that is not a
// sheet and must not be parsed.
const LIMIT = 24 * 1024 * 1024;

// The mirror writes the tier as its display name. Only the tier scores here,
// so the mirror's own point column is ignored.
const TIERS = {
  'one in a krillion': 'krillion',
  'deep cut': 'deepcut',
  rare: 'rare',
  schooler: 'schooler',
  'too clever': 'tooclever',
  plankton: 'plankton'
};

export const datasetUrl = (date, file) => BASE + encodeURIComponent(date) + '/' + file;

// One line per answer: "Answer — Tier Name (score)". The answer is cut at the
// last dash so a stored answer may itself contain one.
export function parseAnswers(text) {
  const answers = [];
  for (const line of String(text).split('\n')) {
    const dash = line.lastIndexOf(' — ');
    const score = line.lastIndexOf(' (');
    if (dash < 1 || score < dash) continue;
    const tier = TIERS[line.slice(dash + 3, score).trim().toLowerCase()];
    const answer = line.slice(0, dash).trim();
    if (tier && answer) answers.push({ answer, tier });
  }
  return answers;
}

async function grab(request, url) {
  const response = await request(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error('Answer sheet HTTP ' + response.status);
  const body = await response.text();
  if (!body || body.length > LIMIT) throw new Error('Answer sheet is empty or too large');
  return body;
}

// The day as the mirror files it: meta.json names each round's text file.
export async function datasetDay(date, request = fetch) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('Invalid date');
  const meta = JSON.parse(await grab(request, datasetUrl(date, 'meta.json')));
  const entries = Array.isArray(meta?.prompts) ? meta.prompts : [];
  if (entries.length !== ROUNDS || entries.some(entry => typeof entry?.file !== 'string' || !entry.file)) {
    throw new Error('No complete answer sheet for ' + date);
  }
  const sheets = await Promise.all(entries.map(entry => grab(request, datasetUrl(date, entry.file))));
  return {
    date,
    prompts: entries.map((entry, index) => ({ text: String(entry.prompt || ''), answers: parseAnswers(sheets[index]) }))
  };
}

const key = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// The mirror numbers its rounds in the dive's own order but carries no prompt
// ids, and the run is keyed by the ids the server issued. Pair them by round,
// and refuse a sheet that is not this dive's rather than score the wrong
// prompt.
export function alignDay(today, day) {
  const served = Array.isArray(today?.prompts) ? today.prompts : [];
  const rows = Array.isArray(day?.prompts) ? day.prompts : [];
  if (served.length !== ROUNDS || rows.length !== ROUNDS) throw new Error('The answer sheet does not cover this dive');
  if (rows.filter((row, index) => key(row.text) === key(served[index]?.text)).length < ROUNDS / 2) {
    throw new Error('The answer sheet is not this dive');
  }
  return {
    date: String(day.date || today.date || ''),
    prompts: rows.map((row, index) => {
      const answers = Array.isArray(row.answers) ? row.answers : [];
      if (!answers.length) throw new Error('An answer sheet round is empty');
      const prompt = served[index];
      return { id: String(prompt.id || 'p' + (index + 1)), text: String(prompt.text || row.text || ''), answers };
    })
  };
}
