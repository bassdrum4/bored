// Prepare the pinned GPL Community Edition browser fork for local-only play.
// Run before npm ci/build:web in the isolated upstream checkout.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { resolve, join, extname } from 'node:path';
import { execFileSync } from 'node:child_process';

const checkout=resolve(process.argv[2] || '');
if (!process.argv[2]) throw new Error('Usage: node scripts/shapez-prepare-web.mjs <checkout>');
function replace(path, before, after) {
  const file=join(checkout,path), original=readFileSync(file,'utf8');
  if(original.split(before).length!==2) throw new Error('Unexpected source: '+path);
  writeFileSync(file,original.replace(before,after));
}
replace('src/js/states/preload.js',
  'this.moveToState(IS_WEB_PLATFORM ? "CoopState" : "MainMenuState");',
  'this.moveToState("MainMenuState"); window.__boredLaunchReady?.();');
replace('src/js/platform/web/idb_fs.ts',
  'const DB_NAME = "tvarovna";',
  'const DB_NAME = "bored.shapez.v1";');
// Build the atlas JSON before the bundle scans it. Running both in parallel
// let rspack embed an empty atlas when TexturePacker finished first.
replace('gulp/tasks.js',
  'const resourcesAndCode = gulp.parallel(step.baseResources, code);',
  'const resourcesAndCode = gulp.series(step.baseResources, code);');
// Use a separate local save database and omit external import for ranked play.
// This is a client-side safeguard, not authoritative anti-cheat.
const menu='src/js/states/main_menu.js';
const menuPath=join(checkout,menu);
const menuText=readFileSync(menuPath,'utf8');
const importButton=/        \/\/ Import button\r?\n        this\.trackClicks\(\r?\n            makeButton\(outerDiv, \["importButton", "styledButton"\], T\.mainMenu\.importSavegame\),\r?\n            this\.requestImportSavegame\r?\n        \);/;
if (!importButton.test(menuText)) throw new Error('Unexpected import button');
writeFileSync(menuPath,menuText.replace(importButton,'        // File imports are disabled in the Bored ranked edition.'));
// The separately distributed soundtrack is all rights reserved. Use silent
// stand-ins with matching filenames so the original loader remains functional.
function silence(dir) {
  for(const item of readdirSync(dir,{withFileTypes:true})) {
    const path=join(dir,item.name);
    if(item.isDirectory()) { silence(path); continue; }
    if(!['.wav','.mp3','.ogg','.flac'].includes(extname(path).toLowerCase())) continue;
    const ext=extname(path);
    const temp=path+'.silent'+ext;
    execFileSync('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','anullsrc=r=44100:cl=mono','-t','1',temp]);
    writeFileSync(path,readFileSync(temp));
    execFileSync(process.execPath,['-e','require("node:fs").unlinkSync(process.argv[1])',temp]);
  }
}
silence(join(checkout,'res_raw/sounds/music'));
console.log('Prepared single-player browser build and silent music placeholders.');
