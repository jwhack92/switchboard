'use strict';
// A start on a database that is damaged, gone, in use or not writable
// (db-store.js, db-trouble.js), and the copies that are kept of a good one.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createThreadHost } = require('../test-support/thread-host');

const APP_DIR = path.join(__dirname, '..');
// better-sqlite3 is compiled for Electron: see db-schema-reconcile.test.js.
const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
const host = createThreadHost({ execPath: require('electron'), cwd: APP_DIR, env });

const HELPERS = `
  const fs = require('fs'), path = require('path');
  const Database = require('better-sqlite3');
  const store = require('./db-store');
  const DIR = store.DATA_DIR, FILE = path.join(DIR, 'switchboard.db');
  const out = {};
  const open = (fn, file = FILE) => { const d = new Database(file); try { return fn(d); } finally { d.close(); } };
  /** A database of the app with something of the user's in each kind of table. */
  function seed(name = 'My name') {
    const db = require('./db');
    db.setName('s1', name); db.toggleStar('s1'); db.setSetting('global', { marker: name });
    db.insertProject({ id: 'p1', name: 'P', slug: 'p', root: '/p', created: '1', modified: '1' });
    db.insertSchedule({ id: 'c1', name: 'C', prompt: 'hi', every: 'day', created: '1' });
    for (let i = 0; i < 300; i++) db.upsertCachedSessions([{ sessionId: 'x' + i, folder: 'f', summary: 'y'.repeat(200) }]);
    return db;
  }
  const kept = () => open((d) => {
    const one = (sql) => { try { return d.prepare(sql).pluck().get(); } catch (err) { return err.code; } };
    return [one('SELECT name FROM session_meta WHERE starred = 1'), one("SELECT value FROM settings WHERE key = 'global'"), one('SELECT count(*) FROM projects'), one('SELECT count(*) FROM schedules')].join();
  });
  /** Writes nonsense over the pages of one table. */
  function damage(table) {
    const [page, size] = open((d) => { d.pragma('wal_checkpoint(TRUNCATE)'); return [d.prepare('SELECT rootpage FROM sqlite_master WHERE name = ?').pluck().get(table), d.pragma('page_size', { simple: true })]; });
    const fd = fs.openSync(FILE, 'r+'); fs.writeSync(fd, Buffer.alloc(size, 0xAB), 0, size, (page - 1) * size); fs.closeSync(fd);
  }
  const aside = () => fs.readdirSync(DIR).filter((n) => /damaged-\\d+$/.test(n)).length;
  /** The start of the app, with answers in place of a person. Ends when the app would. */
  function start(answer, { lock = true, during } = {}) {
    return new Promise((resolve) => {
      const seen = { boxes: [], did: [] };
      const end = (what) => { seen.did.push(what); if (what.startsWith('exit')) setTimeout(() => resolve(seen), 20); };
      const app = { requestSingleInstanceLock: () => lock, whenReady: async () => {}, relaunch: () => end('relaunch'), exit: (code) => end('exit ' + code) };
      const dialog = {
        showErrorBox: (title, text) => seen.boxes.push(title + ' ' + text),
        showMessageBox: (box) => {
          seen.boxes.push(box.message + ' ' + box.detail);
          if (during) during();
          return new Promise((done) => {
            if (box.signal) box.signal.addEventListener('abort', () => done({ response: 0 }));
            else done({ response: box.buttons.indexOf(answer) });
          });
        },
      };
      const log = { info() {}, warn() {}, error() {} };
      seen.took = require('./db-trouble').takeOver({ app, dialog, log, lookEveryMs: 10, mainFaults: { noteMainLoaded() {}, noteExitPath() {} } });
      if (!seen.took) resolve(seen);
    });
  }
`;

async function run(code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-db-trouble-'));
  try {
    const r = await host.run({ code: `${HELPERS}(async () => { ${code}; console.log('OUT ' + JSON.stringify(out)); })().catch((err) => { console.error(err); process.exitCode = 1; });`, env: { ...env, SWITCHBOARD_DATA_DIR: dir } });
    const line = r.stdout.split('\n').find((l) => l.startsWith('OUT '));
    assert.ok(line, r.stderr + r.stdout);
    return JSON.parse(line.slice(4));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const ALL = 'My name,{"marker":"My name"},1,1';

test('a first start and a good database are left alone', async () => {
  const out = await run('out.first = (await start()).took; seed().closeDb(); out.good = (await start()).took; out.kept = kept()');
  assert.deepEqual(out, { first: false, good: false, kept: ALL });
});

test('a damaged table comes back out of the copy, the others keep what is newer, and the damaged file is kept', async () => {
  const out = await run(`
    const db = seed(); await db.copyDb(); db.setSetting('global', { marker: 'newer' }); db.closeDb();
    damage('session_meta');
    out.state = store.check().state;
    out.start = await start('Restore the copy');
    out.kept = kept(); out.aside = aside(); out.now = store.check().state`);
  assert.equal(out.state, 'damaged');
  assert.match(out.start.boxes[0], /database is damaged\. There is a copy from .*conversations are not in it/);
  assert.deepEqual(out.start.did, ['relaunch', 'exit 0']);
  assert.deepEqual([out.kept, out.aside, out.now], ['My name,{"marker":"newer"},1,1', 1, 'ok']);
});

test('a file that is no database, or an empty or missing one, comes back out of the copy', async () => {
  for (const spoil of ["fs.writeFileSync(FILE, 'no database '.repeat(900))", 'fs.truncateSync(FILE)', 'fs.rmSync(FILE)']) {
    const out = await run(`const db = seed(); await db.copyDb(); db.closeDb(); ${spoil}; await start('Restore the copy'); out.kept = kept(); out.now = store.check().state`);
    assert.deepEqual(out, { kept: ALL, now: 'ok' }, spoil);
  }
});

test('nothing changes before the answer: Quit leaves the files as they are', async () => {
  const out = await run(`const db = seed(); await db.copyDb(); db.closeDb(); damage('session_meta');
    const before = fs.readFileSync(FILE); out.did = (await start('Quit')).did; out.same = before.equals(fs.readFileSync(FILE)); out.aside = aside()`);
  assert.deepEqual(out, { did: ['exit 0'], same: true, aside: 0 });
});

test('Start empty is asked once, and keeps the old file and the copies', async () => {
  const out = await run(`const db = seed(); await db.copyDb(); db.closeDb(); damage('settings');
    out.did = (await start('Start empty')).did; out.again = (await start()).took; out.aside = aside(); out.copies = store.listCopies().length`);
  assert.deepEqual(out, { did: ['relaunch', 'exit 0'], again: false, aside: 1, copies: 1 });
});

test('without a copy, what can still be read is kept', async () => {
  const out = await run(`seed().closeDb(); damage('session_meta'); out.start = await start('Keep what can be read'); out.kept = kept()`);
  assert.match(out.start.boxes[0], /There is no copy of it/);
  assert.equal(out.kept, ',{"marker":"My name"},1,1', 'the damaged table is empty, the others are whole');
});

test('a damaged index is made again without a question, once a run has met it', async () => {
  const out = await run(`seed().closeDb(); damage('session_cache'); store.markSuspect();
    out.start = await start('Quit'); out.kept = kept(); out.aside = aside(); out.again = (await start()).took`);
  assert.deepEqual(out, { start: { boxes: [], did: ['relaunch', 'exit 0'], took: true }, kept: ALL, aside: 1, again: false });
});

test('a database in use is waited for, and the start goes on by itself', async () => {
  const out = await run(`seed().closeDb();
    const other = new Database(FILE); other.exec('BEGIN IMMEDIATE');
    out.start = await start('', { during: () => setTimeout(() => { other.exec('COMMIT'); other.close(); }, 100) }); out.kept = kept()`);
  assert.equal(out.start.boxes.length, 1);
  assert.match(out.start.boxes[0], /^Another program is using Switchboard's database\./);
  assert.deepEqual([out.start.did, out.kept], [['relaunch', 'exit 0'], ALL]);
});

// As root every file can be written.
test('a read-only file is waited for as well', { skip: process.getuid?.() === 0 && 'root may write anything' }, async () => {
  const out = await run(`seed().closeDb(); fs.chmodSync(FILE, 0o444);
    out.start = await start('', { during: () => setTimeout(() => fs.chmodSync(FILE, 0o644), 60) }); out.kept = kept()`);
  assert.match(out.start.boxes[0], /^Switchboard cannot read and write its database\./);
  assert.deepEqual([out.start.boxes.length, out.start.did, out.kept], [1, ['relaunch', 'exit 0'], ALL]);
});

test('what an error means for the user', async () => {
  const codes = ['SQLITE_FULL', 'SQLITE_IOERR_SHMSIZE', 'ENOSPC', 'SQLITE_BUSY_SNAPSHOT', 'SQLITE_CORRUPT_VTAB', 'SQLITE_NOTADB', 'SQLITE_READONLY_DIRECTORY', 'SQLITE_IOERR_READ', 'EACCES', 'SQLITE_CONSTRAINT', undefined];
  const out = await run(`out.found = ${JSON.stringify(codes)}.map((code) => store.meaningOf({ code }))`);
  assert.deepEqual(out.found, ['full', 'full', 'full', 'busy', 'damaged', 'damaged', 'closed', 'closed', 'closed', null, null]);
});

test('a second start does not ask: the app that runs has the database', async () => {
  const out = await run(`seed().closeDb(); damage('settings'); out.start = await start('Start empty', { lock: false }); out.aside = aside()`);
  assert.deepEqual(out, { start: { boxes: [], did: ['exit 0'], took: true }, aside: 0 });
});

test('a table of a newer version is the user\'s as well', async () => {
  const out = await run(`const db = seed(); await db.copyDb(); db.closeDb();
    open((d) => d.exec("CREATE TABLE notes (id TEXT PRIMARY KEY, text TEXT); INSERT INTO notes VALUES ('1', 'later')"));
    damage('session_meta'); await start('Restore the copy'); out.note = open((d) => d.prepare('SELECT text FROM notes').pluck().get())`);
  assert.equal(out.note, 'later');
});

test('three copies are kept, without the index, and a copy that fails takes none away', async () => {
  const out = await run(`const db = seed();
    for (let i = 0; i < 5; i++) { db.setName('s1', 'name ' + i); await db.copyDb(); }
    const names = () => fs.readdirSync(path.join(DIR, 'backups')).sort();
    out.names = names(); const { file } = store.newestGoodCopy();
    out.tables = open((d) => d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE 'search%' OR name LIKE '%cache%')").pluck().all(), file);
    out.newest = open((d) => d.prepare('SELECT name FROM session_meta').pluck().get(), file);
    const { statfsSync } = fs; fs.statfsSync = () => ({ bavail: 1, bsize: 4096 });
    out.full = await db.copyDb().then(() => 'made', (err) => err.code); fs.statfsSync = statfsSync;
    out.after = names(); db.closeDb();
    fs.writeFileSync(file, 'broken'); out.good = path.basename(store.newestGoodCopy().file)`);
  assert.deepEqual(out, {
    names: ['switchboard-000003.db', 'switchboard-000004.db', 'switchboard-000005.db'], tables: [], newest: 'name 4', full: 'ENOSPC',
    after: ['switchboard-000003.db', 'switchboard-000004.db', 'switchboard-000005.db'], good: 'switchboard-000004.db',
  });
});

test('a copy is made once a day, never while the app is busy, and a wrong clock does not stop it', async () => {
  const out = await run(`
    const timers = []; let now = 1e12, writes = 0, busy = false; out.made = [];
    const turn = async () => { const fn = timers.shift(); await fn(); };
    const copy = async () => { out.made.push(now); fs.mkdirSync(path.join(DIR, 'backups'), { recursive: true });
      const f = path.join(DIR, 'backups', 'switchboard-' + String(out.made.length).padStart(6, '0') + '.db'); fs.writeFileSync(f, ''); fs.utimesSync(f, now / 1000, now / 1000); };
    const stop = store.startCopies({ copy, writeCount: () => writes, busy: () => busy, log: { info() {}, warn() {} }, now: () => now, setTimer: (fn) => { timers.push(fn); return {}; }, clearTimer() {} });
    busy = true; await turn(); out.whileBusy = out.made.length; busy = false;
    await turn(); writes++; await turn(); out.whileWriting = out.made.length;
    await turn(); await turn(); out.quiet = out.made.length;
    now += 23 * 3600e3; await turn(); out.sameDay = out.made.length;
    now += 2 * 3600e3; await turn(); await turn(); out.nextDay = out.made.length;
    now -= 365 * 86400e3; await turn(); await turn(); out.clockBack = out.made.length;
    stop(); await turn(); out.stopped = timers.length`);
  delete out.made;
  assert.deepEqual(out, { whileBusy: 0, whileWriting: 0, quiet: 1, sameDay: 1, nextDay: 2, clockBack: 3, stopped: 0 });
});
