import test from 'node:test';
import assert from 'node:assert/strict';
import {chatUnread,chatReadThrough} from '../src/hub/chat-unread.js';
test('unread marker ignores own messages but keeps earlier unread messages by other authors',()=>{
  const markers=[{at:20,author:'me'},{at:10,author:'other'}];
  assert.equal(chatUnread(markers,0,'me'),true);
  assert.equal(chatUnread(markers,10,'me'),false);
  assert.equal(chatUnread(markers,10),true);
  assert.equal(chatUnread(markers,chatReadThrough(markers,0)),false);
  assert.equal(chatReadThrough([{at:5}],20),20);
});
