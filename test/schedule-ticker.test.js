// The minute ticker of main.js: what a computer that slept gets when it wakes,
// and what is said about a schedule that could not be started.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');
const { MAX_TICK_CATCHUP_MINUTES } = require('../public/schedule-time');

const MIN = 60 * 1000;
const START = new Date(2026, 11, 21, 8, 0).getTime();

/** The ticker against a clock and timers that only move when the test says so. */
function boot({ launch = (id) => ({ schedule: { id, name: `Task ${id}` }, target: {} }) } = {}) {
  const h = { now: START, window: { id: 1 }, missed: [], due: [], timers: [], sent: [], asked: 0, holds: true, ticks: [], work: 0, early: 0, reports: [], how: [], looked: [], notStarted: [], halted: false };
  class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [h.now])); } static now() { return h.now; } }
  const context = load('let scheduleTickerStop = null;\n'
    + cut('main.js', 'function fireSchedules(ids, reason) {', '// --- App lifecycle ---'), {
    file: 'main.js',
    globals: {
      Date: FakeDate, MAX_TICK_CATCHUP_MINUTES, isSessionBusy: () => false, scheduleHostWindow: () => h.window,
      setTimeout: (fn, ms) => { const timer = { fn, at: h.now + ms }; h.timers.push(timer); return timer; },
      clearTimeout: (timer) => { h.timers = h.timers.filter(t => t !== timer); },
      custody: { isPidAlive: () => true }, driverStore: { holdsLock: () => h.holds, isHalted: () => ({ halted: h.halted, reason: 'test' }), appendEvent() {} },
      registry: { sendTo: (_id, _channel, sent) => h.sent.push(sent.schedule.id) },
      projects: {
        dueSchedules: (now) => { h.ticks.push(now.getTime()); h.now += h.work; return h.due.splice(0); }, missedSchedules: () => { h.asked++; return h.missed.splice(0); },
      },
      scheduleRuns: {
        launch: (id, how) => { h.how.push(how.catchUp); return launch(id); }, looked: (at) => h.looked.push(at),
        begin: (id) => ({ id: `run of ${id}` }), notStarted: (...args) => h.notStarted.push(args),
      },
      mainFaults: { report: (...args) => h.reports.push(args) },
      log: { info() {}, warn() {}, error() {} },
    },
  });
  context.startScheduleTicker();
  /** The clock goes on. A sleep is one jump: every timer that is over by then runs after it. */
  h.pass = (ms) => {
    h.now += ms;
    for (const timer of h.timers.filter(t => t.at <= h.now + h.early).sort((a, b) => a.at - b.at)) {
      if (!h.timers.includes(timer)) continue;
      h.timers = h.timers.filter(t => t !== timer);
      timer.fn();
    }
  };
  return h;
}

test('a run that fell into the sleep of the computer is caught up when it wakes', () => {
  const h = boot();
  for (let i = 0; i < 5; i++) h.pass(MIN);
  assert.equal(h.asked, 1, 'once after the start, and not at an ordinary tick');
  h.missed = ['daily'];
  h.pass(120 * MIN);
  assert.deepEqual(h.sent, ['daily']);
  h.pass(MIN);
  assert.equal(h.asked, 2, 'once per sleep');
});

test('a sleep right after the start is caught up once, by the tick or by the start', () => {
  const h = boot();
  h.missed = ['daily'];
  h.pass(120 * MIN);
  h.missed = ['daily'];
  h.pass(20 * 1000);
  h.pass(MIN);
  assert.deepEqual(h.sent, ['daily']);
});

test('minutes without a window to launch in are caught up like a sleep', () => {
  const h = boot();
  h.pass(MIN);
  h.window = null;
  for (let i = 0; i < 30; i++) h.pass(MIN);
  h.missed = ['daily'];
  h.window = { id: 2 };
  h.pass(MIN);
  assert.deepEqual(h.sent, ['daily']);
});

test('what the first tick after a sleep starts is not started again as a missed run', () => {
  const h = boot();
  h.pass(MIN);
  h.due = ['daily'];
  h.missed = ['daily', 'weekly'];
  h.pass(120 * MIN);
  assert.deepEqual(h.sent, ['daily', 'weekly']);
});

test('a schedule that cannot start is named in a notice, and the others still start', () => {
  const h = boot({ launch: (id) => (id === 'gone' ? { error: 'Not a directory: /gone', name: 'Digest' } : { schedule: { id }, target: {} }) });
  h.due = ['gone', 'daily'];
  h.pass(MIN);
  assert.deepEqual(h.sent, ['daily']);
  assert.deepEqual(h.reports, [['schedule', 'Digest: Not a directory: /gone']]);
});

test('a timer that fires just before the minute does not make the run of that minute late', () => {
  const h = boot();
  h.work = 5; // the look at the schedules goes over the full minute
  h.early = 1;
  h.pass(MIN - 1);
  h.early = 0;
  h.pass(1);
  assert.deepEqual(h.ticks.map(at => new Date(at).getMinutes()), [0, 1], 'the minute that has begun is looked at now, not a minute later');
  h.pass(MIN - 20);
  assert.equal(h.ticks.length, 2);
  h.pass(10);
  assert.equal(h.ticks.length, 3);
});

test('every look is told to the runs, and a caught-up start is marked as one', () => {
  const h = boot();
  h.due = ['daily'];
  h.pass(MIN);
  assert.deepEqual(h.how, [false]);
  assert.equal(h.looked.length, 2, 'the tick and the catch-up after the start');
  h.missed = ['weekly'];
  h.pass(120 * MIN);
  assert.deepEqual(h.how, [false, true]);
  h.window = null;
  h.pass(MIN);
  assert.equal(h.looked.length, 3, 'without a window nothing was looked at');
});

test('another Switchboard has written the driver lock since: nothing starts here until it is gone', () => {
  const h = boot();
  h.holds = false;
  h.due = ['daily'];
  h.missed = ['weekly'];
  for (let i = 0; i < 3; i++) h.pass(MIN);
  assert.deepEqual([h.sent, h.ticks.length, h.asked], [[], 0, 0]);
  h.holds = true;
  h.pass(MIN);
  assert.ok(h.sent.includes('daily'));
});

test('a fault with one due schedule does not take the others with it', () => {
  const h = boot({ launch: (id) => { if (id === 'bad') throw new Error('broken row'); return { schedule: { id }, target: {} }; } });
  h.due = ['bad', 'daily'];
  h.pass(MIN);
  assert.deepEqual([h.sent, h.reports.length], [['daily'], 1]);
});

test('a start under the global stop is a run that did not start', () => {
  const h = boot();
  h.halted = true;
  h.due = ['daily'];
  h.pass(MIN);
  assert.deepEqual(h.sent, []);
  assert.deepEqual(h.notStarted, [['run of daily', 'All scheduled tasks were stopped.']]);
});
