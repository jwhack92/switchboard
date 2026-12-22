'use strict';
// slices.js: long work gives way to everything else, and stops when it is told to.
// newest-first.js: the order of the sessions, with each date read once.

const test = require('node:test');
const assert = require('node:assert/strict');
const { SLICE_MS, inSlices, atOnce } = require('../slices');
const { newestFirst } = require('../newest-first');

/** Work of `count` steps that take `ms` each, on a clock moved by the work itself. */
function boot(count, ms) {
  const h = { ms: 0, done: 0, pauses: [] };
  h.steps = (function* steps() {
    for (let i = 0; i < count; i++) { h.ms += ms; h.done++; yield; }
    return 'all';
  })();
  h.with = { now: () => h.ms, pause: async () => { h.pauses.push(h.done); } };
  return h;
}

test('it goes on until a slice is over, then lets the rest run, and gives the answer', async () => {
  const h = boot(5, SLICE_MS / 2);
  assert.equal(await inSlices(h.steps, h.with), 'all');
  assert.deepEqual(h.pauses, [2, 4]);
});

test('short work is done at once, before the caller goes on', () => {
  const h = boot(3, 1);
  inSlices(h.steps, h.with);
  assert.equal(h.done, 3);
});

test('timers and messages come in between the slices', async () => {
  let ticks = 0;
  const timer = setInterval(() => { ticks++; }, 1);
  await inSlices((function* steps() {
    for (let i = 0; i < 8; i++) { for (const end = performance.now() + SLICE_MS; performance.now() < end;); yield; }
  })());
  clearInterval(timer);
  assert.ok(ticks >= 3, `${ticks} ticks`);
});

test('stopped on the way, no further step runs', async () => {
  const h = boot(10, SLICE_MS);
  assert.equal(await inSlices(h.steps, { ...h.with, stopped: () => h.done === 3 }), undefined);
  assert.equal(h.done, 3);
});

test('an error in a step reaches the caller', async () => {
  const bad = () => (function* steps() { yield; throw new Error('broken'); })();
  await assert.rejects(inSlices(bad()), /broken/);
  assert.throws(() => atOnce(bad()), /broken/);
});

test('without a break the answer is there at once', () => {
  assert.equal(atOnce(boot(500, 100).steps), 'all');
});

test('the newest session is first, those without a date last, and equal ones keep their order', () => {
  const at = (id, modified) => ({ id, modified });
  const list = [at('none'), at('old', '2026-01-01T00:00:00.000Z'), at('zone', '2026-01-03T00:00:00+02:00'), at('bad', 'soon'),
    at('new', '2026-01-02T23:00:00.000Z'), at('old too', '2026-01-01T00:00:00Z')];
  assert.equal(newestFirst(list), list);
  assert.deepEqual(list.map((s) => s.id), ['new', 'zone', 'old', 'old too', 'none', 'bad']);
});

test('the date of a session is read once, however long the list', () => {
  let reads = 0;
  const list = Array.from({ length: 300 }, (_, i) => ({ get modified() { reads++; return new Date(i * 7919 % 1000).toISOString(); } }));
  newestFirst(list);
  assert.equal(reads, 300);
});
