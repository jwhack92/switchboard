'use strict';
// The faults that weigh most after a limit of the plan, for nobody looks then: the
// message sent twice, or into a session that is not where the limit left it; and a
// session that never goes on (plan-use.js, go-on-queue.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { AFTER_MS } = require('../plan-use');
const { boot, T0 } = require('../test-support/plan-use-boot');
const { cut } = require('../test-support/source-cut');

const MIN = 60000;
const HOUR = 60 * MIN;
const OVER = T0 + HOUR + AFTER_MS + 300;

const noticeOf = (h) => h.heard.get('after-limit')();
const goAll = (h, ids = null) => h.heard.get('after-limit-continue')({}, ids);
const ids = (h) => h.typed().map(({ id }) => id);
const sent = async (h) => { await h.goTo(h.T); const { request, to } = h.typed().at(-1); return h.answer(request, { ok: true }, to); };
async function stopped(names, options) {
  const h = boot(options);
  for (const name of names) { h.add(name); await h.stopAt(name, T0 + HOUR); }
  return h;
}

test('one that got the message and has not begun yet does not get it again', async () => {
  const h = await stopped(['a', 'b']);
  await h.goTo(OVER);
  goAll(h);
  await sent(h);
  h.busy('a', true);
  await h.goTo(h.T + 24000);
  assert.deepEqual(ids(h), ['a', 'b']);
  await sent(h); // b is slow to begin, and the list is still open in the other window
  assert.equal(goAll(h, ['b']).ok, false);
  assert.equal(h.plan.setGoOn('b', true).ok, false);
  await h.goTo(h.T + 10000);
  assert.deepEqual(ids(h), ['a', 'b']);
  await h.goTo(h.T + MIN); // it was lost: the user may send it once more
  assert.equal(goAll(h, ['b']).ok, true);
});

test('one that begins before its window has answered, and meets a limit again, can be told to go on after that', async () => {
  const h = await stopped(['a']);
  await h.goTo(OVER);
  goAll(h);
  await h.goTo(h.T + 10);
  h.busy('a', true); // Enter was heard by the program first
  await sent(h);
  h.busy('a', false);
  await h.stopAt('a', h.T + HOUR);
  assert.equal(h.plan.setGoOn('a', true).ok, true);
});

test('a session that went on in another program since gets nothing: its transcript says so', async () => {
  const h = await stopped(['a', 'b'], { auto: true });
  h.ends.a = { limit: null, atMs: h.T + 10 * MIN }; // in a terminal outside the app
  await h.goTo(OVER);
  assert.deepEqual(ids(h).filter((id) => id === 'a'), []);
  assert.equal(h.row('a'), undefined, 'it does not wait for a limit any more');
  await h.goTo(h.T + 5000);
  assert.deepEqual(ids(h), ['b']);
});

test('a transcript that cannot be read now holds nobody up', async () => {
  const h = await stopped(['a'], { auto: true });
  h.ends = {};
  await h.goTo(OVER);
  assert.deepEqual(ids(h), ['a']);
});

test('what happens while the transcript is read counts: set aside, or at work', async () => {
  for (const what of [(h) => h.aside.add('a'), (h) => h.busy('a', true), (h) => h.map.delete('a')]) {
    const h = await stopped(['a']);
    await h.goTo(OVER);
    h.onRead = () => what(h);
    goAll(h);
    await h.goTo(h.T + 1000);
    assert.deepEqual(h.typed(), []);
  }
});

test('a limit of one model says nothing about the others: they get theirs', async () => {
  const h = await stopped(['a', 'b'], { auto: true });
  await h.goTo(OVER);
  await sent(h);
  h.busy('a', true);
  h.T += 1000;
  h.ends.a = { limit: { which: 'other', isOfModel: true, atMs: h.T, untilMs: T0 + 100 * HOUR }, atMs: h.T };
  h.busy('a', false);
  await h.goTo(h.T + 70000); // the first one is no proof, so the next one waits its minute
  assert.deepEqual(ids(h), ['a', 'b']);
  assert.equal(noticeOf(h), null);
  assert.equal(h.row('a').untilMs, T0 + 100 * HOUR);
});

test('a limit whose line is written late is seen: the end of a turn that is still open is no end', async () => {
  const h = boot({ auto: true });
  h.add('a');
  h.busy('a', true);
  h.T += 5000;
  h.ends.a = { limit: null, atMs: h.T, isOpen: true }; // the result of a tool
  h.busy('a', false);
  await h.goTo(h.T + 500);
  h.ends.a = { limit: { which: 'five', atMs: h.T, untilMs: T0 + HOUR }, atMs: h.T };
  await h.goTo(h.T + 2500);
  assert.equal(h.row('a').goOn, true);
});

test('one that was set aside when its turn came is in the notice when it is back', async () => {
  const h = await stopped(['a'], { auto: true });
  h.aside.add('a');
  await h.goTo(OVER);
  assert.deepEqual([h.typed(), noticeOf(h)], [[], null]);
  h.aside.delete('a');
  h.plan.signals('a', { live: true, busy: false });
  assert.deepEqual(noticeOf(h), { kind: 'over', count: 1 });
});

test('a session the user stopped, whose program has not ended yet, gets nothing', async () => {
  const h = await stopped(['a', 'b'], { auto: true });
  h.map.get('a').stopRequested = true;
  await h.goTo(OVER);
  assert.deepEqual(ids(h).filter((id) => id === 'a'), []);
  await h.goTo(h.T + 5000);
  assert.deepEqual(ids(h), ['b']);
});

test('taken back while the message is on its way: that is not said to have worked', async () => {
  const h = await stopped(['a'], { auto: true });
  await h.goTo(OVER);
  assert.equal(h.typed().length, 1);
  assert.deepEqual(h.plan.setGoOn('a', false), { ok: false, error: 'The message is on its way.' });
});

test('main: an archived session that still runs counts as set aside', () => {
  const block = cut('main.js', '  lastDone: (id) => sessionFiles.lastDone(id),', '  autoOn: () =>');
  const of = (archived) => new Function('isAside', 'getMeta', `return ({ ${block} }).isAside('a');`)(() => false, () => ({ archived }));
  assert.deepEqual([of(1), of(0)], [true, false]);
});
