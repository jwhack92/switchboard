#!/usr/bin/env node
'use strict';

// How long what the hands do all day takes: a key in a terminal while 12 sessions print, going from one
// session to another, the quick switcher and typing in it, the menu of a row, folding away a folder with
// 300 sessions, the search, the grid with 24 cards, and the first start. Runs the REAL app with invented data.
//
//   xvfb-run -a -s "-screen 0 1920x1200x24" node scripts/bench/clicks.js [--against <folder>] [options]
//
//   --against <dir>  an earlier version, a checkout with its own npm ci and `npm run bundle:codemirror`: measured first
//   --app <dir>      the later one (default: this folder)
//   --only <part>    first, keys, switch, switcher, menu, fold, search or grid; several with commas
//   --profile <dir>  a processor profile of the page for each part (of main for first and search as well)
//   --json <file>    all samples
//   --times 25  --firsts 15  --transcripts 3000
//
// "ms" is the time until the picture is there: from the event, to the frame after what it does. That goes in steps
// of a frame. "work" is all the page computed for it, with layout and paint, and has no steps: compare that.
// One after the other in one window; nothing else runs but what the part says. Not a test: it has no limits.

const fs = require('fs');
const path = require('path');
const { sleep } = require('../smoke/app');
const { smokeEnv } = require('../smoke/folders');
const { makeRunFolder, cleanUp } = require('../smoke/run-folder');
const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
const { BenchApp } = require('./bench-app');
const { writeData, RARE_WORD } = require('./data');
const { summarize } = require('./numbers');
const { DEFAULTS } = require('./options');
const { createProfiler } = require('./profiler');

const PARTS = ['first', 'keys', 'switch', 'switcher', 'menu', 'fold', 'search', 'grid'];
const SESSIONS = 24;
const PRINTING = 12;
const q = JSON.stringify;

function parse(argv) {
  const options = { app: path.join(__dirname, '..', '..'), against: null, only: PARTS.join(), profile: null, json: null, times: 25, firsts: 15, transcripts: 3000 };
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (!(name in options) || argv[i + 1] === undefined) throw new Error(`unknown or without a value: ${argv[i]}`);
    options[name] = typeof options[name] === 'number' ? Number(argv[i + 1]) : name === 'only' ? argv[i + 1] : path.resolve(argv[i + 1]);
  }
  options.only = options.only.split(',');
  const wrong = options.only.find((part) => !PARTS.includes(part));
  if (wrong) throw new Error(`--only can be: ${PARTS.join(', ')}; not ${wrong}`);
  return options;
}

/** Runs in the page, beside page-probe.js. */
function clicksPart() {
  const probe = window.__bench;
  /** Does it at the start of a frame, and answers the ms until the frame is drawn in which test() is true. */
  probe.timed = (act, test, ms = 10000) => probe.timing = new Promise((resolve, reject) => { // held: Chromium lets go of one that only it waits for
    requestAnimationFrame(() => setTimeout(() => {
      const from = performance.now();
      try { act(); } catch (err) { reject(err); return; }
      const look = () => {
        let is = false;
        try { is = test(); } catch {}
        if (is) setTimeout(() => resolve(performance.now() - from));
        else if (performance.now() - from > ms) reject(new Error(`nothing after ${ms / 1000} s`));
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }));
  });
  probe.type = (field, value) => { field.value = value; field.dispatchEvent(new Event('input', { bubbles: true })); };
  /** The line of a folder that shows all its sessions, or a few: the one with the most. What it says changes with the click. */
  probe.bigFold = () => {
    if (probe.bigFoldId) return document.getElementById(probe.bigFoldId);
    const count = (el) => Number(/\d+/.exec(el.querySelector('.sessions-more-label')?.textContent)?.[0] || 0);
    const line = [...document.querySelectorAll('.sessions-more-toggle')].sort((a, b) => count(b) - count(a))[0];
    probe.bigFoldId = line.id;
    return line;
  };
}

async function measure(run, options, appDir, label) {
  const samples = {}; // name → { ms: [], work: [] }
  const wants = (part) => options.only.includes(part);
  const profiler = createProfiler(options.profile && path.join(options.profile, label));
  const note = (name, ms, work) => { const one = samples[name] ||= { ms: [], work: [] }; one.ms.push(ms); if (work !== undefined) one.work.push(work); };
  const say = (text) => console.log(`${String(Math.round((Date.now() - run.from) / 1000)).padStart(4)} s  ${label}: ${text}`);
  let app, page;

  const start = async (userData, env = run.env, profile = createProfiler(null)) => {
    app = await BenchApp.start({ env, userData, logFile: path.join(run.root, 'app.log'), appDir, onStart: (it) => { run.app = it; } }, profile);
    page = app.page;
    return await page.eval(`__bench.seen(() => __bench.listed() >= ${options.transcripts}, 90000)`, 91000) - app.startedAt;
  };

  if (wants('first')) {
    say(`the first start, ${options.firsts} times`);
    for (let i = 0; i < options.firsts; i++) {
      const [data, userData] = ['data', 'user-data'].map((name) => path.join(run.root, `${name}-first-${i}`));
      const last = i === options.firsts - 1;
      note('first start until the list stands', await start(userData, { ...run.env, SWITCHBOARD_DATA_DIR: data }, last ? profiler : undefined));
      note('first start until the window shows something', await page.value('__bench.firstPaint()') - app.startedAt);
      if (last) await profiler.end('first');
      await app.quit();
      for (const dir of [data, userData]) fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  if (options.only.every((part) => part === 'first')) return samples;

  await start(run.userData);
  await sleep(Math.max(0, app.startedAt + 22000 - Date.now())); // what begins by itself after a start is over by then
  await app.stopSampling();
  await page.value(`(${clicksPart})()`);
  await page.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await page.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const busy = async () => (await metrics()).TaskDuration * 1000;

  /** act and test are code for the page. rest: ms that belong to it, for what it does after the picture. */
  async function once(name, act, test, { rest = 60, keep = true } = {}) {
    const before = await metrics();
    const ms = await page.eval(`__bench.timed(() => { ${act} }, () => (${test}))`, 20000);
    await sleep(rest);
    const after = await metrics();
    if (!keep) return;
    note(name, ms, (after.TaskDuration - before.TaskDuration) * 1000);
    // For --json: which part of the work the browser has, and how often it was asked for.
    for (const [what, metric] of [['layout', 'LayoutDuration'], ['style', 'RecalcStyleDuration']]) (samples[name][what] ||= []).push((after[metric] - before[metric]) * 1000);
    for (const [what, metric] of [['layouts', 'LayoutCount'], ['styles', 'RecalcStyleCount']]) (samples[name][what] ||= []).push(after[metric] - before[metric]);
  }
  async function part(name, body) {
    if (!wants(name)) return;
    say(name);
    try {
      await body(false, 3); // what a first time fills is not what is asked here
      if (options.profile) { await profiler.begin('page', page); if (name === 'search') await profiler.begin('main', app.main); }
      await body(true, options.times);
    } catch (err) { console.log(`NOTE ${label}, ${name}: ${err.message.split('\n')[0]}`); }
    await profiler.end(name);
    await sleep(300);
  }

  await part('fold', async (keep, times) => {
    await page.value('__bench.openOlder()');
    for (let i = 0; i < times; i++) {
      for (const [name, open] of [['showing all sessions of a folder with 300', true], ['folding that folder again', false]]) {
        await once(name, '__bench.bigFold().click()', `__bench.bigFold().classList.contains('expanded') === ${open}`, { keep });
      }
    }
    await page.value(`document.querySelector('.older-fold-head:not(.collapsed)')?.click()`);
  });
  await part('search', async (keep, times) => {
    for (let i = 0; i < times; i++) {
      for (const word of [RARE_WORD, 'answer']) {
        await once(`search in the list (${word === RARE_WORD ? 'finds 7' : 'finds all'})`, `__bench.type(document.getElementById('search-input'), ${q(word)})`, 'searchMatchIds !== null', { keep });
        await page.value('clearSearch()');
        await sleep(120);
      }
    }
  });
  await part('switcher', async (keep, times) => {
    for (let i = 0; i < times; i++) {
      await once('opening the quick switcher', 'openQuickSwitcher()', `document.querySelector('.quick-switch-row')`, { keep });
      for (const typed of ['h', 'ha', 'har']) {
        await once('a letter in the quick switcher', `__bench.type(document.querySelector('.quick-switch-input'), ${q(typed)})`, 'true', { keep });
      }
      await page.value('quickSwitcher.close()');
      await sleep(60);
    }
  });
  if (!['keys', 'switch', 'menu', 'grid'].some(wants)) { app.main.ws.terminate(); return samples; }

  say(`${SESSIONS} sessions are started`);
  const show = (id) => `(() => { const row = document.querySelector('.session-item[data-session-id="${id}"]'); (row.querySelector(__bench.rowPart()) || row).click(); })()`;
  const onScreen = (id) => `__bench.showsText('${id}')`;
  for (const { id } of run.sessions) {
    await page.value(`void (document.querySelector('.session-item[data-session-id="${id}"]') || __bench.openOlder())`);
    await page.eval(`__bench.timed(() => { ${show(id)} }, () => ${onScreen(id)}, 30000)`, 31000);
    await page.waitFor('its prompt', `__bench.promptLine('${id}').startsWith('>')`, 20000);
  }
  await page.value(`document.querySelector('.older-fold-head:not(.collapsed)')?.click()`);
  await sleep(4000);

  await part('menu', async (keep, times) => {
    const row = `document.querySelector('.session-item[data-session-id="${run.sessions[0].id}"]')`;
    for (let i = 0; i < times; i++) {
      await once('opening the menu of a row', `${row}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 200 }))`, `document.querySelector('.ctx-menu, .context-menu')`, { keep });
      await page.value('closeContextMenu()');
      await sleep(30);
    }
  });
  await part('switch', async (keep, times) => {
    for (let i = 0; i < times; i++) {
      const { id } = run.sessions[i % 2];
      await once('going to another session', show(id), `${onScreen(id)} && document.activeElement === openSessions.get('${id}').terminal.textarea`, { keep, rest: 250 });
    }
  });
  await part('grid', async (keep, times) => {
    for (let i = 0; i < times; i++) {
      await once('opening the grid with 24 cards', 'toggleGridView()', `document.querySelectorAll('.grid-card').length === ${SESSIONS}`, { keep, rest: 400 });
      await once('leaving the grid', 'toggleGridView()', `!document.querySelector('.grid-card')`, { keep, rest: 400 });
    }
  });
  await part('keys', async (keep, times) => {
    const typed = run.sessions[PRINTING].id;
    const seconds = keep ? 3 + times * 2 * 0.2 : 3;
    await page.eval(`__bench.timed(() => { ${show(typed)} }, () => document.activeElement === openSessions.get('${typed}').terminal.textarea)`);
    await Promise.all(run.sessions.slice(0, PRINTING).map(({ id }) => page.eval(`window.api.sendInput('${id}', 'stream ${Math.ceil(seconds)}\\r')`)));
    await sleep(1000);
    const from = Date.now();
    const before = await busy();
    for (let i = 0, line = ''; i < (keep ? times * 2 : 5); i++) {
      if (line.length > 40) { await page.eval(`window.api.sendInput('${typed}', '\\r')`); await sleep(300); line = ''; }
      const now = await page.value(`__bench.promptLine('${typed}').trimEnd()`);
      const key = 'abcdefgh'[i % 8];
      await page.value(`__bench.after('keydown', () => __bench.promptLine('${typed}').trimEnd() === ${q(line ? now + key : `> ${key}`)}, 5000)`);
      await page.key(key, { code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0), text: key });
      const ms = await page.eval('__bench.waiting', 6000);
      if (keep) note('a key while 12 sessions print', ms);
      line += key;
      await sleep(60 + (i * 37) % 60); // not in step with what the others print
    }
    if (keep) note('the page in a second of 12 printing sessions', 1000, (await busy() - before) / (Date.now() - from) * 1000);
    await page.eval(`window.api.sendInput('${typed}', '\\r')`);
    await sleep(seconds * 1000 - (Date.now() - from) + 1500);
  });

  const errors = app.takeErrors();
  if (errors.length) console.log(`NOTE a page of ${label} reported ${errors.length} errors, the first: ${errors[0].split('\n')[0]}`);
  app.main.ws.terminate();
  return samples;
}

async function runVersion(options, appDir, label) {
  const run = makeRunFolder('switchboard-clicks-', (at) => ({
    home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'bench-bin'), runDir: at('programs'), work: at('work'),
  }));
  run.from = Date.now();
  try {
    run.word = Math.random().toString(36).slice(2, 10);
    run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
    writeStandin({ ...run, program: path.join(__dirname, 'hour-printer.js') });
    proveStandin(run);
    const data = writeData({ ...DEFAULTS, projects: 60, transcripts: options.transcripts, oneFolder: 330, sessions: SESSIONS, big: 0 }, run, Date.now());
    fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
    run.sessions = data.transcripts.filter((t) => t.role === 'session');
    return await measure(run, options, appDir, label);
  } finally { await cleanUp(run); }
}

async function main() {
  const options = parse(process.argv.slice(2));
  const results = {};
  for (const [label, dir] of [['before', options.against], ['now', options.app]]) {
    if (!dir) continue;
    results[label] = await runVersion(options, dir, label);
    if (options.json) fs.writeFileSync(options.json, JSON.stringify(results, null, 1) + '\n');
  }
  const of = (label, name, what) => summarize(results[label]?.[name]?.[what] || []);
  const cell = (s) => (s ? `${s.median.toFixed(1)}` : '–').padStart(9);
  const names = [...new Set(Object.values(results).flatMap((r) => Object.keys(r)))];
  const width = Math.max(...names.map((n) => n.length));
  console.log(`\nmedians in ms${' '.repeat(width - 13)}  ${['ms before', 'now', 'work before', 'now', 'samples'].map((h) => h.padStart(11)).join('')}`);
  for (const name of names) {
    console.log(`${name.padEnd(width)}  ${[of('before', name, 'ms'), of('now', name, 'ms'), of('before', name, 'work'), of('now', name, 'work')].map((s) => cell(s).padStart(11)).join('')}${String(of('now', name, 'ms')?.count ?? '–').padStart(11)}`);
  }
}

main().then(() => process.exit(0), (err) => { console.log(`FAIL ${err.message}`); process.exit(2); });
