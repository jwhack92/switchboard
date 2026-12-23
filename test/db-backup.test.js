'use strict';
// db-backup.js and the way db.js opens its file: the daily backup, what is kept
// of it, and what a start does with a damaged, empty or missing database.
// db.js runs under Electron as Node (better-sqlite3 is built for its ABI), each
// scenario in a data folder of its own. They share one process, with a thread for
// each start of the app; a run that is cut off is a process of its own.

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const B = require('../db-backup');
const { createThreadHost } = require('../test-support/thread-host');

const APP_DIR = path.join(__dirname, '..');
// saved_prompts is a table of a newer version: test/upgrade-path.test.js.
const known = (names) => names.filter((name) => name !== 'saved_prompts').sort();
const electronBin = require('electron');

const ENV = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
const host = createThreadHost({ execPath: electronBin, cwd: APP_DIR, env: ENV });

async function withDir(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-backup-'));
  try { return await body(dir); } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}

/**
 * Runs code with db.js as `db`; `out(value)` is what the call returns.
 * cutOff: in a process of its own, which the code ends with process.exit().
 */
async function withDb(dir, code, { load = true, cutOff = false } = {}) {
  const script = `
    const fs = require('fs'), path = require('path');
    const DIR = process.env.SWITCHBOARD_DATA_DIR, FILE = path.join(DIR, 'switchboard.db');
    const Database = require('better-sqlite3');
    const out = (v) => process.stdout.write('OUT' + JSON.stringify(v) + '\\n');
    ${load ? `const db = require(${JSON.stringify(path.join(APP_DIR, 'db.js'))});` : ''}
    ${code}`;
  const env = { ...ENV, SWITCHBOARD_DATA_DIR: dir };
  const r = cutOff ? spawnSync(electronBin, ['-e', script], { cwd: APP_DIR, encoding: 'utf8', env })
    : await host.run({ code: script, env, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  const line = r.stdout.split('\n').reverse().find((l) => l.startsWith('OUT'));
  return line ? JSON.parse(line.slice(3)) : undefined;
}

const FILL = `
  db.setName('s1', 'Fix the login'); db.toggleStar('s1'); db.setName('s2', 'Docs');
  db.setSetting('global', { theme: 'dark' });
  db.insertProject({ id: 'p1', name: 'App', slug: 'app', root: '/work/app', status: 'active', sharedBranch: 1, branchName: null, created: 'c', modified: 'm' });
  db.insertPlanLink({ projectId: 'p1', file: 'PLAN.md', itemText: 'one', sessionId: 's1', kind: 'started', at: 't' });`;
const READ = `out({ name: db.getMeta('s1')?.name, starred: db.getMeta('s1')?.starred, second: db.getMeta('s2')?.name,
  global: db.getSetting('global'), projects: db.listProjects().map((p) => p.slug), links: db.listPlanLinks('p1').length,
  recovery: db.recovery }); db.closeDb();`;

const backups = (dir) => fs.readdirSync(path.join(dir, 'backups')).sort();
const asideFiles = (dir) => fs.readdirSync(dir).filter((f) => f.includes('.damaged-')).sort();
const dbFile = (dir) => path.join(dir, 'switchboard.db');

/** Overwrites the pages of one table (its root page) with noise. */
async function damageTable(dir, table) {
  const { root, size } = await withDb(dir, `
    const raw = new Database(FILE, { readonly: true });
    out({ root: raw.prepare('SELECT rootpage FROM sqlite_master WHERE name = ?').get(${JSON.stringify(table)}).rootpage, size: raw.pragma('page_size', { simple: true }) });
    raw.close();`, { load: false });
  const fd = fs.openSync(dbFile(dir), 'r+');
  fs.writeSync(fd, crypto.createHash('sha512').update('noise').digest(), 0, 64, (root - 1) * size);
  fs.closeSync(fd);
}

test('db-backup: the seven newest are kept, and the last one of three earlier months', () => {
  const name = (day) => `switchboard-${day}-120000-daily.json`;
  const days = ['2026-12-05', '2026-12-04', '2026-12-03', '2026-12-02', '2026-12-01', '2026-11-30', '2026-11-29',
    '2026-11-28', '2026-10-31', '2026-10-30', '2026-09-30', '2026-08-15', '2026-07-01'];
  assert.deepEqual(B.backupsToKeep(days.map(name)), [...days.slice(0, 7), '2026-10-31', '2026-09-30', '2026-08-15'].map(name));
  assert.deepEqual(B.backupsToKeep([]), []);
});

// A folder and a thread of its own each, and most of the time a disk or a clock is waited for: some at a time.
test.describe('backups', { concurrency: 4 }, () => {

test('db-backup: one backup a day with its tables only, old ones pruned, other files left alone', () => withDir(async (dir) => {
  const folder = path.join(dir, 'backups');
  fs.mkdirSync(folder);
  for (let day = 1; day <= 9; day++) fs.writeFileSync(path.join(folder, `switchboard-2020-01-0${day}-120000-daily.json`), '{}');
  fs.writeFileSync(path.join(folder, 'by-hand.db'), 'mine');
  const [first, second] = await withDb(dir, `${FILL} out([db.backupIfDue(), db.backupIfDue()]); db.closeDb();`);
  assert.ok(first);
  assert.equal(second, null, 'the day has its backup');
  const names = backups(dir);
  assert.ok(names.includes('by-hand.db'));
  assert.equal(names.length, 1 + 7);
  assert.ok(!names.includes('switchboard-2020-01-01-120000-daily.json'));
  const data = JSON.parse(fs.readFileSync(first, 'utf8'));
  assert.deepEqual(known(Object.keys(data.tables)), known(B.TABLES));
  assert.equal(data.tables.session_meta.find((r) => r.sessionId === 's1').name, 'Fix the login');
}));

test('db-backup: every table of the database is backed up, or can be made again', () => withDir(async (dir) => {
  const again = {
    session_cache: 'read out of the transcripts', cache_meta: 'the same', search_map: 'the same', search_fts: 'the same',
    schedule_runs: 'what happened; nothing depends on it (schedule-runs-db.js)', schedule_watch: 'the same',
    note_reads: 'read out of the notes (note-reads-db.js)',
  };
  const tables = await withDb(dir, `const raw = new Database(FILE, { readonly: true });
    out(raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all()); raw.close(); db.closeDb();`);
  const forgotten = tables.filter((name) => !B.TABLES.includes(name) && !/^sqlite_|^search_fts_/.test(name) && !again[name]);
  assert.deepEqual(forgotten, [], 'a new table goes into TABLES of db-backup.js, or into the list here with the reason');
}));

test('db-backup: which session goes on from which outlives a damaged database', () => withDir(async (dir) => {
  await withDb(dir, `${FILL} db.putSessionLink('s2', 's1', 'plan'); db.backupIfDue(); db.closeDb();`);
  fs.writeFileSync(dbFile(dir), crypto.randomBytes(20000));
  const got = await withDb(dir, `out({ links: db.listSessionLinks(), recovery: db.recovery }); db.closeDb();`);
  assert.deepEqual(got.links, [{ sessionId: 's2', continues: 's1', kind: 'plan' }]);
  assert.ok(got.recovery.fromBackup.includes('session_links'));
}));

test('db-backup: one made while the clock was a year ahead does not pass for the newest', () => withDir((dir) => {
  const at = new Date(2026, 5, 15, 12);
  const save = (day, value) => fs.writeFileSync(path.join(dir, `switchboard-${day}-120000-daily.json`), JSON.stringify({ format: 1, createdAt: day, tables: { settings: value } }));
  save('2027-06-15', 'from the wrong clock');
  assert.equal(B.newestBackup(dir, at).tables.settings, 'from the wrong clock', 'better than none');
  for (const day of ['2026-06-13', '2026-06-14']) save(day, day);
  assert.equal(B.newestBackup(dir, at).tables.settings, '2026-06-14');
  assert.equal(B.newestBackup(dir, new Date(2027, 5, 15, 13)).tables.settings, 'from the wrong clock', 'the clock is right by then');
}));

test('db-backup: a recovery that finds the disk full puts the damaged file back, and the next start makes it', () => withDir(async (dir) => {
  await withDb(dir, `${FILL} db.backupIfDue(); db.closeDb();`);
  const junk = crypto.randomBytes(20000);
  fs.writeFileSync(dbFile(dir), junk);
  const code = await withDb(dir, `
    const { prepare } = Database.prototype;
    Database.prototype.prepare = function (sql) {
      if (/^INSERT OR REPLACE INTO projects /.test(sql)) throw Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' });
      return prepare.call(this, sql);
    };
    try { require(${JSON.stringify(path.join(APP_DIR, 'db.js'))}); out('opened'); } catch (err) { out(err.code); }`, { load: false });
  assert.equal(code, 'SQLITE_FULL');
  assert.ok(fs.readFileSync(dbFile(dir)).equals(junk), 'as it was');
  assert.deepEqual(asideFiles(dir), []);
  const got = await withDb(dir, READ);
  assert.deepEqual([got.name, got.projects, got.recovery.lost], ['Fix the login', ['app'], []]);
}));

test('db-backup: an empty database is not backed up, a normal start recovers nothing, and a migration backs up first', () => withDir(async (dir) => {
  assert.equal(await withDb(dir, `db.setSetting('x', 1); db.deleteSetting('x'); db.deleteSetting('db_version'); out(db.backupIfDue()); db.closeDb();`), null);
  assert.deepEqual(await withDb(dir, `out([db.recovery]); ${FILL} db.setSetting('db_version', 1); db.closeDb();`), [null]);
  assert.equal((await withDb(dir, READ)).recovery, null);
  const names = backups(dir);
  assert.equal(names.length, 1);
  assert.match(names[0], /-before-migration\.json$/);
}));

test('db-backup: a file that is no database is moved aside untouched, and the last backup is brought back', () => withDir(async (dir) => {
  await withDb(dir, `${FILL} db.backupIfDue(); db.setName('s2', 'after the backup'); db.closeDb();`);
  const junk = crypto.randomBytes(20000);
  fs.writeFileSync(dbFile(dir), junk);
  const got = await withDb(dir, READ);
  assert.equal(got.name, 'Fix the login');
  assert.equal(got.starred, 1);
  assert.equal(got.second, 'Docs', 'as the backup had it');
  assert.deepEqual(got.global, { theme: 'dark' });
  assert.deepEqual(got.projects, ['app']);
  assert.equal(got.links, 1);
  assert.equal(got.recovery.reason, 'damaged');
  assert.deepEqual(got.recovery.lost, []);
  assert.deepEqual(got.recovery.fromFile, []);
  assert.deepEqual(asideFiles(dir), [path.basename(got.recovery.aside)]);
  assert.ok(fs.readFileSync(got.recovery.aside).equals(junk), 'byte for byte');
  assert.match(B.recoveryText(got.recovery), /came back from the backup of .*later changes/);
  assert.equal((await withDb(dir, READ)).recovery, null, 'the next start is an ordinary one');
}));

test('db-backup: with the damage elsewhere the tables come from the file itself, and that file and its -wal are not written to', () => withDir(async (dir) => {
  await withDb(dir, `${FILL} db.backupIfDue(); db.closeDb();`);
  await damageTable(dir, 'search_fts_config');
  // What a crash leaves behind: a change that is only in the -wal. Closing would
  // write it into the file, so both files are copied while the database is open.
  await withDb(dir, `
    const raw = new Database(FILE);
    raw.prepare("UPDATE session_meta SET name = 'newer than the backup' WHERE sessionId = 's2'").run();
    for (const end of ['', '-wal']) fs.copyFileSync(FILE + end, FILE + end + '.crash');
    raw.close();
    for (const end of ['', '-wal']) fs.renameSync(FILE + end + '.crash', FILE + end);`, { load: false });
  const before = fs.readFileSync(dbFile(dir));
  const wal = fs.readFileSync(dbFile(dir) + '-wal');
  assert.ok(wal.length > 0);
  const got = await withDb(dir, READ);
  assert.equal(got.second, 'newer than the backup');
  assert.equal(got.recovery.reason, 'damaged');
  assert.deepEqual(got.recovery.fromBackup, []);
  assert.deepEqual(got.recovery.lost, []);
  assert.ok(fs.readFileSync(got.recovery.aside).equals(before), 'the database file, byte for byte');
  assert.ok(fs.readFileSync(got.recovery.aside + '-wal').equals(wal), 'and its -wal');
  assert.match(B.recoveryText(got.recovery), /Nothing of yours is missing/);
  assert.ok(backups(dir).some((f) => f.endsWith('-recovered.json')));
}));

test('db-backup: damage in one of the tables: that one from the backup, the others from the file, and no new backup of the damage', () => withDir(async (dir) => {
  await withDb(dir, `${FILL} db.backupIfDue(); db.setSetting('global', { theme: 'light' }); db.closeDb();`);
  await damageTable(dir, 'session_meta');
  const seen = await withDb(dir, `
    const heard = [];
    fs.readdirSync(path.join(DIR, 'backups')).forEach((f) => fs.renameSync(path.join(DIR, 'backups', f), path.join(DIR, 'backups', f.replace(/-20\\d\\d-/, '-2020-'))));
    db.onDamage((err) => heard.push(err.code));
    let threw = null;
    if (!db.recovery) { try { db.backupIfDue(); } catch (err) { threw = err.code; } try { db.getMeta('s1'); } catch {} }
    db.closeDb();
    out({ recovery: db.recovery, heard, threw, marked: fs.existsSync(FILE + '.repair-at-start') });`);
  // The damage does not stop a start: a query or the backup finds it, says so once, and the next start repairs.
  assert.equal(seen.recovery, null);
  assert.equal(seen.heard.length, 1);
  assert.match(seen.threw, /^SQLITE_CORRUPT/);
  assert.equal(seen.marked, true);
  const got = await withDb(dir, READ);
  assert.equal(got.name, 'Fix the login');
  assert.deepEqual(got.global, { theme: 'light' });
  assert.deepEqual(got.recovery.fromBackup, ['session_meta']);
  assert.deepEqual(got.recovery.lost, []);
  assert.equal(fs.existsSync(dbFile(dir) + '.repair-at-start'), false);
  assert.equal((await withDb(dir, READ)).recovery, null);
}));

test('db-backup: a recovery that is cut off while the rows go in is done again at the next start, from the backup', async () => {
  for (const table of ['session_meta', 'projects']) await withDir(async (dir) => {
    await withDb(dir, `${FILL} db.backupIfDue(); db.closeDb();`);
    const junk = crypto.randomBytes(20000);
    fs.writeFileSync(dbFile(dir), junk);
    await withDb(dir, `
      const prepare = Database.prototype.prepare;
      Database.prototype.prepare = function (sql, ...rest) {
        if (sql.startsWith('INSERT OR REPLACE INTO ${table} (') && new Error().stack.includes('restoreTables')) process.exit(0);
        return prepare.call(this, sql, ...rest);
      };
      require(${JSON.stringify(path.join(APP_DIR, 'db.js'))});
      throw new Error('not cut off');`, { load: false, cutOff: true });
    const got = await withDb(dir, READ);
    assert.equal(got.name, 'Fix the login', table);
    assert.deepEqual([got.starred, got.second, got.global, got.projects, got.links], [1, 'Docs', { theme: 'dark' }, ['app'], 1]);
    assert.deepEqual(got.recovery.lost, []);
    assert.ok(fs.readFileSync(got.recovery.aside).equals(junk), 'the file named is the damaged one, not the half-filled one');
    assert.equal((await withDb(dir, READ)).recovery, null, 'and only once');
  });
});

test('db-backup: a catch-up schedule that comes from a backup does not run again for what it may have done since', () => withDir(async (dir) => {
  const row = (id, catchUp) => `db.insertSchedule({ id: '${id}', name: '${id}', prompt: 'go', every: 'day', atHour: 12, atMinute: 0, catchUp: ${catchUp}, lastRunAt: '2026-01-01T12:00:00.000Z', created: '2025-12-01T00:00:00.000Z' });`;
  await withDb(dir, `${row('up', true)} ${row('plain', false)} db.backupIfDue(); db.closeDb();`);
  const RUNS = `out({ fromBackup: db.recovery && db.recovery.fromBackup, up: db.getSchedule('up').lastRunAt, plain: db.getSchedule('plain').lastRunAt }); db.closeDb();`;
  await damageTable(dir, 'search_fts_config');
  const same = await withDb(dir, RUNS);
  assert.deepEqual([same.fromBackup, same.up], [[], '2026-01-01T12:00:00.000Z'], 'the file itself knows its last run');
  fs.writeFileSync(dbFile(dir), crypto.randomBytes(20000));
  const before = Date.now();
  const got = await withDb(dir, RUNS);
  assert.ok(got.fromBackup.includes('schedules'));
  assert.ok(Date.parse(got.up) >= before - 1000, got.up);
  assert.equal(got.plain, '2026-01-01T12:00:00.000Z', 'the shown last run stays right where nothing depends on it');
}));

test('db-backup: the list of open sessions does not come back from a backup: some were closed since', () => withDir(async (dir) => {
  await withDb(dir, `${FILL} db.setSetting('sessionRestore', { windows: ['then'] }); db.backupIfDue(); db.setSetting('sessionRestore', { windows: ['now'] }); db.closeDb();`);
  const OPEN = `out({ fromBackup: db.recovery && db.recovery.fromBackup, open: db.getSetting('sessionRestore'), global: db.getSetting('global') }); db.closeDb();`;
  await damageTable(dir, 'search_fts_config');
  assert.deepEqual((await withDb(dir, OPEN)).open, { windows: ['now'] }, 'the file itself knows what was open last');
  fs.rmSync(path.join(dir, 'backups'), { recursive: true, maxRetries: 10, retryDelay: 200 });
  await withDb(dir, `db.setSetting('sessionRestore', { windows: ['then'] }); db.backupIfDue(); db.closeDb();`);
  fs.writeFileSync(dbFile(dir), crypto.randomBytes(20000));
  const got = await withDb(dir, OPEN);
  assert.ok(got.fromBackup.includes('settings'));
  assert.equal(got.open ?? null, null);
  assert.deepEqual(got.global, { theme: 'dark' }, 'the other settings do');
}));

test('db-backup: damage found in a run that ends without a proper quit is repaired at the next start all the same', () => withDir(async (dir) => {
  await withDb(dir, `${FILL} db.backupIfDue(); db.closeDb();`);
  await damageTable(dir, 'session_meta');
  await withDb(dir, `try { db.getAllMeta(); } catch {} process.exit(0);`, { cutOff: true });
  const got = await withDb(dir, READ);
  assert.equal(got.name, 'Fix the login');
  assert.deepEqual(got.recovery.fromBackup, ['session_meta']);
}));

test('db-backup: no backup at all: the start still works and says what is lost', () => withDir(async (dir) => {
  fs.writeFileSync(dbFile(dir), 'x'.repeat(5000));
  const got = await withDb(dir, READ);
  assert.equal(got.name, undefined);
  assert.deepEqual(known(got.recovery.lost), known(B.TABLES));
  assert.match(B.recoveryText(got.recovery), /could not be brought back/);
  assert.equal(asideFiles(dir).length, 1);
}));

test('db-backup: a database that is missing or empty beside backups is filled from the newest one that reads', () => withDir(async (dir) => {
  await withDb(dir, `${FILL} db.backupIfDue(); db.closeDb();`);
  fs.writeFileSync(path.join(dir, 'backups', 'switchboard-2999-01-01-000000-daily.json'), '{"format":1,"tab');
  fs.unlinkSync(dbFile(dir));
  const gone = await withDb(dir, READ);
  assert.equal(gone.name, 'Fix the login');
  assert.equal(gone.recovery.reason, 'missing');
  assert.equal(gone.recovery.aside, null);
  fs.writeFileSync(dbFile(dir), '');
  assert.equal((await withDb(dir, READ)).name, 'Fix the login');
}));

test('db-backup: a second instance of the app, and an error that is not damage, move nothing', () => withDir(async (dir) => {
  const dbPath = dbFile(dir);
  fs.writeFileSync(dbPath, 'file');
  const failWith = (code) => () => { throw Object.assign(new Error('no'), { code }); };
  const base = { Database: null, dbPath, dir: path.join(dir, 'backups'), repairMark: dbPath + '.mark', connection: () => null };
  assert.throws(() => B.openWithRecovery({ ...base, open: failWith('SQLITE_CORRUPT'), mayRecover: () => false }), /no/);
  for (const code of ['SQLITE_BUSY', 'SQLITE_FULL', undefined]) assert.throws(() => B.openWithRecovery({ ...base, open: failWith(code) }), /no/);
  fs.writeFileSync(base.repairMark, '');
  assert.deepEqual(B.openWithRecovery({ ...base, open: () => 'store', mayRecover: () => false }), { store: 'store', recovery: null });
  assert.deepEqual(fs.readdirSync(dir).sort(), ['switchboard.db', 'switchboard.db.mark']);
}));

});

test('db-backup: in the app a recovery is reported at the start, a failing backup once, and damage by its own notice', () => {
  const reports = [];
  const timers = [];
  const log = { info() {}, warn() {}, error() {} };
  let result = () => { throw new Error('ENOSPC'); };
  let damaged = null;
  const recovery = { reason: 'damaged', aside: '/data/x', fromFile: B.TABLES, fromBackup: [], backupAt: null, lost: [] };
  B.startForApp({
    db: { recovery, onDamage: (fn) => { damaged = fn; }, backupIfDue: () => result() }, log,
    report: (kind, what) => reports.push([kind, String(what && what.message || what)]),
    setTimer: (fn) => { timers.push(fn); return {}; }, setRepeat: (fn) => { timers.push(fn); return {}; },
  });
  assert.equal(reports[0][0], 'db-recovered');
  assert.match(reports[0][1], /\nThe old file is kept: \/data\/x$/);
  timers[0](); timers[1]();
  assert.deepEqual(reports.slice(1), [['backup-failed', 'ENOSPC']]);
  result = () => null; timers[1]();
  result = () => { throw Object.assign(new Error('bad'), { code: 'SQLITE_CORRUPT' }); }; timers[1]();
  assert.equal(reports.length, 2, 'damage is reported by onDamage alone');
  damaged(new Error('bad'));
  assert.equal(reports[2][0], 'db-damaged');
});

test('db-backup: a scanner that holds the new file for a moment does not cost the backup', async (t) => withDir(async (dir) => {
  const { renameSync } = fs;
  let refused = 2;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (refused-- > 0) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    return renameSync(from, to);
  });
  const file = B.backupIfDue({ pragma: () => 'ok', prepare: () => ({ all: () => [{ name: 'settings', key: 'global' }] }) }, dir);
  assert.deepEqual(fs.readdirSync(dir), [path.basename(file)]);
}));
