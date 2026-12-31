// The day's answer sheet. Our own sheets repo
// (github.com/bassdrum4/bored-krillion-sheets) rebuilds the day from the
// reference site's public answer-popularity aggregate throughout the day, so nothing is
// derived per request. The community mirror of the old official reveal data
// (github.com/Microhx/krillion-answers) is the fallback for older days.
const OWN = 'https://raw.githubusercontent.com/bassdrum4/bored-krillion-sheets/main/data/';
const BASE = 'https://raw.githubusercontent.com/Microhx/krillion-answers/main/data/daily/';
const ROUNDS = 7;
export const STRICT_SCORING_FROM = '2026-12-03';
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

async function readBody(response, onProgress) {
  if (!onProgress || !response.body?.getReader) return response.text();
  const total = Number(response.headers?.get?.('content-length')) || 0;
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let loaded = 0, text = '';
  onProgress(0);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    loaded += value.length;
    text += decoder.decode(value, { stream: true });
    onProgress(total ? Math.min(1, loaded / total) : null);
  }
  text += decoder.decode();
  if (!total) onProgress(1);
  return text;
}

async function grab(request, url, onProgress = null) {
  const response = await request(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error('Answer sheet HTTP ' + response.status);
  const body = await readBody(response, onProgress);
  if (!body || body.length > LIMIT) throw new Error('Answer sheet is empty or too large');
  return body;
}

// Our sheets: one JSON file per day, answers as compact [answer, tier] pairs.
// Their tiers are already this game's ids, not the mirror's display names.
const OWN_TIERS = new Set(Object.values(TIERS));

async function ownDay(date, request, onProgress = null) {
  const sheet = JSON.parse(await grab(request, OWN + encodeURIComponent(date) + '.json', onProgress));
  if (date >= STRICT_SCORING_FROM && (sheet?.date !== date || sheet.scoringVersion !== 2)) throw new Error('Unverified answer sheet scoring version');
  if (sheet?.date && sheet.date !== date) throw new Error('The answer sheet is for another day');
  const prompts = Array.isArray(sheet?.prompts) ? sheet.prompts : [];
  if (prompts.length !== ROUNDS) throw new Error('No complete answer sheet for ' + date);
  return {
    date,
    prompts: prompts.map(prompt => {
      const answers = (Array.isArray(prompt?.answers) ? prompt.answers : [])
        .map(row => Array.isArray(row)
          ? { answer: String(row[0] ?? ''), tier: String(row[1] ?? '') }
          : { answer: String(row?.answer ?? ''), tier: String(row?.tier ?? '') })
        .filter(answer => answer.answer && OWN_TIERS.has(answer.tier));
      if (!answers.length || typeof prompt?.text !== 'string') throw new Error('No complete answer sheet for ' + date);
      if (date >= STRICT_SCORING_FROM && (answers.length !== prompt.answers.length || answers.filter(a => a.tier === 'krillion').length !== 1)) throw new Error('Invalid rarity distribution');
      return { text: prompt.text, answers };
    })
  };
}

// The day as the mirror files it: meta.json names each round's text file.
export async function datasetDay(date, request = fetch, onProgress = null) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('Invalid date');
  try { return await ownDay(date, request, onProgress); } catch (error) {
    // The historical mirror is not a trusted source of estimated tiers after the cutoff.
    if (date >= STRICT_SCORING_FROM) throw error;
  }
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
  // A mostly matching sheet is still unsafe: every answer list is tied to
  // its own round, including when the reference edits just one question.
  if (rows.some((row, index) => {
    const prompt = served[index];
    const text = typeof row?.text === 'string' && key(row.text);
    return !text || typeof prompt?.text !== 'string' || text !== key(prompt.text) ||
      (row.id != null && String(row.id) !== String(prompt.id));
  })) {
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
