#!/usr/bin/env node
'use strict';

// Very large conversations: 200 MB, a line of 20 MB, 40,000 messages, 500 agents, one that grows by a megabyte
// a second, half a line at the end, one replaced by a shorter one, each beside one of 1 MB. Runs the REAL app
// with invented data (huge-data.js); claude never runs. Each conversation gets an app of its own.
//
//   xvfb-run -a node scripts/bench/huge.js [options]
//
//   --app <dir>      another checkout, with its own node_modules and `npm run bundle:codemirror`
//   --kinds small,big    which conversations; the names are in huge-data.js. All of them take about ten minutes
//   --only <words>   only the actions with one of these words in their name; several with commas
//   --rest 30        after closing the messages, so many seconds until the memory is read
//   --profile <dir>  a processor profile of the page and of the main process for each action with a stop over 200 ms or that takes 1.5 s
//   --json <file>    all numbers
//
// For each action: the time until something useful is there, the longest stop of the page (a task of 50 ms or
// more) and of the main process (a pause of 10 ms or more), and the most memory of each during it. Not a test: it has no limits.

const fs = require('fs');
const path = require('path');
const { sleep, waitFor } = require('../smoke/app');
const { smokeEnv } = require('../smoke/folders');
const { makeRunFolder, cleanUp } = require('../smoke/run-folder');
const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
const { BenchApp } = require('./bench-app');
const { KINDS, MB, RARE, writeHuge, grow } = require('./huge-data');
const { createProfiler } = require('./profiler');
const { longestStretch } = require('./longest-stretch');

const WAIT_MS = 30000; // longer than anybody waits
const q = JSON.stringify;
const LONG_MS = 200;

function parse(argv) {
  const options = { app: path.join(__dirname, '..', '..'), kinds: Object.keys(KINDS).join(','), only: '', rest: 30, profile: null, json: null };
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (!(name in options) || argv[i + 1] === undefined) throw new Error(`unknown or without a value: ${argv[i]}`);
    options[name] = name === 'rest' ? Number(argv[i + 1]) : ['kinds', 'only'].includes(name) ? argv[i + 1] : path.resolve(argv[i + 1]);
  }
  options.kinds = options.kinds.split(',');
  for (const kind of options.kinds) if (!KINDS[kind]) throw new Error(`there is no ${kind}. There are: ${Object.keys(KINDS).join(' ')}`);
  return { ...options, only: options.only.split(',').filter(Boolean) };
}

async function measure(run, kind, options) {
  const rows = [];
  const startedAt = Date.now();
  const app = await BenchApp.start({
    env: run.env, userData: run.userData, logFile: path.join(run.root, 'app.log'), appDir: options.app, onStart: (it) => { run.app = it; },
  }, createProfiler(null));
  await app.stopSampling();
  const { page, main } = app;
  const { send } = page;
  page.send = (method, params, ms) => send.call(page, method, params, Math.max(ms || 0, WAIT_MS));
  const { session, small } = run;
  const row = `.session-item[data-session-id="${session.id}"]`;
  const until = (what, test) => page.eval(`__bench.seen(() => ${test}, ${WAIT_MS})`, WAIT_MS + 1000).then(() => {}, (err) => { throw new Error(`${what}: ${err.message}`); });

  const memory = { main: 0, page: 0 };
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      const all = await app.processes().catch(() => []);
      const of = (type) => all.filter((p) => p.type === type).reduce((sum, p) => sum + p.memoryMb, 0);
      memory.main = Math.max(memory.main, of('Browser'));
      memory.page = Math.max(memory.page, of('Tab'));
      await sleep(150);
    }
  })();
  const now = async () => {
    const all = await app.processes();
    const of = (type) => Math.round(all.filter((p) => p.type === type).reduce((sum, p) => sum + p.memoryMb, 0));
    return { main: of('Browser'), page: of('Tab') };
  };
  const longest = async (where, from) => Math.round(Math.max(0, ...(await where.value('__bench.pauses', WAIT_MS)).filter((p) => p.at >= from).map((p) => p.ms)));

  /** body() ends when something useful is there; what still comes after that counts for the stops. */
  async function action(name, body, { always = false, settleMs = 600 } = {}) {
    if (!always && options.only.length && !options.only.some((word) => name.includes(word))) return;
    await sleep(200);
    if (options.profile) for (const where of [page, main]) { await where.send('Profiler.enable'); await where.send('Profiler.start'); }
    memory.main = memory.page = 0;
    const from = Date.now();
    let failed = null, ms = null;
    try { const took = await body(); ms = Math.round(typeof took === 'number' ? took : Date.now() - from); } catch (err) { failed = err.message.split('\n')[0]; }
    await sleep(settleMs);
    const [ofPage, ofMain] = [await longest(page, from), await longest(main, from)];
    const all = { name, ms, page: ofPage, main: ofMain, pageMb: Math.round(memory.page), mainMb: Math.round(memory.main), failed };
    rows.push(all);
    console.log(`  ${name.padEnd(42)} ${String(ms ?? '–').padStart(6)} ms   page ${String(ofPage).padStart(5)}   main ${String(ofMain).padStart(5)}   MB ${String(all.pageMb).padStart(5)} ${String(all.mainMb).padStart(5)}${failed ? `   NOTE ${failed}` : ''}`);
    if (!options.profile) return;
    for (const [what, where, stop] of [['page', page, ofPage], ['main', main, ofMain]]) {
      const { profile } = await where.send('Profiler.stop', {}, WAIT_MS);
      if (stop < LONG_MS && !(ms >= 1500 && what === 'page')) continue;
      fs.writeFileSync(path.join(options.profile, `${kind}-${name.replace(/\W+/g, '-')}-${what}.cpuprofile`), JSON.stringify(profile));
      const { ms: stretch, top } = longestStretch(profile);
      console.log(`       ${what}: ${Math.round(stretch)} ms at a stretch\n${top.slice(0, 12).map((one) => `         ${String(Math.round(one.ms)).padStart(6)}  ${one.name}`).join('\n')}`);
    }
  }

  const id = q(session.id);
  const openIt = () => page.value(`void showJsonlViewer(sessionMap.get(${id}))`);
  const shown = `historyPage && jsonlViewer.offsetParent && jsonlViewerSessionId.textContent === ${id} && document.querySelector('#jsonl-viewer-body [data-uuid]')`;
  const inView = (uuid) => `(() => { const el = document.querySelector('#jsonl-viewer-body [data-uuid="${uuid}"]'); if (!el) return false; const a = el.getBoundingClientRect(), b = jsonlViewerBody.getBoundingClientRect(); return a.bottom > b.top && a.top < b.bottom; })()`;
  const close = () => page.eval('hideAllViewers(); placeholder.style.display = ""; 1');
  const fresh = async () => { await close(); await sleep(200); await openIt(); await until('the messages', shown); await sleep(300); };
  const ask = (call) => page.eval(`window.api.${call}.then((got) => { if (got?.error) throw new Error(got.error); if (got == null) throw new Error('nothing'); return 1; })`, WAIT_MS).then(() => {});

  try {
    await action('start until its row is there', async () => {
      await until('the list', '__bench.listed() >= 2');
      await page.value('__bench.openOlder()');
      await until('its title', `sessionMap.get(${id})?.aiTitle || sessionMap.get(${id})?.name`);
      return Date.now() - startedAt;
    }, { always: true });
    await sleep(2500); // the search entries and the tokens are read behind it
    const atRest = await now();
    if (kind === 'growing') run.stopGrowing = grow(session, MB);

    await action('open the messages', async () => { await openIt(); await until('the messages', shown); });
    if (kind === 'shorter') {
      fs.writeFileSync(session.file, fs.readFileSync(small.file, 'utf8').replaceAll(small.id, session.id));
      session.first = small.first;
      session.last = small.last;
    }
    await action('to the beginning', async () => {
      await page.value(`void document.querySelector('.jsonl-earlier-start')?.click()`);
      await until('the first message', `${inView(session.first)} || historyPage.failed`);
      if (await page.value('!!historyPage.failed')) throw new Error(`says: ${await page.value(`document.querySelector('.jsonl-earlier')?.textContent`)}`);
    });
    await fresh();
    const found = `document.querySelector('#history-find .terminal-search-count')?.textContent`;
    await action('search in them, the first hit', async () => {
      await page.value(`historyFind.openAt({ find: ${q(RARE)} })`);
      await until('a hit', `/ of /.test(${found})`);
    }, { settleMs: 0 });
    await action('  until all is searched', () => until('all hits', `/ of 2$/.test(${found})`));
    await action('  another word in all of them', async () => {
      await page.value(`void ((el) => { el.value = 'lantern'; el.dispatchEvent(new Event('input')); })(document.querySelector('#history-find input'))`);
      await until('the hits', `/ of \\d{3,}$/.test(${found})`);
    });
    await close();
    await action('search of all sessions', async () => {
      await page.value('document.getElementById("search-input").focus()');
      await page.send('Input.insertText', { text: RARE });
      await until('the line under its row', `document.querySelector(${q(`${row} .session-passage`)})`);
    });
    await action('jump to the hit', async () => {
      const uuid = await page.value(`searchPassages[${id}]?.uuid`);
      await page.value(`document.querySelector(${q(`${row} .session-passage`)}).click()`);
      await until('the message', `${shown} && ${uuid ? inView(uuid) : 'true'}`);
    });
    await page.value('clearSearch()');
    await fresh();
    await page.eval(`window.api.putBookmark({ messageId: ${q(session.first)}, sessionId: ${id}, note: '', text: 'the first', at: new Date(0).toISOString() }).then((got) => { if (!got.ok) throw new Error(got.error); return 1; })`);
    await fresh();
    await action('to a bookmark on the first message', async () => {
      await page.value('HistoryMarks.openList()');
      await until('the list', `document.querySelector('.history-marks-list button')`);
      await page.value(`document.querySelector('.history-marks-list button').click()`);
      await until('the message', inView(session.first));
    });
    await fresh();
    await action('copy the last answer', async () => {
      await page.value(`[...document.querySelectorAll('#jsonl-viewer-body .jsonl-assistant > .jsonl-copy')].at(-1).click()`);
      await until('the word', `document.getElementById('history-note').textContent === 'Message copied'`);
    });
    // Opened at its end again: the bookmark is where it was left.
    await page.value(`document.getElementById('history-newest-btn').click()`);
    await sleep(700);
    await page.value(`void (window.benchOutput = [...document.querySelectorAll('#jsonl-viewer-body .jsonl-tool-result')].map((el) => [el, el.textContent.length]).sort((a, b) => b[1] - a[1])[0][0])`);
    await action('copy the longest output', async () => {
      await page.value(`document.getElementById('history-note').textContent = ''; benchOutput.querySelector('.jsonl-copy').click()`);
      await until('the word', `document.getElementById('history-note').textContent === 'Code copied'`);
    });
    await action('open the longest output', async () => {
      await page.value(`benchOutput.querySelector('.jsonl-fold-btn').click()`);
      await until('its text', 'benchOutput.getBoundingClientRect().height > 100');
    });
    await action('export', async () => {
      const target = path.join(run.root, 'exported.md');
      await main.value(`void (process.getBuiltinModule('module').createRequire(process.execPath)('electron').dialog.showSaveDialog = async () => ({ canceled: false, filePath: ${q(target)} }))`);
      await ask(`exportHistory(${id}, { title: 'x', tools: true })`);
      if (!fs.statSync(target).size) throw new Error('nothing was written');
      fs.rmSync(target);
    });
    await close();
    await action('its details: asked, said, tests', () => ask(`sessionAsked(${id})`));
    await action('its context at the end', () => ask(`sessionContextEnd(${id})`));
    await action('since you were away', () => ask(`awayRead(${id}, ${session.nowMs - 120000})`));
    await action('the files of the last turn', () => ask(`sessionTurnFiles(${id})`));
    await action('all files it changed', () => page.eval(`window.api.sessionFilesWatch(${id}, true).then(() => window.api.sessionFilesList(${id})).then(({ files }) => { if (!files.length) throw new Error('no files'); window.api.sessionFilesWatch(null, false); })`, WAIT_MS));
    await action('its agents', () => ask(`listSessionAgents(${id})`));
    await action('nothing, for five seconds', () => sleep(5000));
    await action('a reload', async () => {
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: require('./page-probe').pageProbeText });
      await page.eval('window.beforeReload = true');
      const from = Date.now();
      await page.send('Page.reload');
      await waitFor('the page', () => page.value('!window.beforeReload && typeof sessionMap !== "undefined" && !!window.__bench'), WAIT_MS);
      await until('its row', `sessionMap.get(${id})`);
      return Date.now() - from;
    }, { always: true });
    // What is kept: opened, read to its beginning, searched and closed.
    if (!options.only.length || options.only.includes('memory')) {
      const before = await now();
      await fresh();
      await page.value(`historyFind.openAt({ find: ${q(RARE)} })`);
      await until('the search', `/ of \\d+$/.test(document.querySelector('#history-find .terminal-search-count').textContent)`).catch((err) => console.log(`  NOTE ${err.message}`));
      const read = await now();
      await close();
      await sleep(options.rest * 1000);
      const after = await now();
      // What is only waiting to be collected is not kept.
      await page.send('HeapProfiler.collectGarbage');
      await main.send('HeapProfiler.collectGarbage');
      const { nodes } = await page.send('Memory.getDOMCounters');
      const heap = async (where) => Math.round((await where.send('Runtime.getHeapUsage')).usedSize / MB);
      await sleep(1000);
      const collected = await now();
      const heaps = { page: await heap(page), main: await heap(main) };
      rows.push({ name: 'memory', atRest, before, read, after, collected, heaps, nodes });
      const text = (m) => `page ${m.page}, main ${m.main}`;
      console.log(`  memory in MB: at rest ${text(atRest)}; after the reload ${text(before)}; with all read ${text(read)}; ${options.rest} s after closing ${text(after)}; after a collection ${text(collected)}, of that objects ${text(heaps)}, and ${nodes} nodes`);
    }
  } finally {
    run.stopGrowing?.();
    sampling = false;
    await sampler;
  }
  for (const line of app.takeErrors().slice(0, 5)) console.log(`  NOTE ${line.split('\n')[0]}`);
  main.ws.terminate();
  return rows;
}

async function one(kind, options) {
  const run = makeRunFolder('switchboard-huge-', (at) => ({
    home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'bench-bin'), runDir: at('programs'), work: at('work', 'harbor'),
  }));
  try {
    run.word = Math.random().toString(36).slice(2, 10);
    run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
    writeStandin(run);
    proveStandin(run);
    const nowMs = Date.now();
    run.small = writeHuge('small', { home: run.home, cwd: run.work }, nowMs);
    // Beside it always another one, so that the list is the same.
    run.session = kind === 'small' ? run.small : writeHuge(kind, { home: run.home, cwd: run.work }, nowMs);
    if (kind === 'small') writeHuge('half', { home: run.home, cwd: run.work }, nowMs);
    run.session.nowMs = nowMs;
    console.log(`\n${run.session.title} (${kind}, ${(run.session.bytes / MB).toFixed(1)} MB)`);
    const cutOff = new Promise((_, reject) => { for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => reject(new Error('stopped'))); });
    return await Promise.race([measure(run, kind, options), cutOff]);
  } finally { await cleanUp(run); }
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.profile) fs.mkdirSync(options.profile, { recursive: true });
  const all = {};
  for (const kind of options.kinds) all[kind] = await one(kind, options);
  if (options.json) fs.writeFileSync(options.json, JSON.stringify(all, null, 1) + '\n');
}

main().then(() => process.exit(0), (err) => { console.log(`FAIL ${err.message}`); process.exit(2); });
