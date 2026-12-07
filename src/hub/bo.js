/* Bo, the mascot. The drawing lives in ../bo.svg, one <symbol> per mood; this module only
 * points an <svg class="bo"> at the right one. Keep it that small: a new face is a new
 * symbol in bo.svg, and a new placement is markup that matches it. */

export const BO_FILE = './bo.svg';
export const MOODS = ['bored', 'asleep', 'pleased', 'shrug', 'surprised'];

export function boHref(mood) {
  return BO_FILE + '#' + (MOODS.includes(mood) ? mood : 'bored');
}

// Point an existing placement at a mood. Safe to call with nothing.
export function setBo(svg, mood) {
  if (!svg) return;
  svg.dataset.mood = mood;
  svg.querySelector('use')?.setAttribute('href', boHref(mood));
}
