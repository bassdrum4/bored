import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initialPreference, presencePaths, hideAccount, rosterView, replacePresence } from '../src/hub/presence-firebase-core.js';
const rules = JSON.parse(readFileSync(new URL('../firebase.database.rules.json', import.meta.url), 'utf8')).rules;
test('deduplicates tabs and excludes disconnected names', () => {
  const view = rosterView({ a:{x:true,y:true}, b:{z:true}, c:{d:false} },
    { g:{x:true,y:true}, h:{x:false} }, { a:{x:'Bo',y:'Bo'}, b:{z:'Sam'}, c:{d:'Hidden'}, d:{s:'Injected'} });
  assert.deepEqual(view,{accounts:2,guests:1,names:['Bo','Sam']});
});
test('all presence paths have matching disconnect removals', () => {
  for (const handle of [null,'Bo']) {
    const {entries,removals} = presencePaths('uid','connection',handle);
    assert.deepEqual(Object.keys(entries),Object.keys(removals));
    assert.ok(Object.values(removals).every(v=>v===null));
    assert.equal(Object.keys(entries).length,handle?2:1);
  }
});
test('a returning tab replaces its own marker instead of adding a second one', () => {
  assert.deepEqual(replacePresence(presencePaths('uid','old',null),presencePaths('uid','new',null)),
    {'presence/guests/uid/new':true,'presence/guests/uid/old':null});
  assert.deepEqual(replacePresence(presencePaths('uid','old','Bo'),presencePaths('uid','new','Bo')),
    {'presence/accounts/uid/new':true,'presence/names/uid/new':'Bo',
     'presence/accounts/uid/old':null,'presence/names/uid/old':null});
  // Only this tab's own paths move; another browser's marker is never touched.
  const write = replacePresence(presencePaths('uid','old',null),presencePaths('uid','new',null));
  assert.ok(Object.keys(write).every(path => !path.includes('/other/')));
});
test('opt-out removes all account connections and preserves migrated preferences', () => {
  assert.deepEqual(hideAccount('uid'),{'presence/preferences/uid':false,'presence/accounts/uid':null,'presence/names/uid':null});
  assert.equal(initialPreference(null,false),false);
  assert.equal(initialPreference(false,true),false);
  assert.equal(initialPreference(true,false),true);
});
test('deny-by-default rules separate names from guest access and bind writes to UID', () => {
  assert.equal(rules['.read'],false); assert.equal(rules['.write'],false);
  assert.match(rules.presence.names['.read'],/boredAccount == true/);
  assert.doesNotMatch(rules.presence.names['.read'],/anonymous/);
  for(const type of ['names','accounts','guests']) assert.match(rules.presence[type].$uid.$sid['.write'],/auth.uid == \$uid/);
  assert.match(rules.presence.names.$uid.$sid['.validate'],/auth.token.boredHandle/);
});
