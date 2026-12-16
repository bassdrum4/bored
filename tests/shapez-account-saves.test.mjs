import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeFiles, decodeFiles } from '../src/games/content/shapez/account-saves.js';

test('portable Shapez saves contain only native factory files', () => {
  const factory = Uint8Array.of(1, 2, 255);
  const raw = encodeFiles([['saves/world.bin', factory], ['settings/account.bin', Uint8Array.of(1)]]);
  assert.deepEqual(decodeFiles(raw), [['saves/world.bin', factory]]);
});
test('restore rejects foreign keys, duplicate files, and oversized payloads', () => {
  assert.throws(() => decodeFiles(JSON.stringify({ v: 1, files: [['settings/foreign', 'AA==']] })));
  assert.throws(() => decodeFiles(JSON.stringify({ v: 1, files: [['saves/test', 'AA=='], ['saves/test', 'AA==']] })));
  assert.throws(() => encodeFiles([['saves/oversized', new Uint8Array(16 * 1024 * 1024)]]));
});
