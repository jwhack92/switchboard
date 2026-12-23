#!/usr/bin/env node
'use strict';

// The longest single stop of the page and of the main process for everything that is done daily, with
// many sessions, full screens and long scrollbacks. A mean hides a stop: one of two seconds in a day of clicks
// is what is remembered. Runs the REAL app with invented data; claude is a stand-in (full-screens.js).
//
//   xvfb-run -a -s "-screen 0 1920x1200x24" node scripts/bench/stops.js [options]
//
//   --app <dir>      another checkout, with its own node_modules and `npm run bundle:codemirror`
//   --sessions 20    in three windows, most of them in the first, which is the one measured; every second one prints
//   --here 14        how many of them are in the first window
//   --slow 1,4       how many times the page is slowed; one round for each
//   --only <words>   only the actions with one of these words in their name; several with commas
//   --webgl 0        draws without WebGL. Usually SwiftShader stands in for the graphics card
//   --profile <dir>  a processor profile of each action, and its longest stretch in words
//   --trace 1        instead of a profile: style, layout and painting in the longest task of each action
//   --over 100       with --profile: only of actions with a stop from this many ms on
//   --json <file>    all numbers
//
// A stop is a task of the page of 50 ms or more, or a pause of the main process of 10 ms or more; 0 is none.
// Not a test: it has no limits. scripts/smoke/full-screens.js has one.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { sleep, waitFor } = require('../smoke/app');
const { newWindow } = require('../smoke/checks');
const { smokeEnv } = require('../smoke/folders');
const { makeRunFolder, cleanUp } = require('../smoke/run-folder');
const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
const { BenchApp } = require('./bench-app');
const { writeData } = require('./data');
const { DEFAULTS } = require('./options');
const { longestStretch, longestTask } = require('./longest-stretch');
const { createProfiler } = require('./profiler');
const { pageProbeText } = require('./page-probe');

const WAIT_MS = 300000; // a page that stands still for minutes is an answer too
// The page itself is put together without the graphics card: with SwiftShader for that too, the copy of one character waits up to a second.
const WEBGL = ['--use-gl=angle', '--use-angle=swiftshader-webgl', '--enable-unsafe-swiftshader'];
const q = JSON.stringify;
// SwiftShader draws with the processor, which a graphics card does in no time. So the page does all its work,
// and only the drawing is left out: the terminals are empty on a screenshot.
const NO_DRAWING = `for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) WebGL2RenderingContext.prototype[name] = () => {};`;

function parse(argv) {
  const options = { app: path.join(__dirname, '..', '..'), sessions: 20, here: 14, slow: '1,4', only: '', webgl: 1, profile: null, trace: 0, over: 100, json: null, transcripts: 1500, projects: 60 };
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (!(name in options) || argv[i + 1] === undefined) throw new Error(`unknown or without a value: ${argv[i]}`);
    options[name] = typeof options[name] === 'number' ? Number(argv[i + 1]) : ['slow', 'only'].includes(name) ? argv[i + 1] : path.resolve(argv[i + 1]);
  }
  return { ...options, slow: options.slow.split(',').map(Number), only: options.only.split(',').filter(Boolean) };
}

function report(what, profile) {
  const { ms, top, own } = longestStretch(profile);
  console.log(`       ${what}: ${Math.round(ms)} ms at a stretch`);
  for (const [title, all, value] of [['with what it calls', top, 'ms'], ['itself', own, 'own']]) {
    console.log(`         ${title}`);
    for (const one of all) console.log(`         ${String(Math.round(one[value])).padStart(6)}  ${one.name}`);
  }
}

async function measure(run, options, sessions, spare) {
  const say = (text) => console.log(`${String(Math.round((Date.now() - run.from) / 1000)).padStart(4)} s  ${text}`);
  const table = new Map(); // action → { [rate]: { page, main } }
  const app = await BenchApp.start({
    env: run.env, userData: run.userData, logFile: path.join(options.profile || run.root, 'app.log'), appDir: options.app,
    switches: options.webgl ? WEBGL : [], onStart: (it) => { run.app = it; },
  }, createProfiler(null));
  await app.stopSampling();
  const { page } = app;
  // A page that stands still is what is measured, not a reason to end.
  const { send } = page;
  page.send = (method, params, ms) => send.call(page, method, params, Math.max(ms || 0, WAIT_MS));
  const mine = sessions.slice(0, options.here);
  const [first, second] = mine;
  const quiet = mine.filter((_, i) => i % 2);
  let rate = 1;

  const windowAt = `process.getBuiltinModule('module').createRequire(process.execPath)('electron').BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id)[0]`;
  const inMain = (code) => app.main.value(`void ${windowAt}.${code}`);
  const list = `__bench.listed() >= ${options.transcripts}`;
  const onScreen = (id) => `__bench.showsText('${id}')`;
  const row = (id) => `.session-item[data-session-id="${id}"]`;
  const showRow = (id) => page.value(`(() => { if (!document.querySelector(${q(row(id))})) __bench.openOlder(); })()`, WAIT_MS);
  const clickRow = async (id) => { await showRow(id); await page.click(`${row(id)} .session-summary`, 'the row'); };
  const until = (what, test) => page.waitFor(what, test, WAIT_MS);
  const key = (name, code, keyCode, modifiers = 0) => page.key(name, { code, keyCode, modifiers });
  const tab = (name) => page.click(`.sidebar-tab[data-tab="${name}"]`, `the tab ${name}`);
  const back = async () => { await tab('sessions'); await page.eval(`showSession(${q(first.id)}); 1`, WAIT_MS); await until('the terminal', onScreen(first.id)); };

  /** Until the page has had no stop for a while: what an action sets off can come late. */
  async function settled(from, ms = 700) {
    await waitFor('the page to be at rest', async () => {
      const last = await page.value(`(__bench.pauses.filter((p) => p.ms >= 100).at(-1)?.at || 0)`, WAIT_MS);
      return Date.now() - Math.max(from, last) > ms;
    }, WAIT_MS);
  }
  const longest = async (where, from) => {
    const pauses = (await where.value('__bench.pauses', WAIT_MS)).filter((p) => p.at >= from).map((p) => p.ms);
    return Math.round(Math.max(0, ...pauses));
  };

  async function action(name, body, { after } = {}) {
    if (options.only.length && !options.only.some((word) => name.includes(word))) return;
    await sleep(200);
    if (options.profile && !options.trace) {
      await page.send('Profiler.enable');
      await page.send('Profiler.setSamplingInterval', { interval: 1000 });
      await page.send('Profiler.start', {}, WAIT_MS);
    }
    const events = [];
    if (options.trace) {
      page.onEvent = (method, params) => { if (method === 'Tracing.dataCollected') events.push(...params.value); if (method === 'Tracing.tracingComplete') page.traced = true; };
      page.traced = false;
      await page.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline', transferMode: 'ReportEvents' });
    }
    const from = Date.now();
    let failed = null;
    try { await body(); } catch (err) { failed = err.message.split('\n')[0]; }
    await settled(Date.now()).catch((err) => { failed ||= err.message; });
    const [ofPage, ofMain] = [await longest(page, from), await longest(app.main, from)];
    if (options.trace) {
      await page.send('Tracing.end');
      await waitFor('the trace', () => page.traced, WAIT_MS);
      page.onEvent = null;
      const { ms, parts } = longestTask(events);
      if (ofPage >= options.over) console.log(`       ${name}, ${rate}x: ${Math.round(ms)} ms in one task\n${parts.slice(0, 14).map((part) => `         ${String(Math.round(part.ms)).padStart(6)}  ${part.name}, ${part.count}`).join('\n')}`);
    }
    if (options.profile && !options.trace) {
      const { profile } = await page.send('Profiler.stop', {}, WAIT_MS);
      if (ofPage >= options.over) {
        fs.writeFileSync(path.join(options.profile, `${name.replace(/\W+/g, '-')}-${rate}x.cpuprofile`), JSON.stringify(profile));
        report(`${name}, ${rate}x`, profile);
      }
    }
    if (!table.has(name)) table.set(name, {});
    table.get(name)[rate] = { page: ofPage, main: ofMain, failed };
    say(`${name}: ${ofPage} ms, main ${ofMain} ms${failed ? `. NOTE ${failed}` : ''}`);
    if (after) await after();
  }

  async function round() {
    const setting = (patch) => page.eval(`window.api.mergeSetting('global', ${q(patch)}).then(() => 1)`, WAIT_MS);
    await page.eval(`showSession(${q(first.id)}); 1`, WAIT_MS);
    await settled(Date.now());

    await action('nothing, others print', () => sleep(3000));
    await action('switch by click', async () => { for (const { id } of mine) { await clickRow(id); await until('it', onScreen(id)); await sleep(150); } });
    await action('switch by key', async () => { for (let i = 0; i < mine.length; i++) { await key(']', 'BracketRight', 221, 10); await sleep(250); } });
    const openSpare = () => page.eval(`void openSession(sessionMap.get(${q(spare.id)})); 1`);
    await action('open an old session', async () => { await openSpare(); await until('it', onScreen(spare.id)); await sleep(1500); });
    await action('stop it', async () => {
      await page.click('#terminal-stop-btn', 'Stop');
      await sleep(900); // a click sooner than this is taken for a slip (dialogs.js)
      await page.sayYes();
      await until('its end', `!openSessions.has(${q(spare.id)})`);
    });
    await action('start it again', async () => { await openSpare(); await until('it', onScreen(spare.id)); await sleep(1500); }, {
      after: async () => { await page.eval(`window.api.stopSession(${q(spare.id)}); 1`, WAIT_MS); await until('its end', `!openSessions.has(${q(spare.id)}) || openSessions.get(${q(spare.id)}).closed`); await sleep(500); },
    });
    await page.eval(`showSession(${q(first.id)}); 1`, WAIT_MS);
    await action('grid on', async () => { await key('G', 'KeyG', 71, 10); await until('the cards', `document.querySelectorAll('.grid-card').length >= ${mine.length}`); await sleep(1000); });
    await action('grid, scrolled to its end', async () => { for (let i = 0; i < 8; i++) { await page.value(`void terminalsEl.scrollBy(0, 400)`, WAIT_MS); await sleep(100); } });
    await action('grid, the window smaller', async () => { await inMain('setSize(1200, 700)'); await sleep(900); await inMain('setSize(1500, 840)'); await sleep(600); });
    await action('grid off', async () => { await key('G', 'KeyG', 71, 10); await until('no cards', `!document.querySelector('.grid-card')`); await sleep(500); });
    await action('the window smaller', async () => { await inMain('setSize(1200, 700)'); await sleep(900); });
    await action('switch in the smaller window', async () => { for (const { id } of mine) { await clickRow(id); await until('it', onScreen(id)); await sleep(150); } });
    await action('the window larger', async () => { await inMain('setSize(1500, 840)'); await sleep(900); });
    await action('another font size', async () => { await setting({ terminalFontSize: 14 }); await sleep(800); });
    await action('switch with another font size', async () => { for (const { id } of mine) { await clickRow(id); await until('it', onScreen(id)); await sleep(150); } }, { after: () => setting({ terminalFontSize: 12 }) });
    await action('another terminal theme', async () => { await page.eval(`_applyTerminalTheme(Object.keys(TERMINAL_THEMES).find((name) => name !== currentThemeName)); 1`, WAIT_MS); await sleep(800); });
    await action('light instead of dark', async () => { await setting({ look: 'light' }); await sleep(1200); }, { after: async () => { await setting({ look: 'dark' }); await sleep(1500); } });
    await action('another size of the app', async () => { await setting({ uiScale: 1.25 }); await page.eval('window.api.setZoomFactor(1.25); 1'); await sleep(1000); }, { after: async () => { await setting({ uiScale: 1 }); await page.eval('window.api.setZoomFactor(1); 1'); await sleep(1000); } });
    await action('search in the list', async () => {
      await page.click('#search-input', 'the search box');
      for (const ch of 'harbor') { await page.key(ch, { code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch }); await sleep(120); }
      await until('the hits', 'searchMatchIds !== null');
      await sleep(500);
    });
    await action('the search ends', async () => { await page.escape(); await until('the list', 'searchMatchIds === null'); });
    await action('the older sessions open', async () => { await page.value(`void document.querySelector('.older-fold-head')?.click()`, WAIT_MS); await sleep(500); });
    await action('the older sessions close', async () => { await page.value(`void document.querySelector('.older-fold-head:not(.collapsed)')?.click()`, WAIT_MS); await sleep(500); });
    await action('filter Running', async () => {
      const toggle = () => page.eval(`(async () => { document.getElementById('view-menu-btn').click(); await new Promise((r) => setTimeout(r, 200)); [...document.querySelectorAll('.ctx-item')].find((el) => el.textContent.trim().startsWith('Running')).click(); closeOpenMenus(); })().then(() => 1)`, WAIT_MS);
      await toggle(); await sleep(500); await toggle(); await sleep(300);
    });
    await action('Projects tab', async () => { await tab('projects'); await until('the projects', `document.querySelector('#projects-content').childElementCount > 0`); await sleep(500); }, { after: back });
    await action('Stats', async () => { await tab('stats'); await sleep(1200); }, { after: back });
    await action('Agent files', async () => { await tab('memory'); await sleep(1000); }, { after: back });
    await action('Git changes, and a file of 4,000 lines', async () => {
      await tab('projects');
      await page.value(`void selectProject(${q(run.projectId)}, { tab: 'git' })`, WAIT_MS);
      await until('the changes', `document.querySelectorAll('.git-file-row').length > 0`);
      await page.click('.git-file-row', 'the changed file');
      await sleep(1500);
    }, { after: back });
    await action('a diff of a session', async () => {
      await page.value(`void openDiffTab(${q(first.id)}, 'bench-${rate}', { oldFilePath: ${q(run.bigFile)}, newFilePath: ${q(run.bigFile)}, tabName: 'big.js', oldContent: ${'benchText(0)'}, newContent: benchText(1) })`, WAIT_MS);
      await sleep(1500);
    });
    await action('a file in the panel', async () => { await page.value(`void openFileInPanel(${q(first.id)}, ${q(run.bigFile)})`, WAIT_MS); await sleep(1500); });
    await action('switch with a panel open', async () => { for (const { id } of [second, first, mine[2], first]) { await clickRow(id); await until('it', onScreen(id)); await sleep(300); } });
    await page.value('void (closeAllDiffs(activeSessionId), hidePanel())', WAIT_MS).catch(() => {});
    await action('Message all', async () => { await key('Y', 'KeyY', 89, 10); await sleep(800); await page.escape(); });
    await action('the quick switcher', async () => { await key('P', 'KeyP', 80, 10); await sleep(300); for (const ch of 'boa') { await page.key(ch, { code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch }); await sleep(100); } await page.escape(); await page.escape(); });
    await action('Settings', async () => { await page.click('#global-settings-btn', 'Settings'); await sleep(800); await page.eval(`(document.getElementById('sv-cancel-btn') || document.getElementById('settings-close')).click()`); });
    await action('find in the terminal', async () => {
      await page.eval(`showSession(${q(second.id)}); 1`, WAIT_MS);
      await sleep(300);
      await key('f', 'KeyF', 70, 2);
      for (const ch of 'abcd') { await page.key(ch, { code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch }); await sleep(200); }
      for (let i = 0; i < 3; i++) { await page.enter(); await sleep(150); }
      await page.escape();
    });
    await action('scroll through the scrollback', async () => {
      const at = await page.value(`(() => { const b = openSessions.get(activeSessionId).element.getBoundingClientRect(); return { x: b.left + 200, y: b.top + 200 }; })()`);
      for (let i = 0; i < 20; i++) { await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at, deltaX: 0, deltaY: i < 15 ? -2000 : 6000 }, WAIT_MS); await sleep(40); }
    });
    await action('a history of 5 MB', async () => { await page.value(`void showJsonlViewer(sessionMap.get(${q(run.big.id)}))`, WAIT_MS); await until('it', `document.querySelectorAll('.jsonl-slice > *').length > 5`); await sleep(800); }, { after: back });
    // The wait of a key: from the event to the frame with its echo.
    const waits = [];
    await action('typing while another prints 5,000 lines', async () => {
      await page.eval(`showSession(${q(second.id)}); 1`, WAIT_MS);
      await sleep(500);
      await page.eval(`window.api.sendInput(${q(first.id)}, 'flood 5000\\r'); window.api.sendInput(${q(quiet[1].id)}, 'flood 5000\\r'); 1`, WAIT_MS);
      for (let i = 0; i < 12; i++) {
        const before = await page.value(`__bench.promptLine(${q(second.id)}).trimEnd()`, WAIT_MS);
        const ch = 'abcdefgh'[i % 8];
        await page.value(`__bench.after('keydown', () => __bench.promptLine(${q(second.id)}).trimEnd() !== ${q(before)}, 8000)`, WAIT_MS);
        await page.key(ch, { code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch });
        waits.push(await page.eval('__bench.waiting', WAIT_MS));
        await sleep(90);
      }
    });
    if (waits.length) table.set('  the longest wait of a key meanwhile', { ...table.get('  the longest wait of a key meanwhile'), [rate]: { page: Math.round(Math.max(...waits)), main: 0 } });
    await action('5,000 lines in the one on screen', async () => { await page.eval(`window.api.sendInput(${q(second.id)}, '\\rflood 5000\\r'); 1`, WAIT_MS); await sleep(3000); });
    await action('back after a long time in the background', async () => {
      await page.send('Emulation.setFocusEmulationEnabled', { enabled: false }); // with it a page is never hidden
      await inMain('hide()');
      await until('the page to know that it is hidden', 'document.hidden');
      await page.eval(`(() => { for (const id of ${q(mine.map(({ id }) => id))}) window.api.sendInput(id, '\\rflood 3000\\r'); })(); 1`, WAIT_MS);
      await sleep(4000);
      await inMain('show()');
      await until('the page to be seen', '!document.hidden');
      await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await sleep(1000);
    });
    await action('a session moves to another window and back', async () => {
      const [here, there] = [await page.eval('_getMyWindowId()'), await app.pages[1].eval('_getMyWindowId()')];
      await page.eval(`moveSessionTo(${q(second.id)}, ${there}).then(() => 1)`, WAIT_MS);
      await app.pages[1].waitFor('it there', `openSessions.has(${q(second.id)})`, WAIT_MS);
      await sleep(1000);
      await app.pages[1].eval(`moveSessionTo(${q(second.id)}, ${here}).then(() => 1)`, WAIT_MS);
      await until('it here', `openSessions.has(${q(second.id)})`);
      await sleep(1000);
    });
    await action('a reload', async () => {
      const count = await page.value('openSessions.size');
      await page.eval('window.beforeReload = true');
      await page.send('Page.reload');
      await until('the page', '!window.beforeReload && typeof openSessions !== "undefined" && !!window.__bench');
      await until('its sessions', `openSessions.size >= ${count} && !!activeSessionId`);
      await sleep(3000);
      await page.value('void (window.benchText = (more) => Array.from({ length: 4000 }, (_, i) => `const boat${i} = harbor(${i % 7 ? i : i + more}, "crate");`).join("\\n"))');
    });
    await action('switch after the reload', async () => { for (const { id } of mine) { await clickRow(id); await until('it', onScreen(id)); await sleep(150); } });
  }

  say('the list');
  await page.eval(`__bench.seen(() => ${list}, ${WAIT_MS})`, WAIT_MS + 1000);
  await page.value(NO_DRAWING);
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `${NO_DRAWING}${pageProbeText}` });
  await page.value('void (window.benchText = (more) => Array.from({ length: 4000 }, (_, i) => `const boat${i} = harbor(${i % 7 ? i : i + more}, "crate");`).join("\\n"))');
  await inMain('setBounds({ x: 0, y: 0, width: 1500, height: 840 })');
  for (let n = 2; n <= 3; n++) { await newWindow(page); await app.windows(n); await app.pages.at(-1).waitFor('its list', 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce', WAIT_MS); await app.pages.at(-1).value(NO_DRAWING + pageProbeText); }
  say(`${sessions.length} sessions start`);
  const rest = sessions.slice(options.here);
  const startFrom = Date.now();
  if (options.profile) for (const one of [page, app.main]) { await one.send('Profiler.enable'); await one.send('Profiler.start'); }
  const started = Promise.all(app.pages.map(async (where, i) => {
    for (const { id } of i ? rest.filter((_, n) => n % 2 === i - 1) : mine) {
      await where.eval(`openSession(sessionMap.get(${q(id)})).then(() => 1)`, WAIT_MS);
      await where.waitFor('its text', `openSessions.get(${q(id)})?.terminal.buffer.active.length > 5000`, WAIT_MS);
    }
  }));
  try { await started; } finally {
    say(`they started: longest stop of the page ${await longest(page, startFrom)} ms, of main ${await longest(app.main, startFrom)} ms`);
    if (options.profile) {
      for (const [name, one] of [['page', page], ['main', app.main]]) {
        const { profile } = await one.send('Profiler.stop', {}, WAIT_MS);
        fs.writeFileSync(path.join(options.profile, `start-${name}.cpuprofile`), JSON.stringify(profile));
        report(`start, ${name}`, profile);
      }
    }
  }
  run.projectId = await page.eval(`window.api.createProject({ name: 'Bench', folders: [{ path: ${q(run.repo)}, mode: 'in-place' }] }).then((made) => made.id || made.project?.id)`, WAIT_MS);
  await page.eval('loadProjects().then(() => 1)', WAIT_MS);
  await sleep(3000);
  const { cols, rows } = await page.value(`(({ cols, rows }) => ({ cols, rows }))(openSessions.get(activeSessionId).terminal)`);
  const contexts = await page.value('webglPool.size');
  say(`ready: ${cols}x${rows}, ${contexts} terminals with WebGL in the first window`);

  for (rate of options.slow) {
    say(`slowed ${rate}x`);
    await page.send('Emulation.setCPUThrottlingRate', { rate }, WAIT_MS);
    await round();
    await page.send('Emulation.setCPUThrottlingRate', { rate: 1 }, WAIT_MS);
  }
  if (options.profile) await page.screenshot(path.join(options.profile, 'end.png')).catch(() => {});
  for (const line of app.takeErrors().slice(0, 5)) console.log(`NOTE ${line.split('\n')[0]}`);
  app.main.ws.terminate();
  return table;
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.profile) fs.mkdirSync(options.profile, { recursive: true });
  const run = makeRunFolder('switchboard-stops-', (at) => ({
    home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'bench-bin'), runDir: at('programs'), work: at('work'),
  }));
  run.from = Date.now();
  try {
    run.word = Math.random().toString(36).slice(2, 10);
    run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
    writeStandin({ ...run, program: path.join(__dirname, 'full-screens.js') });
    fs.writeFileSync(path.join(run.runDir, 'full.json'), '{}');
    proveStandin(run);
    const data = writeData({ ...DEFAULTS, projects: options.projects, transcripts: options.transcripts, sessions: options.sessions + 1, big: 1, bigMb: 5 }, run, Date.now());
    fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
    const sessions = data.transcripts.filter((t) => t.role === 'session');
    run.big = data.transcripts.find((t) => t.role === 'big');
    const spare = sessions.pop();
    fs.writeFileSync(path.join(run.runDir, 'full.json'), JSON.stringify(Object.fromEntries(sessions.map(({ id }, i) => [id, { prints: i % 2 === 0 }]))));
    run.repo = sessions[0].cwd;
    run.bigFile = path.join(run.repo, 'big.js');
    const text = (more) => Array.from({ length: 4000 }, (_, i) => `const boat${i} = harbor(${i % 7 ? i : i + more}, "crate");`).join('\n');
    const git = (...args) => execFileSync('git', ['-c', 'user.name=Bench', '-c', 'user.email=bench@example.invalid', '-c', 'commit.gpgSign=false', ...args], { cwd: run.repo, env: run.env, stdio: 'pipe' });
    fs.writeFileSync(run.bigFile, text(0));
    git('init', '-q'); git('add', '.'); git('commit', '-q', '-m', 'Open the harbor');
    fs.writeFileSync(run.bigFile, text(1));
    const cutOff = new Promise((_, reject) => { for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => reject(new Error('stopped'))); });
    const table = await Promise.race([measure(run, options, sessions, spare), cutOff]);
    const width = Math.max(...[...table.keys()].map((name) => name.length));
    console.log(`\nlongest stop in ms${' '.repeat(Math.max(0, width - 18))}  ${options.slow.map((rate) => `page ${rate}x    main`.padStart(17)).join('')}`);
    for (const [name, all] of table) console.log(`${name.padEnd(width)}  ${options.slow.map((rate) => (all[rate] ? `${String(all[rate].page).padStart(7)}${String(all[rate].main).padStart(8)}${all[rate].failed ? ' !' : '  '}` : '–').padStart(17)).join('')}`);
    if (options.json) fs.writeFileSync(options.json, JSON.stringify({ options, table: Object.fromEntries(table) }, null, 1) + '\n');
  } catch (err) {
    if (options.profile) for (const [i, page] of (run.app?.pages || []).entries()) await page.screenshot(path.join(options.profile, `failed-${i}.png`)).catch(() => {});
    throw err;
  } finally { await cleanUp(run); }
}

main().then(() => process.exit(0), (err) => { console.log(`FAIL ${err.message}`); process.exit(2); });
