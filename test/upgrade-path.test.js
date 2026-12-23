'use strict';
// The way from b5bfedf to this version and back, as far as the database goes:
// docs/upgrade.md. The old database is a stored copy that b5bfedf wrote itself
// (scripts/old-tables.js), with every statement it prepares when it starts.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createThreadHost } = require('../test-support/thread-host');
const { ROW_VERSION, ROW_TAG } = require('../session-row-version');
const { hashHead } = require('../harnesses/claude');

const APP_DIR = path.join(__dirname, '..');
const OLD = path.join(APP_DIR, 'test-support', 'old-tables.json');
const old = JSON.parse(fs.readFileSync(OLD, 'utf8'));
// What exists nowhere else. The others are made from the transcripts.
const USER_TABLES = ['session_meta', 'settings', 'projects', 'project_folders', 'tracks', 'schedules', 'plan_links', 'legacy_schedule_imports'];

// better-sqlite3 is built for Electron: see thread-host.js.
const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
const host = createThreadHost({ execPath: require('electron'), cwd: APP_DIR, env });

/** Runs code beside the database; `out(value)` is what it returns. `status`: how the thread is to end. */
async function inFolder(dir, code, status = 0) {
  const r = await host.run({ env: { ...env, SWITCHBOARD_DATA_DIR: dir }, code: `
    const fs = require('fs'), path = require('path'), Database = require('better-sqlite3');
    const DIR = process.env.SWITCHBOARD_DATA_DIR, FILE = path.join(DIR, 'switchboard.db');
    const OLD = JSON.parse(fs.readFileSync(${JSON.stringify(OLD)}, 'utf8')), USER_TABLES = ${JSON.stringify(USER_TABLES)};
    const start = () => require(${JSON.stringify(path.join(APP_DIR, 'db.js'))});
    const open = () => new Database(FILE);
    const out = (v) => process.stdout.write('OUT' + JSON.stringify(v) + '\\n');
    const put = (db, table, row) => {
      const cols = Object.keys(row);
      db.prepare(\`INSERT INTO \${table} (\${cols.join(', ')}) VALUES (\${cols.map(() => '?').join(', ')})\`).run(Object.values(row));
    };
    ${code}` });
  assert.equal(r.status, status, r.stderr);
  const line = r.stdout.split('\n').find((l) => l.startsWith('OUT'));
  return line ? JSON.parse(line.slice(3)) : undefined;
}

const MAKE_OLD = `{
  const db = open();
  db.pragma('journal_mode = WAL');
  for (const sql of OLD.schema) db.exec(sql);
  for (const [table, rows] of Object.entries(OLD.rows)) for (const row of rows) put(db, table, row);
  db.close();
}`;
const READ = `{
  const db = open();
  out({
    user: Object.fromEntries(USER_TABLES.map((t) => [t, db.prepare('SELECT * FROM ' + t).all()])),
    cached: db.prepare('SELECT sessionId, projectPath, cwd FROM session_cache ORDER BY sessionId').all(),
    scanWanted: db.prepare("SELECT value FROM settings WHERE key = 'sessionScanWanted'").pluck().get() === 'true',
  });
  db.close();
}`;
/** What b5bfedf does with a session that went on: its own statement, so the new column is not set. */
const OLD_WRITES = (id) => `{
  const db = open();
  const sql = OLD.statements.find((s) => /INSERT INTO session_cache/.test(s));
  const row = { ...OLD.rows.session_cache[0], sessionId: '${id}' };
  db.prepare(sql).run(/\\(([^)]*)\\)/.exec(sql)[1].split(',').map((c) => row[c.trim()]));
  db.close();
}`;

function withDir(body) {
  return async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-upgrade-'));
    try { await body(dir); } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
  };
}

/** Every column the old version knew has the value it had. New columns may be there. */
function assertKept(user) {
  for (const table of USER_TABLES) {
    assert.ok(old.rows[table].length, `the stored copy has rows in ${table}`);
    const names = Object.keys(old.rows[table][0]);
    const kept = user[table].filter((row) => row.key !== 'sessionScanWanted').map((row) => Object.fromEntries(names.map((name) => [name, row[name]])));
    assert.deepEqual(kept, old.rows[table], table);
  }
}

// A folder and a thread of its own each, and most of the time a disk or a clock is waited for: some at a time.
test.describe('from version to version', { concurrency: 4 }, () => {

test('upgrade: what the user made is there unchanged, saved once more before, and the sessions stay on screen until they are read again', withDir(async (dir) => {
  await inFolder(dir, `${MAKE_OLD} start().closeDb();`);
  const now = await inFolder(dir, READ);
  assertKept(now.user);
  assert.equal(now.cached.length, 2);
  assert.equal(now.scanWanted, true, 'rows without the folder a session ran in are read again');
  const backups = fs.readdirSync(path.join(dir, 'backups'));
  assert.equal(backups.length, 1);
  assertKept(JSON.parse(fs.readFileSync(path.join(dir, 'backups', backups[0]), 'utf8')).tables);
}));

test('upgrade: a kill in the middle of it changes nothing, and the next start does all of it', withDir(async (dir) => {
  await inFolder(dir, `${MAKE_OLD}
    const { prepare } = Database.prototype;
    Database.prototype.prepare = function (sql) {
      if (/^INSERT.*sessionScanWanted/.test(sql)) process.exit(7);
      return prepare.call(this, sql);
    };
    start();`, 7);
  const cut = await inFolder(dir, `{ const db = open(); out(db.prepare('SELECT * FROM session_cache').all()); db.close(); }`);
  assert.deepEqual(cut, old.rows.session_cache);
  await inFolder(dir, 'start().closeDb();');
  const now = await inFolder(dir, READ);
  assertKept(now.user);
  assert.equal(now.scanWanted, true);
}));

test('going back: the old version can prepare every statement it starts with, and finds what it knew', withDir(async (dir) => {
  await inFolder(dir, `${MAKE_OLD} const db = start(); db.setSetting('sessionRestore', { version: 1 }); db.mergeSetting('global', { terminalFontSize: 14 }); db.closeDb();`);
  const failed = await inFolder(dir, `
    const db = open(), failed = [];
    for (const sql of OLD.statements) { try { db.prepare(sql); } catch (err) { failed.push(err.message + ': ' + sql); } }
    db.close(); out(failed);`);
  assert.deepEqual(failed, []);
  assert.ok(old.statements.length > 50, 'the stored copy has the statements');
  const { user } = await inFolder(dir, READ);
  const global = (rows) => JSON.parse(rows.find((r) => r.key === 'global').value);
  assert.deepEqual(global(user.settings), { ...global(old.rows.settings), terminalFontSize: 14 });
}));

/** The full scan that a start makes when one is wanted (main.js), on one transcript, and what the list has then. */
const SCAN = `
  const folder = path.join(DIR, 'projects', '-work-my-app');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 's1.jsonl'), JSON.stringify({ type: 'user', cwd: '/work/my-app', timestamp: '2026-12-01T08:00:00.000Z', message: { role: 'user', content: 'Go' } }) + '\\n');
  const db = start(), cache = require(${JSON.stringify(path.join(APP_DIR, 'session-cache.js'))});
  cache.init({
    PROJECTS_DIR: path.join(DIR, 'projects'), activeSessions: new Map(), log: { info() {}, error() {} }, db,
    broadcast(channel, text, type) {
      if (channel === 'projects-changed') cache.buildProjectLists(); // as a window does
      if (channel !== 'status-update' || type !== 'done') return;
      out(db.getAllCached().map((s) => [s.sessionId, s.projectPath, db.getMeta(s.sessionId).name]));
      db.closeDb();
      process.exit(0);
    },
  });
  cache.populateCacheViaWorker();`;

test('forward again: sessions the old version wrote are read again, or they would resume in the folder of another project', withDir(async (dir) => {
  const mine = ['s1', '/work/my-app', old.rows.session_meta[0].name];
  await inFolder(dir, `${MAKE_OLD} start().closeDb();`);
  assert.deepEqual(await inFolder(dir, SCAN), [mine], 'the first start');
  await inFolder(dir, 'start().closeDb();');
  assert.equal((await inFolder(dir, READ)).scanWanted, false, 'without the old version in between nothing is read again');

  await inFolder(dir, OLD_WRITES('s1'));
  assert.deepEqual((await inFolder(dir, READ)).cached, [{ sessionId: 's1', projectPath: '/work/my app', cwd: '/work/my-app' }], 'the fault: the path of the other project');
  await inFolder(dir, 'start().closeDb();');
  assert.equal((await inFolder(dir, READ)).scanWanted, true);
  assert.deepEqual(await inFolder(dir, SCAN), [mine]);
  assertKept((await inFolder(dir, READ)).user);
}));

test('forward again: a row of the old version that the scan does not come to asks for one scan, not for one at every start', withDir(async (dir) => {
  await inFolder(dir, `${MAKE_OLD} const db = start(); db.setSetting('sessionScanWanted', false); db.closeDb();`);
  await inFolder(dir, OLD_WRITES('s3'));
  await inFolder(dir, `const db = start(); out(db.getSetting('sessionScanWanted')); db.setSetting('sessionScanWanted', false); db.closeDb();`).then((wanted) => assert.equal(wanted, true));
  await inFolder(dir, 'start().closeDb();');
  assert.equal((await inFolder(dir, READ)).scanWanted, false);
}));

test('forward again: the rows of every older version ask for a scan, those of this one and of a newer one do not', withDir(async (dir) => {
  await inFolder(dir, `${MAKE_OLD} const db = start(); db.setSetting('sessionScanWanted', false); db.closeDb();`);
  const wantedAfter = (tag) => inFolder(dir, `
    { const raw = open(); raw.prepare("UPDATE session_cache SET headHash = ? WHERE sessionId = 's1'").run('${tag}0123'); raw.close(); }
    const db = start(); out(!!db.getSetting('sessionScanWanted')); db.setSetting('sessionScanWanted', false); db.closeDb();`);
  for (let v = 1; v <= ROW_VERSION + 1; v++) assert.equal(await wantedAfter(`v${v}:`), v < ROW_VERSION, `v${v}`);
}));

test('the rows that are written now have the tag of this version', withDir(async (dir) => {
  const file = path.join(dir, 'a.jsonl');
  fs.writeFileSync(file, '{}\n');
  const fd = fs.openSync(file, 'r');
  try { assert.ok(hashHead(fd, fs.fstatSync(fd)).startsWith(ROW_TAG)); } finally { fs.closeSync(fd); }
}));

test('an old version that ran while search entries were missing: its rows hold no text for them, so the scan is made again', withDir(async (dir) => {
  const row = (id, more) => ({ sessionId: id, folder: 'F', projectPath: '/p', cwd: '/p', summary: 'q', firstPrompt: 'q', created: 'c', messageCount: 1,
    textContent: 'q', headHash: ROW_TAG + 'x', indexedBytes: 1, fileMtime: '2026-01-02T00:00:00.000Z', ...more });
  const mine = [row('s1', { lastTimestamp: '2026-01-01T00:00:00.000Z', modified: '2026-01-01T00:00:00.000Z' }), row('s8', { modified: '2026-01-02T00:00:00.000Z' })];
  await inFolder(dir, `const db = start(); db.upsertCachedSessions(${JSON.stringify(mine)}); db.setSetting('sessionScanWanted', 'search'); db.closeDb();`);
  const wanted = "const db = start(); out(db.getSetting('sessionScanWanted')); db.closeDb();";
  assert.equal(await inFolder(dir, wanted), 'search', 'rows of this version are right');
  // The released version: a session that went on, and a new one.
  await inFolder(dir, `{ const db = open(); db.prepare("UPDATE session_cache SET modified = '2026-01-03T00:00:00.000Z', fileMtime = '2026-01-03T00:00:01.000Z' WHERE sessionId = 's1'").run(); db.close(); }`);
  assert.equal(await inFolder(dir, wanted), true, 'went on');
  await inFolder(dir, `const db = start(); db.upsertCachedSessions(${JSON.stringify(mine)}); db.setSetting('sessionScanWanted', 'search'); db.closeDb();
    { const db = open(); db.prepare("INSERT INTO session_cache (sessionId, folder, projectPath, summary, modified, fileMtime) VALUES ('s9', 'F', '/p', 'q', 'm', 'm')").run(); db.close(); }`);
  assert.equal(await inFolder(dir, wanted), true, 'new');
}));

test('a table of a newer version: its rows are in the backup, and a recovery without the table says so', withDir(async (dir) => {
  const prompt = { id: 'x1', projectPath: null, name: 'Review', text: 'Look at it', sortOrder: 0, created: 'c', modified: 'm' };
  const TABLE = 'CREATE TABLE IF NOT EXISTS saved_prompts (id TEXT PRIMARY KEY, projectPath TEXT, name TEXT NOT NULL, text TEXT NOT NULL, sortOrder INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL, modified TEXT NOT NULL)';
  const backup = await inFolder(dir, `${MAKE_OLD}
    { const db = open(); db.exec(${JSON.stringify(TABLE)}); put(db, 'saved_prompts', ${JSON.stringify(prompt)}); db.close(); }
    const db = start(); out(db.backupIfDue()); db.closeDb();`);
  assert.deepEqual(JSON.parse(fs.readFileSync(backup, 'utf8')).tables.saved_prompts, [prompt]);
  fs.writeFileSync(path.join(dir, 'switchboard.db'), 'x'.repeat(5000));
  const { lost, hasTable, name } = await inFolder(dir, `
    const db = start(); const raw = open();
    out({ lost: db.recovery.lost, hasTable: !!raw.prepare("SELECT 1 FROM sqlite_master WHERE name = 'saved_prompts'").get(), name: db.getMeta('s1').name });
    raw.close(); db.closeDb();`);
  assert.equal(name, old.rows.session_meta[0].name);
  assert.deepEqual(lost, hasTable ? [] : ['saved_prompts']);
}));

test('a day back in the old version: what it writes about a session, and what it deletes, leaves what only this version knows', withDir(async (dir) => {
  await inFolder(dir, `${MAKE_OLD} const db = start();
    db.setLabels('s1', ['boats']); db.setColor('s1', 'blue');
    for (const scheduleId of ['c1', 'c2']) db.putScheduleRun({ id: 'run-' + scheduleId, scheduleId, state: 'finished', at: '2026-12-01T08:00:00.000Z' });
    db.closeDb();`);
  // With its own statements: a name, a pin, the archive, and a schedule that goes.
  await inFolder(dir, `
    const db = open();
    const say = (words, ...values) => { const found = OLD.statements.filter((sql) => words.test(sql)); if (found.length !== 1) throw new Error(found.length + ' statements for ' + words); db.prepare(found[0]).run(...values); };
    say(/session_meta \\(sessionId, name\\)/, 's1', 'Named in the old one');
    say(/session_meta \\(sessionId, starred\\)/, 's1');
    say(/session_meta \\(sessionId, archived\\)/, 's1', 1);
    say(/^DELETE FROM schedules WHERE id/, 'c1');
    db.close();`);
  const now = await inFolder(dir, `
    const db = start(); db.removeOrphanScheduleRuns();
    const { name, starred, archived, labels, color, projectId } = db.getMeta('s1');
    out({ s1: { name, starred, archived, labels, color, projectId }, runs: db.listScheduleRuns().map((run) => run.scheduleId) });
    db.closeDb();`);
  assert.deepEqual(now, { s1: { name: 'Named in the old one', starred: 0, archived: 1, labels: '["boats"]', color: 'blue', projectId: 'p1' }, runs: ['c2'] });
}));

});
