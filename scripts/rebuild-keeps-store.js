'use strict';
// rebuild-keeps-store.js: Rebuild at many moments while token-usage.db is being made smaller, with the
// real process, the real file system and nothing of the app but token-usage.js. One line for each moment
// says whether the old store is still there with every row. Dev only; made for Windows, where a file that
// a process has open cannot be renamed. About a minute.
//
//   ELECTRON_RUN_AS_NODE=1 <electron> scripts/rebuild-keeps-store.js [--messages <n>] [--moments <ms,ms,...>]
//   PowerShell: $env:ELECTRON_RUN_AS_NODE=1; node_modules\electron\dist\electron.exe scripts\rebuild-keeps-store.js
//
// It makes a store of its own in the folder for temporary files, and deletes it at the end. It ends with
// 1 when a row was lost anywhere.

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const option = (name, or) => { const at = process.argv.indexOf(name); return at < 0 ? or : process.argv[at + 1]; };
const messages = Number(option('--messages', 200000));
const moments = option('--moments', '0,20,50,100,200,400,700,1000,1500,2500').split(',').map(Number);
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-rebuild-'));
const made = path.join(root, 'made');

function rowsOf(file) {
  const db = new (require('better-sqlite3'))(file, { readonly: true, fileMustExist: true });
  try { return db.prepare('SELECT COUNT(*) FROM responses').pluck().get(); } finally { db.close(); }
}

/** One store, one tidying, one Rebuild ms after it began. Returns whether every row is somewhere. */
async function at(ms, rows) {
  const dir = path.join(root, `at-${ms}`);
  fs.mkdirSync(dir);
  fs.copyFileSync(path.join(made, 'token-usage.db'), path.join(dir, 'token-usage.db'));
  const store = require('../token-usage');
  const { startTidy } = require('../token-usage-tidy');
  let began;
  const running = new Promise((resolve) => { began = resolve; });
  let over = false;
  const worker = () => Object.assign(new (require('events'))(), { postMessage() {}, terminate() {} });
  store.init({
    projectsDir: dir, dataDir: dir, workerPath: 'none', createWorker: worker,
    // The app starts it 10 s after the start; here at once. No other timer is of use.
    clock: { now: Date.now, setTimeout: (fn, after) => setTimeout(fn, after === 10000 && !began.done ? 0 : after), clearTimeout },
    startTidy: (options) => { began.done = true; began(); return startTidy({ ...options, ended: (...args) => { over = true; options.ended(...args); } }); },
  });
  await running;
  await wait(ms);
  const state = over ? 'after its end' : 'while it ran';
  const from = Date.now();
  const answer = await store.rescan();
  const took = Date.now() - from;
  store.close();
  const kept = fs.readdirSync(dir).find((name) => /before-rebuild-\d+$/.test(name));
  const held = path.join(dir, kept || 'token-usage.db');
  const there = rowsOf(held);
  const ok = there === rows && !!kept === (answer.ok === true);
  console.log(`${ok ? 'ok  ' : 'LOST'} Rebuild ${String(ms).padStart(5)} ms after the start, ${state}: ${there} of ${rows} answers in ${kept || 'token-usage.db, not rebuilt'}; ${answer.error || 'rebuilt'}; ${took} ms`);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  return ok;
}

(async () => {
  console.log(`a store with ${messages} answers is made ...`);
  execFileSync(process.execPath, [path.join(__dirname, 'data-size.js'), '--data-dir', made, '--make', '--older', '--messages', String(messages), '--sessions', '1'],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SWITCHBOARD_DATA_DIR: made }, stdio: ['ignore', 'ignore', 'inherit'] });
  const rows = rowsOf(path.join(made, 'token-usage.db'));
  let lost = 0;
  for (const ms of moments) if (!await at(ms, rows)) lost++;
  console.log(lost ? `${lost} of ${moments.length} lost rows` : `all ${moments.length} kept every row`);
  process.exitCode = lost ? 1 : 0;
})().catch((err) => { console.error(err); process.exitCode = 1; }).finally(() => {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
