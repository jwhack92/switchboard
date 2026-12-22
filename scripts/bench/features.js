#!/usr/bin/env node
'use strict';

// Is a version as quick as an earlier one? Runs the REAL app of both with the same
// invented data and says what is worse by more than a tenth, and what grows.
//
//   node scripts/bench/features.js --against <folder> [options]
//   on Linux without a screen: xvfb-run -a -s "-screen 0 1920x1200x24" node ...
//
//   --against <dir>   the earlier version: another checkout with its own npm ci and `npm run bundle:codemirror`.
//                     Without it only this one is measured.
//   --app <dir>       the later one (default: this folder)
//   --only <part>     start, rest, keys, hour or views; several with commas. A bisect wants one.
//   --views <names>   only these views, with a ; between them
//   --snapshot <file> a heap snapshot of the first window after the views: what keeps an object is under Retainers
//   --json <file>     all numbers, also those of each view
//   --profile <dir>   processor profiles of main and of the first window, for rest, keys and hour
//   --projects 60  --transcripts 3000  --starts 3  --rest-seconds 20  --hour-seconds 60  --times 200
//   --fold 1          the fold of the older sessions stays open; it is closed by default, as in the app
//
// 12 sessions run in 3 windows, 4 in each, and one more is typed into. The parts:
//   start   from the start to the first and to the whole list, and to a key that shows in a terminal
//   rest    the sessions wait: processor time, bytes read; with the windows shown, then hidden
//   keys    all 12 print, somebody types into the 13th
//   hour    an hour of their work in --hour-seconds (hour-printer.js), with a look at the memory every 20 minutes of it
//   views   each view (features-views.js) is opened and closed --times times
//
// "own" memory is what goes when the process goes, after a forced clean-up. What is
// read counts the calls, not the disk: the files are in the memory of the system. It
// is the sum over the processes of the app and the programs that have ended below
// them (git), and is there on Linux only.
//
// Not a test: it judges nothing but the difference. Times of one run spread by some
// percent; repeat --only before you believe a small one.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { fileURLToPath } = require('url');
const { waitFor, sleep } = require('../smoke/app');
const { smokeEnv } = require('../smoke/folders');
const { makeRunFolder, cleanUp } = require('../smoke/run-folder');
const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
const { collectGarbage, entriesOf, heapSnapshot } = require('../smoke/measure');
const { BenchApp } = require('./bench-app');
const { writeData } = require('./data');
const { summarize, quietAt } = require('./numbers');
const { DEFAULTS } = require('./options');
const { createProfiler } = require('./profiler');
const { VIEWS } = require('./features-views');
const { leftBehind, compareTable } = require('./features-table');
const { pageProbeText } = require('./page-probe');

const MB = 1048576;
const WINDOWS = 3;
const RUNNING = 12;
const WARM = 10; // openings that fill caches, and the ones that are timed
const PARTS = ['start', 'rest', 'keys', 'hour', 'views'];
const TOTAL_MS = 1500000;
const ANSWER_MS = 60000; // a page that is held up is what is measured, not a reason to end
const q = JSON.stringify;
const median = (list) => summarize(list)?.median;
const max = (list) => Math.max(0, ...list);

function parse(argv) {
  const options = { app: path.join(__dirname, '..', '..'), against: null, only: PARTS.join(), json: null, profile: null,
    projects: 60, transcripts: 3000, starts: 3, 'rest-seconds': 20, 'hour-seconds': 60, times: 200, fold: 0, views: null, snapshot: null };
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (!(name in options) || argv[i + 1] === undefined) throw new Error(`unknown or without a value: ${argv[i]}`);
    options[name] = typeof options[name] === 'number' ? Number(argv[i + 1]) : ['only', 'views'].includes(name) ? argv[i + 1] : path.resolve(argv[i + 1]);
    if (Number.isNaN(options[name])) throw new Error(`${argv[i]} needs a number`);
  }
  options.only = options.only.split(',');
  const wrong = options.only.find((part) => !PARTS.includes(part));
  if (wrong) throw new Error(`--only can be: ${PARTS.join(', ')}; not ${wrong}`);
  return options;
}

/** Runs in each page, beside page-probe.js. */
function pagePart() {
  const probe = window.__bench;
  const frame = () => new Promise(requestAnimationFrame);
  /** A fold that was opened to click a row in it is closed again: that is how the list is by default. */
  probe.closeOlder = () => { document.querySelector('.older-fold-head:not(.collapsed)')?.click(); };
  const until = async (what, test, ms = 15000) => {
    const end = performance.now() + ms;
    for (;;) {
      let is = false;
      try { is = test(); } catch {}
      if (is) return;
      if (performance.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`);
      await frame();
    }
  };
  const rowOf = (id) => document.querySelector(`.session-item[data-session-id="${id}"]`);
  probe.showSession = async (id) => {
    await until('the row', () => { if (!rowOf(id)) probe.openOlder(); return rowOf(id); }, 60000);
    (rowOf(id).querySelector(probe.rowPart()) || rowOf(id)).click();
    await until('its text', () => activeSessionId === id && probe.promptLine(id).startsWith('>'), 30000);
    await until('the keyboard', () => document.activeElement === openSessions.get(id).terminal.textarea, 10000);
  };
  probe.has = (name) => { try { return !!probe.views[name].needs(); } catch { return false; } };
  /** Opens and closes the view; the ms until each opening was shown. */
  probe.cycle = async (name, times) => {
    const view = probe.views[name];
    const took = [];
    for (let i = 0; i < times; i++) {
      const from = performance.now();
      view.open();
      await until(`${name} to open`, view.shown, 6000);
      took.push(performance.now() - from);
      view.close();
      await until(`${name} to close`, view.gone, 6000);
      await frame();
    }
    return took;
  };
}

/** As code of its own and not as text the page would have to eval: its policy forbids that. */
const viewsText = `window.__bench.views = { ${VIEWS.map((v) => `${q(v.name)}: { needs: () => (${v.needs}), open() { ${v.open} }, shown: () => (${v.shown}), close() { ${v.close} }, gone: () => (${v.gone}) }`).join(',\n')} }; 1`;

/** Processor seconds and bytes read of the app so far, by kind of process. Programs that have ended below a process count with it. */
function usedBy(processes) {
  const out = { main: 0, pages: 0, others: 0, readMb: 0, calls: 0 };
  for (const p of processes) {
    const kind = { Browser: 'main', Tab: 'pages' }[p.type] || 'others';
    let seconds = p.cpuSeconds;
    try {
      const fields = fs.readFileSync(`/proc/${p.pid}/stat`, 'utf8').split(') ')[1].split(' ');
      seconds = fields.slice(11, 15).reduce((sum, n) => sum + Number(n), 0) / 100;
      const io = fs.readFileSync(`/proc/${p.pid}/io`, 'utf8');
      out.readMb += Number(/^rchar: (\d+)/m.exec(io)[1]) / MB;
      out.calls += Number(/^syscr: (\d+)/m.exec(io)[1]);
    } catch { /* not Linux, or it has ended */ }
    out[kind] += seconds;
  }
  return out;
}

function ownMb({ pid, memoryMb }) {
  try {
    const text = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
    return [...text.matchAll(/^Private_(?:Clean|Dirty):\s+(\d+)/gm)].reduce((sum, m) => sum + Number(m[1]), 0) / 1024;
  } catch { return memoryMb; }
}

/** Fills result as it goes: what was measured before a fault is not lost. */
async function measureVersion(run, options, appDir, { label, numbers, details }) {
  const wants = (part) => options.only.includes(part);
  const add = (group, name, unit, value, least = 0) => { if (value !== undefined && value !== null && !Number.isNaN(value)) numbers.push({ group, name, unit, value, least }); };
  const phase = (name) => { run.now = name; console.log(`${String(Math.round((Date.now() - run.from) / 1000)).padStart(5)} s  ${label}: ${name}`); };
  const profiler = createProfiler(options.profile && path.join(options.profile, label));
  const sessions = run.sessions;
  const typed = sessions[RUNNING];
  const quietProfiler = createProfiler(null);
  let app, first;

  const start = async () => {
    app = await BenchApp.start({ env: run.env, userData: run.userData, logFile: path.join(run.root, 'app.log'), appDir, onStart: (it) => { run.app = it; } }, quietProfiler);
    first = app.page;
    await first.value(`(${pagePart})()`);
  };
  const quiet = (ms) => waitFor('a quiet processor', () => quietAt(app.usage.slice(-40), { stretchMs: 3500 }), ms).catch((err) => console.log(`NOTE ${err.message}`));
  const processes = () => app.main.value(`require_electron().getAppMetrics().map(({ pid, type, cpu, memory }) => ({ pid, type, cpuSeconds: cpu.cumulativeCPUUsage, memoryMb: memory.workingSetSize / 1024 }))`
    .replace('require_electron()', `process.getBuiltinModule('module').createRequire(process.execPath)('electron').app`), ANSWER_MS);
  const pauses = async (from) => ({
    main: (await app.main.value('__bench.pauses', ANSWER_MS)).filter((p) => p.at >= from).map((p) => p.ms),
    pages: (await Promise.all(app.pages.map((page) => page.value('__bench.pauses', ANSWER_MS)))).flat().filter((p) => p.at >= from).map((p) => p.ms),
  });
  const addPauses = (group, { main, pages }) => {
    const sum = (list) => list.reduce((a, b) => a + b, 0);
    add(group, 'main, longest block', 'ms', max(main), 15);
    add(group, 'main, all blocks together', 'ms', sum(main), 100);
    add(group, 'pages, longest block', 'ms', max(pages), 30);
    add(group, 'pages, all blocks together', 'ms', sum(pages), 200);
  };

  /** What everything uses while body runs, and what blocked. */
  async function use(group, body, { per = 'minute' } = {}) {
    const messages = () => app.main.value('({ asked: { ...__bench.asked }, told: { ...__bench.told } })', ANSWER_MS);
    const from = Date.now();
    const before = usedBy(await processes());
    const said = await messages();
    await body();
    const after = usedBy(await processes());
    const now = await messages();
    const minutes = per === 'minute' ? (Date.now() - from) / 60000 : 1;
    const suffix = per === 'minute' ? ' a minute' : '';
    for (const kind of ['main', 'pages', 'others']) add(group, `processor time of ${kind === 'others' ? 'the other processes' : kind}`, `s${suffix}`, (after[kind] - before[kind]) / minutes, 0.15);
    if (after.calls) {
      add(group, 'read', `MB${suffix}`, (after.readMb - before.readMb) / minutes, 0.2);
      add(group, 'read calls', suffix.trim(), (after.calls - before.calls) / minutes, 100);
    }
    for (const [way, name] of [['asked', 'questions of the pages to main'], ['told', 'messages of main to the pages']]) {
      const each = Object.entries(now[way]).map(([channel, n]) => [channel, n - (said[way][channel] || 0)]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
      add(group, name, suffix.trim(), each.reduce((sum, [, n]) => sum + n, 0) / minutes, 10);
      ((details.messages ||= {})[group] ||= {})[way] = Object.fromEntries(each);
    }
    return from;
  }

  async function countPage(page) {
    await collectGarbage(page);
    const metrics = Object.fromEntries((await page.send('Performance.getMetrics', {}, ANSWER_MS)).metrics.map((m) => [m.name, m.value]));
    const { backingStorageSize = 0 } = await page.send('Runtime.getHeapUsage', {}, ANSWER_MS);
    return { heapMb: metrics.JSHeapUsedSize / MB, buffersMb: backingStorageSize / MB, nodes: metrics.Nodes, listeners: metrics.JSEventListeners };
  }

  async function memory(group) {
    const pages = [];
    for (const page of app.pages) pages.push(await countPage(page));
    await collectGarbage(app.main);
    await sleep(1500); // freed pages go back to the system a moment later
    const list = await processes();
    const main = await app.main.value('process.memoryUsage()', ANSWER_MS);
    add(group, 'main, own', 'MB', ownMb(list.find((p) => p.type === 'Browser')), 5);
    add(group, 'main, heap', 'MB', main.heapUsed / MB, 1);
    for (const { name, heapMb } of await app.main.eval('__bench.threads()', ANSWER_MS)) add(group, `main, heap of its thread ${name}`, 'MB', heapMb ?? undefined, 3);
    add(group, 'main, entries of its lists', '', await entriesOf(app.main), 200);
    add(group, 'the other processes, own', 'MB', list.filter((p) => !['Browser', 'Tab'].includes(p.type)).reduce((sum, p) => sum + ownMb(p), 0), 5);
    const tabs = list.filter((p) => p.type === 'Tab').map(ownMb);
    add(group, 'a window, own, middle', 'MB', median(tabs), 5);
    add(group, 'a window, own, largest', 'MB', max(tabs), 5);
    add(group, 'a window, heap', 'MB', median(pages.map((p) => p.heapMb)), 1);
    add(group, 'a window, buffers', 'MB', median(pages.map((p) => p.buffersMb)), 1);
    add(group, 'a window, elements', '', median(pages.map((p) => p.nodes)), 300);
    add(group, 'a window, listeners', '', median(pages.map((p) => p.listeners)), 50);
    return pages;
  }

  const send = (page, id, text) => page.eval(`window.api.sendInput(${q(id)}, ${q(`${text}\r`)})`, ANSWER_MS);
  const share = (i) => app.pages[i % WINDOWS];
  const all = (text) => Promise.all(sessions.slice(0, RUNNING).map((s, i) => send(share(i), s.id, text)));

  // --- The start ---

  phase('the start without a database, and the first index');
  await start();
  const made = await first.eval(`__bench.seen(() => __bench.listed() >= ${options.transcripts}, 90000)`, 91000) - app.startedAt;
  if (wants('start')) add('start', 'to the whole list, without a database', 'ms', made, 50);
  const project = await first.eval(`window.api.createProject({ name: 'Bench', folders: [{ path: ${q(sessions[0].cwd)}, mode: 'in-place' }] })`, 30000);
  if (project.error) throw new Error(project.error);
  // The scan for the Tokens view, the index of the words and the backup begin by themselves in this
  // time, the last one after 20 s. Without them the next start would do that work.
  await sleep(Math.max(0, app.startedAt + 22000 - Date.now()));
  app.usage.length = 0;
  await quiet(90000);
  if (wants('start')) {
    await collectGarbage(app.main);
    await sleep(1500);
    add('start', 'main, own, after everything was read for the first time', 'MB', ownMb((await processes()).find((p) => p.type === 'Browser')), 5);
  }
  await app.quit();

  const samples = { paint: [], some: [], list: [], key: [], click: [], mainPause: [], pagePause: [] };
  const starts = wants('start') ? options.starts : 1;
  for (let i = 0; i < starts; i++) {
    phase(`start ${i + 1} of ${starts}`);
    await start();
    const since = (at) => at - app.startedAt;
    samples.some.push(since(await first.eval(`__bench.seen(() => __bench.listed() > 0, 60000)`, 61000)));
    samples.paint.push(since(await first.value('__bench.firstPaint()')));
    samples.list.push(since(await first.eval(`__bench.seen(() => __bench.listed() >= ${options.transcripts}, 60000)`, 61000)));
    const clicked = Date.now();
    await first.eval(`__bench.showSession(${q(typed.id)})`, 90000);
    samples.click.push(Date.now() - clicked);
    await first.value(`__bench.after('keydown', () => __bench.promptLine(${q(typed.id)}) === '> a', 5000)`);
    await first.key('a', { code: 'KeyA', keyCode: 65, text: 'a' });
    await first.eval('__bench.waiting', 6000);
    samples.key.push(Date.now() - app.startedAt);
    await sleep(3000);
    const p = await pauses(app.startedAt);
    samples.mainPause.push(max(p.main));
    samples.pagePause.push(max(p.pages));
    if (i === starts - 1) break;
    await first.eval(`window.api.stopSession(${q(typed.id)}, { wait: true })`, 20000);
    await sleep(500);
    await app.quit();
  }
  if (wants('start')) {
    add('start', 'to the first picture', 'ms', median(samples.paint), 30);
    add('start', 'to the first rows', 'ms', median(samples.some), 30);
    add('start', 'to the whole list', 'ms', median(samples.list), 30);
    add('start', 'from the list to a started session that takes keys', 'ms', median(samples.click), 50);
    add('start', 'to the first key in a terminal', 'ms', median(samples.key), 50);
    add('start', 'main, longest block', 'ms', median(samples.mainPause), 15);
    add('start', 'page, longest block', 'ms', median(samples.pagePause), 30);
  }
  await first.enter(); // the stand-in knows no Backspace

  phase('three windows, twelve sessions');
  for (let n = 2; n <= WINDOWS; n++) {
    await first.eval('window.api.newWindow()');
    await app.windows(n);
    const page = app.pages.at(-1);
    await page.waitFor('the page', 'window._getMyWindowId() != null', 20000);
    await page.value(pageProbeText);
    await page.value(`(${pagePart})()`);
  }
  for (const page of app.pages) await page.send('Performance.enable');
  const { frameTree } = await first.send('Page.getResourceTree');
  const files = [frameTree.frame.url, ...frameTree.resources.map((r) => r.url)].filter((url) => url.startsWith('file:'))
    .map((url) => { try { return fs.statSync(fileURLToPath(url)).size; } catch { return 0; } });
  if (wants('start')) {
    add('start', 'files a window loads', '', files.length, 1);
    add('start', 'size of the files a window loads', 'KB', files.reduce((a, b) => a + b, 0) / 1024, 1);
  }
  if (wants('start')) {
    await first.value('__bench.closeOlder()');
    add('start', 'drawing the list again', 'ms', median(await first.value('__bench.redraws(40)', ANSWER_MS)), 1);
    await quiet(15000);
    await memory('memory with three windows, one session');
  }
  await use('twelve sessions are opened', async () => {
    for (let i = 0; i < RUNNING; i++) await share(i).eval(`__bench.showSession(${q(sessions[i].id)})`, 90000);
  }, { per: 'all' });
  if (!options.fold) for (const page of app.pages) await page.value('__bench.closeOlder()');
  await quiet(15000);
  await app.stopSampling(); // asking four times a second is work of the main process too

  // --- At rest ---

  if (wants('rest')) {
    await memory('memory with twelve sessions open');
    const hide = (how) => app.main.value(`process.getBuiltinModule('module').createRequire(process.execPath)('electron').BrowserWindow.getAllWindows().forEach((w) => w.${how}())`);
    await app.main.value('__bench.rest()');
    for (const [group, how] of [['at rest, windows shown', 'show'], ['at rest, windows hidden', 'hide']]) {
      phase(group);
      // A page that is told it has the focus takes itself for visible, whatever its window does.
      for (const page of app.pages) await page.send('Emulation.setFocusEmulationEnabled', { enabled: how === 'show' });
      await hide(how);
      await sleep(3000);
      const hidden = await first.value('document.hidden');
      if (hidden !== (how === 'hide')) console.log(`NOTE the page says it is ${hidden ? 'hidden' : 'visible'}`);
      if (options.profile) { await profiler.begin('main', app.main); await profiler.begin('page', first); }
      await use(group, () => sleep(options['rest-seconds'] * 1000));
      await profiler.end(group.replace(/\W+/g, '-'));
    }
    await hide('show');
    for (const page of app.pages) await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await app.main.value('__bench.tick()');
    await sleep(1000);
  }

  // --- Keys ---

  if (wants('keys')) {
    phase('twelve sessions print, one is typed into');
    await first.eval(`__bench.showSession(${q(typed.id)})`, 30000);
    const seconds = 14;
    await all(`stream ${seconds}`);
    await sleep(1500);
    if (options.profile) { await profiler.begin('main', app.main); await profiler.begin('page', first); }
    const took = [];
    const until = Date.now() + (seconds - 3) * 1000;
    const from = await use('keys while twelve sessions print', async () => {
      for (let line = ''; Date.now() < until;) {
        const key = 'abcdefgh'[line.length % 8];
        line += key;
        if (line.length > 40) { await send(first, typed.id, ''); await sleep(300); line = key; }
        await first.value(`__bench.after('keydown', () => __bench.promptLine(${q(typed.id)}) === ${q(`> ${line}`)}, 5000)`);
        await first.key(key, { code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0), text: key });
        took.push(await first.eval('__bench.waiting', 6000));
      }
    });
    await profiler.end('keys');
    await send(first, typed.id, '');
    add('keys while twelve sessions print', 'key to its echo, middle', 'ms', median(took), 3);
    add('keys while twelve sessions print', 'key to its echo, slowest of twenty', 'ms', [...took].sort((a, b) => a - b)[Math.floor(took.length * 0.95)], 8);
    addPauses('keys while twelve sessions print', await pauses(from));
    await sleep(4000);
  }

  // --- An hour ---

  if (wants('hour')) {
    const thirds = [];
    if (options.profile) { await profiler.begin('main', app.main); await profiler.begin('page', first); }
    const group = 'an hour of work';
    const total = { main: [], pages: [] };
    const seconds = Math.round(options['hour-seconds'] / 3);
    for (let i = 1; i <= 3; i++) {
      phase(`an hour of work, ${i * 20} minutes`);
      const part = numbers.length;
      const from = await use(`third ${i}`, async () => { await all(`hour ${seconds} 20`); await sleep((seconds * 1.15 + 3) * 1000); }, { per: 'hour' });
      const p = await pauses(from);
      total.main.push(...p.main); total.pages.push(...p.pages);
      thirds.push(numbers.splice(part));
      if (i === 3) await profiler.end('hour');
      const m = numbers.length;
      await memory(`after ${i * 20} minutes of work`);
      if (i < 3) thirds.at(-1).memory = numbers.splice(m); else thirds.at(-1).memory = numbers.slice(m);
    }
    for (const n of thirds[0]) add(group, n.name, n.unit, thirds.reduce((sum, third) => sum + third.find((x) => x.name === n.name).value, 0), n.least);
    addPauses(group, total);
    // The last forty minutes: the first twenty fill what is kept on purpose.
    for (const n of thirds[0].memory) add('growth in the last 40 minutes', n.name, n.unit, thirds[2].memory.find((x) => x.name === n.name).value - n.value, n.least);
  }

  // --- The views ---

  if (wants('views')) {
    const views = details.views = {};
    const ctx = (i) => ({ id: sessions[i].id, project: project.id || project.project?.id, file: path.join(sessions[i].cwd, 'README.md') });
    const shares = app.pages.map((page, i) => ({ page, views: [] }));
    for (const [i, { page }] of shares.entries()) {
      await page.value(`window.__benchCtx = ${q(ctx(i))}; 1`);
      await page.value(viewsText);
      await page.eval('Promise.resolve(loadProjects()).then(() => 1)', 30000);
      await page.eval(`__bench.showSession(${q(sessions[i].id)})`, 30000);
      if (!options.fold) await page.value('__bench.closeOlder()');
    }
    const there = [];
    for (const view of VIEWS) if ((!options.views || options.views.split(';').includes(view.name)) && await first.value(`__bench.has(${q(view.name)})`)) there.push(view);
    there.forEach((view, i) => shares[i % WINDOWS].views.push(view));
    phase(`${there.length} views, ${WARM} times each`);
    const from = Date.now();
    for (const { page, views: mine } of shares) {
      for (const view of mine) {
        views[view.name] = {};
        try { views[view.name].ms = median(await page.eval(`__bench.cycle(${q(view.name)}, ${WARM})`, 170000)); } catch (err) {
          views[view.name].failed = err.message.split('\n')[0];
          console.log(`NOTE ${view.name}: ${views[view.name].failed}`);
        }
      }
    }
    addPauses('opening and closing the views', await pauses(from));
    await memory('memory before the views, again and again');
    phase(`${there.length} views, ${options.times} times each`);
    const least = { heapMb: 0.002, buffersMb: 0.002, nodes: 0.5, listeners: 0.3 };
    await use('opening and closing the views again and again', () => Promise.all(shares.map(async ({ page, views: mine }) => {
      for (const view of mine) {
        if (views[view.name].failed) continue;
        const counts = [{ times: 0, ...await countPage(page) }];
        const began = Date.now();
        try {
          for (let n = 0; n < 2; n++) {
            await page.eval(`__bench.cycle(${q(view.name)}, ${options.times / 2}).then(() => 1)`, 600000);
            await sleep(300);
            let count = await countPage(page);
            // What still waits for an answer of main is no leak, and is gone when it came.
            for (let i = 0; i < 3 && count.nodes > counts.at(-1).nodes + 20; i++) { await sleep(4000); count = await countPage(page); }
            counts.push({ times: (n + 1) * options.times / 2, ...count });
          }
        } catch (err) { views[view.name].failed = err.message.split('\n')[0]; console.log(`NOTE ${view.name}: ${views[view.name].failed}`); continue; }
        views[view.name].left = leftBehind(counts, least);
        views[view.name].counts = counts;
        views[view.name].seconds = (Date.now() - began) / 1000;
      }
    })), { per: 'all' });
    if (options.snapshot) await heapSnapshot(first, options.snapshot);
    await memory(`memory after each view ${options.times} times`);
    for (const [name, { ms }] of Object.entries(views)) add('ms until a view is open', name, 'ms', ms, 12);
    for (const [name, { left }] of Object.entries(views)) {
      for (const [what, { each, grows }] of Object.entries(left || {})) if (grows) add('what an opening leaves behind', `${name}: ${what}`, '', each, least[what]);
    }
  }

  const errors = app.takeErrors();
  if (errors.length) console.log(`NOTE a page of ${label} reported ${errors.length} errors, the first: ${errors[0].split('\n')[0]}`);
  app.main.ws.terminate();
}

const commitOf = (dir) => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return path.basename(dir); } };

/** A folder of its own for each version, with the same data in it. */
async function runVersion(options, appDir) {
  const result = { label: commitOf(appDir), numbers: [], details: {} };
  const run = makeRunFolder('switchboard-features-', (at) => ({
    home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'bench-bin'), runDir: at('programs'), work: at('work'),
  }));
  run.from = Date.now();
  let timer;
  try {
    run.word = Math.random().toString(36).slice(2, 10);
    run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
    writeStandin({ ...run, program: path.join(__dirname, 'hour-printer.js') });
    proveStandin(run);
    const data = writeData({ ...DEFAULTS, projects: options.projects, transcripts: options.transcripts, sessions: RUNNING + 1, big: 1, bigMb: 5 }, run, Date.now());
    for (const dir of ['sessions', 'plans']) fs.mkdirSync(path.join(run.home, '.claude', dir), { recursive: true });
    for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(run.home, '.claude', 'plans', `plan-${i}.md`), `# Plan ${i}\n\nInvented.\n`);
    run.sessions = data.transcripts.filter((t) => t.role === 'session');
    for (const { cwd } of run.sessions) {
      const git = (...args) => execFileSync('git', ['-c', 'user.name=Bench', '-c', 'user.email=bench@example.invalid', ...args], { cwd, env: run.env, stdio: 'pipe' });
      git('init', '-q');
      git('add', '.');
      for (let i = 0; i < 20; i++) git('commit', '-q', '--allow-empty', '-m', `Open the harbor, day ${i}`);
      fs.appendFileSync(path.join(cwd, 'README.md'), 'One more line.\n');
    }
    const cutOff = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`not finished after ${TOTAL_MS / 1000} s`)), TOTAL_MS); });
    await Promise.race([measureVersion(run, options, appDir, result), cutOff]).catch((err) => {
      result.failed = `${result.label}, ${run.now}: ${err.message}`;
      console.log(`FAIL ${result.failed}`);
    });
    return result;
  } finally {
    clearTimeout(timer);
    await cleanUp(run);
  }
}

async function main() {
  const options = parse(process.argv.slice(2));
  const dirs = [options.against, options.app].filter(Boolean);
  for (const dir of dirs) if (!fs.existsSync(path.join(dir, 'public', 'codemirror-bundle.js'))) throw new Error(`run "npm run bundle:codemirror" in ${dir} first`);
  const results = [];
  for (const dir of dirs) {
    results.push(await runVersion(options, dir));
    if (options.json) fs.writeFileSync(options.json, JSON.stringify({ options, results }, null, 2) + '\n');
  }
  console.log(`\n${os.cpus().length} processors; ${options.transcripts} sessions in ${options.projects} folders, ${RUNNING} running in ${WINDOWS} windows\n${compareTable(results).join('\n')}`);
  if (results.some((r) => r.failed)) throw new Error('a part is missing, see above');
}

main().then(() => process.exit(0), (err) => { console.log(`FAIL ${err.message}`); process.exit(2); });
