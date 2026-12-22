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
    folders: db.prepare('SELECT folder, indexMtimeMs FROM cache_meta').all(),
  });
  db.close();
}`;
/** A session as this version reads it: with its own folder, and the head hash of this version. */
const NEW_ROW = (id, cwd) => `db.upsertCachedSessions([{ sessionId: '${id}', folder: '-work-my-app', projectPath: '${cwd}', cwd: '${cwd}', summary: 'S', messageCount: 1, fileMtime: 'm', headHash: 'v2:1' }]);`;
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
    const kept = user[table].map((row) => Object.fromEntries(names.map((name) => [name, row[name]])));
    assert.deepEqual(kept, old.rows[table], table);
  }
}

test('upgrade: what the user made is there unchanged, saved once more before, and the session list is made anew', withDir(async (dir) => {
  await inFolder(dir, `${MAKE_OLD} start().closeDb();`);
  const now = await inFolder(dir, READ);
  assertKept(now.user);
  assert.deepEqual(now.cached, [], 'rows without the folder a session ran in are read again');
  assert.deepEqual(now.folders, [{ folder: '-work-my-app', indexMtimeMs: 0 }]);
  const backups = fs.readdirSync(path.join(dir, 'backups'));
  assert.equal(backups.length, 1);
  assertKept(JSON.parse(fs.readFileSync(path.join(dir, 'backups', backups[0]), 'utf8')).tables);
}));

test('upgrade: a kill in the middle of it leaves the old list, and the next start does all of it', withDir(async (dir) => {
  await inFolder(dir, `${MAKE_OLD}
    const { exec } = Database.prototype;
    Database.prototype.exec = function (sql) {
      if (/UPDATE cache_meta/.test(sql)) process.exit(7);
      return exec.call(this, sql);
    };
    start();`, 7);
  const cut = await inFolder(dir, `{ const db = open(); out(db.prepare('SELECT * FROM session_cache').all()); db.close(); }`);
  assert.deepEqual(cut, old.rows.session_cache);
  await inFolder(dir, 'start().closeDb();');
  const now = await inFolder(dir, READ);
  assertKept(now.user);
  assert.deepEqual(now.cached, []);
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

test('forward again: sessions the old version wrote are read again, or they would resume in the folder of another project', withDir(async (dir) => {
  await inFolder(dir, `${MAKE_OLD} const db = start(); ${NEW_ROW('s1', '/work/my-app')} ${NEW_ROW('s2', '/work/my app')} db.closeDb();`);
  await inFolder(dir, 'start().closeDb();');
  assert.equal((await inFolder(dir, READ)).cached.length, 2, 'without the old version in between the list stays');

  await inFolder(dir, OLD_WRITES('s1'));
  assert.deepEqual((await inFolder(dir, READ)).cached[0], { sessionId: 's1', projectPath: '/work/my app', cwd: '/work/my-app' }, 'the fault: it is the path of the other project');
  await inFolder(dir, 'start().closeDb();');
  const now = await inFolder(dir, READ);
  assert.deepEqual(now.cached, []);
  assert.equal(now.folders[0].indexMtimeMs, 0);
  assertKept(now.user);
}));

test('the scan after an upgrade: the rows of the list are written all or none', withDir(async (dir) => {
  const folder = path.join(dir, 'projects', '-work-my-app');
  fs.mkdirSync(folder, { recursive: true });
  const line = (more) => JSON.stringify({ cwd: '/work/my-app', timestamp: '2026-12-01T08:00:00.000Z', ...more }) + '\n';
  fs.writeFileSync(path.join(folder, 's9.jsonl'), line({ type: 'user', message: { role: 'user', content: 'Go' } }) + line({ type: 'custom-title', customTitle: 'Typed' }));
  const scan = (setName) => inFolder(dir, `
    const db = start(), cache = require(${JSON.stringify(path.join(APP_DIR, 'session-cache.js'))});
    console.error = () => {};
    cache.init({
      PROJECTS_DIR: path.join(DIR, 'projects'), activeSessions: new Map(), log: { info() {}, error() {} }, db: { ...db, setName: ${setName} },
      broadcast(channel, text, type) {
        if (channel !== 'status-update' || !['error', 'done'].includes(type)) return;
        out({ type, sessions: db.getAllCached().map((s) => s.sessionId), indexed: db.getFolderMeta('-work-my-app')?.indexMtimeMs > 0 });
        db.closeDb();
        process.exit(0);
      },
    });
    cache.populateCacheViaWorker();`);
  await inFolder(dir, `${MAKE_OLD} start().closeDb();`);
  // The titles come after the rows: an end there is an end in the middle.
  assert.deepEqual(await scan(`() => { throw new Error('cut off'); }`), { type: 'error', sessions: [], indexed: false });
  assert.deepEqual(await scan('db.setName'), { type: 'done', sessions: ['s9'], indexed: true });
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
