#!/usr/bin/env node
'use strict';

// Measures the REAL app with the data of a heavy user.
//
//   npm run bench [-- <options>]          on Linux without a screen: xvfb-run -a npm run bench
//
//   --app <dir>       another checkout to measure, with its own npm ci and `npm run bundle:codemirror`
//   --json <file>     where the numbers go as well (default: switchboard-bench.json in the temporary folder)
//   --profile <dir>   also write processor profiles there
//   --only sessions   one start, then only what the sessions do: about a minute
//   --only grid       one start, then only typing beside busy sessions: with one on screen, and with all of them
//                     in the grid. Ten of them: --sessions 11 --printing 10
//   --only window     one start, then the grid opened and left, the window made narrower and wider, and hidden
//   --only main       two starts, then what holds the main process up, part by part (main-thread.js): some minutes.
//                     The measurement of the heaviest use: --transcripts 2000 --projects 60 --big-mb 100
//                     --subagents 3000 --sessions 20 --printing 3 --writing 20 --idle-seconds 120
//   --switches "<a> <b>"   for Electron. Without a graphics card a page draws without WebGL, which few users do. With it:
//                     "--ignore-gpu-blocklist --use-angle=swiftshader --enable-unsafe-swiftshader"
//   --runs 3  --projects 25  --transcripts 1200  --big 3  --big-mb 60  --subagents 300  --memories 300
//   --sessions 8  --printing 4  --writing 4  --work-seconds 30  --idle-seconds 20
//   --print-every 16  milliseconds between two prints of 12 lines: 16 is a flood, 200 a session that writes an answer
//
// Like the smoke check, whose parts it uses, it has temporary folders only,
// invented transcripts, and a stand-in for claude: the real one never runs. It
// listens and clicks from outside (main-probe.js, page-probe.js); the app has no
// code for it.
//
// Each run starts the app without a database and then with the one that start
// has made. "Quiet" is the first quiet after the start; the scan for the Tokens
// view comes some seconds later. The last start goes on: nothing happens,
// transcripts change, the sessions run, long histories open, a search. The files
// are in the memory of the system by then, so a first start after a boot is
// slower than these.
//
// This is not a test: it has no limits, and says nothing about right or wrong.
// Exits 2 when it could not run to its end; what could not be measured is in
// the table.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { waitFor, sleep } = require('../smoke/app');
const { smokeEnv } = require('../smoke/folders');
const { makeRunFolder, isAlive, programs, cleanUp } = require('../smoke/run-folder');
const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
const { BenchApp } = require('./bench-app');
const { writeData, moreLines, RARE_WORD } = require('./data');
const { summarize, longestPerWindow, quietAt, formatTable } = require('./numbers');
const { parseOptions, RARE } = require('./options');
const { createProfiler } = require('./profiler');
const { measureWindow } = require('./grid-more');
const { prepareMain, measureMain, formatParts } = require('./main-thread');

const TOTAL_MS = 600000;
const ANSWER_MS = 45000;
const QUIET_MS = 3500; // longer than the 3 s after which main.js opens the token store: before that it is not yet quiet
const TOKEN_SCAN_MS = 14500; // the scan for the Tokens view starts 10 s after that (token-usage.js), in the quiet
const SETTLE_MS = 700; // for what a page reports late, and for a change to be read by all that want it

/** The numbers in the order they were first asked for. */
class Numbers {
  constructor() { this.byName = new Map(); }
  of(name, unit) {
    if (!this.byName.has(name)) this.byName.set(name, { name, unit, samples: [] });
    return this.byName.get(name);
  }
  add(name, unit, ...samples) { this.of(name, unit).samples.push(...samples); }
  /** A number that does not come is noted, and the run goes on. */
  async measure(name, unit, body) {
    const metric = this.of(name, unit);
    try { metric.samples.push(await body()); } catch (err) {
      metric.misses = (metric.misses || 0) + 1;
      metric.missing = err.message.split('\n')[0].replace(/^Error: /, '');
    }
  }
  list() { return [...this.byName.values()]; }
}

/** What a whole run does with the sessions. */
const ORDER = ['changes', 'sessions', 'watch', 'work', 'histories', 'searches'];

/** Also what the error says when the run is cut off. */
function phase(run, name) {
  run.now = name;
  console.log(`${String(Math.round((Date.now() - run.from) / 1000)).padStart(4)} s  ${name}`);
}

const row = (transcript) => `.session-item[data-session-id="${transcript.id}"]`;
const quoted = JSON.stringify;

async function runAll(run, options, data, numbers) {
  const { runs, workSeconds, idleSeconds } = options;
  const profiler = createProfiler(options.only !== 'main' && options.profile && path.resolve(options.profile)); // main-thread.js has its own
  const byRole = (role) => data.transcripts.filter((t) => t.role === role);
  const sessions = byRole('session');
  const start = () => {
    if (run.over) throw new Error('the run is over'); // it was cut off, and is being cleaned up
    return BenchApp.start({
      env: run.env, userData: run.userData, logFile: path.join(run.root, 'app.log'), appDir: run.appDir,
      switches: options.switches ? options.switches.split(' ') : undefined,
      onStart: (app) => { run.app = app; },
    }, profiler);
  };
  let app, page;

  /** The longest pauses of the main process and of the page. windows: samples per call. */
  async function pauses(when, from, to, windows = 1) {
    const window = { from, to, windows };
    numbers.add(`main process, longest pause ${when}`, 'ms', ...longestPerWindow(await app.main.value('__bench.pauses'), window));
    numbers.add(`page, longest pause ${when}`, 'ms', ...longestPerWindow(await page.value('__bench.pauses'), window));
  }

  async function memory(when) {
    const processes = await app.processes();
    const sum = (list) => list.reduce((total, p) => total + p.memoryMb, 0);
    numbers.add(`memory of the main process ${when}`, 'MB', sum(processes.filter((p) => p.type === 'Browser')));
    numbers.add(`memory of the page ${when}`, 'MB', ...processes.filter((p) => p.type === 'Tab').map((p) => p.memoryMb));
    numbers.add(`memory of all processes ${when}`, 'MB', sum(processes));
  }

  async function startAndSettle(which) {
    phase(run, `the start with ${which}`);
    app = await start();
    ({ page } = app);
    const since = (at) => at - app.startedAt;
    const as = `(${which})`;
    await numbers.measure(`start to first window ${as}`, 'ms', async () => {
      await page.waitFor('the first picture', '__bench.firstPaint()');
      return since(await page.value('__bench.firstPaint()'));
    });
    await numbers.measure(`start to full list ${as}`, 'ms', async () => since(await page.eval(
      `__bench.seen(() => __bench.listed() >= ${options.transcripts}, ${ANSWER_MS})`, ANSWER_MS + 1000)));
    await numbers.measure(`start to quiet processor ${as}`, 'ms', async () => {
      // The profiler is work too: with it the processor is never quiet.
      if (options.profile) { await sleep(QUIET_MS); throw new Error('not with --profile'); }
      return since(await waitFor('a quiet processor', () => quietAt(app.usage, { stretchMs: QUIET_MS }), ANSWER_MS));
    });
    await pauses(`during the start ${as}`, app.startedAt, Date.now());
    await memory(`after the start ${as}`);
    numbers.add('drawing the list again, as it starts', 'ms', ...await page.value('__bench.redraws(10)'));
    await page.value('__bench.openOlder()');
    numbers.add('drawing the list again, the older sessions open', 'ms', ...await page.value('__bench.redraws(10)'));
    await profiler.end(which.replace(/\W+/g, '-'));
  }

  /** Clicks, and answers how long it took until test (an expression) was true. */
  async function clickUntil(selector, test, ms = 15000) {
    await page.value(`__bench.after('click', () => ${test}, ${ms})`);
    await page.click(selector);
    return page.eval('__bench.waiting', ms + 1000);
  }
  const show = async (session) => clickUntil(`${row(session)} ${await page.value('__bench.rowPart()')}`, `__bench.showsText(${quoted(session.id)})`);

  /** From the write to the new title in the row. */
  async function change(transcript) {
    const title = `changed ${run.changes = (run.changes || 0) + 1}`;
    const at = Date.now();
    fs.appendFileSync(transcript.file, moreLines(transcript, title, at));
    return await page.eval(`__bench.seen(() => __bench.rowTitle(${quoted(transcript.id)}) === ${quoted(title)}, 15000)`, 16000) - at;
  }

  async function idle() {
    phase(run, 'nothing happens');
    const parts = 4;
    const used = async () => ({ at: Date.now(), seconds: (await app.processes()).reduce((sum, p) => sum + p.cpuSeconds, 0) });
    await app.main.value('__bench.rest()');
    let last = await used();
    for (let i = 0; i < parts; i++) {
      await sleep(idleSeconds * 1000 / parts);
      const next = await used();
      numbers.add('processor use while nothing happens', '%', 100 * 1000 * (next.seconds - last.seconds) / (next.at - last.at));
      last = next;
    }
    await app.main.value('__bench.tick()');
  }

  async function changes() {
    phase(run, 'transcripts change');
    for (const transcript of byRole('changed')) {
      await app.main.value('__bench.opened.length = 0');
      await numbers.measure('change in a transcript to its row (nothing else runs)', 'ms', () => change(transcript));
      await sleep(SETTLE_MS);
      await numbers.measure('transcripts read for one change', '', async () => new Set(await app.main.value('__bench.opened')).size);
    }
  }

  async function openSessions() {
    phase(run, 'the sessions start');
    for (const session of sessions) {
      await numbers.measure('click on a session to its text (it is started)', 'ms', () => show(session));
    }
  }

  /** What the sessions nobody looks at cost: one that prints nothing is in view, and nobody does anything. */
  async function watch() {
    const quiet = sessions[options.printing];
    if (!quiet || !options.printing) return;
    phase(run, 'one session in view, the others print');
    await show(quiet);
    await sleep(2000);
    const used = async () => ({ at: Date.now(), of: await app.processes() });
    const from = Date.now();
    let last = await used();
    for (let i = 0; i < 3; i++) {
      await sleep(4000);
      const next = await used();
      const share = (type) => {
        const sum = ({ of }) => of.filter((p) => !type || p.type === type).reduce((total, p) => total + p.cpuSeconds, 0);
        return 100 * 1000 * (sum(next) - sum(last)) / (next.at - last.at);
      };
      numbers.add('processor use of the page while others print', '%', share('Tab'));
      numbers.add('processor use of the main process while others print', '%', share('Browser'));
      numbers.add('processor use of all processes while others print', '%', share());
      last = next;
    }
    await sleep(SETTLE_MS);
    await pauses('while others print', from, Date.now(), 3);
  }

  async function work() {
    phase(run, 'the work');
    const quiet = sessions.slice(options.printing);
    const others = byRole('changed');
    const from = Date.now();
    const to = from + workSeconds * 1000;
    for (let i = 0; Date.now() < to; i++) {
      const typed = quiet.length ? quiet[i % quiet.length] : null;
      for (const session of [sessions[i % (options.printing || sessions.length)], typed]) {
        if (!session) continue;
        const from = Date.now();
        await numbers.measure('click on a running session to its text', 'ms', () => show(session));
        if (session === typed) continue;
        await sleep(150);
        await pauses('while a session that prints is shown', from, Date.now());
      }
      if (typed) {
        for (const key of 'abc') {
          await numbers.measure('key to its echo while others print', 'ms', async () => {
            await page.waitFor('the terminal to have the keyboard', `activeSessionId === ${quoted(typed.id)} && !!document.activeElement.closest('.terminal-container')`);
            const line = await page.value(`__bench.promptLine(${quoted(typed.id)})`);
            await page.value(`__bench.after('keydown', () => __bench.promptLine(${quoted(typed.id)}) === ${quoted(line + key)}, 5000)`);
            await page.key(key, { code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0), text: key });
            return page.eval('__bench.waiting');
          });
        }
      }
      if (i % 2) await numbers.measure('change in a transcript to its row (others print)', 'ms', () => change(others[i % others.length]));
      await sleep(200);
    }
    await sleep(SETTLE_MS);
    await pauses(`in ${workSeconds} s of work`, from, to, 3);
  }

  /** One key into the prompt of this session, until it stands there. */
  async function typeKey(id, key, name) {
    await numbers.measure(name, 'ms', async () => {
      const now = `__bench.promptLine(${quoted(id)}).trimEnd()`; // spaces can be left behind it
      const line = await page.value(now);
      await page.value(`__bench.after('keydown', () => ${now} === ${quoted(line + key)}, 5000)`);
      await page.key(key, { code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0), text: key });
      return page.eval('__bench.waiting', 6000);
    });
  }

  /** The same typing three times: alone on screen, in the grid, and alone again, so that a change over the time shows. */
  async function grid() {
    const { id } = sessions[options.printing];
    const keyboard = `activeSessionId === ${quoted(id)} && !!document.activeElement.closest('.terminal-container')`;
    const typing = async (where) => {
      phase(run, `typing, ${where}`);
      await page.waitFor('the terminal to have the keyboard', keyboard);
      await sleep(3000);
      const from = Date.now();
      const used = async () => (await app.processes()).reduce((sum, p) => sum + p.cpuSeconds, 0);
      const before = await used();
      for (let i = 0; i < workSeconds * 4; i++) {
        if (i % 40 === 0) { // a new line, or it would break. Its first letter cannot be told from the space before it
          await page.key('Enter', { code: 'Enter', keyCode: 13, text: '\r' });
          await sleep(500);
          await page.key('x', { code: 'KeyX', keyCode: 88, text: 'x' });
          await sleep(500);
        }
        await typeKey(id, 'abcdefgh'[i % 8], `key to its echo, ${where}`);
        await sleep(100 + (i * 37) % 90); // not in step with what the others print
      }
      numbers.add(`processor use of all processes, ${where}`, '%', 100 * 1000 * (await used() - before) / (Date.now() - from));
      await sleep(SETTLE_MS);
      await pauses(where, from, Date.now(), 5);
    };
    await show(sessions[options.printing]);
    await typing('one on screen');
    await page.value(`toggleGridView(); focusGridCard(${quoted(id)})`);
    const cards = await page.value('document.querySelectorAll(".grid-card").length');
    if (cards !== options.sessions) throw new Error(`${cards} cards in the grid instead of ${options.sessions}`);
    await typing('all in the grid');
    await memory('with all in the grid');
    await page.value('toggleGridView()');
    await typing('one on screen again');
  }

  async function histories() {
    phase(run, 'the histories');
    for (const transcript of byRole('big')) {
      const from = Date.now();
      let button = `${row(transcript)} .session-jsonl-btn`; // of an app without a menu in the row
      if (!await page.value(`!!document.querySelector(${quoted(button)})`)) {
        await page.click(`${row(transcript)} .session-more-btn`);
        await page.value(`[...document.querySelectorAll('.ctx-item')].find((el) => el.textContent.includes('Message history')).id = 'bench-messages'`);
        button = '#bench-messages';
      }
      await numbers.measure(`click to the message history of ${options.bigMb} MB`, 'ms', () => clickUntil(button,
        `jsonlViewerTitle.textContent === ${quoted(transcript.title)} && jsonlViewer.offsetParent && jsonlViewerBody.scrollHeight > jsonlViewerBody.clientHeight`, ANSWER_MS));
      await sleep(SETTLE_MS);
      await pauses('while a history opens', from, Date.now());
      await show(sessions.at(-1)).catch(() => {}); // closes the history
    }
  }

  async function searches() {
    phase(run, 'the search');
    for (const [what, word] of [['a few', RARE_WORD], ['many (the app shows 50)', 'answer']]) {
      for (let i = 0; i < 3; i++) {
        await page.value('clearSearch(); document.getElementById("search-input").focus()');
        await sleep(SETTLE_MS);
        const from = Date.now();
        await numbers.measure(`search that finds ${what}, from the last key`, 'ms', async () => {
          await page.value('__bench.after("input", () => searchMatchIds !== null, 15000)');
          await page.send('Input.insertText', { text: word });
          const took = await page.eval('__bench.waiting', 16000);
          const rows = await page.value('document.querySelectorAll(".session-item[data-session-id]").length');
          if (word === RARE_WORD && rows !== RARE) throw new Error(`${rows} rows instead of ${RARE}`);
          return took;
        });
        await sleep(SETTLE_MS);
        await pauses(`while a search finds ${what}`, from, Date.now());
      }
    }
    await page.value('clearSearch()');
  }

  if (options.only === 'main') {
    await measureMain({ run, options, data, start, phase });
    return;
  }
  const onlySessions = ['sessions', 'grid', 'window'].includes(options.only);
  if (onlySessions) await startAndSettle('empty database');
  for (let i = 0; i < runs && !onlySessions; i++) {
    for (const dir of [run.data, run.userData]) fs.rmSync(dir, { recursive: true, force: true });
    for (const dir of [run.data, run.userData]) fs.mkdirSync(dir);
    await startAndSettle('empty database');
    await app.quit();
    await startAndSettle('filled database');
    if (i < runs - 1) await app.quit();
  }
  if (!onlySessions) {
    phase(run, 'the token scan');
    const scanFrom = Date.now();
    await waitFor('the token scan to end', () => quietAt(app.usage.filter((u) => u.from >= app.startedAt + TOKEN_SCAN_MS), { stretchMs: 1500 }), ANSWER_MS);
    await pauses('during the token scan', scanFrom, Date.now());
    await app.stopSampling();
    await idle();
  } else await app.stopSampling();
  const window = async () => {
    await show(sessions[options.printing]);
    await measureWindow({ app, page, numbers, sessions, options, phase: (name) => phase(run, name) });
  };
  const parts = [['changes', changes], ['sessions', openSessions], ['window', window], ['watch', watch], ['work', work], ['grid', grid], ['histories', histories], ['searches', searches]]
    .filter(([name]) => (options.only === 'grid' ? ['sessions', 'grid'] : options.only === 'window' ? ['sessions', 'window'] : onlySessions ? ['sessions', 'watch', 'work'] : ORDER).includes(name));
  for (const [name, part] of parts) {
    await profiler.begin('main', app.main);
    await profiler.begin('page', page);
    await part();
    await profiler.end(name);
    if (name !== 'work') continue;
    await memory(`after ${workSeconds} s of work`);
    // What a clean-up takes away was only not collected yet. What stays is in use, or a leak.
    await page.send('HeapProfiler.collectGarbage', {}, 60000);
    await sleep(2000);
    const [{ memoryMb }] = (await app.processes()).filter((p) => p.type === 'Tab');
    numbers.add('memory of the page then, after a forced clean-up', 'MB', memoryMb);
  }
  phase(run, 'the end');
  const pids = programs(run).map((p) => p.pid);
  await app.quit();
  await waitFor('every program to end', () => !pids.some(isAlive), 5000);
}

/** The commit the app is at, for the file. */
function commitOf(dir) {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
}

async function main() {
  if (!['linux', 'win32'].includes(process.platform)) throw new Error('only Windows and Linux are supported');
  const options = parseOptions(process.argv.slice(2));
  const appDir = path.resolve(options.app || path.join(__dirname, '..', '..'));
  if (!fs.existsSync(path.join(appDir, 'main.js'))) throw new Error(`${appDir} is not a folder of the app`);
  if (!fs.existsSync(path.join(appDir, 'public', 'codemirror-bundle.js'))) throw new Error(`run "npm run bundle:codemirror" in ${appDir} first`);
  const json = path.resolve(options.json || path.join(os.tmpdir(), 'switchboard-bench.json'));

  const from = Date.now();
  // First of all: from here on the folder goes, whatever ends the run.
  let run = null;
  const cutOff = new Promise((_, reject) => {
    const stop = (why) => reject(new Error(`${why}, at: ${run?.now}`));
    setTimeout(stop, TOTAL_MS, `not finished after ${TOTAL_MS / 1000} s`);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop);
  });
  cutOff.catch(() => {}); // it can come before anybody waits for it
  run = makeRunFolder('switchboard-bench-', (at) => ({
    home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'bench-bin'), runDir: at('programs'), work: at('work'),
  }));
  run.appDir = appDir;
  run.from = from;
  const numbers = new Numbers();
  try {
    run.word = Math.random().toString(36).slice(2, 10);
    run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
    writeStandin({ ...run, program: path.join(__dirname, 'claude-printer.js') });
    fs.writeFileSync(path.join(run.runDir, 'printers.json'), '{}');
    proveStandin(run);
    phase(run, 'the data');
    const data = writeData(options, run, Date.now());
    if (options.only === 'main') prepareMain(data, run, Date.now());
    const printers = data.transcripts.filter((t) => t.role === 'session')
      .map((t, i) => [t.id, { file: t.file, prints: i < options.printing, writes: i < Math.max(options.printing, options.writing), every: options.printEvery }]);
    fs.writeFileSync(path.join(run.runDir, 'printers.json'), JSON.stringify(Object.fromEntries(printers)));
    const about = {
      app: appDir, commit: commitOf(appDir), when: new Date(from).toISOString(), platform: process.platform,
      processors: os.cpus().length, processor: os.cpus()[0]?.model, memoryGb: Math.round(os.totalmem() / 2 ** 30), dataMb: Math.round(data.bytes / 2 ** 20), options,
    };
    console.log(`${appDir} at ${about.commit}; ${about.dataMb} MB of transcripts, ${about.processors} processors`);
    let failed = null;
    await Promise.race([runAll(run, options, data, numbers), cutOff]).catch((err) => { failed = err.message.includes(', at: ') ? err.message : `${err.message}, at: ${run.now}`; });
    const metrics = numbers.list();
    const seconds = Math.round((Date.now() - from) / 1000);
    fs.writeFileSync(json, JSON.stringify({ about: { ...about, seconds, failed }, metrics: metrics.map((m) => ({ ...m, ...summarize(m.samples) })), parts: run.parts }, null, 2) + '\n');
    if (run.parts) console.log(formatParts(run.parts).join('\n'));
    if (metrics.length) console.log(formatTable(metrics).join('\n'));
    if (metrics.length) console.log('A pause of 0 ms: none of 10 ms or more in the main process, none of 50 ms or more in the page.');
    console.log(`${seconds} s. Numbers: ${json}`);
    if (failed) throw new Error(failed);
  } finally {
    await cleanUp(run);
  }
}

main().then(() => process.exit(0), (err) => {
  console.log(`FAIL the bench could not run to its end: ${err.message}`);
  process.exit(2);
});
