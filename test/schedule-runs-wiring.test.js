'use strict';
// The runs of the schedules tied to the app (schedule-runs-wiring.js): the calls of
// the pages, where a transcript is looked for, and who is told of a question that
// stays open.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { wireScheduleRuns } = require('../schedule-runs-wiring');
const { REMIND_MS } = require('../schedule-runs');

const ID = '11111111-2222-3333-4444-555555555555';
const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((resolve) => setTimeout(resolve, 5)); assert.ok(ok()); };

function boot({ launch = { schedule: { id: 'a' }, target: {} }, projectsDir = '/nowhere', folder = null, owner = null, mustAnswer = async () => {} } = {}) {
  const rows = new Map(), handlers = new Map(), sent = [], timers = [], errors = [], told = [];
  const sessions = new Map();
  const db = {
    getSchedule: (id) => (id === 'a' ? { id } : null), getCachedFolder: () => folder,
    putScheduleRun: (run) => { rows.set(run.id, { times: 1, skipped: 0, ...run }); }, getScheduleRun: (id) => rows.get(id) || null,
    listRunsOfSchedule: () => [...rows.values()].reverse(), listScheduleRuns: () => [...rows.values()].reverse(), removeScheduleRun: (id) => rows.delete(id),
  };
  const runs = wireScheduleRuns({
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) }, db, sessions, projectsDir,
    registry: { broadcast: (...args) => sent.push(args), sendTo: (...args) => sent.push(args), ownerWindow: () => owner, allWindows: () => [{ id: 1 }, { id: 2 }] },
    mustAnswer, projects: { scheduleFolder: () => '/p', resolveScheduleLaunch: () => launch, schedulePausedReason: () => null }, idOf: (session) => session.id,
    report: (text) => told.push(text), guarded: (fn) => async (_event, ...args) => fn(...args), log: { warn() {}, error: (...args) => errors.push(args) },
    setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, clearTimer: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
  });
  return { runs, rows, sent, timers, errors, told, sessions, db, call: (name, ...args) => handlers.get(name)({}, ...args) };
}

test('Run now gives the run with the launch; a launch that cannot be is a run that did not start', async () => {
  const h = boot();
  const launch = await h.call('start-schedule-run', 'a');
  assert.equal(h.rows.get(launch.runId).state, 'starting');
  assert.deepEqual(h.sent, [['schedule-runs-changed']]);
  assert.ok((await h.call('start-schedule-run', 'gone')).error);
  const bad = boot({ launch: { error: 'Its folder is not there: /p' } });
  assert.match((await bad.call('start-schedule-run', 'a')).error, /folder/);
  assert.deepEqual([...bad.rows.values()].map((run) => [run.state, run.reason]), [['failed', 'Its folder is not there: /p']]);
});

test('Run now in a folder on a share that does not answer starts no run and says so', async () => {
  const h = boot({ mustAnswer: async (folder) => { throw new Error(`${folder} cannot be reached`); } });
  await assert.rejects(h.call('start-schedule-run', 'a'), /^Error: \/p cannot be reached$/); // guarded makes an answer of it
  assert.equal(h.rows.size, 0);
});

test('a question that stays open is told by the window that shows the session, else by the first', () => {
  for (const [owner, to] of [[{ id: 2 }, 2], [null, 1]]) {
    const h = boot({ owner });
    const session = { id: ID, projectPath: '/p', _asked: new Set(['first', 'May I?']) };
    h.sessions.set(ID, session);
    h.runs.started({ scheduleId: 'a', sessionId: ID, session });
    h.runs.changed(ID, { needsYou: true });
    const [timer] = h.timers;
    assert.equal(timer.ms, REMIND_MS);
    timer.fn();
    assert.deepEqual(h.sent.at(-1), [to, 'unshown-session-asks', ID, 'May I?']);
  }
});

test('the transcript is the one in the folder the app has listed, and an id that is no id is no path', async () => {
  const projectsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-run-wiring-'));
  try {
    fs.mkdirSync(path.join(projectsDir, 'worktree'));
    fs.writeFileSync(path.join(projectsDir, 'worktree', `${ID}.jsonl`), JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Read there' }] } }) + '\n');
    fs.writeFileSync(path.join(projectsDir, 'x.jsonl'), JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Not this' }] } }) + '\n');
    for (const [id, state, reply] of [[ID, 'finished', 'Read there'], ['../x', 'stopped', null]]) {
      const h = boot({ projectsDir, folder: 'worktree' });
      const session = { id, projectPath: '/p' };
      h.runs.started({ scheduleId: 'a', sessionId: id, session });
      const run = () => [...h.rows.values()][0];
      h.runs.ended(session, { exitCode: 0 });
      await until(() => run().state !== 'working');
      assert.deepEqual([run().state, run().reply], [state, reply]);
    }
  } finally {
    fs.rmSync(projectsDir, { recursive: true, force: true });
  }
});

test('a fault of the database stops neither a start nor a terminal', () => {
  const h = boot();
  h.db.putScheduleRun = () => { throw new Error('disk full'); };
  assert.deepEqual({ ...h.runs.launch('a', {}) }, { schedule: { id: 'a' }, target: {}, runId: null });
  h.runs.started({ scheduleId: 'a', sessionId: ID, session: { id: ID } });
  assert.equal(h.errors.length, 2);
});

test('two windows ask at the same time: one run; a window that does not answer is said by the name of the task', async () => {
  const h = boot();
  h.db.getSchedule = (id) => ({ id, name: 'Digest' });
  const both = await Promise.all([h.call('start-schedule-run', 'a'), h.call('start-schedule-run', 'a')]);
  assert.deepEqual(both.map((one) => !!one.runId), [true, false]);
  assert.match(both[1].error, /starting already/);
  h.timers[0].fn();
  assert.match(h.told[0], /^Digest: The window/);
});
