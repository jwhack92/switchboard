'use strict';
// A long message history is written in slices, newest first (public/history-page.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHistoryPage, historyResults } = require('../public/history-page');

/** A page over fake elements; every rendered entry costs `cost` ms of the fake clock. */
function setup({ total, cost = 1, tallAfter = 5, render = (i) => ({ entry: i }) }) {
  const make = () => ({ kids: [], style: {}, append(...k) { this.kids.push(...k); }, prepend(...k) { this.kids.unshift(...k); } });
  const later = [];
  let clock = 0, most = 0;
  const page = createHistoryPage({
    total, render: (i) => { clock += cost; return render(i); },
    make, now: () => clock, later: (fn) => later.push(fn),
    beforeAdd() {}, isTall: () => shown().length >= tallAfter,
  });
  page.start();
  function shown() { return page.el.kids.flatMap((slice) => slice.kids.map((el) => el.entry)); }
  const turn = () => { const t = clock; later.shift()(); most = Math.max(most, clock - t); };
  return { page, later, shown, turn, most: () => most };
}

test('the newest entries are there at once, enough of them to fill the view', () => {
  const s = setup({ total: 1000 });
  const now = s.shown();
  assert.ok(now.length >= 5 && now.length < 100, String(now.length));
  assert.equal(now.at(-1), 999);
  assert.equal(s.page.loading, true);
});

test('the rest follows in short turns, and all is in order in the end', () => {
  const s = setup({ total: 1000 });
  let done = 0;
  s.page.whenDone(() => done++);
  while (s.later.length) s.turn();
  assert.deepEqual(s.shown(), Array.from({ length: 1000 }, (_, i) => i));
  assert.ok(s.most() <= 15, String(s.most()));
  assert.equal(done, 1);
  assert.equal(s.page.loading, false);
  s.page.whenDone(() => done++);
  assert.equal(done, 2, 'at once when it is complete');
});

test('entries that show nothing make no gap and no empty page', () => {
  const s = setup({ total: 10, render: (i) => (i % 2 ? { entry: i } : null) });
  while (s.later.length) s.turn();
  assert.deepEqual(s.shown(), [1, 3, 5, 7, 9]);
  assert.equal(s.page.count, 5);
  assert.equal(setup({ total: 10, render: () => null }).page.count, 0);
});

test('a page that is given up renders nothing more and calls nobody', () => {
  const s = setup({ total: 1000 });
  s.page.whenDone(() => assert.fail('called'));
  const had = s.shown().length;
  s.page.stop();
  while (s.later.length) s.turn();
  assert.equal(s.shown().length, had);
});

test('an entry that cannot be rendered does not end the page', () => {
  const s = setup({ total: 20, render: (i) => { if (i === 3) throw new Error('odd'); return { entry: i }; } });
  while (s.later.length) s.turn();
  assert.equal(s.shown().length, 19);
});

const use = (id) => ({ type: 'tool_use', id });
const result = (id, content) => ({ type: 'tool_result', tool_use_id: id, content });
const entry = (...content) => ({ message: { content } });

test('a result belongs to the first call with its id, whichever is rendered first', () => {
  const a = use('1'), again = use('1'), b = use('2');
  const r = historyResults([entry(a), entry(result('1', 'one')), entry(again), entry(b), entry(result('9', 'nine')), null, { message: { content: 'text' } }]);
  assert.equal(r.has(a), true);
  assert.equal(r.of(a), 'one');
  assert.equal(r.has(again), false);
  assert.equal(r.has(b), false);
  assert.equal(r.shownWithCall(result('1')), true);
  assert.equal(r.shownWithCall(result('9')), false);
  assert.equal(r.shownWithCall({ type: 'tool_result' }), false);
});
