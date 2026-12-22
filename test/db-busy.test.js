'use strict';
// db.js while another program has the database, or the disk or the file fails.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createThreadHost } = require('../test-support/thread-host');

// better-sqlite3 is compiled for Electron: see db-schema-reconcile.test.js.
const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
const host = createThreadHost({ execPath: require('electron'), cwd: path.join(__dirname, '..'), env });

/** Runs code with db.js loaded, and hold(ms): another connection has the right to write for that long. */
async function run(code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-db-busy-'));
  try {
    const r = await host.run({ code: `
      const { Worker } = require('worker_threads'); const { once } = require('events');
      const file = require('path').join(process.env.SWITCHBOARD_DATA_DIR, 'switchboard.db');
      const db = require('./db'); const out = {};
      async function hold(ms) {
        const other = new Worker(\`const D = require(\${JSON.stringify(require.resolve('better-sqlite3'))}); const { workerData: w, parentPort } = require('worker_threads');
          const d = new D(w.file); d.exec('BEGIN IMMEDIATE'); parentPort.postMessage(1);
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, w.ms); d.exec('COMMIT'); d.close();\`, { eval: true, workerData: { file, ms } });
        await once(other, 'message');
        return once(other, 'exit');
      }
      const attempt = (fn) => { const from = Date.now(); try { fn(); return ['ok', Date.now() - from]; } catch (err) { return [err.code, Date.now() - from]; } };
      (async () => { ${code}; console.log('OUT ' + JSON.stringify(out)); })().catch((err) => { console.error(err); process.exitCode = 1; });`,
    env: { ...env, SWITCHBOARD_DATA_DIR: dir } });
    const line = r.stdout.split('\n').find((l) => l.startsWith('OUT '));
    assert.ok(line, r.stderr + r.stdout);
    return JSON.parse(line.slice(4));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('a setting waits for a database that is in use for a moment', async () => {
  const out = await run(`db.setSetting('global', { a: 1 });
    const free = hold(300); await new Promise((r) => setTimeout(r, 0)); const held = await Promise.race([free, new Promise((r) => setTimeout(r, 100, 'held'))]);
    out.held = held; out.did = attempt(() => db.mergeSetting('global', { b: 2 }))[0]; await free; out.value = db.getSetting('global')`);
  assert.deepEqual(out, { held: 'held', did: 'ok', value: { a: 1, b: 2 } });
});
