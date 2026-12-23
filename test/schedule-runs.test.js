'use strict';
// What became of a scheduled run (schedule-runs.js), with a clock and timers the
// test holds, and the end of a transcript (schedule-run-end.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('node:child_process');
const { createScheduleRuns, REMIND_MS, REASONS } = require('../schedule-runs');
const { readRunEnd } = require('../schedule-run-end');

const MIN = 60000;
const START = new Date(2026, 11, 21, 9, 0).getTime();
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** db.js for the runs, in memory. Its SQL has tests of its own (schedule-runs-db.test.js). */
function memory(schedules) {
  const rows = new Map();
  const m = { until: null };
  const newest = (list) => list.sort((a, b) => b.at - a.at || b.n - a.n);
  let n = 0;
  return Object.assign(m, {
    listSchedules: () => schedules, getSchedule: (id) => schedules.find((s) => s.id === id) || null,
    putScheduleRun: (run) => { rows.set(run.id, { times: 1, skipped: 0, n: rows.get(run.id)?.n ?? n++, ...run }); },
    getScheduleRun: (id) => (rows.has(id) ? { ...rows.get(id) } : null),
    listRunsOfSchedule: (id) => newest([...rows.values()].filter((r) => r.scheduleId === id)).map((r) => ({ ...r })),
    listScheduleRuns: () => newest([...rows.values()]).map((r) => ({ ...r })),
    unendedScheduleRuns: () => [...rows.values()].filter((r) => ['starting', 'working', 'waiting'].includes(r.state)),
    removeScheduleRun: (id) => { rows.delete(id); }, removeOrphanScheduleRuns() {},
    schedulesWatchedUntil: () => m.until, setSchedulesWatchedUntil: (ms) => { m.until = ms; },
  });
}

const DAILY = { id: 'daily', enabled: 1, every: 'day', atHour: 9, atMinute: 0, created: new Date(2026, 0, 1).toISOString() };

function boot({ schedules = [DAILY], db = memory(schedules), at = START } = {}) {
  const h = { now: at, db, timers: [], reminded: [], changes: 0, end: { state: 'done', reply: 'All is well' }, reads: 0, sessions: new Map(), cli: null };
  const runs = createScheduleRuns({
    db, sessions: h.sessions, idOf: (session) => session.id, pausedReason: (s) => (s.enabled ? null : 'off'),
    cliRests: () => h.cli === 'idle', readEnd: async () => { h.reads++; return h.end; },
    remind: (id) => h.reminded.push(id), onChange: () => { h.changes++; }, log: { warn() {}, error(...args) { throw new Error(args.join(' ')); } },
    now: () => h.now,
    setTimer: (fn, ms) => { const t = { fn, at: h.now + ms }; h.timers.push(t); return t; },
    clearTimer: (t) => { h.timers = h.timers.filter((one) => one !== t); },
  });
  h.runs = runs;
  h.pass = async (ms) => {
    h.now += ms;
    for (const t of h.timers.filter((one) => one.at <= h.now)) { h.timers = h.timers.filter((one) => one !== t); t.fn(); }
    await settle();
  };
  h.last = (id = 'daily') => db.listRunsOfSchedule(id)[0];
  h.start = (scheduleId = 'daily', id = 's1', how) => {
    const { id: runId } = runs.begin(scheduleId, how);
    const session = { id, projectPath: '/p' };
    h.sessions.set(id, session);
    runs.started({ runId, scheduleId, sessionId: id, session });
    return session;
  };
  h.signal = async (id, state) => { runs.changed(id, { busy: state === 'busy', needsYou: state === 'asks' }); await settle(); };
  return h;
}

test('a run works, waits, works and has finished, with the first line of its reply', async () => {
  const h = boot();
  h.start();
  assert.deepEqual([h.last().state, h.last().sessionId, h.last().at], ['working', 's1', START]);
  await h.signal('s1', 'rest');
  assert.equal(h.last().state, 'working', 'a program that has only started rests too');
  await h.signal('s1', 'busy');
  await h.signal('s1', 'asks');
  assert.equal(h.last().state, 'waiting');
  await h.signal('s1', 'busy');
  assert.equal(h.last().state, 'working');
  h.now += 4 * MIN;
  await h.signal('s1', 'rest');
  assert.deepEqual([h.last().state, h.last().reply, h.last().endedAt], ['finished', 'All is well', START + 4 * MIN]);
  assert.equal(h.timers.length, 0, 'nothing goes on after it');
});

test('a run whose agents go on after its turn still works, and its reply is the one after them', async () => {
  const h = boot();
  h.start();
  await h.signal('s1', 'busy');
  h.end = { state: 'done', reply: 'I have started two agents' };
  h.runs.changed('s1', { busy: false, needsYou: false, work: { agents: 2 } });
  await settle();
  assert.equal(h.last().state, 'working');
  h.end = { state: 'done', reply: 'All is well' };
  await h.signal('s1', 'rest');
  assert.deepEqual([h.last().state, h.last().reply], ['finished', 'All is well']);
});

test('one that finished goes on when an agent comes back, and is left alone once the user types', async () => {
  const h = boot();
  const session = h.start();
  await h.signal('s1', 'busy');
  await h.signal('s1', 'rest');
  await h.signal('s1', 'busy');
  assert.deepEqual([h.last().state, h.last().reply, h.last().endedAt], ['working', null, null]);
  h.end = { state: 'done', reply: 'Now really' };
  await h.signal('s1', 'rest');
  h.runs.typed(session, '\x1b[I');
  h.runs.typed(session, 'thanks\r');
  h.end = { state: 'done', reply: 'You are welcome' };
  await h.signal('s1', 'busy');
  await h.signal('s1', 'rest');
  await h.runs.ended(session, { exitCode: 1 });
  assert.equal(h.last().reply, 'Now really');
});

test('a question that stays open for ten minutes is told once more, one that is answered is not', async () => {
  const h = boot();
  h.start();
  await h.signal('s1', 'busy');
  await h.signal('s1', 'asks');
  await h.pass(REMIND_MS - 1);
  assert.deepEqual(h.reminded, []);
  await h.pass(1);
  assert.deepEqual(h.reminded, ['s1']);
  await h.pass(REMIND_MS * 3);
  assert.equal(h.reminded.length, 1);
  await h.signal('s1', 'busy');
  await h.signal('s1', 'asks');
  await h.signal('s1', 'busy');
  await h.pass(REMIND_MS);
  assert.equal(h.reminded.length, 1);
  assert.equal(h.timers.length, 0);
});

test('a transcript that lags is read again; an open tool call at rest is a question, unless Claude says it is idle', async () => {
  const h = boot();
  h.start();
  h.end = { state: 'open', reply: '' };
  await h.signal('s1', 'busy');
  await h.signal('s1', 'rest');
  assert.equal(h.last().state, 'working');
  h.end = { state: 'done', reply: 'Late' };
  await h.pass(1000);
  assert.deepEqual([h.last().state, h.last().reply], ['finished', 'Late']);

  for (const [cli, state] of [[null, 'waiting'], ['idle', 'finished']]) {
    const g = boot();
    g.cli = cli;
    g.end = { state: 'open', reply: '' };
    g.start();
    await g.signal('s1', 'busy');
    await g.signal('s1', 'rest');
    await g.pass(1000);
    await g.pass(5000);
    assert.equal(g.last().state, state);
  }
});

test('a transcript read for an earlier rest says nothing about the work that has begun since', async () => {
  const h = boot();
  h.start();
  await h.signal('s1', 'busy');
  h.runs.changed('s1', { busy: false });
  h.runs.changed('s1', { busy: true });
  await settle();
  assert.equal(h.last().state, 'working');
});

test('how it was stopped, and what a program that ended by itself had done', async () => {
  const cases = [
    [{ exitCode: 0, stopRequested: true }, 'open', 'stopped', REASONS.stopped],
    [{ exitCode: 0 }, 'done', 'finished', null],
    [{ exitCode: 0 }, 'open', 'stopped', REASONS.ended],
    [{ exitCode: 3 }, 'open', 'stopped', 'Claude ended with code 3.'],
    [{ exitCode: 0, signal: 9 }, 'open', 'stopped', 'Claude was ended from outside.'],
    [{ exitCode: 1 }, 'none', 'failed', 'Claude ended with code 1 before it began.'],
    [{ exitCode: 256, notStarted: 'Git Bash has no console left.' }, 'none', 'failed', 'Git Bash has no console left.'],
  ];
  for (const [exit, end, state, reason] of cases) {
    const h = boot();
    const session = h.start();
    h.end = { state: end, reply: end === 'done' ? 'Done' : '' };
    await h.runs.ended(session, exit);
    assert.deepEqual([h.last().state, h.last().reason], [state, reason]);
  }
  const h = boot();
  h.start();
  await h.signal('s1', 'busy');
  h.end = { state: 'interrupted', reply: '' };
  await h.signal('s1', 'rest');
  assert.deepEqual([h.last().state, h.last().reason], ['stopped', REASONS.interrupted]);
});

test('one that did not start keeps the first reason; the same reason again is one row', () => {
  const h = boot();
  for (let i = 0; i < 3; i++) {
    h.now = START + i * 15 * MIN;
    const { id } = h.runs.begin('daily');
    h.runs.notStarted(id, 'Its folder is not there: /p');
    h.runs.notStarted(id, 'something else');
  }
  const all = h.db.listRunsOfSchedule('daily');
  assert.equal(all.length, 1);
  assert.deepEqual([all[0].state, all[0].reason, all[0].times, all[0].firstAt, all[0].at],
    ['failed', 'Its folder is not there: /p', 3, START, START + 30 * MIN]);
  h.runs.notStarted(h.runs.begin('daily').id, 'another');
  assert.equal(h.db.listRunsOfSchedule('daily').length, 2);
});

test('a window that never answers is said when a page asks; one that was slow is still the same run', () => {
  const h = boot();
  const { id } = h.runs.begin('daily');
  assert.equal(h.runs.list().daily[0].state, 'starting');
  h.now += 3 * MIN;
  assert.deepEqual([h.runs.list().daily[0].state, h.runs.list().daily[0].reason], ['failed', REASONS.noAnswer]);
  h.runs.started({ runId: id, scheduleId: 'daily', sessionId: 's1', session: { id: 's1', projectPath: '/p' } });
  assert.deepEqual(h.runs.list().daily.map((run) => [run.state, run.reason, run.at]), [['working', null, START]]);
});

test('a start left out because the last run works is counted there', () => {
  const h = boot();
  h.start();
  h.runs.skipped('daily');
  h.runs.skipped('daily');
  assert.equal(h.last().skipped, 2);
});

test('the app ends: a run whose session goes on without the app is not over', () => {
  const h = boot({ schedules: [DAILY, { ...DAILY, id: 'other' }] });
  const stays = h.start('daily', 's1');
  h.start('other', 's2');
  h.runs.changed('s1', { busy: true });
  h.runs.changed('s2', { busy: true });
  h.runs.quitting((session) => session === stays);
  assert.deepEqual([h.last('daily').state, h.last('other').state], ['working', 'stopped']);
  assert.deepEqual(h.timers, []);
});

// --- Missed ---

const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

test('the first start with this says nothing was missed; the next one says what was, and why', () => {
  const h = boot({ at: START - HOUR });
  h.runs.startup();
  h.runs.looked(START - HOUR);
  assert.equal(h.last(), undefined);
  h.runs.quitting();
  const g = boot({ db: h.db, at: START + 2 * DAY + HOUR });
  g.runs.startup();
  g.runs.looked(g.now);
  assert.deepEqual([g.last().state, g.last().times, g.last().firstAt, g.last().at, g.last().reason],
    ['missed', 3, START, START + 2 * DAY, REASONS.notRunning]);
  for (let i = 1; i < 30; i++) g.runs.looked(g.now + i * MIN);
  assert.equal(g.db.listRunsOfSchedule('daily').length, 1);
});

test('a start in the very minute: the ticker runs that one; a minute later, or in the catch-up, it was missed', () => {
  const h = boot({ at: START + 30000 });
  h.db.until = START - HOUR;
  h.runs.startup();
  h.runs.looked(START + 30000);
  assert.equal(h.last(), undefined);
  const g = boot({ at: START + 70000 });
  g.db.until = START - HOUR;
  g.runs.startup();
  g.runs.looked(START + 70000);
  assert.deepEqual([g.last().state, g.last().at], ['missed', START]);
  const c = boot({ at: START + 50000 });
  c.db.until = START - HOUR;
  c.runs.startup();
  c.runs.looked(START + 50000, { catchUp: true });
  assert.deepEqual([c.last().state, c.last().at], ['missed', START], 'the next tick is a minute later');
});

test('what fell into a sleep was missed, but not what the tick still reaches', () => {
  const wake = START + 3 * HOUR;
  const late = { ...DAILY, id: 'late', atHour: 11, atMinute: 55 };
  const off = { ...DAILY, id: 'off', enabled: 0 };
  const h = boot({ schedules: [DAILY, late, off], at: START - MIN });
  h.runs.looked(START - MIN);
  h.runs.looked(wake);
  assert.deepEqual([h.last().state, h.last().at, h.last().reason], ['missed', START, REASONS.asleep]);
  assert.equal(h.last('late'), undefined, 'the tick starts it');
  assert.equal(h.last('off'), undefined);
});

test('nothing was missed before a task was made, turned on or run', () => {
  const at = new Date(START + HOUR).toISOString();
  for (const key of ['created', 'armedAt', 'lastRunAt']) {
    const h = boot({ schedules: [{ ...DAILY, [key]: at }], at: START + 2 * HOUR });
    h.db.until = START - HOUR;
    h.runs.startup();
    h.runs.looked(START + 2 * HOUR);
    assert.equal(h.last(), undefined, key);
  }
});

test('a "Run now" before the first look does not hide what was missed', () => {
  const h = boot({ at: START + HOUR });
  h.db.until = START - HOUR;
  h.runs.startup();
  h.runs.begin('daily');
  assert.equal(h.db.until, START - HOUR);
  h.runs.looked(START + HOUR);
  assert.ok(h.db.listRunsOfSchedule('daily').some((run) => run.state === 'missed'));
});

test('a missed run is made up for once, and can be again when that did not start', () => {
  const h = boot({ at: START + HOUR });
  h.db.until = START - HOUR;
  h.runs.startup();
  h.runs.looked(START + HOUR);
  const { id: missed } = h.last();
  const first = h.runs.begin('daily', { makesUp: missed });
  assert.match(h.runs.begin('daily', { makesUp: missed }).error, /already/, 'the other window');
  h.runs.notStarted(first.id, 'no folder');
  assert.equal(h.db.getScheduleRun(missed).madeUpBy, null);
  assert.ok(h.runs.begin('daily', { catchUp: true }).id);
  assert.ok(h.db.getScheduleRun(missed).madeUpBy, 'the option to catch up takes the same one');
  assert.match(h.runs.begin('other', { makesUp: missed }).error, /no longer/);
});

// --- A restart ---

test('after a quit and after a crash the runs of the last time have an end', async () => {
  const h = boot();
  h.start('daily', 's1');
  await h.signal('s1', 'busy');
  h.now += MIN;
  h.runs.quitting();
  assert.deepEqual([h.last().state, h.last().reason], ['stopped', REASONS.closed]);

  const crashed = boot();
  crashed.start('daily', 's1');
  await crashed.signal('s1', 'busy');
  crashed.now += MIN;
  crashed.start('daily', 's2');
  await crashed.signal('s2', 'busy');
  crashed.now += MIN;
  crashed.runs.begin('daily');
  const after = boot({ db: crashed.db, at: START + HOUR });
  after.end = { state: 'open', reply: '' };
  after.runs.startup();
  assert.deepEqual(after.db.listRunsOfSchedule('daily').map((run) => run.state), ['failed', 'stopped', 'stopped']);
  await settle();
  const again = boot({ db: crashed.db, at: START + HOUR });
  const [, second] = again.db.listRunsOfSchedule('daily');
  again.db.putScheduleRun({ ...second, state: 'working' });
  again.runs.startup();
  await settle();
  const seen = again.db.getScheduleRun(second.id);
  assert.deepEqual([seen.state, seen.reply, seen.endedAt ?? null], ['finished', 'All is well', null], 'its end is known, not when');
});

// --- The clock is changed ---

test('missed times over a change of the clock: one that comes twice is one run, one that is skipped is one right after', () => {
  const code = `
    const { missedBetween } = require(${JSON.stringify(path.join(__dirname, '..', 'schedule-runs.js'))});
    const at = (every, hour, minute) => ({ every, atHour: hour, atMinute: minute });
    const HOUR = 3600000;
    const autumn = Date.parse('2026-11-01T07:00:00Z'); // midnight in Los Angeles; 01:30 is at 08:30Z and 09:30Z
    const spring = Date.parse('2026-03-08T08:00:00Z'); // midnight; 02:30 is skipped
    const times = (s, from, hours) => missedBetween(s, from, from + hours * HOUR)?.times ?? 0;
    console.log(JSON.stringify([
      times(at('day', 1, 30), autumn, 12), times(at('hour', 0, 30), autumn, 4),
      times(at('day', 2, 30), spring, 12), times(at('day', 9, 0), spring, 24), times(at('hour', 0, 30), spring, 4),
    ]));`;
  const out = execFileSync(process.execPath, ['-e', code], { env: { ...process.env, TZ: 'America/Los_Angeles' }, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), [1, 4, 1, 1, 4]);
});

test('a long absence is looked at for a month, and a yearly task still has its one', () => {
  const { missedBetween } = require('../schedule-runs');
  const from = new Date(2025, 0, 2).getTime();
  const quarter = missedBetween({ every: '15m' }, from, START);
  assert.ok(quarter.times <= 1000);
  const yearly = missedBetween({ every: 'cron', cron: '0 9 1 3 *' }, from, START);
  assert.deepEqual([yearly.times, new Date(yearly.first).getMonth()], [1, 2]);
});

// --- The end of a transcript ---

test('the end of a transcript', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-run-end-'));
  const file = path.join(dir, 't.jsonl');
  const user = (content, more) => ({ type: 'user', message: { role: 'user', content }, ...more });
  const claude = (...content) => ({ type: 'assistant', message: { role: 'assistant', content } });
  const text = (words) => ({ type: 'text', text: words });
  const end = async (...entries) => {
    fs.writeFileSync(file, entries.map((entry) => JSON.stringify(entry) + '\n').join(''));
    return readRunEnd(file);
  };
  try {
    const go = user('go');
    assert.deepEqual(await end(go, claude(text('\n---\n## **Two** `tests` fail\nmore'))), { state: 'done', reply: 'Two tests fail' });
    assert.deepEqual(await end(go, claude(text('- one\n- two')), { type: 'system' }, user('<local-command-stdout>x</local-command-stdout>'), user('note', { isMeta: true })),
      { state: 'done', reply: 'one' });
    assert.equal((await end(go, claude(text('I look')), claude({ type: 'tool_use', id: '1', name: 'Bash' }))).state, 'open');
    assert.equal((await end(go, claude({ type: 'tool_use' }), user([{ type: 'tool_result' }]))).state, 'open');
    assert.equal((await end(go, claude(text('x')), user([text('[Request interrupted by user]')]))).state, 'interrupted');
    assert.equal((await end(go, claude(text('main')), { ...claude(text('an agent')), isSidechain: true })).reply, 'main');
    const secret = await end(go, claude(text(`\u001b[31m<img src=x> ${'a'.repeat(500)}`)));
    assert.ok(secret.reply.length <= 200 && !secret.reply.includes('\u001b'));
    assert.equal((await readRunEnd(path.join(dir, 'gone.jsonl'))).state, 'none');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a run whose session went on without the app goes on; the others were closed with it', async () => {
  const h = boot();
  h.start('daily', 's1');
  await h.signal('s1', 'busy');
  await h.signal('s1', 'asks');
  const kept = h.last();
  const session = { id: 's1', projectPath: '/p' };
  const g = boot({ db: h.db, at: h.now + MIN });
  g.sessions.set('s1', session);
  g.runs.resume(session, { id: kept.id, scheduleId: 'daily', state: 'waiting', seen: 'waiting' });
  g.runs.startup();
  assert.equal(g.last().state, 'waiting');
  await g.signal('s1', 'busy');
  await g.signal('s1', 'rest');
  assert.equal(g.last().state, 'finished');
  g.runs.resume(session, { id: 'gone', scheduleId: 'daily', state: 'working' }); // its row was deleted
  assert.equal(g.db.getScheduleRun('gone'), null);
});

test('a run whose session goes on over a restart: the look that the quit broke off is made again', async () => {
  /** Quits, and starts again with the session and its run as they were noted. */
  const again = (h, session) => {
    const { id, scheduleId, state, seen, isNew } = session._scheduleRun;
    h.runs.quitting(() => true);
    const g = boot({ db: h.db, at: h.now });
    const back = { id: session.id, projectPath: '/p' };
    g.sessions.set(back.id, back);
    g.runs.resume(back, { id, scheduleId, state, seen, isNew });
    g.runs.startup();
    return g;
  };
  // Its turn is over, and the last line was not in the transcript yet.
  const h = boot();
  const session = h.start();
  await h.signal('s1', 'busy');
  h.end = { state: 'open', reply: '' };
  await h.signal('s1', 'rest');
  assert.equal(h.last().state, 'working');
  const g = again(h, session);
  await settle();
  assert.deepEqual([g.last().state, g.last().reply], ['finished', 'All is well']);

  // One that has not said a word: it may stand at a sign-in.
  const n = boot();
  const m = again(n, n.start());
  m.end = { state: 'none', reply: '' };
  await settle();
  assert.equal(m.last().state, 'working');
  await m.pass(2 * MIN);
  assert.equal(m.last().state, 'waiting');

  // One that works is left alone.
  const w = boot();
  const working = w.start();
  await w.signal('s1', 'busy');
  const v = again(w, working);
  await v.pass(10 * MIN);
  assert.deepEqual([v.last().state, v.reads], ['working', 0]);
});
