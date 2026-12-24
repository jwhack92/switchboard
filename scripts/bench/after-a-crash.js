#!/usr/bin/env node
'use strict';

// What is left of full terminals when their page crashes, and how long it takes until all is there again.
// Runs the REAL app with invented data; claude is a stand-in (full-screens.js).
//
//   xvfb-run -a -s "-screen 0 1920x1200x24" node scripts/bench/after-a-crash.js [options]
//
//   --app <dir>       another checkout, with its own node_modules and `npm run bundle:codemirror`
//   --sessions 14     all in one window; the last is a plain terminal, the others print, by turns:
//                       colored   words in colors, as code and diffs have them
//                       wide      the same with characters of two columns and emoji
//                       busy      colored lines, and between them a status that is drawn again and again
//   --lines 10000     so many lines each
//   --rest 2500       ms between the last line and the crash
//   --sizes 1         the window gets wider when half of the lines of the plain terminal are printed
//   --how crash       or kill: the whole app is ended at once, with "Keep sessions running" on, and started again
//   --work 0          no crash: every second session goes on printing for so many seconds, and what the
//                       copies for a crash cost the page meanwhile (public/crash-copy.js) is measured, and how
//                       long 60,000 lines at once take. --slow 1: how many times the page is slowed for that
//                     or hang: the page stands still for 5 s, in which the plain terminal prints 500 lines more, and is ended
//   --json <file>     all numbers
//
// first and all: ms from the crash until the session on screen has its text, and until every one has.
// copies: MB in the main process for what it keeps of the terminals, and the memory of that process.

const fs = require('fs');
const path = require('path');
const { coloredLine } = require('../smoke/full-text');

const KINDS = ['colored', 'wide', 'busy'];
const plainLine = (n) => `${String(n).padStart(7)} the invented boat unloads crate ${n % 977}, and a gull looks on until all of it is on the quay`;

/** Line n, which begins with its number in seven columns. */
function lineOf(kind, n) {
  if (kind === 'plain') return plainLine(n);
  const line = coloredLine(n);
  if (kind === 'wide') return `\x1b[2m${String(n).padStart(7)}\x1b[0m \u6e2f\u53e3\u306e\u8239 \x1b[38;2;120;200;${n % 256}m\u8377\u7269 ${n % 977} \u{1f6a2}\x1b[0m caf\xe9 ${line.slice(0, 700).replace(/\x1b\[[\d;]*$|\x1b$/, '')}\x1b[0m`; // eslint-disable-line no-control-regex
  if (kind !== 'busy' || n % 4) return line;
  let text = line; // four rows below it, drawn five times over, as a program does that works
  for (let i = 0; i < 5; i++) text += `\x1b[?2026h\r\n${Array.from({ length: 4 }, (_, y) => `\x1b[2K\x1b[38;2;215;119;87m* Unloading ${n + i}\x1b[0m row ${y} \u2500\u2500\u2500\u2500`).join('\r\n')}\x1b[4A\r\x1b[${(n % 9) + 1}C\x1b[?2026l`;
  return `${text}\x1b[1B\x1b[J\x1b[1A`;
}
const textOf = (kind, from, count) => Array.from({ length: count }, (_, i) => lineOf(kind, from + i)).join('\r\n') + '\r\n';

module.exports = { KINDS, textOf };

const WAIT_MS = 60000;
const q = JSON.stringify;

function parse(argv) {
  const options = { app: path.join(__dirname, '..', '..'), sessions: 14, lines: 10000, rest: 2500, how: 'crash', work: 0, slow: 1, sizes: 0, json: null };
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (!(name in options) || argv[i + 1] === undefined) throw new Error(`unknown or without a value: ${argv[i]}`);
    options[name] = typeof options[name] === 'number' ? Number(argv[i + 1]) : name === 'how' ? argv[i + 1] : path.resolve(argv[i + 1]);
  }
  return options;
}

/** In the page: of each terminal its numbered lines, how many are missing or out of order, and a sum over text and colors of the last ones. */
function numbers() {
  return Object.fromEntries([...openSessions].map(([id, { terminal: { buffer: { normal } } }]) => {
    const found = { first: 0, last: 0, count: 0, faults: 0, sums: {} };
    const cell = normal.getNullCell();
    for (let y = 0; y < normal.length; y++) {
      const line = normal.getLine(y);
      const n = Number(!line.isWrapped && /^( *\d+) /.exec(line.translateToString(false, 0, 8))?.[1]);
      if (!n) continue;
      if (!found.last) found.first = n; else if (n !== found.last + 1) found.faults++;
      found.last = n;
      found.count++;
      if (n % 7) continue;
      let sum = 0;
      for (let at = y; at === y || normal.getLine(at)?.isWrapped; at++) {
        const row = normal.getLine(at);
        for (let x = 0; x < row.length; x++) { row.getCell(x, cell); sum = (sum * 31 + cell.getCode() * 7 + cell.getFgColor() + cell.getBgColor() * 3 + cell.isBold() + (cell.getCode() > 32 ? at - y : 0)) % 1000000007; }
      }
      found.sums[n] = sum;
    }
    return [id, found];
  }));
}

/** The time of these files in a profile: ms in all, and the longest at a stretch. */
function timeOf({ nodes, samples, timeDeltas }, file) {
  const parents = new Map();
  for (const node of nodes) for (const child of node.children || []) parents.set(child, node.id);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const isIn = new Map();
  const look = (id) => { if (!id) return false; if (!isIn.has(id)) isIn.set(id, byId.get(id).callFrame.url.endsWith(file) || look(parents.get(id))); return isIn.get(id); };
  let all = 0, longest = 0, stretch = 0;
  samples.forEach((id, i) => {
    const ms = (timeDeltas[i + 1] ?? 0) / 1000;
    if (look(id)) { all += ms; stretch += ms; longest = Math.max(longest, stretch); } else if (byId.get(id).callFrame.functionName !== '(garbage collector)') stretch = 0;
  });
  return { all: Math.round(all), longest: Math.round(longest * 10) / 10 };
}

async function work(options, { main, page }, sessions, { sleep, memory }) {
  for (const { id } of sessions) await page.waitFor('a full terminal', `openSessions.get(${q(id)})?.terminal.buffer.normal.length >= 10000`, WAIT_MS);
  await sleep(4000);
  const found = {};
  const longtasks = `new Promise((done) => { window.__long = []; new PerformanceObserver((list) => { for (const { duration } of list.getEntries()) __long.push(Math.round(duration)); }).observe({ type: 'longtask' }); done(1); })`;
  await page.eval(longtasks);
  await page.send('Emulation.setCPUThrottlingRate', { rate: options.slow });
  for (const one of [page, main]) { await one.send('Profiler.enable'); await one.send('Profiler.setSamplingInterval', { interval: 200 }); await one.send('Profiler.start'); }
  await sleep(options.work * 1000);
  const [{ profile: inPage }, { profile: inMain }] = [await page.send('Profiler.stop'), await main.send('Profiler.stop')];
  await main.send('Profiler.disable');
  found.page = timeOf(inPage, 'crash-copy.js');
  found.main = timeOf(inMain, 'terminal-copy.js');
  const busy = (profile) => { const idle = new Set(profile.nodes.filter((n) => ['(idle)', '(program)'].includes(n.callFrame.functionName)).map((n) => n.id)); return Math.round(profile.samples.reduce((sum, id, i) => sum + (idle.has(id) ? 0 : (profile.timeDeltas[i + 1] ?? 0) / 1000), 0)); };
  [found.pageBusy, found.mainBusy] = [busy(inPage), busy(inMain)];
  found.long = await page.eval('__long');
  await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  found.mb = await memory(main);
  const { id } = sessions[1]; // one that does not print
  found.floods = [];
  for (let i = 0; i < 5; i++) { // the last one with a profile, which makes it slower
    if (i === 4) await page.send('Profiler.start');
    const from = Date.now();
    await page.eval(`window.api.sendInput(${q(id)}, "flood 60000\\r")`);
    await page.waitFor('the flood', `(() => { const b = openSessions.get(${q(id)}).terminal.buffer.normal; for (let y = b.baseY + b.cursorY; y > b.baseY + b.cursorY - 6; y--) if (b.getLine(y).translateToString(true, 0, 8).trim() === '${60000 * (i + 1)}') return true; return false; })()`, WAIT_MS);
    if (i < 4) found.floods.push(Date.now() - from);
    await sleep(2500);
  }
  found.inFlood = timeOf((await page.send('Profiler.stop')).profile, 'crash-copy.js');
  return found;
}

async function measure(run, options, sessions) {
  const { App, waitFor, sleep } = require('../smoke/app');
  const start = async () => {
    const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(run.root, 'app.log'), inspect: true, appDir: options.app });
    const main = await app.main();
    await main.value(`Object.assign(globalThis, process.getBuiltinModule('module').createRequire(process.execPath)('electron')); 1`);
    const [page] = await app.windows(1);
    return { app, main, page };
  };
  const loaded = (page) => page.waitFor('its list', 'document.readyState === "complete" && typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce', WAIT_MS);
  // What has been let go of is counted for a moment longer.
  const memory = async (main) => {
    const look = () => main.value(`(() => { process.getBuiltinModule('v8').setFlagsFromString('--expose_gc'); process.getBuiltinModule('vm').runInNewContext('gc')(); const { heapUsed, external } = process.memoryUsage(); return Math.round((heapUsed + external) / 104857.6) / 10; })()`);
    for (let i = 0; i < 3; i++) { await look(); await sleep(300); }
    return look();
  };
  let { app, main, page } = await start();
  await loaded(page);
  if (options.how === 'kill') await page.eval(`window.api.mergeSetting('global', { keepSessionsRunning: true })`);
  const before0 = await memory(main);
  if (options.work) {
    for (const { id } of sessions) await page.eval(`openSession(sessionMap.get(${q(id)})).then(() => 1)`, WAIT_MS);
    const found = await work(options, { main, page }, sessions, { sleep, memory });
    main.ws.terminate();
    return { ...found, mb: Math.round((found.mb - before0) * 10) / 10 };
  }
  for (const { id } of sessions) await page.eval(`openSession(sessionMap.get(${q(id)})).then(() => 1)`, WAIT_MS);
  const known = await page.eval('[...openSessions.keys()]');
  await page.eval(`launchTerminalSession({ projectPath: ${q(sessions[0].cwd)} }).then(() => 1)`);
  const plain = await page.waitFor('the plain terminal', `[...openSessions.keys()].find((id) => !${q(known)}.includes(id))`, WAIT_MS);
  await page.waitFor('its prompt', `!!openSessions.get(${q(plain)}).outputMark`, WAIT_MS);
  await sleep(1000); // bash lets go of what is typed before it reads
  await page.eval(`window.api.sendInput(${q(plain)}, ${q(`node "${__filename}" --print plain ${options.lines}\r`)})`);
  const names = new Map([...sessions.map(({ id, kind }) => [id, kind]), [plain, 'plain']]);
  const reached = (where) => Promise.all([...names.keys()].map((id) => where.waitFor(`the last line of ${names.get(id)}`, `(() => { const e = openSessions.get(${q(id)}); if (!e || e.history || terminalWriteBuffers.has(${q(id)}) || e.terminal._core._writeBuffer._pendingData > 0) return false; const b = e.terminal.buffer.normal; for (let y = b.length - 1; y > b.length - 90 && y >= 0; y--) if (b.getLine(y).translateToString(true, 0, 8).trim() === '${options.lines}') return true; return false; })()`, WAIT_MS)));
  await reached(page);
  if (options.sizes) {
    await page.eval(`window.api.sendInput(${q(plain)}, "clear\\r")`);
    for (const [width, from] of [[1000, 1], [1500, options.lines / 2 + 1]]) {
      await main.value(`BrowserWindow.getAllWindows()[0].setSize(${width}, 800); 1`);
      await sleep(1500);
      await page.eval(`showSession(${q(plain)}); 1`);
      await sleep(1500);
      await page.eval(`window.api.sendInput(${q(plain)}, ${q(`node "${__filename}" --print plain ${options.lines / 2} ${from}\r`)})`);
      await sleep(2500);
    }
  }
  await sleep(options.rest);
  const was = await page.eval(`(${numbers})()`, WAIT_MS);
  const kept = { mb: Math.round((await memory(main) - before0) * 10) / 10 };
  const active = await page.eval('activeSessionId');
  if (options.how === 'hang') {
    await page.eval(`window.api.sendInput(${q(plain)}, ${q(`sleep 2; node "${__filename}" --print plain 500 ${options.lines + 1}\r`)})`);
    await sleep(500);
    page.eval('setTimeout(() => { for (;;); }); 1').catch(() => {});
    await sleep(5000);
  }
  const from = Date.now();
  if (options.how === 'hang') {
    main.value('BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer(); 1').catch(() => {});
    await waitFor('the hung page to end', () => page.closed || page.ws.readyState !== 1, 3000).catch(() => {});
    page.ws.terminate();
    app.pages.length = 0;
    await sleep(1000);
    [page] = await app.windows(1);
  } else if (options.how === 'kill') {
    await app.kill();
    ({ app, main, page } = await start());
  } else page = await app.crash(page);
  await loaded(page);
  const there = (ids) => page.waitFor('the text', `${q(ids)}.every((id) => { const e = openSessions.get(id); return e && !e.history && !terminalWriteBuffers.has(id) && !(e.terminal._core._writeBuffer._pendingData > 0) && e.terminal.buffer.normal.length > 60; })`, WAIT_MS);
  await there([active]);
  const first = Date.now() - from;
  await there([...names.keys()]);
  const all = Date.now() - from;
  await sleep(1500);
  const is = await page.eval(`(${numbers})()`, WAIT_MS);
  const rows = [...names].map(([id, kind]) => {
    const [a, b] = [was[id], is[id] || { count: 0, sums: {} }];
    const known = Object.keys(b.sums).filter((n) => n in a.sums); // not those printed while the page hung
    const same = known.filter((n) => a.sums[n] === b.sums[n]).length;
    return { kind, before: a.count, after: b.count, faults: b.faults || 0, sameLooks: known.length ? Math.round(100 * same / known.length) : 0 };
  });
  main.ws.terminate();
  return { first, all, mainMb: kept.mb, rows };
}

async function run() {
  const { smokeEnv } = require('../smoke/folders');
  const { makeRunFolder, cleanUp } = require('../smoke/run-folder');
  const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
  const { writeData } = require('./data');
  const { DEFAULTS } = require('./options');
  const options = parse(process.argv.slice(2));
  const folder = makeRunFolder('switchboard-crash-', (at) => ({ home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'bench-bin'), runDir: at('programs'), work: at('work') }));
  try {
    folder.word = Math.random().toString(36).slice(2, 10);
    folder.env = smokeEnv(process.env, { ...folder, pathDirs: pathDirs(process.env.PATH, folder.bin) });
    writeStandin({ ...folder, program: path.join(__dirname, 'full-screens.js') });
    fs.writeFileSync(path.join(folder.runDir, 'full.json'), '{}');
    proveStandin(folder);
    const data = writeData({ ...DEFAULTS, projects: 5, transcripts: 60, subagents: 0, memories: 0, sessions: options.sessions - 1, big: 0 }, folder, Date.now());
    fs.mkdirSync(path.join(folder.home, '.claude', 'sessions'), { recursive: true });
    const sessions = data.transcripts.filter((t) => t.role === 'session').map((t, i) => ({ ...t, kind: KINDS[i % KINDS.length] }));
    fs.writeFileSync(path.join(folder.runDir, 'full.json'), JSON.stringify(Object.fromEntries(sessions.map(({ id, kind }, i) => [id, { prints: options.work > 0 && i % 2 === 0, lines: options.lines, kind }]))));
    const cutOff = new Promise((_, reject) => { for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => reject(new Error('stopped'))); });
    const found = await Promise.race([measure(folder, options, sessions), cutOff]);
    if (options.json) fs.writeFileSync(options.json, JSON.stringify({ options, ...found }, null, 1) + '\n');
    if (options.work) {
      const { page, main, pageBusy, mainBusy, long, mb, floods, inFlood } = found;
      console.log(`${options.sessions - 1} full terminals, half of them printing for ${options.work} s, the page slowed ${options.slow} times; main process +${mb} MB`);
      console.log(`  the page was busy for ${pageBusy} ms, ${page.all} of them for the copies, at most ${page.longest} ms at a stretch; tasks over 50 ms: ${long.join(' ') || 'none'}`);
      console.log(`  the main process for ${mainBusy} ms, ${main.all} of them for the copies, at most ${main.longest} ms at a stretch`);
      console.log(`  60,000 lines at once: ${floods.join(' ')} ms, the copies at most ${inFlood.longest} ms at a stretch`);
      return;
    }
    console.log(`${options.sessions} terminals, ${options.lines} lines each, ${options.how}: the first after ${found.first} ms, all after ${found.all} ms; main process +${found.mainMb} MB`);
    for (const kind of [...KINDS, 'plain']) {
      const [one] = found.rows.filter((row) => row.kind === kind);
      if (one) console.log(`  ${kind.padEnd(8)} ${String(one.before).padStart(6)} lines before, ${String(one.after).padStart(6)} after, ${one.faults} out of order, ${one.sameLooks} % of them with the same colors and breaks`);
    }
  } catch (err) {
    try { console.log(fs.readFileSync(path.join(folder.root, 'app.log'), 'utf8').split('\n').slice(-12).join('\n')); } catch {}
    throw err;
  } finally { await cleanUp(folder); }
}

if (require.main === module) {
  const [flag, kind, lines, from = 1] = process.argv.slice(2);
  if (flag === '--print') process.stdout.write(textOf(kind, Number(from), Number(lines)));
  else run().then(() => process.exit(0), (err) => { console.log(`FAIL ${err.message}`); process.exit(2); });
}
