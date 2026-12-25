const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { cut, load, peek } = require('../test-support/source-cut');
const { goneName } = require('../test-support/folder-gone');
const { createCtxWatch, SETTLE_MS, STATE_EVERY_MS, METER_EVERY_MS, RETRY_MS } = require('../ctx-watch');

// ctx-watch.js: which sessions the context-handoff hook has written about.

const A = 'aaaaaaaa-2222-4333-8444-555555555555';
const B = 'bbbbbbbb-2222-4333-8444-555555555555';
const DIR = path.join('data', 'claude-ctx');

function setup({ missing = false, clock = {} } = {}) {
  const h = { now: 1000000, timers: [], told: [], errors: [], missing, closed: 0 };
  h.watch = createCtxWatch({
    dir: DIR, log: { error: (...args) => h.errors.push(args) }, now: () => h.now, ...clock,
    onChange: (change) => h.told.push(change),
    fs: { watch: (_dir, fn) => {
      if (h.missing) throw Object.assign(new Error('no watch'), { code: h.missing === true ? 'ENOENT' : h.missing });
      h.event = (name) => fn('rename', name);
      h.watcher = Object.assign(new EventEmitter(), { close: () => { h.closed += 1; } });
      return h.watcher;
    } },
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
  h.watch.start();
  h.first = h.told.splice(0);
  return h;
}
const change = (fields) => ({ ids: [], states: [], limits: false, all: false, ...fields });

test('the watch says at its start that anything can be different, and then costs nothing', () => {
  const h = setup();
  assert.deepEqual(h.first, [change({ all: true })]);
  assert.deepEqual(h.timers, []);
});

test('a changed file names its session once, after the hook had time to finish', () => {
  const h = setup();
  h.event(A + '.state.json');
  h.event(A + '.json');
  h.event(B + '.json');
  h.advance(SETTLE_MS - 1);
  assert.deepEqual(h.told, []);
  h.advance(1);
  assert.deepEqual(h.told, [change({ ids: [A, B], states: [A] })]);
  h.advance(METER_EVERY_MS * 2);
  assert.equal(h.told.length, 1);
  assert.deepEqual(h.timers, []);
});

test('the meter of a session that works is told every 15 s, however often it is written', () => {
  const h = setup();
  for (let i = 0; i < 400; i++) { h.event(A + '.json'); h.advance(100); }
  const count = h.told.length;
  assert.ok(count >= 3 && count <= 4, String(count));
});

test('the end of a turn is told at once, though the meter was told just now', () => {
  const h = setup();
  h.event(A + '.json');
  h.advance(STATE_EVERY_MS);
  h.event(A + '.json');
  h.event(A + '.state.json');
  h.advance(SETTLE_MS);
  assert.deepEqual(h.told.at(-1), change({ ids: [A], states: [A] }));
});

test('the last change of a burst is always told', () => {
  const h = setup();
  h.event(A + '.json');
  h.advance(SETTLE_MS);
  h.event(A + '.json');
  h.advance(METER_EVERY_MS);
  assert.equal(h.told.length, 2);
});

test('the switch and the limits are changes too; other files are not', () => {
  const h = setup();
  for (const name of [A + '.json.tmp', 'handoffs', 'notes.json', A + '.md']) h.event(name);
  assert.deepEqual(h.timers, []);
  h.event(A + '.off');
  h.event('limits.json');
  h.advance(SETTLE_MS);
  assert.deepEqual(h.told, [change({ ids: [A], limits: true })]);
});

test('an event without a name can be anything', () => {
  const h = setup();
  h.event(null);
  assert.deepEqual(h.told, [change({ all: true })]);
});

test('no folder yet: there is nothing to read, and all is told within 5 s after it is there', () => {
  const h = setup({ missing: true });
  assert.deepEqual([h.first, h.watch.blind()], [[], false]);
  h.advance(60000);
  assert.deepEqual([h.told, h.timers.length], [[], 1]);
  h.missing = false;
  h.advance(5000);
  assert.deepEqual([h.told, h.watch.running(), h.watch.blind()], [[change({ all: true })], true, false]);
});

test('a folder that cannot be watched: the readers are told to look every 15 s, until it can', () => {
  const h = setup({ missing: 'ENOSPC' });
  assert.deepEqual([h.first, h.watch.blind()], [[change({ all: true })], true]);
  h.advance(60000);
  assert.deepEqual(h.told, Array(4).fill(change({ all: true })));
  h.missing = false;
  h.advance(RETRY_MS);
  assert.deepEqual([h.told.length, h.watch.blind()], [5, false]);
  h.advance(60000);
  assert.equal(h.told.length, 5);
});

test('the clock of the computer set back holds nothing up', (t) => {
  let behind = 0;
  let h = null;
  const steady = () => (h ? h.now : 1000000);
  t.mock.method(Date, 'now', () => 5e9 + steady() - behind);
  t.mock.method(performance, 'now', steady);
  h = setup({ clock: { now: undefined } });
  h.event(A + '.state.json');
  h.advance(SETTLE_MS);
  assert.equal(h.told.length, 1);
  h.event(A + '.json'); // waits its 15 s
  behind = 3600000;
  h.event(A + '.state.json');
  h.advance(STATE_EVERY_MS);
  assert.deepEqual(h.told.at(-1), change({ ids: [A], states: [A] }));
  h.event(A + '.json');
  h.advance(METER_EVERY_MS);
  assert.equal(h.told.length, 3);
});

test('a folder that goes away, or a watch that fails, is watched again', () => {
  for (const end of [(h) => { for (let i = 0; i < 100; i++) h.event(goneName(DIR)); }, (h) => h.watcher.emit('error', new Error('EPERM'))]) {
    const h = setup();
    end(h);
    assert.equal(h.watch.running(), false);
    assert.ok(h.closed);
    assert.equal(h.watch.blind(), true, 'until it is known whether there is still a folder');
    h.advance(RETRY_MS);
    assert.equal(h.watch.running(), true);
  }
});

test('main.js: turn markers are read on every tick while their folder cannot be watched, else when they are due', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-ctx-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  let options;
  const calls = [];
  const note = (name) => () => calls.push(name);
  const main = load(cut('main.js', 'workflowScanner = createWorkflowScanner({', '// The agents and background shells of the running sessions'), {
    file: 'main.js',
    modules: { './ctx-watch': undefined },
    globals: {
      createWorkflowScanner: (o) => { options = o; return { start() {} }; }, workflowScanner: null, workflowTokens: null,
      PROJECTS_DIR: '', activeSessions: new Map(), log: console, claudeCtxDir: () => dir,
      sessionSignals: { refreshTurns: note('every'), refreshDueTurns: note('due'), noteMarkers: note('noted'), snapshot() {} },
      registry: { broadcast: note('told') },
      sessionAside: { look() {} }, keptReturn: null, keptSessions: { touchAll() {} }, taskbar: { update() {} },
    },
  });
  options.onTick();
  const watch = peek(main, 'ctxWatch');
  watch.start();
  t.after(watch.close);
  options.onTick();
  assert.deepEqual(calls, ['every', 'noted', 'told', 'due']);
});

test('after close nothing runs', () => {
  const h = setup();
  h.event(A + '.json');
  h.watch.close();
  assert.deepEqual(h.timers, []);
  h.event(A + '.json');
  h.advance(RETRY_MS);
  assert.deepEqual(h.told, []);
});

test('with the real file system: a file replaced the way the hook does it is told', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-ctx-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const told = [];
  let done;
  const heard = new Promise((resolve) => { done = resolve; });
  const watch = createCtxWatch({ dir, log: console, onChange: (c) => { if (c.ids.length) { told.push(c); done(); } } });
  watch.start();
  t.after(watch.close);
  fs.writeFileSync(path.join(dir, 'x.tmp'), '{}');
  fs.renameSync(path.join(dir, 'x.tmp'), path.join(dir, A + '.state.json'));
  const keep = setInterval(() => {}, 1000); // the watch's own timers hold no process open
  await heard;
  clearInterval(keep);
  assert.deepEqual(told[0], change({ ids: [A], states: [A] }));
});
