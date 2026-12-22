const test = require('node:test');
const assert = require('node:assert/strict');

const { create } = require('../public/while-visible');

// public/while-visible.js: work that rests while the window cannot be seen.

function setup() {
  const h = { now: 0, timers: [], listeners: [], doc: { hidden: false, addEventListener: (_name, fn) => h.listeners.push(fn) }, runs: [] };
  h.whileVisible = create({
    doc: h.doc, now: () => h.now,
    setTimer: (fn, ms) => { const timer = { fn, at: h.now + ms }; h.timers.push(timer); return timer; },
    clearTimer: (timer) => { h.timers = h.timers.filter((t) => t !== timer); },
  });
  h.advance = (ms) => {
    const end = h.now + ms;
    for (;;) {
      const next = h.timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      h.timers.splice(h.timers.indexOf(next), 1);
      h.now = Math.max(h.now, next.at);
      next.fn();
    }
    h.now = end;
  };
  h.show = (visible) => { h.doc.hidden = !visible; for (const fn of h.listeners) fn(); };
  h.start = (everyMs, options) => h.whileVisible(() => h.runs.push(h.now), everyMs, options);
  return h;
}

test('it runs on its clock while the window can be seen', () => {
  const h = setup();
  h.start(30);
  h.advance(100);
  assert.deepEqual(h.runs, [30, 60, 90]);
});

test('a hidden window: one timer runs out, and then there is none', () => {
  const h = setup();
  h.start(30);
  h.show(false);
  h.advance(1000);
  assert.deepEqual([h.runs, h.timers], [[], []]);
});

test('what is overdue runs in the moment the window comes back, once, and goes on from there', () => {
  const h = setup();
  h.start(30);
  h.show(false);
  h.advance(1000);
  h.show(true);
  assert.deepEqual(h.runs, [1000]);
  h.advance(30);
  assert.deepEqual(h.runs, [1000, 1030]);
});

test('a window hidden for a moment keeps its clock', () => {
  const h = setup();
  h.start(30);
  h.advance(10);
  h.show(false);
  h.advance(5);
  h.show(true);
  assert.deepEqual(h.runs, []);
  h.advance(15);
  assert.deepEqual(h.runs, [30]);
  assert.equal(h.timers.length, 1);
});

test('the clock of the computer set back does not make it wait longer', () => {
  const h = setup();
  let wake;
  h.advance(4000000);
  h.start(30);
  h.show(false);
  h.advance(10);
  h.now -= 3600000;
  h.show(true);
  assert.equal(h.runs.length, 1, 'how long it rested is not known, so it runs');
  h.advance(30);
  assert.equal(h.runs.length, 2);

  h.show(false);
  h.timers = [];
  let on = false;
  wake = h.start(30, { keepsOn: () => on });
  h.now -= 3600000;
  on = true;
  wake();
  h.advance(30);
  assert.equal(h.runs.length, 3);
});

test('always: every return runs it', () => {
  const h = setup();
  h.start(30, { always: true });
  h.show(false);
  h.advance(5);
  h.show(true);
  assert.deepEqual(h.runs, [5]);
  assert.equal(h.timers.length, 1);
});

test('keepsOn: work that is under way goes on in a hidden window until it is done', () => {
  const h = setup();
  let busy = true;
  h.start(30, { keepsOn: () => busy });
  h.show(false);
  h.advance(65);
  assert.deepEqual(h.runs, [30, 60]);
  busy = false;
  h.advance(1000);
  assert.deepEqual([h.runs, h.timers], [[30, 60], []]);
});

test('wake: work that begins in a hidden window gets its clock', () => {
  const h = setup();
  let busy = false;
  const wake = h.start(30, { keepsOn: () => busy });
  h.show(false);
  h.advance(100);
  wake();
  assert.deepEqual(h.timers, [], 'nothing is under way');
  busy = true;
  wake();
  wake();
  assert.equal(h.timers.length, 1);
  h.advance(30);
  assert.deepEqual(h.runs, [100, 130]);
});

test('a run that throws does not end the clock', () => {
  const h = setup();
  let tries = 0;
  h.whileVisible(() => { tries += 1; throw new Error('no'); }, 10);
  for (let i = 0; i < 3; i++) assert.throws(() => h.advance(10), /no/);
  assert.equal(tries, 3);
});
