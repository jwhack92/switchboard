'use strict';
// db.js: the rows of a deleted folder go together or not at all. better-sqlite3 is built for
// Electron, so this runs there (test-support/thread-host.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createThreadHost } = require('../test-support/thread-host');

const APP_DIR = path.join(__dirname, '..');
const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
const host = createThreadHost({ execPath: require('electron'), cwd: APP_DIR, env });

test('a folder whose search rows cannot be deleted keeps its other rows, so that it is forgotten later', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-forget-'));
  try {
    const r = await host.run({ env: { ...env, SWITCHBOARD_DATA_DIR: dir }, code: `
      const Database = require('better-sqlite3');
      const db = require(${JSON.stringify(path.join(APP_DIR, 'db.js'))});
      const raw = (sql) => { const c = new Database(${JSON.stringify(path.join(dir, 'switchboard.db'))}); c.exec(sql); c.close(); };
      const left = () => [db.getAllCached().length, db.getAllFolderMeta().size, db.getSearchTitles('session').length];
      db.upsertCachedSessions([{ sessionId: 's1', folder: 'f', projectPath: '/w', summary: 'hello' }]);
      db.setFolderMeta('f', '/w', 1);
      db.upsertSearchEntries([{ id: 's1', type: 'session', folder: 'f', title: 'hello', body: 'hello' }]);
      raw("CREATE TRIGGER stop BEFORE DELETE ON search_map BEGIN SELECT RAISE(ABORT, 'stopped here'); END");
      let error = null;
      try { db.deleteCachedFolder('f'); } catch (err) { error = err.message; }
      const after = left();
      raw('DROP TRIGGER stop');
      db.deleteCachedFolder('f');
      process.stdout.write('OUT' + JSON.stringify({ error, after, end: left() }) + '\\n');
      db.closeDb();` });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(/^OUT(.*)$/m.exec(r.stdout)[1]), { error: 'stopped here', after: [1, 1, 1], end: [0, 0, 0] });
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});
