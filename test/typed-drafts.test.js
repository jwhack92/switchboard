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
  const given = new Set();
  const claim = (key) => !given.has(key) && !!given.add(key);
  return {
    disk, forward: (by) => { ms += by; }, flushes: () => flushes, forgetTimers: () => { timers.length = 0; }, runTimers: () => { for (const run of timers.splice(0)) run(); },
    open(own) {
      if (!there.has(own)) there.set(own, pageStore());
      return createTypedDrafts({ disk, here: there.get(own), claim, windows: () => ({ own, open: [...there.keys()] }), now: () => ++ms, later: (run) => timers.push(run), flush: () => { flushes += 1; } });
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
  assert.equal(page.looseNames().length, 1);
  assert.equal(pc.open('a').take('start'), 'log in with password: hunter22');
  assert.equal(page.has('start'), true);
  page.keep('start', 'log in');
  assert.equal(page.looseNames().length, 0);
  assert.equal(pc.open('a').take('start'), 'log in');
  page.keep('file:/w/a.js', [{ text: 'password: hunter22', base: '' }], { isFile: true });
  assert.equal(page.looseNames().length, 0, 'the text of a file is in a file');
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
  assert.equal(page.looseNames().length, 1);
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
  assert.equal(pc.flushes(), 2, 'that it is gone at once: an app that is killed now must not have it again');
  pc.runTimers();
  assert.equal(pc.flushes(), 3);
  page.keep('start', 'typed, and reloaded at once');
  pc.forgetTimers();
  pc.open('a');
  pc.runTimers();
  assert.equal(pc.flushes(), 4, 'the page after it does what it could not');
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

// --- What may not be on the disk ---

/** Every version of the store there ever was: what is taken out of it stays in its files. */
function everWritten(type) {
  const disk = pageStore();
  const written = [];
  const { setItem } = disk;
  disk.setItem = (key, text) => { written.push(text); setItem(key, text); };
  const page = createTypedDrafts({ disk, here: pageStore(), windows: () => ({ own: 'a', open: ['a'] }), later: () => {} });
  type(page);
  return { all: written.join('\n'), page };
}
const keyByKey = (text) => (page) => { for (let i = 1; i <= text.length; i++) page.keep('start', text.slice(0, i)); };

test('not one beginning of a password is ever written, also when it is typed in the middle', () => {
  for (const [text, start] of [
    ['log in with password: swordfishy42 please', ': sw'], ['DB_PASSWORD=marlin99 is set', 'mar'], ['the password is capstan now', 'cap'],
    ['use ghp_a1b2c3d4e5f6g7h8i9j0 for it', 'ghp_a'], ['https://me:halyard7@host/x', 'hal'], ['Authorization: Bearer q1w2e3r4t5', 'q1w'], ['password: swordfish', ': sw'],
  ]) {
    const { all, page } = everWritten(keyByKey(text));
    assert.ok(!all.includes(start), `${text}: ${all.split('\n').at(-1)}`);
    assert.equal(page.take('start'), text);
  }
  const { all } = everWritten((page) => { for (let i = 0; i <= 8; i++) page.keep('start', `password: ${'hunter22'.slice(0, i)} and then go`); });
  assert.ok(!all.includes('hu'), all);
});

test('what only speaks of one is on the disk again with the next word, and a port is none', () => {
  for (const text of ['the api key: ask the user for it', 'open http://localhost:3000/x now', 'const token = readToken(); ']) {
    const { page } = everWritten(keyByKey(text));
    assert.deepEqual(page.looseNames(), [], text);
  }
});

test('the question before a quit says what is lost: a password, no room, or the file', () => {
  const pc = computer({ isFull: (_key, value) => value.length > 100 });
  const page = pc.open('a');
  page.keep('start', 'password: hunter22');
  page.keep('attempts', 'pwd= and then go');
  page.keep('attempts', 'pwd=halyard and then go'); // typed in the middle
  page.keep('cloud', 'long '.repeat(40));
  page.keepLoose('file:C:\\w\\.env', [{ text: 'A=1', base: '' }]);
  assert.deepEqual(page.looseNames(), ['a text with what looks like a password', 'a text for which there was no room on the disk', '.env']);
});

// --- Exactly once ---

test('two windows that start at the same time do not both get what the last run left', () => {
  const pc = computer();
  pc.open('old').keep('start', 'mend the wall');
  pc.restart();
  const [a, b] = [pc.open('a'), pc.open('b')];
  const seen = pc.disk.kept; // b still has its copy of the store from before
  const before = new Map(seen);
  assert.equal(a.take('start'), 'mend the wall');
  for (const [key, text] of before) seen.set(key, text);
  assert.equal(b.take('start'), null);
});

test('a full store: a text that another window left does not come back after it was sent', () => {
  let isFull = false;
  const pc = computer({ isFull: (key) => isFull && !pc.disk.kept.has(key) });
  pc.open('old').keep('start', 'mend the wall');
  pc.close('old');
  isFull = true;
  const page = pc.open('a');
  assert.equal(page.take('start'), 'mend the wall');
  page.drop('start');
  assert.equal(pc.open('b').take('start'), null);
});

test('a session that went to another window takes its text along, also one that is not on the disk', () => {
  const pc = computer();
  const [a, b] = [pc.open('a'), pc.open('b')];
  a.keep('next:s', 'go on');
  a.leave('next:s');
  assert.equal(a.has('next:s'), false);
  assert.equal(b.take('next:s'), 'go on');
  assert.equal(a.take('next:s'), null);
});

test('a session with another id: also what a closed window left, and what is there already stays', () => {
  const pc = computer();
  pc.open('old').keep('next:was', 'first');
  pc.close('old');
  const page = pc.open('a');
  page.keep('next:id', 'second');
  page.move('next:was', 'next:id');
  assert.equal(page.take('next:id'), 'first\n\nsecond');
  assert.equal(page.take('next:was'), null);
});

test('what nobody asked for in 90 days is deleted when a window starts, and nothing younger or of a window that is open', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const pc = computer();
  pc.open('gone').keep('next:x', 'old');
  pc.open('there').keep('next:y', 'old, and its window is open');
  pc.close('gone');
  pc.forward(80 * DAY);
  pc.open('gone too').keep('next:z', 'young');
  pc.close('gone too');
  pc.open('a');
  assert.equal(pc.disk.length, 3, 'not after 80');
  pc.forward(11 * DAY);
  pc.open('b');
  assert.deepEqual([...pc.disk.kept.keys()].map((key) => key.split('|')[1]), ['there', 'gone too']);
});
