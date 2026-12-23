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

/** Pages of 10 entries with the numbers 0 to 29, the last one at once. */
function paged({ fail = false } = {}) {
  const head = { kids: [{ entry: 'head' }], after(slice) { kids.splice(kids.indexOf(head) + 1, 0, slice); } };
  const kids = [], later = [], frames = [];
  const s = { asked: 0, near: false, all: false };
  let first = 20, open;
  const page = createHistoryPage({
    total: 10, head, render: (i) => ({ entry: first + i }),
    earlier: () => { s.asked++; return new Promise((resolve) => { open = () => { first -= 10; resolve({ total: 10, more: first > 0 }); }; }); },
    near: () => s.near, all: () => s.all,
    make: () => ({ kids: [], style: {}, append(...k) { this.kids.push(...k); } }), now: () => 0,
    later: (fn) => later.push(fn), afterFrame: (fn) => frames.push(fn), beforeAdd() {}, isTall: () => true,
  });
  page.el.kids = kids;
  kids.push(head);
  page.start();
  const run = async () => { do { while (later.length) later.shift()(); await new Promise(setImmediate); } while (later.length); };
  return Object.assign(s, { page, run, frame: () => { frames.splice(0).forEach((fn) => fn()); return run(); }, answer: () => { open(); return run(); }, shown: () => kids.flatMap((k) => k.kids.map((el) => el.entry)) });
}
const numbers = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);

test('an earlier page is read when the reader is near the top after the browser has drawn, one at a time', async () => {
  const s = paged();
  await s.run();
  s.page.readOn();
  await s.frame();
  assert.equal(s.asked, 0, 'not near the top');
  s.near = true;
  s.page.readOn();
  s.page.readOn();
  await s.run();
  assert.equal(s.asked, 1);
  await s.answer();
  assert.deepEqual(s.shown(), ['head', ...numbers(10, 30)]);
  assert.equal(s.asked, 1, 'where the reader is now is only known after the next frame');
  s.near = false;
  await s.frame();
  assert.equal(s.asked, 1);
  assert.equal(s.page.loading, true, 'not the whole conversation yet');
});

test('when all is wanted the pages follow each other, and it is complete with the first one', async () => {
  const s = paged();
  let done = 0;
  s.page.whenDone(() => done++);
  await s.run();
  s.all = true;
  s.page.readOn();
  await s.answer();
  assert.deepEqual([s.asked, done], [2, 0]);
  await s.answer();
  assert.deepEqual(s.shown(), ['head', ...numbers(0, 30)]);
  assert.deepEqual([s.asked, done, s.page.loading], [2, 1, false]);
  s.page.readOn();
  assert.equal(s.asked, 2, 'nothing is asked for past the beginning');
});

test('a page that arrives after the history was left is not written', async () => {
  const s = paged();
  s.all = true;
  s.page.whenDone(() => assert.fail('called'));
  await s.run();
  s.page.stop();
  await s.answer();
  await s.frame();
  assert.deepEqual([s.shown(), s.asked], [['head', ...numbers(20, 30)], 1]);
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

test('a result shown by itself goes under its call when an earlier page has it; of several the last counts', () => {
  const loose = new Map();
  const alone = () => { const entry = { children: [], remove() { this.gone = true; } }; const el = { parentElement: entry, closest: () => null, remove() { entry.children.length = 0; } }; entry.children.push(el); return el; };
  const later = historyResults([entry(result('1', 'new')), entry(result('2', 'two'))], loose);
  const first = alone(), second = alone(), other = alone();
  later.shownAlone(result('1', 'new'), first);
  later.shownAlone(result('2', 'two'), other);
  historyResults([entry(result('1', 'old'))], loose).shownAlone(result('1', 'old'), second);
  const call = use('1');
  const r = historyResults([entry(call)], loose);
  assert.deepEqual([r.has(call), r.of(call)], [true, 'new']);
  r.joined(call);
  assert.deepEqual([first, second, other].map((el) => !!el.parentElement.gone), [true, true, false]);
  assert.deepEqual([...loose.keys()], ['2']);
});

test('a key pressed while the page loads is no error: the history has no element yet', () => {
  // app.js names it, and the keys are heard before that file has run.
  const { load } = require('../test-support/source-cut');
  const source = require('node:fs').readFileSync(require.resolve('../public/history-page.js'), 'utf8');
  const { historyKeyPlace } = load(source, { file: 'public/history-page.js', globals: {} });
  assert.equal(historyKeyPlace({ key: 'f', target: {} }), null);
});
