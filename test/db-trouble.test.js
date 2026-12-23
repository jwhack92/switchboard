'use strict';
// db-trouble.js and what db.js does with it: a database that is in use, on a
// full disk or not writable, at the start and while the app runs. The damaged
// one is in db-backup.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createThreadHost } = require('../test-support/thread-host');

const T = require('../db-trouble');

// better-sqlite3 is compiled for Electron: see db-schema-reconcile.test.js.
const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
const host = createThreadHost({ execPath: require('electron'), cwd: path.join(__dirname, '..'), env });

const HELPERS = `
  const fs = require('fs'), path = require('path');
  const { Worker } = require('worker_threads'); const { once } = require('events');
  const Database = require('better-sqlite3');
  const FILE = path.join(process.env.SWITCHBOARD_DATA_DIR, 'switchboard.db');
  const out = {};
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const attempt = (fn) => { const from = Date.now(); try { fn(); return ['ok', Date.now() - from]; } catch (err) { return [err.code, Date.now() - from]; } };
  /** Another program has the right to write until release(), and that long after count(). Answers once it has it: { free }, a promise, release and count. */
  async function hold(ms) {
    const until = new Int32Array(new SharedArrayBuffer(4));
    const other = new Worker(\`const D = require(\${JSON.stringify(require.resolve('better-sqlite3'))}); const { workerData: w, parentPort } = require('worker_threads');
      const d = new D(w.file); d.exec('BEGIN IMMEDIATE'); parentPort.postMessage(1);
      Atomics.wait(w.until, 0, 0); if (Atomics.load(w.until, 0) === 2) Atomics.wait(w.until, 0, 2, w.ms); d.exec('COMMIT'); d.close();\`, { eval: true, workerData: { file: FILE, ms, until } });
    await once(other, 'message');
    const say = (what) => { Atomics.store(until, 0, what); Atomics.notify(until, 0); };
    return { free: once(other, 'exit'), release() { say(1); }, count() { say(2); } };
  }
  /** A start whose db.js failed with this code. Ends when the app would. during(n) runs while box n is open; quit: the user presses Quit;
   *  closesIn: how long a box takes to go, null: it never says so. */
  function start(code, { lock = true, quit = false, during = () => {}, load = () => require('./db'), closesIn = 0 } = {}) {
    return new Promise((resolve) => {
      const seen = { boxes: [], did: [] };
      const app = { requestSingleInstanceLock: () => lock, whenReady: async () => {}, relaunch: () => seen.did.push('relaunch'),
        exit: (n) => { seen.did.push('exit ' + n); setTimeout(() => resolve(seen), 20); } };
      const dialog = {
        showErrorBox: (title, text) => seen.boxes.push(title + ' ' + text),
        showMessageBox: (box) => new Promise((done) => {
          seen.boxes.push(box.message + ' ' + (box.detail || ''));
          if (quit || !box.signal) { done({ response: 0 }); return; }
          box.signal.addEventListener('abort', () => { if (closesIn !== null) setTimeout(() => { seen.did.push('box gone'); done({ response: 0 }); }, closesIn); });
          during(seen.boxes.length);
        }),
      };
      const log = { info() {}, warn() {}, error() {} };
      const took = require('./db-trouble').waitForDatabase(Object.assign(new Error(code), { code }),
        { app, dialog, log, mainFaults: { noteMainLoaded() {}, noteExitPath() {} }, dbPath: FILE, load, lookEveryMs: 10, boxGoneMs: 1500 });
      if (!took) resolve(null);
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
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}

/** For a test that sits out the five seconds SQLite waits: it begins now, beside the others, and the test takes the answer. */
function ahead(code) {
  const answer = run(code);
  answer.catch(() => {}); // the test gets it
  return () => answer;
}
const usedByAnother = ahead(`let db = require('./db'); db.setName('s', 'before'); db.backupIfDue(); db.setName('s', 'after'); db.closeDb(); delete require.cache[require.resolve('./db')];
    fs.writeFileSync(FILE + '.repair-at-start', 'x');
    const other = new Database(FILE); other.pragma('journal_mode = DELETE'); other.exec('BEGIN EXCLUSIVE');
    out.first = attempt(() => require('./db'))[0]; other.exec('COMMIT'); other.close();
    db = require('./db'); out.name = db.getMeta('s').name; out.from = db.recovery.fromBackup; db.closeDb()`);
const staysInUse = ahead(`const db = require('./db'); const told = []; db.onFault((meaning, err) => told.push(meaning + ' ' + err.code));
    db.setSetting('a', 1); const { free, release } = await hold();
    const first = attempt(() => db.setName('s', 'x')); const second = attempt(() => db.setName('s', 'y')); const read = attempt(() => db.getSetting('a'));
    out.index = attempt(() => db.deleteCachedFolder('f'))[0];
    out.codes = [first[0], second[0], read[0]]; out.waits = [first[1] > 3000, second[1] < first[1] / 2]; out.told = told;
    release(); await free; out.after = attempt(() => db.setName('s', 'z'))[0];
    const again = await hold(700); again.count(); out.waitsAgain = attempt(() => db.setName('s', 'w'))[0]; await again.free; db.closeDb()`);

test('what an error means for the user', () => {
  const codes = ['SQLITE_BUSY_SNAPSHOT', 'SQLITE_FULL', 'SQLITE_IOERR_SHMSIZE', 'ENOSPC', 'SQLITE_READONLY_DIRECTORY', 'SQLITE_IOERR_READ', 'EACCES', 'SQLITE_CORRUPT', 'SQLITE_CONSTRAINT', undefined];
  assert.deepEqual(codes.map((code) => T.meaningOf({ code })), ['busy', 'full', 'full', 'full', 'closed', 'closed', 'closed', null, null, null]);
  assert.match(T.faultText('full', { code: 'SQLITE_FULL' }, '/data'), /^The disk is full\. .*make the change again\. \(SQLITE_FULL, \/data\)$/);
});

// --- The start ---

// A folder and a thread of its own each, and most of the time a disk or a clock is waited for: some at a time.
test.describe('a database in trouble', { concurrency: 4 }, () => {

test('a start on a database in use waits, and goes on by itself', async () => {
  const out = await run(`require('./db').setName('s', 'Mine'); require('./db').closeDb(); delete require.cache[require.resolve('./db')];
    const { count } = await hold(300); out.start = await start('SQLITE_BUSY', { during: count });
    const d = new Database(FILE); out.name = d.prepare('SELECT name FROM session_meta').pluck().get(); d.close();
    out.left = fs.readdirSync(path.dirname(FILE)).filter((n) => /tmp|damaged/.test(n))`);
  assert.equal(out.start.boxes.length, 1);
  assert.match(out.start.boxes[0], /^Another program is using Switchboard's database\. .*\(SQLITE_BUSY\)/s);
  assert.deepEqual([out.start.did, out.name, out.left], [['box gone', 'relaunch', 'exit 0'], 'Mine', []]);
});

test('a full disk is waited for until something fits on it again', async () => {
  const out = await run(`const { writeFileSync } = fs; let tries = 0;
    fs.writeFileSync = (file, ...rest) => { if (!/room-check/.test(file)) return writeFileSync(file, ...rest); if (++tries < 4) throw Object.assign(new Error('full'), { code: 'ENOSPC' }); return writeFileSync(file, ...rest); };
    out.start = await start('SQLITE_FULL'); out.tries = tries; out.left = fs.readdirSync(path.dirname(FILE)).filter((n) => /tmp/.test(n))`);
  assert.equal(out.start.boxes.length, 1);
  assert.match(out.start.boxes[0], /^The disk is full/);
  assert.deepEqual([out.start.did, out.tries, out.left], [['box gone', 'relaunch', 'exit 0'], 4, []]);
});

test('when something else is wrong by then, the box says that', async () => {
  const out = await run(`let tries = 0; const busy = () => { if (++tries === 1) throw Object.assign(new Error(), { code: 'SQLITE_READONLY' }); return { recovery: null, closeDb() {} }; };
    out.start = await start('SQLITE_BUSY', { load: busy })`);
  assert.deepEqual(out.start.boxes.map((b) => b.split('.')[0]), ["Another program is using Switchboard's database", 'Switchboard cannot read and write its database']);
  assert.deepEqual(out.start.did, ['box gone', 'box gone', 'relaunch', 'exit 0']);
});

test('a recovery made on the way is told, for the next start does not know of it', async () => {
  const out = await run(`const recovery = { reason: 'damaged', aside: '/x/old', fromFile: ['settings'], fromBackup: [], backupAt: null, lost: [] };
    out.start = await start('SQLITE_BUSY', { load: () => ({ recovery, closeDb() {} }) })`);
  assert.match(out.start.boxes[1], /^The database file was damaged, so a new one was made\./);
});

test('Quit ends the app, a second instance does not ask, and other errors stay with the caller', async () => {
  const out = await run(`const never = () => { throw Object.assign(new Error(), { code: 'SQLITE_BUSY' }); };
    out.quit = await start('SQLITE_BUSY', { quit: true, load: never }); out.second = await start('SQLITE_BUSY', { lock: false, load: never });
    out.others = [await start('SQLITE_CORRUPT'), await start('MODULE_NOT_FOUND')];
    out.odd = await start('SQLITE_BUSY', { load: () => { throw new Error('something new'); } })`);
  assert.deepEqual([out.quit.boxes.length, out.quit.did], [1, ['exit 0']]);
  assert.deepEqual(out.second, { boxes: [], did: ['exit 0'] });
  assert.deepEqual(out.others, [null, null]);
  assert.match(out.odd.boxes[1], /^Switchboard cannot open its database something new/);
  assert.deepEqual(out.odd.did, ['box gone', 'exit 1']);
});

// On Windows a thread of its own shows the box. A process that ends under it can crash.
test('the app does not end before its box is gone, but does not wait for ever', async () => {
  const out = await run(`const load = () => ({ recovery: null, closeDb() {} });
    [out.slow, out.never] = await Promise.all([start('SQLITE_BUSY', { load, closesIn: 300 }), start('SQLITE_BUSY', { load, closesIn: null })])`);
  assert.deepEqual(out.slow.did, ['box gone', 'relaunch', 'exit 0']);
  assert.deepEqual(out.never.did, ['relaunch', 'exit 0']);
});

test('a file that should be repaired but is in use is not taken for unreadable', async () => {
  const out = await usedByAnother();
  assert.deepEqual(out, { first: 'SQLITE_BUSY', name: 'after', from: [] });
});

// --- While the app runs ---

test('a setting waits for a database that is in use for a moment', async () => {
  const out = await run(`const db = require('./db'); db.setSetting('global', { a: 1 });
    const { free, count } = await hold(500); count(); [out.did, out.ms] = attempt(() => db.mergeSetting('global', { b: 2 })); await free; out.value = db.getSetting('global')`);
  assert.ok(out.ms > 50, 'it was in use');
  assert.deepEqual([out.did, out.value], ['ok', { a: 1, b: 2 }]);
});

test('a database that stays in use is said, and only the first write waits long for it', async () => {
  const out = await staysInUse();
  assert.deepEqual(out, { index: 'SQLITE_BUSY', codes: ['SQLITE_BUSY', 'SQLITE_BUSY', 'ok'], waits: [true, true],
    told: ['busy SQLITE_BUSY', 'busy SQLITE_BUSY'], after: 'ok', waitsAgain: 'ok' }, 'the index fills up again by itself: nobody is told');
});

test('a full disk is said as such', async () => {
  const out = await run(`const db = require('./db'); const told = []; db.onFault((meaning) => told.push(meaning)); db.closeDb(); delete require.cache[require.resolve('./db')];
    const { prepare } = Database.prototype; const pages = () => { const d = new Database(FILE); const n = d.pragma('page_count', { simple: true }); d.close(); return n; };
    const most = pages(); const { exec } = Database.prototype;
    Database.prototype.exec = function (sql) { this.pragma('max_page_count = ' + most); return exec.call(this, sql); };
    const small = require('./db'); small.onFault((meaning) => told.push(meaning));
    out.code = attempt(() => small.setSetting('big', 'x'.repeat(1e6)))[0]; out.told = told; small.closeDb()`);
  assert.deepEqual(out, { code: 'SQLITE_FULL', told: ['full'] });
});

});
