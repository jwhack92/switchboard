#!/usr/bin/env node
'use strict';

// Measures how the REAL app starts, and compares checkouts of it.
//
//   node scripts/bench/start.js [--app <dir>]... [--runs 10] [--cold] [--transcripts 1100] [--projects 54] [--json <file>]
//   on Linux without a screen: xvfb-run -a node scripts/bench/start.js
//
// --app: a folder with its own node_modules and `npm run bundle:codemirror`; more
// than one is started in turn, so that a computer that gets slower slows all of them.
// --cold: the files are taken out of the memory of the system before each start,
// as after a boot. Linux, as root. Without it the first start of each is thrown away.
//
// Temporary folders, invented transcripts and a stand-in for claude, as in run.js.
// It is no test: it has no limits, and says nothing about right or wrong.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, waitFor, sleep } = require('../smoke/app');
const { smokeEnv } = require('../smoke/folders');
const { makeRunFolder, cleanUp } = require('../smoke/run-folder');
const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
const { pageProbeText } = require('./page-probe');
const { DEFAULTS } = require('./options');
const { writeData } = require('./data');

const SETTLE_MS = 1500; // the rows are there; what the page still does in the first quiet belongs to the start

function readOptions(argv) {
  const options = { apps: [], runs: 10, cold: false, transcripts: 1100, projects: 54, json: null };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].slice(2);
    if (name === 'cold') options.cold = true;
    else if (name === 'app') options.apps.push(path.resolve(argv[++i]));
    else if (name === 'json') options.json = path.resolve(argv[++i]);
    else if (['runs', 'transcripts', 'projects'].includes(name) && /^\d+$/.test(argv[i + 1])) options[name] = Number(argv[++i]);
    else throw new Error(`unknown option ${argv[i]}`);
  }
  if (!options.apps.length) options.apps.push(path.join(__dirname, '..', '..'));
  return options;
}

const middle = (all) => { const sorted = [...all].sort((a, b) => a - b); return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2; };

/** One start of an app that has its database. Answers the numbers of it by name. */
async function oneStart(run, at, session, { first = false } = {}) {
  const file = path.join(run.root, 'start.json');
  fs.rmSync(file, { force: true });
  const from = Date.now();
  const app = run.app = new App({
    env: { ...run.env, SWITCHBOARD_DATA_DIR: at.data, BENCH_START_FILE: file }, userData: at.userData, appDir: at.dir,
    logFile: path.join(run.root, 'app.log'), extraArgs: ['--require', path.join(__dirname, 'start-probe.js')],
  });
  const marks = await waitFor('the first row', () => { app.assertRunning(); return JSON.parse(fs.readFileSync(file, 'utf8')); }, 20000);
  const [page] = await app.windows(1);
  if (first) {
    await page.waitFor('every session', `cachedAllProjects.reduce((n, p) => n + p.sessions.length, 0) >= ${run.sessions}`, 60000);
    await page.eval(`window.api.getSetting('global').then((all) => window.api.setSetting('global', { ...all, restoreOnStartup: 'never' }))`);
    await sleep(4000); // the scan writes on after the last session
    await app.closeWindow(page);
    await waitFor('the app to end', () => app.exit, 20000);
    return null;
  }
  await sleep(SETTLE_MS);
  const processes = await page.eval(`new Promise((done) => {
    addEventListener('message', ({ data }) => { if (data.benchProcesses) done(data.benchProcesses); });
    postMessage('bench-processes?', '*');
  })`);
  const tab = processes.find((p) => p.type === 'Tab');
  const all = processes.reduce((sum, p) => sum + p.memoryMb, 0);
  await page.send('HeapProfiler.collectGarbage', {}, 60000);
  const { usedSize } = await page.send('Runtime.getHeapUsage');
  // From a click on a row to the echo of a key: with the program of the session, the same stand-in each time.
  await page.value(pageProbeText);
  await page.value('__bench.openOlder()');
  const clicked = Date.now();
  await page.click(`.session-item[data-session-id="${session.id}"] ${await page.value('__bench.rowPart()')}`);
  const id = JSON.stringify(session.id);
  await page.waitFor('the session', `__bench.showsText(${id}) && !!document.activeElement.closest('.terminal-container')`, 20000);
  const line = await page.value(`__bench.promptLine(${id})`);
  await page.key('a', { code: 'KeyA', keyCode: 65, text: 'a' });
  await page.eval(`__bench.seen(() => __bench.promptLine(${id}) !== ${JSON.stringify(line)}, 20000)`, 21000);
  const echoed = Date.now();
  await app.closeWindow(page);
  await waitFor('the app to end', () => app.exit, 20000);
  const since = (mark) => marks[mark] - from;
  return {
    'main.js begins, ms': since('mainBegins'),
    'the window is made, ms': since('windowMade'),
    'the first picture, ms': since('firstPicture'),
    'the first row of the list, ms': since('firstRow'),
    'a session takes keys, clicked with the first row, ms': since('firstRow') + echoed - clicked,
    'page: from its beginning until its scripts have run, ms': marks.scriptsRan - marks.pageBegins,
    'main process: from its first line to the window, ms': marks.windowMade - marks.mainBegins,
    'page with nothing open: processor, ms': tab.cpuSeconds * 1000,
    'page with nothing open: memory, MB': tab.memoryMb,
    'page with nothing open: heap after a clean-up, MB': usedSize / 2 ** 20,
    'all processes: memory, MB': all,
  };
}

async function main() {
  const options = readOptions(process.argv.slice(2));
  const run = makeRunFolder('switchboard-start-', (at) => ({
    home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'bench-bin'), runDir: at('programs'), work: at('work'),
  }));
  process.once('SIGINT', () => cleanUp(run).then(() => process.exit(2)));
  try {
    run.word = 'start';
    run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
    writeStandin(run);
    proveStandin(run);
    const data = writeData({ ...DEFAULTS, transcripts: options.transcripts, projects: options.projects, big: 0, subagents: 0, memories: 60, sessions: 2 }, run, Date.now());
    run.sessions = data.transcripts.length;
    const apps = options.apps.map((dir, i) => ({ dir, data: path.join(run.data, String(i)), userData: path.join(run.userData, String(i)), numbers: new Map() }));
    for (const at of apps) {
      for (const dir of [at.data, at.userData]) fs.mkdirSync(dir);
      await oneStart(run, at, null, { first: true });
      if (!options.cold) await oneStart(run, at, data.transcripts[0]);
    }
    for (let i = 0; i < options.runs; i++) {
      for (const at of apps) {
        if (options.cold) { execFileSync('sync'); fs.writeFileSync('/proc/sys/vm/drop_caches', '3'); }
        for (const [name, value] of Object.entries(await oneStart(run, at, data.transcripts[0]))) {
          at.numbers.set(name, [...(at.numbers.get(name) || []), value]);
        }
      }
    }
    console.log(`${run.sessions} sessions, ${options.runs} starts${options.cold ? ', with nothing in memory' : ''}: the middle (lowest to highest)`);
    apps.forEach((at, i) => console.log(`${i + 1}: ${at.dir}`));
    for (const name of apps[0].numbers.keys()) {
      console.log(name.padEnd(58) + apps.map((at) => {
        const all = at.numbers.get(name);
        return `${middle(all).toFixed(0)} (${Math.min(...all).toFixed(0)} to ${Math.max(...all).toFixed(0)})`.padStart(22);
      }).join(''));
    }
    if (options.json) fs.writeFileSync(options.json, JSON.stringify(apps.map((at) => ({ app: at.dir, numbers: Object.fromEntries(at.numbers) })), null, 1));
  } catch (err) {
    try { console.log(fs.readFileSync(path.join(run.root, 'app.log'), 'utf8').split('\n').slice(-25).join('\n')); } catch {}
    throw err;
  } finally { await cleanUp(run); }
}

main().then(() => process.exit(0), (err) => { console.log(`FAIL ${err.stack}`); process.exit(2); });
