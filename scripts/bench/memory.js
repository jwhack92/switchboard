#!/usr/bin/env node
'use strict';

// How much memory the REAL app uses with many sessions open, and for what.
//
//   node scripts/bench/memory.js [--sessions 20] [--print-mb 5] [--transcripts 1200]
//        [--app <dir>] [--json <file>] [--snapshots <dir>] [-- <switches for Electron>]
//
// On Linux without a screen: xvfb-run -a -s "-screen 0 1920x1200x24" node scripts/bench/memory.js
// Run "npm run bundle:codemirror" first. Invented data and a stand-in for claude
// (memory-printer.js) in temporary folders, as in the bench (run.js).
//
// Three windows. It measures with no session, with all of them just opened, and
// after each has printed its share. Each time the garbage is collected first, so
// what is counted is in use. Then every session is shown twice, and the time from
// the click to the drawn terminal is noted.
//
//   own      what goes when the process goes (Linux: private pages; else the private bytes)
//   heap     objects of JavaScript, after the clean-up
//   buffers  typed arrays, which is where a terminal has its lines
//
// Without a graphics card a page draws with its processor and has no WebGL. For a
// picture of the GPU process: -- --ignore-gpu-blocklist --use-angle=swiftshader --enable-unsafe-swiftshader

const fs = require('fs');
const path = require('path');
const { App, waitFor, sleep } = require('../smoke/app');
const { smokeEnv } = require('../smoke/folders');
const { makeRunFolder, cleanUp } = require('../smoke/run-folder');
const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
const { collectGarbage } = require('../smoke/measure');
const { writeData } = require('./data');
const { DEFAULTS } = require('./options');
const { summarize } = require('./numbers');

const MB = 1048576;
const WINDOWS = 3;
const TOTAL_MS = 400000;
const q = JSON.stringify;
const mb = (bytes) => Math.round(bytes / MB * 10) / 10;

function parse(argv) {
  const end = argv.indexOf('--');
  const own = end < 0 ? argv : argv.slice(0, end);
  const options = { sessions: 20, 'print-mb': 5, transcripts: 1200, app: path.join(__dirname, '..', '..'), json: null, snapshots: null, switches: end < 0 ? [] : argv.slice(end + 1) };
  for (let i = 0; i < own.length; i += 2) {
    const name = own[i].replace(/^--/, '');
    if (!(name in options) || name === 'switches' || own[i + 1] === undefined) throw new Error(`unknown or without a value: ${own[i]}`);
    options[name] = typeof options[name] === 'number' ? Number(own[i + 1]) : path.resolve(own[i + 1]);
    if (Number.isNaN(options[name])) throw new Error(`${own[i]} needs a number`);
  }
  return options;
}

const ASK_MAIN = `(() => {
  const { createRequire } = process.getBuiltinModule('module');
  const { app } = createRequire(process.execPath)('electron');
  const { heapUsed, external, arrayBuffers } = process.memoryUsage();
  return { heapUsed, external, arrayBuffers, processes: app.getAppMetrics().map((p) => ({
    pid: p.pid, type: p.type, name: p.serviceName || p.name || '', kb: p.memory.privateBytes || p.memory.workingSetSize })) };
})()`;

/** Private pages: shared libraries would otherwise count in each process. */
function ownBytes({ pid, kb }) {
  try {
    const text = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
    return 1024 * [...text.matchAll(/^Private_(?:Clean|Dirty):\s+(\d+)/gm)].reduce((sum, m) => sum + Number(m[1]), 0);
  } catch { return kb * 1024; }
}

async function measure(app, main) {
  for (const target of [...app.pages, main]) await collectGarbage(target);
  await sleep(1500); // freed pages go back to the system a moment later
  const about = await main.eval(ASK_MAIN);
  const groups = { main: 0, pages: 0, gpu: 0, helpers: 0 };
  for (const p of about.processes) {
    const group = { Browser: 'main', Tab: 'pages', GPU: 'gpu' }[p.type] || 'helpers';
    groups[group] += ownBytes(p);
  }
  const row = {
    'all, own': mb(Object.values(groups).reduce((a, b) => a + b, 0)),
    'main, own': mb(groups.main), 'main, heap': mb(about.heapUsed), 'main, buffers': mb(about.arrayBuffers),
    'pages, own': mb(groups.pages),
  };
  const usage = [];
  for (const page of app.pages) usage.push(await page.send('Runtime.getHeapUsage'));
  const sum = (name) => mb(usage.reduce((total, u) => total + (u[name] || 0), 0));
  Object.assign(row, { 'pages, heap': sum('usedSize'), 'pages, buffers': sum('backingStorageSize'), 'pages, DOM': sum('embedderHeapUsedSize') });
  Object.assign(row, { 'GPU, own': mb(groups.gpu), 'helpers, own': mb(groups.helpers) });
  return row;
}

const switchTo = (page, id) => page.eval(`(async () => {
  const frame = () => new Promise(requestAnimationFrame);
  const id = ${q(id)};
  const row = document.querySelector('.session-item[data-session-id="' + id + '"] .session-summary');
  if (!row) throw new Error('no row');
  const from = performance.now();
  row.click();
  while (activeSessionId !== id || !openSessions.get(id)?.element.getClientRects().length) {
    if (performance.now() - from > 20000) throw new Error('the session did not come on screen');
    await frame();
  }
  await frame();
  return performance.now() - from;
})()`, 25000);

const textOf = (id) => `(() => {
  const buffer = window._openSessions.get(${q(id)}).terminal.buffer.active;
  let text = '';
  for (let y = Math.max(0, buffer.length - 90); y < buffer.length; y++) text += buffer.getLine(y).translateToString(true) + '\\n';
  return text;
})()`;

async function heapSnapshot(target, file) {
  await collectGarbage(target);
  const out = fs.createWriteStream(file);
  target.onEvent = (method, params) => { if (method === 'HeapProfiler.addHeapSnapshotChunk') out.write(params.chunk); };
  await target.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false }, 300000);
  target.onEvent = null;
  await new Promise((resolve) => out.end(resolve));
}

async function runAll(run, options) {
  const result = { options, rows: {} };
  const note = async (name) => { result.rows[name] = await measure(run.app, main); console.log(`${Math.round((Date.now() - run.from) / 1000)} s  ${name}`); };
  const app = run.app = new App({
    env: run.env, userData: run.userData, logFile: path.join(run.root, 'app.log'), appDir: options.app, inspect: true, switches: options.switches,
  });
  const main = await app.main();
  const [first] = await app.windows(1);
  // The older sessions have rows only once their fold is open; an app from before that has none.
  const ready = `(() => {
    if (window._getMyWindowId() == null) return false;
    document.querySelector('.older-fold-head.collapsed')?.click();
    document.querySelectorAll('#older-fold .sessions-more-toggle:not(.expanded)').forEach((el) => el.click());
    return !!document.querySelector('.session-item[data-session-id="${run.sessions[0].id}"]');
  })()`;
  await first.waitFor('the list', ready, 45000);
  for (let n = 2; n <= WINDOWS; n++) {
    await first.eval('window.api.newWindow()');
    await app.windows(n);
    await app.pages.at(-1).waitFor('the list', ready, 45000);
  }
  await sleep(12000); // the scan for the Tokens view starts 10 s after the start
  await note('no session');

  const shares = app.pages.map((page, i) => ({ page, ids: run.sessions.filter((_, n) => n % WINDOWS === i).map((s) => s.id) }));
  const everyone = (body) => Promise.all(shares.map(async ({ page, ids }) => { for (const id of ids) await body(page, id); }));
  if (options.sessions) {
    await everyone(async (page, id) => {
      await switchTo(page, id);
      await page.waitFor('its first text', `${textOf(id)}.includes('stand-in ready')`, 20000);
    });
    await note(`${options.sessions} opened`);
    if (options.snapshots) await heapSnapshot(shares[0].page, path.join(options.snapshots, 'page-opened.heapsnapshot'));
    await everyone(async (page, id) => {
      await page.eval(`window.api.sendInput(${q(id)}, 'print ${options['print-mb']}\\r')`);
      await page.waitFor('the end of its output', `${textOf(id)}.includes('printed ${options['print-mb']}')`, 60000);
    });
    await sleep(3000);
    await note(`${options.sessions} printed ${options['print-mb']} MB each`);
    const times = [];
    for (let i = 0; i < 2; i++) for (const { page, ids } of shares) for (const id of ids) times.push(await switchTo(page, id));
    result.switchMs = summarize(times);
    await sleep(3000);
    await note('after a look at each');
    result.lines = await shares[0].page.eval('[...openSessions.values()].map((e) => [e.terminal.cols, e.terminal.rows, e.terminal.buffer.active.length, e.terminal.buffer.normal.length])');
  }
  if (options.snapshots) {
    await heapSnapshot(shares[0].page, path.join(options.snapshots, 'page.heapsnapshot'));
    await heapSnapshot(main, path.join(options.snapshots, 'main.heapsnapshot'));
  }
  const errors = app.takeErrors();
  if (errors.length) console.log(`NOTE a page reported: ${errors[0]}`);
  main.ws.terminate();
  return result;
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.snapshots) fs.mkdirSync(options.snapshots, { recursive: true });
  const run = makeRunFolder('switchboard-memory-', (at) => ({
    home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'bench-bin'), runDir: at('programs'), work: at('work'),
  }));
  run.from = Date.now();
  let timer;
  try {
    run.word = Math.random().toString(36).slice(2, 10);
    run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
    writeStandin({ ...run, program: path.join(__dirname, 'memory-printer.js') });
    proveStandin(run);
    const data = writeData({ ...DEFAULTS, transcripts: options.transcripts, sessions: Math.max(1, options.sessions), big: 1, bigMb: 20 }, run, Date.now());
    run.sessions = data.transcripts.filter((t) => t.role === 'session');
    const cutOff = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`not finished after ${TOTAL_MS / 1000} s`)), TOTAL_MS); });
    const result = await Promise.race([runAll(run, options), cutOff]);
    const names = Object.keys(result.rows);
    console.log(`\n${'MB'.padEnd(15)}${names.map((n) => n.padStart(24)).join('')}`);
    for (const key of Object.keys(result.rows[names[0]])) console.log(`${key.padEnd(15)}${names.map((n) => String(result.rows[n][key]).padStart(24)).join('')}`);
    if (result.switchMs) console.log(`switch to a session: median ${result.switchMs.median.toFixed(1)} ms, longest ${result.switchMs.max.toFixed(1)} ms`);
    if (result.lines) console.log(`terminals (columns x rows, lines): ${result.lines.slice(0, 3).map(([c, r, l, n]) => `${c} x ${r}, ${l}/${n}`).join('; ')}`);
    if (options.json) fs.writeFileSync(options.json, JSON.stringify(result, null, 2) + '\n');
  } finally {
    clearTimeout(timer);
    await cleanUp(run);
  }
}

main().then(() => process.exit(0), (err) => { console.log(`FAIL ${err.message}`); process.exit(2); });
