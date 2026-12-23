#!/usr/bin/env node
'use strict';

// Twenty sessions that all work (many-printer.js) in three windows, 14 of them on screen: what the REAL app uses
// meanwhile, and how long the user waits. Linux only: it reads /proc.
//
//   xvfb-run -a -s "-screen 0 1920x1200x24" node scripts/bench/many.js [options]
//
//   --app <dir>       another checkout, with its own npm ci and `npm run bundle:codemirror`
//   --seconds 60      how long they work. --runs 1: so many times, each with a new start and the same data
//   --cores 0         gives the app, the sessions and their git only so many processors (taskset)
//   --hands 1         0: nobody touches anything, for what the app uses by itself
//   --working 20      so many of them work, the others wait at their prompt. 0: all wait
//   --spread 7,7,6    sessions of each window. 15,2,3 has 6 on screen
//   --projects 25     and --transcripts 1200: the old ones
//   --slow 1          3: the main thread of each process of the app has a third of a processor (slow-threads.js)
//   --profile <dir>   processor profiles of main, its threads and the pages
//   --cycles 0        instead: twenty sessions opened and stopped so many times, and what grows
//   --switches "..."  for Electron, as in run.js. --json <file>: all numbers
//
// The first window has seven sessions, one on screen; the others show theirs in the grid. The hands are in the
// first one: keys, the next session, a row of the list, the wheel, the quick switcher, a search, in turn.
// Not a test: it has no limits.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { sleep, waitFor } = require('../smoke/app');
const { smokeEnv } = require('../smoke/folders');
const { makeRunFolder, cleanUp, heldBy } = require('../smoke/run-folder');
const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
const { collectGarbage, entriesOf } = require('../smoke/measure');
const { grownLists } = require('../smoke/growth');
const { BenchApp } = require('./bench-app');
const { writeData, RARE_WORD } = require('./data');
const { summarize } = require('./numbers');
const { DEFAULTS } = require('./options');
const { createProfiler } = require('./profiler');
const { pageProbeText } = require('./page-probe');
const { holdBack } = require('./slow-threads');

const SESSIONS = 20, WARM_MS = 8000, MB = 1048576;
const q = JSON.stringify;
let spread = [7, 7, 6];
const windowOf = (i) => (i < spread[0] ? 0 : i < spread[0] + spread[1] ? 1 : 2);
/** Which ones work: as many as there may be in the small windows, but one, and the rest in the first. */
function working(count) {
  const order = Array.from({ length: SESSIONS }, (_, i) => i).sort((a, b) => windowOf(b) - windowOf(a) || a - b);
  if (count < SESSIONS) order.push(order.shift()); // one that is on screen waits
  return new Set(order.slice(0, count));
}

function parse(argv) {
  const options = { app: path.join(__dirname, '..', '..'), seconds: 60, runs: 1, cores: 0, hands: 1, profile: null, cycles: 0, switches: null, json: null, transcripts: 1200, projects: 25, working: SESSIONS, slow: 1, spread: '7,7,6' };
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (!(name in options) || argv[i + 1] === undefined) throw new Error(`unknown or without a value: ${argv[i]}`);
    options[name] = typeof options[name] === 'number' ? Number(argv[i + 1]) : ['switches', 'spread'].includes(name) ? argv[i + 1] : path.resolve(argv[i + 1]);
    if (Number.isNaN(options[name])) throw new Error(`${argv[i]} needs a number`);
  }
  spreadOver(options.spread);
  return options;
}
function spreadOver(text) {
  spread = text.split(',').map(Number);
  if (spread.length !== 3 || !spread.every((n) => n > 0) || spread[0] + spread[1] + spread[2] !== SESSIONS) throw new Error(`--spread needs three numbers that make ${SESSIONS}`);
}

/** Seconds of processor time and bytes written so far. Programs that have ended below a process count with it. */
function usedBy(pid) {
  try {
    const f = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ').map(Number);
    const io = fs.readFileSync(`/proc/${pid}/io`, 'utf8');
    return { own: (f[11] + f[12]) / 100, children: (f[13] + f[14]) / 100, wrote: Number(/^write_bytes: (\d+)/m.exec(io)[1]) / MB, writes: Number(/^syscw: (\d+)/m.exec(io)[1]), read: Number(/^rchar: (\d+)/m.exec(io)[1]) / MB };
  } catch { return { own: 0, children: 0, wrote: 0, writes: 0, read: 0 }; }
}
/** The same for each thread of a process: Node.js numbers its workers in their names. */
function usedByThreads(pid) {
  const out = {};
  for (const tid of fs.readdirSync(`/proc/${pid}/task`)) {
    try {
      const f = fs.readFileSync(`/proc/${pid}/task/${tid}/stat`, 'utf8');
      const n = f.split(') ')[1].split(' ').map(Number);
      const wrote = Number(/^write_bytes: (\d+)/m.exec(fs.readFileSync(`/proc/${pid}/task/${tid}/io`, 'utf8'))[1]) / MB;
      out[tid] = { name: /\((.*)\)/.exec(f)[1], own: (n[11] + n[12]) / 100, wrote };
    } catch { /* it has just ended */ }
  }
  return out;
}
const ownMb = (pid) => { try { return [...fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8').matchAll(/^Private_(?:Clean|Dirty):\s+(\d+)/gm)].reduce((sum, m) => sum + Number(m[1]), 0) / 1024; } catch { return 0; } };
const atPart = (list, part) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * part))];

/** Main counts the programs it starts, and answers for its threads: put there through the debugging port. */
function mainPart() {
  const probe = globalThis.__bench;
  const load = process.getBuiltinModule('module').createRequire(process.execPath);
  const cp = load('child_process');
  probe.started = {};
  const real = cp.ChildProcess.prototype.spawn;
  cp.ChildProcess.prototype.spawn = function (options) {
    const name = String(options.file).split('/').pop();
    probe.started[name] = (probe.started[name] || 0) + 1;
    return real.call(this, options);
  };
}

async function openAll(run, options, profiler, onPage = async () => {}) {
  const app = await BenchApp.start({ env: run.env, userData: run.userData, logFile: path.join(run.root, 'app.log'), appDir: options.app,
    switches: options.switches ? options.switches.split(' ') : undefined, onStart: (it) => { run.app = it; } }, profiler);
  await app.main.value(`(${mainPart})()`);
  await app.page.eval(`__bench.seen(() => __bench.listed() >= ${options.transcripts}, 90000)`, 91000);
  await sleep(Math.max(0, app.startedAt + 22000 - Date.now())); // what begins by itself after a start is over by then
  await app.stopSampling();
  for (let n = 2; n <= 3; n++) {
    await app.page.eval('window.api.newWindow()');
    await app.windows(n);
    const page = app.pages.at(-1);
    await page.waitFor('the page', 'window._getMyWindowId() != null', 20000);
    await page.value(pageProbeText);
  }
  for (const page of app.pages) { await page.send('Performance.enable'); await onPage(page); }
  for (let i = 0; i < SESSIONS; i++) await openOne(app.pages[windowOf(i)], run.sessions[i].id);
  for (const page of app.pages) await page.value(`document.querySelector('.older-fold-head:not(.collapsed)')?.click()`);
  return app;
}

async function openOne(page, id) {
  await page.value(`void (document.querySelector('.session-item[data-session-id="${id}"]') || __bench.openOlder())`);
  await page.waitFor('the row', `!!document.querySelector('.session-item[data-session-id="${id}"]')`, 20000);
  await page.value(`(() => { const row = document.querySelector('.session-item[data-session-id="${id}"]'); (row.querySelector(__bench.rowPart()) || row).click(); })()`);
  await page.waitFor('its prompt', `__bench.showsText('${id}') && __bench.promptLine('${id}').startsWith('>')`, 30000);
}

/** What a user does, one after the other, until `until`. */
async function hands(page, ids, until, note) {
  const KEY = { code: 'KeyA', keyCode: 65, text: 'a' };
  const timed = async (name, type, test, act) => {
    try {
      await page.value(`__bench.after(${q(type)}, () => ${test}, 15000)`);
      await act();
      note(name, await page.eval('__bench.waiting', 16000));
    } catch (err) { console.log(`NOTE ${name}: ${err.message.split('\n')[0]}`); }
  };
  const shows = (id) => `__bench.showsText('${id}') && document.activeElement === openSessions.get('${id}').terminal.textarea`;
  const active = () => page.value('activeSessionId');
  for (let round = 0; Date.now() < until; round++) {
    // One that waits at its prompt keeps what is typed: a line that wraps many times has no beginning to look for.
    if (await page.value('(__bench.box() || "").length > 40')) { await page.key('Enter', { code: 'Enter', keyCode: 13, text: '\r' }); await sleep(300); }
    for (let i = 0; i < 4; i++) {
      await page.value('window.__box = __bench.box()');
      await timed('a key until its letter', 'keydown', '__bench.box() !== window.__box', () => page.key('a', KEY));
      await sleep(40 + (round * 37 + i * 53) % 90); // not in step with what is drawn
    }
    for (const [key, code] of [['}', 'BracketRight'], ['{', 'BracketLeft']]) {
      const before = await active();
      await timed('the next session, by key', 'keydown', `activeSessionId !== '${before}' && __bench.showsText(activeSessionId) && document.activeElement === openSessions.get(activeSessionId).terminal.textarea`,
        () => page.key(key, { code, keyCode: code === 'BracketRight' ? 221 : 219, modifiers: 10 }));
      await sleep(250);
    }
    const id = ids[(round * 3 + 1) % ids.length] === await active() ? ids[(round * 3 + 2) % ids.length] : ids[(round * 3 + 1) % ids.length];
    await timed('a click on a row, to its session', 'click', shows(id), () => page.click(`.session-item[data-session-id="${id}"] .session-summary`));
    await sleep(200);
    const at = await page.value(`(() => { const box = openSessions.get(activeSessionId).terminal.element.getBoundingClientRect(); window.__from = openSessions.get(activeSessionId).terminal.buffer.active.viewportY; return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; })()`);
    if (await page.value('window.__from') > 6) await timed('a turn of the wheel in a terminal', 'wheel', 'openSessions.get(activeSessionId).terminal.buffer.active.viewportY < window.__from', () => page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at, deltaX: 0, deltaY: -240 }));
    await page.value('openSessions.get(activeSessionId).terminal.scrollToBottom()');
    const list = await page.value(`(() => { const box = document.getElementById('sidebar-content'); const r = box.getBoundingClientRect(); window.__top = box.scrollTop = 0; return box.scrollHeight > box.clientHeight + 200 && { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (list) await timed('a turn of the wheel in the list', 'wheel', `document.getElementById('sidebar-content').scrollTop > 0`, () => page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...list, deltaX: 0, deltaY: 240 }));
    await page.value(`document.getElementById('sidebar-content').scrollTop = 0`);
    await timed('the quick switcher', 'keydown', `document.querySelector('.quick-switch-row')`, () => page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 }));
    await sleep(100);
    await timed('a letter in the quick switcher', 'keydown', `document.querySelector('.quick-switch-input').value === 'a'`, () => page.key('a', KEY));
    await page.escape();
    await page.waitFor('it to close', `!document.querySelector('.quick-switch')`);
    await page.value(`document.getElementById('search-input').focus()`);
    await timed('a search, to what it finds', 'input', 'searchMatchIds !== null', () => page.send('Input.insertText', { text: RARE_WORD }));
    await page.value(`clearSearch(); openSessions.get(activeSessionId).terminal.focus()`);
    await sleep(300);
  }
}

/** What stands in the input box of the session on screen: many-printer.js draws it as Claude does. */
function pagePart() {
  window.__bench.box = () => {
    const buffer = openSessions.get(activeSessionId).terminal.buffer.active;
    for (let y = buffer.baseY + buffer.cursorY; y > buffer.baseY + buffer.cursorY - 6; y--) {
      const text = buffer.getLine(y)?.translateToString(true);
      if (text?.startsWith('>')) return text;
    }
    return window.__box; // it is just being drawn anew
  };
}

async function scene(run, options, n, add) {
  const profiler = createProfiler(options.profile && path.join(options.profile, `run-${n}`));
  const app = await openAll(run, options, createProfiler(null));
  const say = (text) => console.log(`${String(Math.round((Date.now() - run.from) / 1000)).padStart(5)} s  ${text}`);
  const { main, pages } = app;
  await pages[0].value(`(${pagePart})()`);
  for (const page of pages.slice(1)) await page.value('toggleGridView()');
  const trace = path.join(run.root, 'git-trace');
  const kinds = async () => {
    const metrics = await main.value(`process.getBuiltinModule('module').createRequire(process.execPath)('electron').app.getAppMetrics().map(({ pid, type }) => ({ pid, type }))`);
    const list = metrics.map(({ pid, type }) => ({ pid, kind: { Browser: 'main', Tab: 'pages', GPU: 'the GPU process' }[type] || 'other helpers' }));
    const holder = heldBy(run);
    if (holder) list.push({ pid: holder, kind: 'the terminal helper' });
    return list;
  };
  const state = async () => {
    const out = { at: Date.now(), kinds: {}, started: await main.value('({ ...__bench.started })'), git: fs.readdirSync(trace).length };
    for (const { pid, kind } of await kinds()) {
      const sum = out.kinds[kind] ||= { own: 0, children: 0, wrote: 0, writes: 0, read: 0 };
      for (const [name, value] of Object.entries(usedBy(pid))) sum[name] += value;
    }
    out.threads = usedByThreads((await kinds()).find((p) => p.kind === 'main').pid);
    for (const way of ['asked', 'told']) out[way] = await main.value(`({ ...__bench.${way} })`);
    return out;
  };
  const memory = async (when) => {
    for (const page of pages) await collectGarbage(page);
    await collectGarbage(main);
    await sleep(1000);
    const sums = {};
    for (const { pid, kind } of await kinds()) sums[kind] = (sums[kind] || 0) + ownMb(pid);
    for (const [kind, mb] of Object.entries(sums)) add(`memory of ${kind} ${when}`, 'MB', mb);
    add(`entries of the lists of main ${when}`, '', await entriesOf(main));
  };

  say(`run ${n}: they work`);
  const seconds = options.seconds + WARM_MS / 1000 + 25;
  const busy = working(options.working);
  await Promise.all(run.sessions.map(({ id }, i) => busy.has(i) && pages[windowOf(i)].eval(`window.api.sendInput('${id}', 'toil ${seconds}\\r')`)));
  await sleep(WARM_MS);
  await memory('at the start');
  if (options.profile) { await profiler.begin('main', main); for (const [i, page] of pages.entries()) await profiler.begin(`page-${i + 1}`, page); }
  const release = options.slow > 1 ? holdBack((await kinds()).filter((p) => ['main', 'pages', 'the GPU process'].includes(p.kind)).map((p) => p.pid), options.slow) : () => {};
  await sleep(500); // the clean-up before the look at the memory is no part of the scene
  const before = await state();
  const tasks = async () => Promise.all(pages.map(async (page) => Object.fromEntries((await page.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))));
  const was = await tasks();
  const until = Date.now() + options.seconds * 1000;
  if (options.hands) await hands(pages[0], run.sessions.slice(0, spread[0]).map((s) => s.id), until, (name, ms) => add(name, 'ms', ms));
  else await sleep(options.seconds * 1000);
  const after = await state();
  const is = await tasks();
  release();
  await profiler.end('scene');
  const minutes = (after.at - before.at) / 60000;
  for (const [kind, one] of Object.entries(after.kinds)) {
    const less = (name) => (one[name] - (before.kinds[kind]?.[name] || 0)) / minutes;
    add(`processor time of ${kind}`, 's a minute', less('own'));
    if (less('children') > 0.05) add(`processor time of what ${kind} started`, 's a minute', less('children'));
    if (kind !== 'the GPU process') { add(`written by ${kind}`, 'MB a minute', less('wrote')); add(`write calls of ${kind}`, 'a minute', less('writes')); add(`read by ${kind}`, 'MB a minute', less('read')); }
  }
  const threads = {};
  for (const [tid, one] of Object.entries(after.threads)) {
    const sum = threads[one.name] ||= { own: 0, wrote: 0 };
    for (const name of ['own', 'wrote']) sum[name] += (one[name] - (before.threads[tid]?.[name] || 0)) / minutes;
  }
  say(`threads of main, s and MB written a minute: ${Object.entries(threads).filter(([, t]) => t.own > 0.1 || t.wrote > 0.1).sort((a, b) => b[1].own - a[1].own).map(([name, t]) => `${name} ${t.own.toFixed(1)} s ${t.wrote.toFixed(1)} MB`).join(', ')}`);
  pages.forEach((_, i) => {
    for (const [name, metric] of [['all its work', 'TaskDuration'], ['scripts', 'ScriptDuration'], ['layout', 'LayoutDuration'], ['style', 'RecalcStyleDuration']]) add(`window ${i + 1}, ${name}`, 's a minute', (is[i][metric] - was[i][metric]) / minutes);
  });
  add('gits started', 'a minute', (after.git - before.git) / minutes);
  for (const [name, count] of Object.entries(after.started)) if (count - (before.started[name] || 0)) add(`started from the main thread: ${name}`, 'a minute', (count - (before.started[name] || 0)) / minutes);
  const inScene = (list) => list.filter((p) => p.at >= before.at && p.at <= after.at).map((p) => p.ms);
  add('main, longest time without an answer', 'ms', Math.max(0, ...inScene(await main.value('__bench.pauses'))));
  // A wait of this length can be felt, in every terminal at the same time.
  const felt = inScene(await main.value('__bench.pauses')).filter((ms) => ms >= 40);
  add('main, times of 40 ms or more without an answer', 'a minute', felt.length / minutes);
  add('main, these together', 'ms a minute', felt.reduce((sum, ms) => sum + ms, 0) / minutes);
  for (const [i, page] of pages.entries()) add(`window ${i + 1}, longest time without an answer`, 'ms', Math.max(0, ...inScene(await page.value('__bench.pauses'))));
  for (const [way, name] of [['asked', 'questions of the pages to main'], ['told', 'messages of main to the pages']]) {
    const each = Object.entries(after[way]).map(([channel, c]) => [channel, Math.round((c - (before[way][channel] || 0)) / minutes)]).filter(([, c]) => c).sort((a, b) => b[1] - a[1]);
    add(name, 'a minute', each.reduce((sum, [, c]) => sum + c, 0));
    say(`${name}, a minute: ${each.slice(0, 12).map(([channel, c]) => `${channel} ${c}`).join(', ')}`);
  }
  await memory('at the end');
  if (options.profile) await pages[0].screenshot(path.join(options.profile, `run-${n}-window-1.png`)).then(() => pages[1].screenshot(path.join(options.profile, `run-${n}-window-2.png`)));
  const errors = app.takeErrors();
  if (errors.length) console.log(`NOTE ${errors.length} errors were reported, the first: ${errors[0].split('\n')[0]}`);
  main.ws.terminate();
  await app.kill();
}

/** Twenty sessions opened and stopped again and again: what the app keeps of each. */
async function cycles(run, options) {
  const app = await openAll(run, options, createProfiler(null));
  const page = app.pages[0];
  const stopAll = () => Promise.all(run.sessions.map(({ id }, i) => app.pages[windowOf(i)].eval(`window.api.stopSession('${id}', { wait: true })`, 60000)));
  const look = async (n) => {
    const cells = [];
    for (const [name, target] of [['main', app.main], ...app.pages.map((p, i) => [`window ${i + 1}`, p])]) {
      await target.value('__bench.pauses.length = 0; if (__bench.opened) __bench.opened.length = 0'); // these are of the bench
      const lists = await grownLists(target);
      const { usedSize } = await target.send('Runtime.getHeapUsage');
      const m = target === app.main ? null : Object.fromEntries((await target.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
      cells.push(`${name}: ${(usedSize / MB).toFixed(1)} MB, ${await entriesOf(target)} entries${m ? `, ${m.Nodes} elements, ${m.JSEventListeners} listeners` : `, handles ${q(await target.value('(() => { const n = {}; for (const r of process.getActiveResourcesInfo()) n[r] = (n[r] || 0) + 1; return n; })()'))}`}`);
      for (const one of lists) cells.push(`    grows: ${one.kind} ${one.sizes.join(' ')}  ${one.last.slice(0, 200)}`);
    }
    console.log(`${String(Math.round((Date.now() - run.from) / 1000)).padStart(5)} s  after ${n} times:\n  ${cells.join('\n  ')}`);
  };
  await stopAll();
  await sleep(3000);
  const steps = 5;
  for (let n = 1; n <= options.cycles; n++) {
    await Promise.all(app.pages.map(async (p, w) => { for (const [i, { id }] of run.sessions.entries()) if (windowOf(i) === w) await openOne(p, id); }));
    await stopAll();
    await waitFor('the terminals to go', () => page.value(`![...openSessions.values()].some((s) => !s.closed && !s.exited)`), 20000).catch(() => {});
    if (n % Math.ceil(options.cycles / steps) === 0 || n === 1) { await sleep(3000); await look(n); }
  }
  app.main.ws.terminate();
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (process.platform !== 'linux') throw new Error('it runs on Linux only');
  if (options.cores) execFileSync('taskset', ['-cp', `0-${options.cores - 1}`, String(process.pid)], { stdio: 'ignore' }); // what it starts has them too
  const numbers = new Map();
  const add = (name, unit, value) => { if (!numbers.has(name)) numbers.set(name, { unit, samples: [] }); numbers.get(name).samples.push(value); };
  for (let n = 1; n <= (options.cycles ? 1 : options.runs); n++) {
    await inFolder(options, options.cycles ? 'hour-printer.js' : 'many-printer.js', (run) => (options.cycles ? cycles(run, options) : scene(run, options, n, add)));
  }
  showTable(numbers);
  if (options.json) fs.writeFileSync(options.json, JSON.stringify(Object.fromEntries(numbers), null, 1) + '\n');
}

/** The invented data and the twenty folders with their repositories, for as long as body(run) needs them. */
async function inFolder(options, program, body) {
  const run = makeRunFolder('switchboard-many-', (at) => ({
    home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'bench-bin'), runDir: at('programs'), work: at('work'),
  }));
  run.from = Date.now();
  try {
    run.word = Math.random().toString(36).slice(2, 10);
    run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
    writeStandin({ ...run, program: path.join(__dirname, program) });
    proveStandin(run);
    const data = writeData({ ...DEFAULTS, projects: options.projects, transcripts: options.transcripts, sessions: SESSIONS, big: 0 }, run, Date.now());
    fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
    run.sessions = data.transcripts.filter((t) => t.role === 'session');
    for (const cwd of new Set(run.sessions.map((s) => s.cwd))) {
      const git = (...args) => execFileSync('git', ['-c', 'user.name=Bench', '-c', 'user.email=bench@example.invalid', ...args], { cwd, env: run.env, stdio: 'pipe' });
      git('init', '-q');
      for (let i = 0; i < 7; i++) fs.writeFileSync(path.join(cwd, `work-${i}.md`), 'The first line\n');
      git('add', '.');
      git('commit', '-q', '-m', 'Open the harbor');
    }
    // Git says itself how often it ran, whoever started it; the stand-in takes this away from its own.
    fs.mkdirSync(path.join(run.root, 'git-trace'));
    run.env.GIT_TRACE2_EVENT = path.join(run.root, 'git-trace');
    await body(run);
  } finally { await cleanUp(run); }
}

function showTable(numbers) {
  const width = Math.max(10, ...[...numbers.keys()].map((n) => n.length));
  const show = (v) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)).padStart(9);
  console.log(`\n${''.padEnd(width)}   median  95 of 100  99 of 100    worst  samples`);
  for (const [name, { unit, samples }] of numbers) console.log(`${name.padEnd(width)}${show(summarize(samples).median)}${show(atPart(samples, 0.95)).padStart(11)}${show(atPart(samples, 0.99)).padStart(11)}${show(Math.max(...samples))}${String(samples.length).padStart(9)}  ${unit}`);
}

if (require.main === module) main().then(() => process.exit(0), (err) => { console.log(`FAIL ${err.message}`); process.exit(2); });
else module.exports = { SESSIONS, spreadOver, windowOf, working, inFolder, openAll, openOne, usedBy, ownMb, showTable };
