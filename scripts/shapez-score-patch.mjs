// Shapez is distributed separately from the Bored hub. This patch targets
// the GPL-3.0 Tvarovna Community Edition browser fork, not a hosted demo.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const upstreamRevision = 'efcabd7420dc211267af4528f092825bae2b0ddb';
export const maxLevel = 1000;
const anchor = '        this.root.signals.storyGoalCompleted.dispatch(this.level - 1, reward);';
const marker = '// Bored score adapter';

export function patchHubGoals(source) {
  if (source.includes(marker)) throw new Error('Score adapter already present');
  if (source.split(anchor).length !== 2) throw new Error('Shapez completion hook changed');
  return source.replace(anchor, `        ${marker}
        // Only completed goals in the normal, non-debug game count. Merely
        // opening or importing a save does not submit a score.
        if (!G_IS_DEV && this.root.gameMode.getId() === "regularMode" &&
            this.getLevelForBoredScore(this.level - 1)) {
            const completed = this.level - 1;
            const previous = window.__boredSnapshot?.().levelsCompleted || 0;
            const best = Math.max(previous, completed);
            window.__boredSnapshot = () => ({
                slug: "shapez",
                levelsCompleted: best,
                finished: true
            });
        }
${anchor}`).replace(
    '    onGoalCompleted() {',
    `    getLevelForBoredScore(level) {
        return Number.isSafeInteger(level) && level > 0 && level <= ${maxLevel};
    }

    onGoalCompleted() {`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const checkout = process.argv[2];
  if (!checkout) throw new Error('Usage: node scripts/shapez-score-patch.mjs <upstream-checkout>');
  const revision = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], {encoding:'utf8'}).trim();
  if (revision !== upstreamRevision) throw new Error('Unexpected upstream revision: ' + revision);
  const file = resolve(checkout, 'src/js/game/hub_goals.js');
  const source = readFileSync(file, 'utf8');
  const patched = patchHubGoals(source);
  if (!patched.includes('getLevelForBoredScore(level) {')) throw new Error('Missing level validation hook');
  writeFileSync(file, patched);
  console.log('Patched normal-mode level completion for Bored.');
}
