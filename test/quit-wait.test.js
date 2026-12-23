'use strict';
// quit-wait.js: the quit is held after the windows are closed until every
// terminal's program has ended.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { holdQuitForTerminals, QUIT_WAIT_MS, END_LEFT_MS, BUSY_WAIT_MS, LAST_WAIT_MS } = require('../quit-wait');

const settle = async () => { for (let i = 0; i < 2; i++) await new Promise((resolve) => setImmediate(resolve)); };

/**
 * An app whose will-quit handlers run in order, as Electron's do. And as there, a quit()
 * out of one of them does nothing, also one that comes out of a promise they began:
 * Electron runs those before it has come back from the event.
 */
function setUp({ live = 0, leaving, last, endLeftMs } = {}) {
  const s = { live, creating: 0, closing: 0, time: 0, steps: [], log: [], quits: 0, relaunches: 0, answer: null, fail: null };
  const handlers = [];
  let inTick = false; // Electron does nothing for a quit() in the tick of a will-quit
  const app = { on: (name, fn) => { assert.equal(name, 'will-quit'); handlers.push(fn); }, quit: () => { if (!inTick) s.quits++; }, relaunch: () => { s.relaunches++; } };
  const at = (level) => (...text) => s.log.push(level + ' ' + text.join(' '));
  s.hold = holdQuitForTerminals({
    app, log: { info: at('info'), warn: at('warn'), error: at('error') }, now: () => s.time, leaving, last, endLeftMs,
    setTimer: (run, ms) => { s.timer = { run, ms }; return s.timer; }, clearTimer: (timer) => { if (s.timer === timer) s.timer = null; },
    launches: {
      liveCount: () => s.live,
      creatingCount: () => s.creating,
      closingCount: () => s.closing,
      endStarting: () => s.steps.push('endStarting'),
      endLeft: () => { s.endedLeftAt = [...(s.endedLeftAt || []), s.time]; },
      whenAllEnded: (ms) => new Promise((resolve, reject) => { s.answer = (all) => { if (!all) s.time += ms; resolve(all); }; s.fail = reject; }),
    },
  });
  app.on('will-quit', () => { if (!s.hold.holding()) s.steps.push('close databases'); });
  /** Lets the time go by with nothing ending, until `until` or until the quit goes on. */
  s.pass = async (until) => { while (s.time < until && !s.quits) { s.answer(false); await settle(); } };
  s.willQuit = () => {
    let prevented = false;
    inTick = true;
    setImmediate(() => { inTick = false; });
    for (const fn of handlers) fn({ preventDefault() { prevented = true; } });
    return prevented;
  };
  return s;
}

test('no terminal: the quit is not held', () => {
  const s = setUp();
  assert.equal(s.willQuit(), false);
  assert.deepEqual(s.steps, ['close databases']);
  assert.equal(s.quits, 0);
});

test('sessions that go on: the quit waits until they are handed over, also with no terminal of its own', async () => {
  let over;
  const s = setUp({ leaving: () => new Promise((resolve) => { over = resolve; }) });
  assert.equal(s.willQuit(), true);
  s.answer(true);
  await settle();
  assert.equal(s.quits, 0);
  over();
  await settle();
  assert.equal(s.quits, 1);
  assert.equal(setUp({ leaving: () => null }).willQuit(), false);
});

test('sessions that have been handed over before the windows were closed: the quit goes on all the same', async () => {
  const s = setUp({ leaving: () => Promise.resolve() });
  assert.equal(s.willQuit(), true);
  s.answer(true);
  await settle();
  assert.equal(s.quits, 1);
  assert.equal(s.willQuit(), false);
});

test('the last work comes when nothing writes any more, once, and the databases are closed after it', async () => {
  for (const live of [0, 2]) {
    let over;
    let begun = 0;
    const s = setUp({ live, last: () => { begun++; return new Promise((resolve) => { over = resolve; }); } });
    assert.equal(s.willQuit(), true);
    if (live) {
      assert.equal(begun, 0, 'an ending terminal still writes');
      s.live = 0;
      s.answer(true);
      await settle();
    }
    assert.equal(s.willQuit(), true, 'a second quit meanwhile');
    assert.equal(s.hold.startAgain(), true, 'a second launch waits for it');
    assert.deepEqual([begun, s.quits, s.steps.includes('close databases')], [1, 0, false]);
    over();
    await settle();
    assert.equal(s.quits, 1);
    assert.equal(s.willQuit(), false);
    assert.deepEqual([begun, s.steps.at(-1)], [1, 'close databases']);
  }
  const none = setUp({ live: 1, last: () => null });
  none.willQuit();
  none.answer(true);
  await settle();
  assert.equal(none.quits, 1, 'nothing to do');
});

test('last work that never ends holds the quit for a limited time, and the process is ended then', async () => {
  for (const live of [0, 1]) {
    const s = setUp({ live, last: () => new Promise(() => {}) });
    s.willQuit();
    if (live) { s.answer(true); await settle(); }
    assert.equal(s.timer.ms, LAST_WAIT_MS);
    assert.deepEqual([s.quits, s.hold.isLeft()], [0, false]);
    s.timer.run();
    await settle();
    assert.deepEqual([s.quits, s.hold.isLeft(), s.willQuit()], [1, true, false]);
  }
  const quick = setUp({ last: () => Promise.resolve() });
  quick.willQuit();
  await settle();
  assert.deepEqual([quick.quits, quick.timer, quick.hold.isLeft()], [1, null, false]);
});

test('main.js: a thread that is left is ended with the process, for an exit waits for it', () => {
  const { cut, load } = require('../test-support/source-cut');
  for (const left of [false, true]) {
    const did = [];
    load(cut('main.js', "app.on('quit', () => pty.endLeft());", "process.on('exit'"), {
      file: 'main.js',
      globals: { app: { on: (_name, run) => run() }, pty: { endLeft: () => did.push('terminals') }, quitWait: { isLeft: () => left }, process: { pid: 7, kill: (...how) => did.push(how.join(' ')) } },
    });
    assert.deepEqual(did, left ? ['terminals', '7 SIGKILL'] : ['terminals']);
  }
});

test('live terminals: held once, the databases stay open, and the quit goes on after the last end', async () => {
  const s = setUp({ live: 3 });
  assert.equal(s.willQuit(), true);
  assert.equal(s.willQuit(), true, 'a second quit during the wait');
  assert.deepEqual(s.steps, ['endStarting']);
  await settle();
  assert.equal(s.quits, 0);
  s.live = 0;
  s.answer(true);
  await settle();
  assert.equal(s.quits, 1);
  assert.equal(s.hold.holding(), false);
  assert.equal(s.willQuit(), false);
  assert.deepEqual(s.steps, ['endStarting', 'close databases']);
  assert.deepEqual(s.log, ['info [quit] 3 terminals ended in 0 ms']);
});

test('all programs are gone at once: the quit still goes on', async () => {
  const s = setUp({ live: 1 });
  assert.equal(s.willQuit(), true);
  s.answer(true);
  await settle();
  assert.equal(s.quits, 1);
});

test('a program that does not end, or a wait that fails: the quit goes on all the same', async () => {
  for (const [finish, line] of [[(s) => s.pass(Infinity), /^warn .* 2 of 2 terminals have not ended in 10000 ms/], [(s) => s.fail(new Error('x')), /^error /]]) {
    const s = setUp({ live: 2 });
    s.willQuit();
    await finish(s);
    await settle();
    assert.equal(s.quits, 1);
    assert.equal(s.willQuit(), false, 'not held again, although they are still there');
    assert.equal(s.log.length, 1);
    assert.match(s.log[0], line);
  }
});

test('what is left after its time is ended, once, and the wait goes on for its end', async () => {
  const s = setUp({ live: 2 });
  s.closing = 2;
  s.willQuit();
  await s.pass(END_LEFT_MS - 1);
  assert.deepEqual([s.endedLeftAt, s.quits], [[END_LEFT_MS], 0]);
  await s.pass(END_LEFT_MS + 2000);
  assert.equal(s.endedLeftAt.length, 1);
  s.answer(true);
  await settle();
  assert.equal(s.quits, 1);
  assert.match(s.log[0], /^info .*2 terminals ended in 22000 ms/);
});

test('no program is ended by its pid while it may not have had its notice and 5 s for it', () => {
  // Three deaf programs next to it in its console take Windows 15 s.
  assert.ok(END_LEFT_MS >= 20000);
});

test('a program Windows is still creating, or a console it is still closing, keeps the quit back, up to a limit of its own', async () => {
  for (const busy of ['creating', 'closing']) {
    const s = setUp({ live: 1 });
    s[busy] = 1;
    s.willQuit();
    await s.pass(40000);
    assert.equal(s.quits, 0);
    s[busy] = 0; // there now; its end takes a moment
    await s.pass(42000);
    assert.equal(s.quits, 0);
    s.answer(true);
    await settle();
    assert.equal(s.quits, 1);
    assert.match(s.log[0], /^info /);

    const stuck = setUp({ live: 1 });
    stuck[busy] = 1;
    stuck.willQuit();
    await stuck.pass(Infinity);
    assert.equal(stuck.quits, 1);
    assert.ok(stuck.time >= BUSY_WAIT_MS && stuck.time <= BUSY_WAIT_MS + QUIT_WAIT_MS, String(stuck.time));
  }
});

test('a second launch during the wait starts the app anew after it, once, and nothing outside it', async () => {
  const s = setUp({ live: 1 });
  assert.equal(s.hold.begun(), false);
  assert.equal(s.hold.startAgain(), false);
  s.willQuit();
  assert.equal(s.hold.begun(), true);
  assert.equal(s.hold.startAgain(), true);
  assert.equal(s.hold.startAgain(), true);
  assert.equal(s.relaunches, 1);
});

test('main.js: the databases are closed when the quit goes on, not while it is held', () => {
  const { cut, load } = require('../test-support/source-cut');
  const closed = [];
  let held = true;
  let willQuit = null;
  load(cut('main.js', "app.on('will-quit', () => {", '// The last statement of the file'), {
    file: 'main.js',
    globals: {
      app: { on: (_name, fn) => { willQuit = fn; } }, quitWait: { holding: () => held },
      closeDb: () => closed.push('db'), tokenUsage: { close: () => closed.push('tokens') },
      folderAccess: { end: () => closed.push('looks at folders') },
    },
  });
  willQuit();
  assert.deepEqual(closed, []);
  held = false;
  willQuit();
  assert.deepEqual(closed, ['db', 'tokens', 'looks at folders']);
});

test('main.js: a second launch asks the wait first, before it makes a window', () => {
  const { cut, load } = require('../test-support/source-cut');
  const made = [];
  const handlers = {};
  let held = true;
  let returning = true;
  load(cut('main.js', "  app.on('second-instance', () => {", '  app.whenReady().then('), {
    file: 'main.js',
    globals: {
      app: { on: (name, fn) => { handlers[name] = fn; } }, quitWait: { startAgain: () => held }, keptReturn: { isBusy: () => returning },
      registry: { lastUsed: () => null, windowCount: () => 0 }, createWindow: () => made.push('window'),
    },
  });
  handlers['second-instance']();
  assert.deepEqual(made, []);
  held = false;
  handlers['second-instance']();
  assert.deepEqual(made, [], 'the first window is on its way');
  returning = false;
  handlers['second-instance']();
  assert.deepEqual(made, ['window']);
});

test('main.js: a second launch does not make the database smaller, which the app that runs has open', () => {
  const { cut, load } = require('../test-support/source-cut');
  const packed = [];
  const lastOf = (isFirst) => {
    let last;
    load(cut('main.js', 'const quitWait = ', '/** What a quit waits for besides the terminals'), {
      file: 'main.js',
      globals: {
        require: () => ({ holdQuitForTerminals: (parts) => { last = parts.last; } }), app: {}, quitPrograms: {}, log: {}, leaving: () => null,
        gotSingleInstanceLock: isFirst, dataFolder: { packLists: () => { packed.push(isFirst); return 'packing'; } },
      },
    });
    return last();
  };
  assert.equal(lastOf(false), null);
  assert.deepEqual(packed, []);
  assert.equal(lastOf(true), 'packing');
});

test('main.js: the wait listens before the handler that closes the databases, and both know of it', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const made = src.indexOf("const quitWait = require('./quit-wait').holdQuitForTerminals({ app, ...quitPrograms, log, leaving: () => leaving(), last: () => (gotSingleInstanceLock ? dataFolder.packLists() : null) });");
  assert.ok(src.includes('const all = [keptSessions.leaving(), tokenUsage.leaving?.()].filter(Boolean);'));
  const willQuit = src.indexOf("app.on('will-quit', () => {\n  if (quitWait.holding()) return;\n  closeDb();");
  assert.ok(made > 0 && willQuit > made);
  assert.ok(src.includes("app.on('before-quit', (event) => {\n  if (event?.defaultPrevented || quitWait.begun()) return;\n"));
});

test('what is left is ended sooner where that is asked for', async () => {
  const s = setUp({ live: 1, endLeftMs: 5000 });
  assert.equal(s.willQuit(), true);
  await settle();
  await s.pass(60000);
  assert.deepEqual(s.endedLeftAt, [5000]);
  assert.equal(s.quits, 1);
});
