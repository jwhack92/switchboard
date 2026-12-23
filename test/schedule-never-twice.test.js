'use strict';
// A scheduled task never starts twice, and one that is left out is written down:
// the cases of a hostile review. schedule-runs.js and projects.js run here
// together, as main.js ties them; the clock and the timers are the test's.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const projects = require('../projects');
const { createScheduleRuns, REASONS } = require('../schedule-runs');

const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR;
const NINE = new Date(2026, 11, 21, 9, 0).getTime();
const iso = (ms) => new Date(ms).toISOString();
const settle = () => new Promise((resolve) => setImmediate(resolve));

const row = (more) => ({
  id: 'a', name: 'Task a', prompt: 'p', projectId: null, trackId: null, cwd: '/tmp', every: 'day', atHour: 9, atMinute: 0,
  weekday: null, cron: null, enabled: 1, catchUp: 0, lastRunAt: null, lastSessionId: null, armedAt: null, created: iso(NINE - 30 * DAY), ...more,
});

function boot(schedules, { at = NINE, rows = new Map() } = {}) {
  const h = { now: at, timers: [], told: [], reminded: [], rows, sessions: new Map(), end: { state: 'none', reply: '' }, schedules };
  let n = 0;
  const newest = (list) => list.sort((a, b) => b.at - a.at || b.n - a.n).map((r) => ({ ...r }));
  const db = {
    listSchedules: () => schedules.map((s) => ({ ...s })), getSchedule: (id) => schedules.find((s) => s.id === id) || null,
    recordScheduleRun: (id, sessionId, when) => { Object.assign(db.getSchedule(id), { lastRunAt: when, lastSessionId: sessionId }); },
    putScheduleRun: (run) => { rows.set(run.id, { times: 1, skipped: 0, n: rows.get(run.id)?.n ?? n++, ...run }); },
    getScheduleRun: (id) => (rows.has(id) ? { ...rows.get(id) } : null), removeScheduleRun: (id) => rows.delete(id),
    listRunsOfSchedule: (id) => newest([...rows.values()].filter((r) => r.scheduleId === id)), listScheduleRuns: () => newest([...rows.values()]),
    unendedScheduleRuns: () => [...rows.values()].filter((r) => ['starting', 'working', 'waiting'].includes(r.state)), removeOrphanScheduleRuns() {},
    schedulesWatchedUntil: () => null, setSchedulesWatchedUntil() {},
  };
  h.runs = createScheduleRuns({
    db, sessions: h.sessions, idOf: (s) => s.id, pausedReason: (s) => (s.enabled ? null : 'off'), cliRests: () => false,
    readEnd: async () => h.end, remind: (id) => h.reminded.push(id), onChange() {}, onNoAnswer: (id) => h.told.push(id),
    log: { warn() {}, error(...args) { throw new Error(args.join(' ')); } }, now: () => h.now,
    setTimer: (fn, ms) => { const t = { fn, at: h.now + ms }; h.timers.push(t); return t; },
    clearTimer: (t) => { h.timers = h.timers.filter((one) => one !== t); },
  });
  projects.init({ db, log: {}, onScheduleSkipped: h.runs.skipped, onScheduleHeldBack: h.runs.heldBack, isScheduleStarting: h.runs.isStarting });
  projects.resetScheduleFireMemo();
  const busy = (id) => !!h.sessions.get(id)?.busy;
  h.pass = async (ms) => {
    h.now += ms;
    for (const t of h.timers.filter((one) => one.at <= h.now)) { h.timers = h.timers.filter((one) => one !== t); t.fn(); }
    await settle();
  };
  /** One look of the ticker: what is due begins. Returns the runs. */
  h.tick = () => {
    const due = projects.dueSchedules(new Date(h.now), busy);
    h.runs.looked(h.now);
    return due.map((id) => h.runs.begin(id).id);
  };
  h.missed = () => projects.missedSchedules(new Date(h.now), busy);
  h.program = (runId, sessionId, scheduleId = 'a') => {
    const session = { id: sessionId, projectPath: '/p', busy: false };
    h.sessions.set(sessionId, session);
    db.recordScheduleRun(scheduleId, sessionId, iso(h.now));
    h.runs.started({ runId, scheduleId, sessionId, session });
    return session;
  };
  h.signal = async (session, seen) => { session.busy = seen === 'busy'; h.runs.changed(session.id, { busy: session.busy, needsYou: seen === 'asks' }); await settle(); };
  h.list = (id = 'a') => db.listRunsOfSchedule(id);
  return h;
}
const EVERY_MINUTE = { every: 'cron', cron: '* * * * *', atHour: null, atMinute: null };

test('two windows press Run now together: the second one is told that it starts already', async () => {
  const h = boot([row()], { at: NINE + HOUR });
  const first = h.runs.begin('a');
  assert.ok(first.id);
  assert.match(h.runs.begin('a').error, /starting already/);
  h.now += 3 * SEC;
  const session = h.program(first.id, 's1');
  assert.match(h.runs.begin('a').error, /starting already/, 'Claude is there, and has not begun to work');
  await h.signal(session, 'busy');
  await h.signal(session, 'rest');
  assert.ok(h.runs.begin('a').id, 'afterwards it can be started again');
  assert.equal(h.list().length, 2);
});

test('one that did not start holds nothing back', () => {
  const h = boot([row()]);
  h.runs.notStarted(h.runs.begin('a').id, 'claude was not found');
  assert.ok(h.runs.begin('a').id);
});

test('Run now just before its time: the clock starts no second one', () => {
  const h = boot([row()], { at: NINE - SEC });
  h.runs.begin('a');
  h.now = NINE;
  assert.deepEqual(h.tick(), []);
  assert.deepEqual(h.list().map((run) => [run.state, run.skipped]), [['starting', 1]]);
});

test('every minute, a start that takes minutes and a run of ten: one session, and each time left out is counted', async () => {
  const h = boot([row(EVERY_MINUTE)]);
  const [run] = h.tick();
  assert.equal(h.runs.claim(run, 'a'), null);
  for (let i = 0; i < 3; i++) { await h.pass(MIN); assert.deepEqual(h.tick(), [], 'Windows still makes the program'); }
  const session = h.program(run, 's1');
  await h.pass(MIN);
  assert.deepEqual(h.tick(), [], 'Claude loads, and says nothing yet');
  await h.signal(session, 'busy');
  for (let i = 0; i < 10; i++) { await h.pass(MIN); assert.deepEqual(h.tick(), []); }
  assert.deepEqual(h.list().map((one) => [one.state, one.skipped]), [['working', 14]]);
  h.end = { state: 'done', reply: 'ok' };
  await h.signal(session, 'rest');
  await h.pass(MIN);
  assert.equal(h.tick().length, 1);
});

test('due while the user works on in the session of its last run: left out, and in the list with the time', async () => {
  const h = boot([row({ every: '15m' })]);
  const session = h.program(h.tick()[0], 's1');
  h.end = { state: 'done', reply: 'ok' };
  await h.signal(session, 'busy');
  await h.signal(session, 'rest');
  h.runs.typed(session, 'and now this\r');
  session.busy = true;
  for (let i = 0; i < 30; i++) { await h.pass(MIN); assert.deepEqual(h.tick(), []); }
  assert.deepEqual(h.list().map((run) => [run.state, run.times, run.at, run.reason]),
    [['missed', 2, NINE + 30 * MIN, REASONS.inUse], ['finished', 1, NINE, null]]);
});

test('due while its last run waits for an answer in the middle of work: counted there', async () => {
  const h = boot([row({ every: '15m' })]);
  const session = h.program(h.tick()[0], 's1');
  await h.signal(session, 'busy');
  await h.signal(session, 'asks');
  session.busy = true;
  await h.pass(15 * MIN);
  assert.deepEqual(h.tick(), []);
  assert.deepEqual(h.list().map((run) => [run.state, run.skipped]), [['waiting', 1]]);
});

test('the window reloads before it has begun: after two minutes the run has a reason, and the user is told', async () => {
  const h = boot([row()]);
  h.tick();
  await h.pass(MIN);
  assert.equal(h.list()[0].state, 'starting');
  await h.pass(MIN);
  assert.deepEqual([h.list()[0].state, h.list()[0].reason, h.told], ['failed', REASONS.noAnswer, ['a']]);
  assert.equal(h.timers.length, 0);
});

test('a slow start is not given up while Windows makes the program', async () => {
  const h = boot([row()]);
  const [run] = h.tick();
  h.runs.claim(run, 'a');
  await h.pass(5 * MIN);
  assert.deepEqual([h.list()[0].state, h.told], ['starting', []]);
});

test('sleep in the middle of a start: at the wake one of the two starts, never both', async () => {
  const h = boot([row({ catchUp: 1 })]);
  const [old] = h.tick();
  h.now += 5 * HOUR;
  h.tick();
  assert.deepEqual(h.missed(), ['a'], 'nothing has run yet');
  const { id } = h.runs.begin('a', { catchUp: true });
  assert.ok(id);
  assert.match(h.runs.claim(old, 'a'), /another start/i, 'the window comes back to the old one');
  assert.equal(h.runs.claim(id, 'a'), null);

  const g = boot([row({ catchUp: 1 })]);
  const [slow] = g.tick();
  g.now += 5 * HOUR;
  assert.equal(g.runs.claim(slow, 'a'), null, 'the window was faster than the clock');
  g.tick();
  assert.deepEqual(g.missed(), []);
});

test('a task that is deleted while it starts does not start', () => {
  const schedules = [row()];
  const h = boot(schedules);
  const [run] = h.tick();
  schedules.length = 0;
  assert.match(h.runs.claim(run, 'a'), /deleted/);
});

test('Claude stands at its sign-in: the run waits for the user, and the next one is not held back for ever', async () => {
  const h = boot([row({ every: '15m' })]);
  h.program(h.tick()[0], 's1');
  await h.pass(MIN);
  assert.equal(h.list()[0].state, 'working');
  await h.pass(MIN);
  assert.equal(h.list()[0].state, 'waiting');
  await h.pass(10 * MIN);
  assert.deepEqual(h.reminded, ['s1']);
  await h.pass(3 * MIN);
  assert.equal(h.tick().length, 1);
});

test('the clock is put back: nothing runs twice, and what is left out is in the list', async () => {
  const h = boot([row({ every: '15m' })], { at: NINE });
  for (let i = 0; i <= 60; i++) { for (const run of h.tick()) { const s = h.program(run, `s${i}`); await h.signal(s, 'busy'); await h.signal(s, 'rest'); } h.now += MIN; }
  assert.equal(h.list().length, 5);
  h.now = NINE + 2 * MIN; // an hour back
  const starts = [];
  for (let i = 0; i < 75; i++) { if (h.tick().length) starts.push(h.now); h.now += MIN; }
  assert.deepEqual(starts, [NINE + 75 * MIN]);
  const missed = h.list().filter((run) => run.state === 'missed');
  assert.deepEqual(missed.map((run) => [run.times, run.firstAt, run.at, run.reason]), [[3, NINE + 15 * MIN, NINE + 45 * MIN, REASONS.clock]]);
});

test('the minute in which the clock is put back is looked at', () => {
  const h = boot([row()], { at: NINE + 3 * HOUR });
  h.tick();
  h.now = NINE;
  assert.equal(h.tick().length, 1);
});

test('a clock three days ahead for an hour: the run of that day comes', () => {
  const h = boot([row()], { at: NINE + 3 * DAY });
  const begin = () => { for (const run of h.tick()) h.runs.notStarted(run, `at ${h.now}`); };
  begin();
  const seen = [];
  h.now = NINE - HOUR;
  h.tick();
  for (let day = 0; day < 4; day++) { h.now = NINE + day * DAY; projects.dueSchedules(new Date(h.now - MIN)); if (projects.dueSchedules(new Date(h.now)).length) seen.push(day); }
  assert.deepEqual(seen, [0, 1, 2, 3]);
});

test('a last run from a wrong clock does not hide what was missed since', () => {
  const h = boot([row({ lastRunAt: iso(NINE + 300 * DAY) })], { at: NINE - HOUR });
  h.runs.looked(NINE - HOUR);
  h.now = NINE + HOUR;
  h.runs.looked(h.now);
  assert.equal(h.list()[0]?.state, 'missed');
});

test('a project that was done for a week has missed nothing when it is opened again', () => {
  for (const what of ['project', 'track']) {
    const schedule = row({ projectId: 'p', trackId: 't', catchUp: 1, lastRunAt: iso(Date.now() - 7 * DAY), created: iso(Date.now() - 30 * DAY) });
    const project = { id: 'p', name: 'P', root: '/tmp', status: 'active' }, track = { id: 't', projectId: 'p', name: 'T', status: 'active' };
    ({ project, track })[what].status = 'done';
    projects.init({
      log: {},
      db: {
        listSchedules: () => [schedule], listSchedulesByProject: () => [schedule], getProject: () => ({ ...project }), getTrack: () => ({ ...track }),
        updateProject: (_id, patch) => Object.assign(project, patch), updateTrack: (_id, patch) => Object.assign(track, patch),
        updateSchedule: (_id, patch) => Object.assign(schedule, patch), listProjectFolders: () => [], listTracks: () => [track],
      },
    });
    projects.resetScheduleFireMemo();
    const at = new Date();
    if (what === 'project') projects.updateProject('p', { status: 'active' }); else projects.updateTrack('t', { status: 'active' });
    assert.deepEqual(projects.missedSchedules(at), [], what);
  }
});

test('summer time: a restart in the hour that comes twice starts nothing again, and a time that is skipped runs right after', () => {
  const code = `
    const projects = require(${JSON.stringify(path.join(__dirname, '..', 'projects.js'))});
    const st = require(${JSON.stringify(path.join(__dirname, '..', 'public', 'schedule-time.js'))});
    const { missedBetween } = require(${JSON.stringify(path.join(__dirname, '..', 'schedule-runs.js'))});
    const at = (text) => Date.parse(text);
    const base = { id: 'a', enabled: 1, catchUp: 1, created: '2026-01-01T00:00:00Z' };
    const boot = (row) => { projects.init({ db: { listSchedules: () => [row] }, log: {} }); projects.resetScheduleFireMemo(); };
    const due = (row, when) => { boot(row); return projects.dueSchedules(new Date(at(when))).length; };
    const missed = (row, when) => { boot(row); return projects.missedSchedules(new Date(at(when))).length; };
    const daily = { ...base, every: 'day', atHour: 1, atMinute: 30, lastRunAt: '2026-11-01T08:30:04Z' };
    const twice = { ...base, every: 'cron', cron: '0,30 1 * * *', lastRunAt: '2026-11-01T08:30:04Z' };
    const half = { ...base, every: '30m', lastRunAt: '2026-11-01T08:30:04Z' };
    const early = { ...base, every: 'day', atHour: 2, atMinute: 30 }, cron = { ...base, every: 'cron', cron: '30 2 * * *' };
    const fires = (row, from, to) => { const all = []; for (let t = at(from); t <= at(to); t += 60000) if (st.dueThisMinute(row, new Date(t))) all.push(new Date(t).toISOString().slice(11, 16)); return all; };
    console.log(JSON.stringify({
      again: [due(daily, '2026-11-01T09:30:00Z'), due(twice, '2026-11-01T09:00:00Z'), due(half, '2026-11-01T09:30:00Z')],
      nextDay: due(daily, '2026-11-02T09:30:00Z'),
      caughtUp: [missed(daily, '2026-11-01T09:40:00Z'), missed(daily, '2026-11-02T09:40:00Z')],
      listed: [missedBetween(daily, at('2026-11-01T08:45:00Z'), at('2026-11-01T12:00:00Z'), at(daily.lastRunAt))?.times ?? 0],
      spring: [fires(early, '2026-03-08T08:00:00Z', '2026-03-09T12:00:00Z'), fires(cron, '2026-03-08T08:00:00Z', '2026-03-09T08:00:00Z')],
      next: [early, cron].map((row) => new Date(st.nextDueAt(row, at('2026-03-08T08:00:00Z'))).toISOString()),
    }));`;
  const out = execFileSync(process.execPath, ['-e', code], { env: { ...process.env, TZ: 'America/Los_Angeles' }, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), {
    again: [0, 0, 1], nextDay: 1, caughtUp: [0, 1], listed: [0],
    spring: [['10:00', '09:30'], ['10:00']], next: ['2026-03-08T10:00:00.000Z', '2026-03-08T10:00:00.000Z'],
  });
});
