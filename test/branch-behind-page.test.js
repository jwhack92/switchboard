'use strict';
// What the page says of a branch that is behind (public/branch-behind.js).
// In the real app: scripts/smoke/catch-up.js.

const test = require('node:test');
const assert = require('node:assert/strict');

global.formatDate = () => '3h ago';
const { behindText, sinceText, bringLabel, outcomeOf, endText } = require('../public/branch-behind');
const main = { name: 'main', branch: 'origin/main', remote: true };

test('how far, and since when that is known', () => {
  assert.equal(behindText(1, main), '1 commit behind origin/main');
  assert.equal(behindText(1200, main), '1,200 commits behind origin/main');
  assert.equal(behindText(0, main), 'Has all of origin/main');
  assert.equal(sinceText({ main, at: 5 }), 'last fetched 3h ago');
  assert.equal(sinceText({ main, at: null }), 'not known when it was last fetched');
  assert.equal(sinceText({ main: { name: 'main', branch: 'main', remote: false }, at: null }), '');
  assert.equal(bringLabel({ name: 'x'.repeat(90) }).length, 'Bring in '.length + 41);
});

test('what became of each of several, and the names at the end', () => {
  assert.deepEqual(outcomeOf({ ok: true, done: ['origin/main'] }), ['Up to date.', 'ok']);
  assert.deepEqual(outcomeOf({ ok: true, done: [], already: true }), ['Had everything already.', '']);
  assert.deepEqual(outcomeOf({ ok: false, error: 'It does not fit.', conflicts: ['1', '2', '3', '4', '5', '6'] }), ['Left as it was. 6 files would have a conflict: 1, 2, 3, 4, 5 and 1 more.', 'no']);
  assert.deepEqual(outcomeOf({ ok: true, done: [], failed: { why: 'Nothing was merged.' } }), ['Left as it was. Nothing was merged.', 'no']);
  assert.deepEqual(outcomeOf({ ok: false, error: 'A session is working in its folder.' }), ['Left as it was. A session is working in its folder.', 'no']);
  assert.equal(endText([{ branch: 'a', kind: 'ok' }, { branch: 'b', kind: '' }, { branch: 'c', kind: 'no' }, { branch: 'd' }]), '2 branches are up to date. Not brought up to date: “c”. Not tried: “d”.');
  assert.equal(endText([{ branch: 'c', kind: 'no' }]), 'No branch was changed. Not brought up to date: “c”.');
});
