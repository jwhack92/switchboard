#!/usr/bin/env node
'use strict';

// Where the time of a reload and of a moved session goes, step by step, and how many lines are lost.
// Runs the REAL app with invented data; claude is a stand-in (full-screens.js).
//
//   xvfb-run -a -s "-screen 0 1920x1200x24" node scripts/bench/reload-steps.js [options]
//
//   --app <dir>       another checkout, with its own node_modules and `npm run bundle:codemirror`
//   --sessions 14     all in one window; every second one prints
//   --lines 10000     with so many lines each of them begins; 200 is a short scrollback
//   --slow 1,4,8      how many times the page is slowed; a reload and a move for each
//   --json <file>     all numbers
//
// All in ms. Of a reload:
//   leave    the page that goes stands still: read its terminals, send their text
//   main     the main process took the text in, and gave it out again
//   fill     the text into the new terminals; draw: the rows of them on screen
//   first    from the reload until the session on screen has its text; all: until every one has
//   stop     the longest single stop of the new page
//   lost     lines that were in a terminal before and are not after it
// Of a move there and back: stop, the longest stop of either page, lost, and back: from the start until it is whole again.

const fs = require('fs');
const path = require('path');
const { sleep, waitFor } = require('../smoke/app');
const { newWindow } = require('../smoke/checks');
const { smokeEnv } = require('../smoke/folders');
const { makeRunFolder, cleanUp } = require('../smoke/run-folder');
const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
const { BenchApp } = require('./bench-app');
const { writeData } = require('./data');
const { DEFAULTS } = require('./options');
const { createProfiler } = require('./profiler');
const { pageProbeText } = require('./page-probe');

const WAIT_MS = 600000;
const q = JSON.stringify;
// As in stops.js: SwiftShader stands in for the graphics card, and what a card does in no time is left out.
const WEBGL = ['--use-gl=angle', '--use-angle=swiftshader-webgl', '--enable-unsafe-swiftshader'];
const NO_DRAWING = `for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) WebGL2RenderingContext.prototype[name] = () => {};`;

function parse(argv) {
  const options = { app: path.join(__dirname, '..', '..'), sessions: 14, lines: 10000, slow: '1,4,8', json: null };
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (!(name in options) || argv[i + 1] === undefined) throw new Error(`unknown or without a value: ${argv[i]}`);
    options[name] = typeof options[name] === 'number' ? Number(argv[i + 1]) : name === 'slow' ? argv[i + 1] : path.resolve(argv[i + 1]);
  }
  return { ...options, slow: options.slow.split(',').map(Number) };
}

/** In every page, before its scripts: adds up what each step took. Sent as text. */
function stepProbe() {
  const steps = window.__steps = { read: 0, fill: 0, draw: 0 };
  const timed = (owner, name, step) => {
    const real = owner?.[name];
    if (typeof real !== 'function') return;
    owner[name] = function (...args) { const from = performance.now(); try { return real.apply(this, args); } finally { steps[step] += performance.now() - from; } };
  };
  addEventListener('pagehide', () => { steps.read = 0; steps.leaving = performance.now(); }, true);
  addEventListener('DOMContentLoaded', () => {
    timed(window, 'textToHandOver', 'read');
    if (typeof TerminalCarry !== 'undefined') { timed(TerminalCarry, 'take', 'read'); timed(TerminalCarry, 'give', 'fill'); }
    const create = createTerminalEntry;
    window.createTerminalEntry = (session) => {
      const entry = create(session);
      timed(entry.terminal._core._writeBuffer, '_innerWrite', 'fill');
      timed(entry.terminal._core._renderService, '_renderRows', 'draw');
      return entry;
    };
    addEventListener('pagehide', () => {
      const now = performance.now();
      localStorage.setItem('bench-leave', JSON.stringify({ leave: now - steps.leaving, read: steps.read, at: performance.timeOrigin + steps.leaving }));
    });
    const whole = (id) => { const e = openSessions.get(id); return !!e?.outputMark && !e.history && !terminalWriteBuffers.get(id)?.syncDepth && e.terminal.buffer.normal.length > e.terminal.rows; };
    window.__until = (count) => new Promise((resolve) => {
      let first = 0;
      const look = () => {
        const now = performance.timeOrigin + performance.now();
        if (!first && activeSessionId && whole(activeSessionId)) first = now;
        if (first && openSessions.size >= count && [...openSessions.keys()].every(whole)) resolve({ first, all: now });
        else setTimeout(look, 10);
      };
      look();
    });
  });
  /** Of each terminal: the number of its first line, of its last, how many there are, and how many are missing between them. */
  window.__numbers = () => Object.fromEntries([...openSessions].map(([id, { terminal: { buffer: { normal } } }]) => {
    const found = { first: 0, last: 0, count: 0, gaps: 0 };
    for (let y = 0; y < normal.length; y++) {
      const line = normal.getLine(y);
      const n = !line.isWrapped && /^( *\d+) /.exec(line.translateToString(false, 0, 8))?.[1];
      if (!n || n.length !== 7) continue;
      if (found.last) found.gaps += Math.abs(Number(n) - found.last - 1); else found.first = Number(n);
      found.last = Number(n);
      found.count++;
    }
    return [id, { ...found, isFull: normal.length >= 10000 }];
  }));
}
const PROBE = `${NO_DRAWING}${pageProbeText};(${stepProbe})()`;

/** A full terminal lets go of its oldest line for each new one: those are not lost. */
const lostOf = (before, after) => Object.entries(before).reduce((sum, [id, was]) => {
  const is = after[id];
  if (!is || !is.count) return sum + was.count;
  // A gap of before is one the program made: its first line of the rest comes behind the prompt.
  const lost = Math.max(0, is.gaps - was.gaps) + (is.isFull ? 0 : Math.max(0, is.first - was.first));
  if (lost && process.env.BENCH_TELL) console.log(JSON.stringify({ was, is }));
  return sum + lost;
}, 0);

/** In main: how long the handlers of these channels took. */
const MAIN_STEPS = `(() => {
  const { ipcMain } = process.getBuiltinModule('module').createRequire(process.execPath)('electron');
  const steps = globalThis.__steps = { main: 0 };
  const timed = (fn) => function (...args) {
    const from = performance.now(), add = () => { steps.main += performance.now() - from; };
    try { return fn.apply(this, args); } finally { add(); }
  };
  for (const name of ['text-wanted', 'leave-text', 'text-left']) for (const fn of ipcMain.listeners(name)) { ipcMain.removeListener(name, fn); ipcMain.on(name, timed(fn)); }
  const open = ipcMain._invokeHandlers?.get('open-terminal');
  if (open) ipcMain._invokeHandlers.set('open-terminal', timed(open));
  return !!open;
})()`;

async function measure(run, options, sessions) {
  const app = await BenchApp.start({ env: run.env, userData: run.userData, logFile: path.join(run.root, 'app.log'), appDir: options.app, switches: WEBGL, onStart: (it) => { run.app = it; } }, createProfiler(null));
  await app.stopSampling();
  const { page } = app;
  const longest = async (where, from) => Math.round(Math.max(0, ...(await where.value('__bench.pauses', WAIT_MS)).filter((p) => p.at >= from).map((p) => p.ms)));
  const loaded = (where) => where.waitFor('its list', 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce && !!window.__until', WAIT_MS);
  const reload = async (where) => { await where.eval('window.beforeReload = true'); await where.send('Page.reload'); await where.waitFor('the page', '!window.beforeReload', WAIT_MS); await loaded(where); };

  await page.waitFor('the list', 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce', WAIT_MS);
  if (!await app.main.value(MAIN_STEPS)) console.log('NOTE the main process is not measured');
  await newWindow(page);
  await app.windows(2);
  for (const one of app.pages) { await one.send('Page.addScriptToEvaluateOnNewDocument', { source: PROBE }); await one.waitFor('its scripts', 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce', WAIT_MS); await reload(one); }
  for (const { id } of sessions) await page.eval(`openSession(sessionMap.get(${q(id)})).then(() => 1)`, WAIT_MS);
  for (const { id } of sessions) await page.waitFor('its text', `openSessions.get(${q(id)})?.terminal.buffer.active.length >= ${Math.min(options.lines, 9000)}`, WAIT_MS);
  await sleep(2500); // the lines are packed

  const rows = [];
  for (const rate of options.slow) {
    for (const one of app.pages) await one.send('Emulation.setCPUThrottlingRate', { rate }, WAIT_MS);
    let before = await page.eval('__numbers()', WAIT_MS);
    await app.main.value('void (__steps.main = 0)');
    await page.eval('window.beforeReload = true');
    await page.send('Page.reload', {}, WAIT_MS);
    await page.waitFor('the page', '!window.beforeReload && !!window.__until', WAIT_MS);
    const { first, all } = await page.eval(`__until(${sessions.length})`, WAIT_MS);
    await sleep(1500);
    const left = JSON.parse(await page.value(`localStorage.getItem('bench-leave')`));
    const steps = await page.value('__steps');
    const row = {
      rate, leave: left.leave, read: left.read, send: left.leave - left.read, main: await app.main.value('__steps.main'),
      fill: steps.fill, draw: steps.draw, first: first - left.at, all: all - left.at, stop: await longest(page, left.at),
      lost: lostOf(before, await page.eval('__numbers()', WAIT_MS)),
    };
    const { id } = sessions[0];
    const [here, there] = [await page.eval('_getMyWindowId()'), await app.pages[1].eval('_getMyWindowId()')];
    before = { [id]: (await page.eval('__numbers()', WAIT_MS))[id] };
    await sleep(500);
    const from = Date.now();
    for (const [source, target, to] of [[page, app.pages[1], there], [app.pages[1], page, here]]) {
      await source.eval(`moveSessionTo(${q(id)}, ${to}).then(() => 1)`, WAIT_MS);
      await target.waitFor('it', `openSessions.has(${q(id)}) && !openSessions.get(${q(id)}).history && !!openSessions.get(${q(id)}).outputMark`, WAIT_MS);
    }
    row.back = Date.now() - from;
    await sleep(1000);
    row.moveStop = Math.max(await longest(page, from), await longest(app.pages[1], from));
    row.moveLost = lostOf(before, { [id]: (await page.eval('__numbers()', WAIT_MS))[id] });
    for (const name in row) row[name] = Math.round(row[name]);
    rows.push(row);
    for (const one of app.pages) await one.send('Emulation.setCPUThrottlingRate', { rate: 1 }, WAIT_MS);
  }
  for (const line of app.takeErrors().slice(0, 5)) console.log(`NOTE ${line.split('\n')[0]}`);
  app.main.ws.terminate();
  return rows;
}

async function main() {
  const options = parse(process.argv.slice(2));
  const run = makeRunFolder('switchboard-reload-', (at) => ({ home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'bench-bin'), runDir: at('programs'), work: at('work') }));
  try {
    run.word = Math.random().toString(36).slice(2, 10);
    run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
    writeStandin({ ...run, program: path.join(__dirname, 'full-screens.js') });
    fs.writeFileSync(path.join(run.runDir, 'full.json'), '{}');
    proveStandin(run);
    const data = writeData({ ...DEFAULTS, projects: 5, transcripts: 60, subagents: 0, memories: 0, sessions: options.sessions, big: 0 }, run, Date.now());
    fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
    const sessions = data.transcripts.filter((t) => t.role === 'session');
    fs.writeFileSync(path.join(run.runDir, 'full.json'), JSON.stringify(Object.fromEntries(sessions.map(({ id }, i) => [id, { prints: i % 2 === 0, lines: options.lines }]))));
    const cutOff = new Promise((_, reject) => { for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => reject(new Error('stopped'))); });
    const rows = await Promise.race([measure(run, options, sessions), cutOff]);
    const names = ['rate', 'leave', 'read', 'send', 'main', 'fill', 'draw', 'first', 'all', 'stop', 'lost', 'moveStop', 'back', 'moveLost'];
    console.log(`${options.sessions} sessions, ${options.lines} lines each\n${names.map((name) => name.padStart(9)).join('')}`);
    for (const row of rows) console.log(names.map((name) => String(row[name]).padStart(9)).join(''));
    if (options.json) fs.writeFileSync(options.json, JSON.stringify({ options, rows }, null, 1) + '\n');
  } catch (err) {
    try { console.log(fs.readFileSync(path.join(run.root, 'app.log'), 'utf8').split('\n').slice(-8).join('\n')); } catch {}
    throw err;
  } finally { await cleanUp(run); }
}

main().then(() => process.exit(0), (err) => { console.log(`FAIL ${err.message}`); process.exit(2); });
