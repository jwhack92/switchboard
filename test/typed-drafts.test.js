'use strict';
// public/typed-drafts.js: what was typed and not sent, in several windows and over their end.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTypedDrafts, looksSecret } = require('../public/typed-drafts');
const { pageStore } = require('../test-support/page-store');

/** Windows with one disk. open(name) is a page in it, also after a reload: `here` stays then. */
function computer({ isFull } = {}) {
  const disk = pageStore({ isFull });
  const there = new Map(); // window → its own store
  let ms = 0;
  let flushes = 0;
  const timers = [];
  return {
    disk, flushes: () => flushes, forgetTimers: () => { timers.length = 0; }, runTimers: () => { for (const run of timers.splice(0)) run(); },
    open(own) {
      if (!there.has(own)) there.set(own, pageStore());
      return createTypedDrafts({ disk, here: there.get(own), windows: () => ({ own, open: [...there.keys()] }), now: () => ++ms, later: (run) => timers.push(run), flush: () => { flushes += 1; } });
    },
    close(own) { there.delete(own); },
    restart() { there.clear(); },
  };
}

test('a text is there after a reload, and gone once it was sent', () => {
  const pc = computer();
  pc.open('a').keep('start', 'mend the wall');
  const page = pc.open('a');
  assert.equal(page.take('start'), 'mend the wall');
  assert.equal(page.has('start'), true);
  page.drop('start');
  assert.equal(pc.open('a').take('start'), null);
  assert.equal(pc.disk.length, 0);
});

test('two windows that write at one place each keep their own', () => {
  const pc = computer();
  const [a, b] = [pc.open('a'), pc.open('b')];
  a.keep('start', 'of a');
  assert.equal(b.take('start'), null, 'the other window is still there');
  b.keep('start', 'of b');
  assert.equal(pc.open('a').take('start'), 'of a');
  assert.equal(pc.open('b').take('start'), 'of b');
});

test('what a window left goes to the next that asks, once, the newest first', () => {
  const pc = computer();
  pc.open('a').keep('start', 'older');
  pc.open('b').keep('start', 'newer');
  pc.restart();
  const [c, d] = [pc.open('c'), pc.open('d')];
  assert.equal(c.take('start'), 'newer');
  assert.equal(c.take('start'), 'newer', 'it is its own now');
  assert.equal(d.take('start'), 'older');
  c.drop('start');
  assert.equal(c.take('start'), null);
});

test('its own text comes before one that was left', () => {
  const pc = computer();
  const a = pc.open('a');
  a.keep('start', 'mine');
  pc.open('b').keep('start', 'left');
  pc.close('b');
  assert.equal(a.take('start'), 'mine');
  a.drop('start');
  assert.equal(a.take('start'), 'left');
});

test('nothing but spaces is nothing to keep, and takes away what was there', () => {
  const pc = computer();
  const page = pc.open('a');
  page.keep('prompt:new', { name: 'x', text: '' });
  assert.deepEqual(page.take('prompt:new'), { name: 'x', text: '' });
  page.keep('prompt:new', { name: ' ', text: '' });
  assert.equal(pc.disk.length, 0);
});

test('what looks like a password is never on the disk, stays over a reload, and is known to be loose', () => {
  const pc = computer();
  const page = pc.open('a');
  page.keep('start', 'log in with');
  page.keep('start', 'log in with password: hunter22');
  assert.equal(pc.disk.length, 0, 'not the beginning either, which would come back in its place');
  assert.equal(page.hasLoose(), true);
  assert.equal(pc.open('a').take('start'), 'log in with password: hunter22');
  assert.equal(page.has('start'), true);
  page.keep('start', 'log in');
  assert.equal(page.hasLoose(), false);
  assert.equal(pc.open('a').take('start'), 'log in');
  page.keep('file:/w/a.js', [{ text: 'password: hunter22', base: '' }], { isFile: true });
  assert.equal(page.hasLoose(), false, 'the text of a file is in a file');
});

test('main is not asked at every key', () => {
  let asked = 0;
  const page = createTypedDrafts({ disk: pageStore(), here: pageStore(), windows: () => { asked += 1; return { own: 'a', open: ['a'] }; }, later: () => {} });
  for (const text of ['m', 'me', 'men', 'mend']) page.keep('start', text);
  assert.equal(asked, 1);
});

test('a secret, and what only speaks of one', () => {
  for (const text of ['-----BEGIN RSA PRIVATE KEY-----', 'https://me:word@host/x', `use sk-ant-${'a1'.repeat(12)}`, `ghp_${'a1'.repeat(12)}`, 'DB_PASSWORD=s3cretly', 'the password is swordfish']) assert.equal(looksSecret(text), true, text);
  for (const text of ['The token is wrong after a refresh', 'rename password to passphrase', 'const token = readToken();', 'see https://example.com/a@b', 'the api key: ask the user for it']) assert.equal(looksSecret(text), false, text);
});

test('a full disk: it stays in the window, and what was there before does not come back', () => {
  const pc = computer({ isFull: (_key, value) => value.length > 60 });
  const page = pc.open('a');
  assert.equal(page.keep('start', 'short'), true);
  assert.equal(page.keep('start', 'long '.repeat(20)), false);
  assert.equal(page.hasLoose(), true);
  assert.equal(pc.open('a').take('start'), 'long '.repeat(20));
});

test('it is written out a moment later, once for many keys', () => {
  const pc = computer();
  const page = pc.open('a');
  for (const text of ['m', 'me', 'men']) page.keep('start', text);
  assert.equal(pc.flushes(), 0);
  pc.runTimers();
  assert.equal(pc.flushes(), 1);
  page.drop('start');
  pc.runTimers();
  assert.equal(pc.flushes(), 2, 'also that it is gone');
  page.keep('start', 'typed, and reloaded at once');
  pc.forgetTimers();
  pc.open('a');
  pc.runTimers();
  assert.equal(pc.flushes(), 3, 'the page after it does what it could not');
});

test('the places of files, with those of windows that are gone; and a session with another id', () => {
  const pc = computer();
  const a = pc.open('a');
  a.keep('file:/w/a|b.md', [{ text: 'a', base: '' }], { isFile: true });
  pc.open('b').keep('file:/w/b.md', [{ text: 'b', base: '' }], { isFile: true });
  assert.deepEqual(a.places('file:'), ['file:/w/a|b.md']);
  assert.deepEqual(a.adopt('file:'), ['file:/w/a|b.md']);
  pc.close('b');
  assert.deepEqual(a.adopt('file:').sort(), ['file:/w/a|b.md', 'file:/w/b.md']);
  a.keep('next:old', 'go on');
  a.move('next:old', 'next:new');
  assert.equal(a.take('next:old'), null);
  assert.equal(a.take('next:new'), 'go on');
});
