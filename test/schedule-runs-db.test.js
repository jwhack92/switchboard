'use strict';
// The table of the scheduled runs (schedule-runs-db.js) in the real db.js, in the
// Electron binary run as Node, on a data folder of its own.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createThreadHost } = require('../test-support/thread-host');

const APP_DIR = path.join(__dirname, '..');
const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
const host = createThreadHost({ execPath: require('electron'), cwd: APP_DIR, env });

async function inDb(dir, body) {
  const code = `const db = require(${JSON.stringify(path.join(APP_DIR, 'db.js'))});
    const task = (id) => db.insertSchedule({ id, name: id, prompt: 'p', every: 'day', cwd: '/p', created: '2026-01-01T00:00:00.000Z' });
    const run = (id, scheduleId, at, more) => db.putScheduleRun({ id, scheduleId, at, state: 'finished', ...more });
    const out = (() => { ${body} })();
    db.closeDb();
    console.log(JSON.stringify(out));`;
  const r = await host.run({ code, env: { ...env, SWITCHBOARD_DATA_DIR: dir } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}
const withDir = async (use) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-runs-db-'));
  try { await use(dir); } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
};

test('twenty runs of a task are kept, and one that goes on is not dropped for them', () => withDir(async (dir) => {
  const out = await inDb(dir, `
    task('a'); task('b');
    run('long', 'a', 1, { state: 'working', sessionId: 's' });
    run('other', 'b', 1);
    for (let i = 2; i < 32; i++) run('r' + i, 'a', i);
    const kept = db.listScheduleRuns().map((r) => r.id);
    run('long', 'a', 1, { state: 'finished', reply: 'x' });
    return { kept, list: db.listRunsOfSchedule('a').map((r) => r.id), after: !!db.getScheduleRun('long') };
  `);
  assert.equal(out.kept.length, 22);
  assert.ok(out.kept.includes('long') && out.kept.includes('other'));
  assert.deepEqual([out.list.length, out.list[0], out.list.at(-1)], [20, 'r31', 'r12']);
  assert.equal(out.after, false);
}));

test('a run that goes on follows its session to a new id, one that has ended does not; runs of a deleted task go', () => withDir(async (dir) => {
  const out = await inDb(dir, `
    task('a');
    run('done', 'a', 1, { sessionId: 'old' });
    run('goes', 'a', 2, { sessionId: 'old', state: 'waiting' });
    run('orphan', 'gone', 3);
    db.rekeyScheduleSession('old', 'new');
    db.removeOrphanScheduleRuns();
    db.setSchedulesWatchedUntil(5); db.setSchedulesWatchedUntil(7);
    return { runs: db.listScheduleRuns().map((r) => [r.id, r.sessionId]), until: db.schedulesWatchedUntil(), open: db.unendedScheduleRuns().map((r) => r.id) };
  `);
  assert.deepEqual(out, { runs: [['goes', 'new'], ['done', 'old']], until: 7, open: ['goes'] });
}));

test('a database from before the runs, and one with a table that lacks columns, still open', () => withDir(async (dir) => {
  await inDb(dir, `
    task('a');
    const raw = new (require('better-sqlite3'))(require('path').join(process.env.SWITCHBOARD_DATA_DIR, 'switchboard.db'));
    raw.exec("DROP TABLE schedule_watch; DROP TABLE schedule_runs; CREATE TABLE schedule_runs (id TEXT PRIMARY KEY, scheduleId TEXT, at INTEGER, state TEXT); INSERT INTO schedule_runs VALUES ('r', 'a', 1, 'finished')");
    raw.close();
    return 0;
  `);
  const out = await inDb(dir, "run('n', 'a', 2, { reply: 'x' }); return { until: db.schedulesWatchedUntil(), runs: db.listScheduleRuns().map((r) => [r.id, r.times, r.reply]), tasks: db.listSchedules().length };");
  assert.deepEqual(out, { until: null, runs: [['n', 1, 'x'], ['r', 1, null]], tasks: 1 });
}));

test('a power cut cannot take a run, a change or a deletion of a task: those wait for the disk, and only those', () => withDir(async (dir) => {
  const out = await inDb(dir, `
    const Database = require('better-sqlite3');
    const said = [], pragma = Database.prototype.pragma;
    Database.prototype.pragma = function (text, ...rest) { if (/synchronous/.test(text)) said.push(text.split('= ')[1]); return pragma.call(this, text, ...rest); };
    task('a'); run('r', 'a', 1);
    const others = said.splice(0).length;
    db.recordScheduleRun('a', 's', '2026-01-02T00:00:00.000Z');
    db.updateSchedule('a', { enabled: false });
    const row = db.getSchedule('a');
    db.deleteSchedule('a');
    return { others, said, row: [row.lastRunAt, row.lastSessionId, row.enabled], left: db.listSchedules().length };
  `);
  assert.deepEqual(out, {
    others: 0, said: ['FULL', 'NORMAL', 'FULL', 'NORMAL', 'FULL', 'NORMAL'], row: ['2026-01-02T00:00:00.000Z', 's', 0], left: 0,
  });
}));
