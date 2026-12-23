const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createThreadHost } = require('../test-support/thread-host');

const APP_DIR = path.join(__dirname, '..');
// better-sqlite3 is compiled for Electron's ABI, so plain `node` cannot load
// it (or db.js). Run every DB-touching snippet under Electron-as-Node instead.
// Under plain node, require('electron') returns the path to the binary.
const electronBin = require('electron');
const electronEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
const host = createThreadHost({ execPath: electronBin, cwd: APP_DIR, env: electronEnv });

// One Electron process for the file, a new thread for every snippet: each
// loads db.js afresh, and its database is closed when it ends.
function runInElectronNode(code, dataDir) {
  return host.run({ code, env: { ...electronEnv, SWITCHBOARD_DATA_DIR: dataDir } });
}

// db.js opens its database at require() time, so each scenario loads it in a
// fresh thread pointed at an isolated data dir.
function loadDbModule(dataDir) {
  return runInElectronNode(`require(${JSON.stringify(path.join(APP_DIR, 'db.js'))})`, dataDir);
}

async function inspectDb(dataDir) {
  const r = await runInElectronNode(`
    const Database = require('better-sqlite3');
    const db = new Database(require('path').join(process.env.SWITCHBOARD_DATA_DIR, 'switchboard.db'), { readonly: true });
    console.log(JSON.stringify({
      cols: db.prepare('PRAGMA table_info(session_cache)').all().map(c => c.name),
      cacheCount: db.prepare('SELECT COUNT(*) AS n FROM session_cache').get().n,
      metaCount: db.prepare('SELECT COUNT(*) AS n FROM cache_meta').get().n,
      version: db.prepare("SELECT value FROM settings WHERE key = 'db_version'").get()?.value,
    }));
  `, dataDir);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

test('fresh database gets fileMtime column', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-db-fresh-'));
  try {
    const r = await loadDbModule(dir);
    assert.equal(r.status, 0, r.stderr);
    assert.ok((await inspectDb(dir)).cols.includes('fileMtime'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

// Regression: a DB migrated to db_version 5 by a parallel branch (different
// v4/v5 migrations, extra columns, no fileMtime) skips this branch's
// version-numbered migrations entirely. Startup must still add fileMtime and
// clear the stale cache instead of crashing at prepare().
test('foreign higher-version database is reconciled, not crashed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-db-foreign-'));
  try {
    const seed = await runInElectronNode(`
      const Database = require('better-sqlite3');
      const db = new Database(require('path').join(process.env.SWITCHBOARD_DATA_DIR, 'switchboard.db'));
      db.exec(\`CREATE TABLE session_cache (
        sessionId TEXT PRIMARY KEY, folder TEXT NOT NULL, projectPath TEXT,
        summary TEXT, firstPrompt TEXT, created TEXT, modified TEXT,
        messageCount INTEGER DEFAULT 0, slug TEXT, aiTitle TEXT,
        parentSessionId TEXT, agentId TEXT, subagentType TEXT,
        description TEXT, runtime TEXT DEFAULT 'claude', sessionFile TEXT
      )\`);
      db.exec('CREATE TABLE cache_meta (folder TEXT PRIMARY KEY, projectPath TEXT, indexMtimeMs REAL)');
      db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
      db.prepare("INSERT INTO settings (key, value) VALUES ('db_version', '5')").run();
      db.prepare("INSERT INTO session_cache (sessionId, folder, modified) VALUES ('s1', 'f1', '2026-01-01T00:00:00Z')").run();
      db.prepare("INSERT INTO cache_meta (folder, indexMtimeMs) VALUES ('f1', 123)").run();
    `, dir);
    assert.equal(seed.status, 0, seed.stderr);

    const r = await loadDbModule(dir);
    assert.equal(r.status, 0, r.stderr);

    const state = await inspectDb(dir);
    assert.ok(state.cols.includes('fileMtime'), 'fileMtime column added');
    assert.equal(state.cacheCount, 0, 'stale cache cleared for re-index');
    assert.equal(state.metaCount, 0, 'folder index gate cleared for re-index');
    assert.equal(state.version, '5', 'foreign db_version not downgraded');
    for (const col of ['parentSessionId', 'agentId', 'runtime', 'sessionFile']) {
      assert.ok(state.cols.includes(col), `foreign column ${col} preserved`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

// Rows from before cwd was kept may name another project of the same folder. A
// session that is not written to again would keep its row for good.
// The same goes for whether it was a scripted run, and for its pull requests.
test('a cache without cwd, scripted or pulls is to be read again once, and its rows stay on screen until then', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-db-cwd-'));
  try {
    const seed = await runInElectronNode(`
      const Database = require('better-sqlite3');
      const db = new Database(require('path').join(process.env.SWITCHBOARD_DATA_DIR, 'switchboard.db'));
      db.exec(\`CREATE TABLE session_cache (
        sessionId TEXT PRIMARY KEY, folder TEXT NOT NULL, projectPath TEXT, summary TEXT, firstPrompt TEXT,
        created TEXT, modified TEXT, messageCount INTEGER DEFAULT 0, slug TEXT, aiTitle TEXT, fileMtime TEXT,
        customTitle TEXT, textContent TEXT, headHash TEXT, indexedBytes INTEGER DEFAULT 0, firstTimestamp TEXT, lastTimestamp TEXT
      )\`);
      db.exec('CREATE TABLE cache_meta (folder TEXT PRIMARY KEY, projectPath TEXT, indexMtimeMs REAL)');
      db.exec('CREATE TABLE session_meta (sessionId TEXT PRIMARY KEY, name TEXT, starred INTEGER DEFAULT 0, archived INTEGER DEFAULT 0)');
      db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
      db.prepare("INSERT INTO settings (key, value) VALUES ('db_version', '4')").run();
      db.prepare("INSERT INTO session_cache (sessionId, folder, projectPath) VALUES ('s1', '-w-x-y', '/w/x y')").run();
      db.prepare("INSERT INTO cache_meta (folder, projectPath, indexMtimeMs) VALUES ('-w-x-y', '/w/x y', 123)").run();
      db.prepare("INSERT INTO session_meta (sessionId, name) VALUES ('s1', 'Mine')").run();
    `, dir);
    assert.equal(seed.status, 0, seed.stderr);

    // The second start finds the column and leaves what was read since alone.
    const start = async (then) => {
      const r = await runInElectronNode(`
        const db = require('./db.js');
        ${then}
        console.log(JSON.stringify({ rows: db.getAllCached().length, listed: [db.getAllCached()[0]?.scripted, db.getAllCached()[0]?.pulls], name: db.getMeta('s1').name, meta: [...db.getAllFolderMeta().values()], row: db.getCachedSession('s1'), wanted: db.getSetting('sessionScanWanted') }));
      `, dir);
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout.trim().split('\n').pop());
    };
    const first = await start('');
    assert.equal(first.rows, 1);
    assert.equal(first.row.projectPath, '/w/x y');
    assert.equal(first.wanted, true);
    assert.equal(first.name, 'Mine');
    assert.deepEqual(first.meta, [{ folder: '-w-x-y', projectPath: '/w/x y', indexMtimeMs: 123, emptyPaths: [] }]);

    await start(`db.upsertCachedSessions([{ sessionId: 's1', folder: '-w-x-y', projectPath: '/w/x-y', cwd: '/w/x-y', scripted: 1, pulls: '[]' }]);
      db.setFolderMeta('-w-x-y', '/w/x y', 456, ['/w/x.y']); db.setSetting('sessionScanWanted', false);`);
    const again = await start('');
    assert.equal(again.rows, 1);
    assert.equal(again.wanted, false);
    assert.equal(again.row.cwd, '/w/x-y');
    assert.deepEqual([again.row.scripted, again.listed], [1, [1, '[]']]);
    assert.deepEqual(again.meta, [{ folder: '-w-x-y', projectPath: '/w/x y', indexMtimeMs: 456, emptyPaths: ['/w/x.y'] }]);

    // A row of a version for which a title was a use of the session: read again, and only once.
    const store = (headHash) => `db.upsertCachedSessions([{ sessionId: 's1', folder: '-w-x-y', projectPath: '/w/x-y', headHash: '${headHash}' }]); db.setSetting('sessionScanWanted', false);`;
    await start(store('v5:aa'));
    assert.equal((await start('')).wanted, false);
    await start(store('v4:aa'));
    const older = await start('');
    assert.deepEqual([older.wanted, older.row.headHash], [true, 'older v4:aa']);
    await start("db.setSetting('sessionScanWanted', false);");
    assert.equal((await start('')).wanted, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
