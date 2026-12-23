#!/usr/bin/env node
'use strict';

// A whole day with twenty sessions in three windows, eight of them printing, and 1,000 old ones: how long the hands
// wait, what the REAL app uses while nothing happens, and what it keeps. Linux only, as many.js, whose data it uses.
//
//   xvfb-run -a -s "-screen 0 1920x1200x24" node scripts/bench/whole-day.js [options]
//
//   --app <dir>       another checkout, with its own npm ci and `npm run bundle:codemirror`
//   --parts hands,list,asks,rest,day   what is measured. list: the sidebar drawn again 150 times. asks: ten sessions ask at the same time, five times
//   --slow 4          the main thread of main and of each page has a quarter of a processor (root, control groups)
//   --seconds 60      how long the hands work. Eight sessions print meanwhile
//   --rest 60         seconds at rest, with the windows shown, and as many hidden. 300 for a number to report
//   --hours 2         that much work goes by, each hour in --hour-seconds 40
//   --profile <dir>   processor profiles of main and of the pages for each part
//   --trace 1         what style, layout and painting cost the first window while the hands work
//   --runs 1, --json <file>, --spread 14,3,3, --working 8, --transcripts 1000, --projects 25
//
// WebGL runs without its drawing, which SwiftShader would do with the processor (as in stops.js). Not a test: no limits.

const fs = require('fs');
const path = require('path');
const { sleep, waitFor } = require('../smoke/app');
const { heldBy } = require('../smoke/run-folder');
const { collectGarbage, entriesOf } = require('../smoke/measure');
const { grownLists } = require('../smoke/growth');
const { createProfiler } = require('./profiler');
const { holdBack } = require('./slow-threads');
const many = require('./many');

const WEBGL = '--use-gl=angle --use-angle=swiftshader-webgl --enable-unsafe-swiftshader';
const NO_DRAWING = `for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) WebGL2RenderingContext.prototype[name] = () => {};`;
const q = JSON.stringify;
const electron = `process.getBuiltinModule('module').createRequire(process.execPath)('electron')`;

function parse(argv) {
  const options = { app: path.join(__dirname, '..', '..'), parts: 'hands,list,asks,rest,day', slow: 4, seconds: 60, rest: 60, hours: 2, 'hour-seconds': 40, profile: null, trace: 0, runs: 1, json: null, spread: '14,3,3', working: 8, transcripts: 1000, projects: 25 };
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (!(name in options) || argv[i + 1] === undefined) throw new Error(`unknown or without a value: ${argv[i]}`);
    options[name] = typeof options[name] === 'number' ? Number(argv[i + 1]) : ['parts', 'spread'].includes(name) ? argv[i + 1] : path.resolve(argv[i + 1]);
    if (Number.isNaN(options[name])) throw new Error(`${argv[i]} needs a number`);
  }
  many.spreadOver(options.spread);
  return { ...options, switches: WEBGL, parts: options.parts.split(',') };
}

/** What a trace says of one page, the most first: [{ name, ms, count, elements }]. */
function sumTrace(events) {
  const sums = new Map();
  for (const e of events) {
    if (e.ph !== 'X' || !['UpdateLayoutTree', 'Layout', 'PrePaint', 'Paint', 'Layerize', 'Commit', 'FunctionCall', 'EventDispatch', 'FireAnimationFrame', 'MajorGC', 'MinorGC'].includes(e.name)) continue;
    const sum = sums.get(e.name) || { name: e.name, ms: 0, count: 0, elements: 0 };
    sum.ms += e.dur / 1000; sum.count++; sum.elements += e.args?.elementCount || 0;
    sums.set(e.name, sum);
  }
  return [...sums.values()].sort((a, b) => b.ms - a.ms);
}

/** Everything a user does all day, in turn, until the time is over. Each wait begins with the event in the window. */
async function hands(page, ids, until, note) {
  const letter = (ch) => page.key(ch, { code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch });
  const timed = async (name, type, test, act) => {
    try {
      await page.value(`__bench.after(${q(type)}, () => ${test}, 15000)`);
      await act();
      note(name, await page.eval('__bench.waiting', 16000));
      return true;
    } catch (err) { console.log(`NOTE ${name}: ${err.message.split('\n')[0]}`); return false; }
  };
  const quiet = ids.at(-1); // waits at its prompt, so its line changes by the key alone
  for (let round = 0; Date.now() < until; round++) {
    await page.click(`.session-item[data-session-id="${quiet}"] .session-summary`);
    await page.waitFor('the quiet one', `__bench.showsText('${quiet}')`, 15000);
    await sleep(250);
    for (let i = 0; i < 12; i++) {
      const ch = 'abcdefgh'[i % 8];
      await page.value(`window.__line = __bench.promptLine('${quiet}').trimEnd()`);
      await timed('a key until its letter', 'keydown', `__bench.promptLine('${quiet}').trimEnd() !== window.__line`, () => letter(ch));
      await sleep(30 + (round * 37 + i * 53) % 70); // not in step with what is drawn
    }
    await page.enter();
    const isThere = '__bench.showsText(activeSessionId) && document.activeElement === openSessions.get(activeSessionId).terminal.textarea';
    for (const [key, code, keyCode] of [['}', 'BracketRight', 221], ['{', 'BracketLeft', 219]]) {
      const before = await page.value('activeSessionId');
      await timed('the next session, by key', 'keydown', `activeSessionId !== '${before}' && ${isThere}`, () => page.key(key, { code, keyCode, modifiers: 10 }));
      await sleep(200);
    }
    const id = ids[(round * 5 + 1) % (ids.length - 1)];
    if (id !== await page.value('activeSessionId')) await timed('a click on a row, to its session', 'click', `activeSessionId === '${id}' && ${isThere}`, () => page.click(`.session-item[data-session-id="${id}"] .session-summary`));
    await sleep(200);
    const at = await page.pointAt(`.session-item[data-session-id="${id}"] .session-summary`);
    const opened = await timed('the menu of a row', 'contextmenu', `document.querySelector('.ctx-menu .ctx-item')`, async () => {
      for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'right', clickCount: 1 });
    });
    if (opened) { await sleep(80); await page.escape(); await page.waitFor('the menu to close', `!document.querySelector('.ctx-menu')`); }
    if (await timed('the quick switcher', 'keydown', `document.querySelector('.quick-switch-row')`, () => page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 }))) {
      await sleep(120);
      const word = ['boat', 'crane', 'ledger', 'signal'][round % 4];
      await page.value(`window.__rows = document.querySelector('.quick-switch-row')`);
      await timed('its first result', 'keydown', `document.querySelector('.quick-switch-row') !== window.__rows && document.querySelector('.quick-switch-row')`, () => letter(word[0]));
      for (const ch of word.slice(1)) await letter(ch);
      await sleep(150);
      for (let i = 0; i < 3 && await page.value(`!!document.querySelector('.quick-switch')`); i++) { await page.escape(); await sleep(60); }
    }
  }
}

async function scene(run, options, n, add) {
  const say = (text) => console.log(`${String(Math.round((Date.now() - run.from) / 1000)).padStart(5)} s  ${text}`);
  const app = await many.openAll(run, options, createProfiler(null), (page) => page.value(NO_DRAWING));
  const { main, pages } = app;
  const profiler = createProfiler(options.profile && path.join(options.profile, `run-${n}`));
  const processes = async () => {
    const list = (await main.value(`${electron}.app.getAppMetrics().map(({ pid, type }) => ({ pid, type }))`))
      .map(({ pid, type }) => ({ pid, kind: { Browser: 'main', Tab: 'the pages', GPU: 'the GPU process' }[type] || 'other helpers' }));
    const holder = heldBy(run);
    return holder ? [...list, { pid: holder, kind: 'the terminal helper' }] : list;
  };
  const all = [['main', main], ...pages.map((page, i) => [`window ${i + 1}`, page])];
  const profiled = async (part, body) => {
    if (options.profile) for (const [name, target] of all) await profiler.begin(name.replace(' ', '-'), target);
    try { return await body(); } finally { await profiler.end(part); }
  };
  const used = async () => { const out = {}; for (const { pid, kind } of await processes()) out[kind] = (out[kind] || 0) + many.usedBy(pid).own; return out; };
  const tellAll = (line, ones) => Promise.all(run.sessions.map(({ id }, i) => ones.has(i) && pages[many.windowOf(i)].eval(`window.api.sendInput('${id}', ${q(line + '\r')})`)));
  const everyone = new Set(run.sessions.keys());

  if (options.parts.includes('rest')) {
    await sleep(5000);
    await main.value('__bench.rest()');
    for (const how of ['shown', 'hidden']) {
      say(`at rest, windows ${how}`);
      for (const page of pages) await page.send('Emulation.setFocusEmulationEnabled', { enabled: how === 'shown' });
      await main.value(`${electron}.BrowserWindow.getAllWindows().forEach((w) => w.${how === 'shown' ? 'show' : 'hide'}())`);
      await sleep(4000);
      await profiled(`rest-${how}`, async () => {
        const [before, from] = [await used(), Date.now()];
        await sleep(options.rest * 1000);
        const [after, seconds] = [await used(), (Date.now() - from) / 1000];
        let sum = 0;
        for (const [kind, value] of Object.entries(after)) { const share = (value - (before[kind] || 0)) / seconds * 100; sum += share; add(`at rest, windows ${how}: ${kind}`, '% of a processor', share); }
        add(`at rest, windows ${how}: the whole app`, '% of a processor', sum);
      });
    }
    await main.value(`${electron}.BrowserWindow.getAllWindows().forEach((w) => w.show())`);
    for (const page of pages) await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await main.value('__bench.tick()');
    await sleep(2000);
  }

  if (options.parts.includes('day')) {
    const memory = async (when) => {
      for (const [, target] of all) { await collectGarbage(target); }
      await sleep(1500);
      const sums = {};
      for (const { pid, kind } of await processes()) sums[kind] = (sums[kind] || 0) + many.ownMb(pid);
      for (const [kind, mb] of Object.entries(sums)) add(`memory of ${kind} ${when}`, 'MB', mb);
      add(`memory of the whole app ${when}`, 'MB', Object.values(sums).reduce((a, b) => a + b, 0));
      for (const [name, target] of all) {
        add(`objects of ${name} ${when}`, 'MB', (await target.send('Runtime.getHeapUsage')).usedSize / 1048576);
        add(`entries of the lists of ${name} ${when}`, '', await entriesOf(target));
        await target.value('__bench.pauses.length = 0; if (__bench.opened) __bench.opened.length = 0'); // these are of the bench
        for (const one of await grownLists(target)) say(`${name}, ${when}, grows: ${one.kind} ${one.sizes.join(' ')}  ${one.last.slice(0, 160)}`);
      }
    };
    await memory('at the start');
    const seconds = options['hour-seconds'];
    for (let hour = 1; hour <= options.hours; hour++) {
      say(`hour ${hour}`);
      await profiled(`hour-${hour}`, async () => { await tellAll(`hour ${seconds} 60`, everyone); await sleep((seconds * 1.15 + 3) * 1000); });
      await memory(`after ${hour} h`);
    }
  }

  if (options.parts.includes('hands')) {
    say('the hands');
    const mine = run.sessions.slice(0, Number(options.spread.split(',')[0])).map((s) => s.id);
    const busy = new Set([...run.sessions.keys()].sort((a, b) => many.windowOf(b) - many.windowOf(a) || a - b).slice(0, options.working));
    await tellAll(`toil ${options.seconds + 12}`, busy);
    await sleep(6000);
    const release = options.slow > 1 ? holdBack((await processes()).filter((p) => ['main', 'the pages'].includes(p.kind)).map((p) => p.pid), options.slow) : () => {};
    const events = [];
    if (options.trace) {
      pages[0].onEvent = (method, params) => { if (method === 'Tracing.dataCollected') for (const e of params.value) events.push(e); if (method === 'Tracing.tracingComplete') pages[0].traced = true; };
      await pages[0].send('Tracing.start', { categories: 'devtools.timeline', transferMode: 'ReportEvents' });
    }
    const from = Date.now();
    try { await profiled('hands', () => hands(pages[0], mine, from + options.seconds * 1000, (name, ms) => add(name, 'ms', ms))); } finally { release(); }
    if (options.trace) {
      await pages[0].send('Tracing.end');
      await waitFor('the trace', () => pages[0].traced, 60000);
      pages[0].onEvent = null;
      const { pid } = (await processes()).filter((p) => p.kind === 'the pages')[0];
      const own = events.filter((e) => e.pid === pid);
      for (const one of sumTrace(own)) say(`${one.name}: ${one.ms.toFixed(0)} ms, ${one.count} times, ${one.elements} elements`);
      if (options.profile) fs.writeFileSync(path.join(options.profile, 'trace.json'), JSON.stringify(own));
    }
    for (const [name, target] of all) {
      const pauses = (await target.value('__bench.pauses')).filter((p) => p.at >= from).map((p) => p.ms);
      add(`${name}, longest time without an answer`, 'ms', Math.max(0, ...pauses));
      add(`${name}, times of 50 ms or more`, 'a minute', pauses.filter((ms) => ms >= 50).length * 60 / options.seconds);
      add(`${name}, times above 100 ms`, 'a minute', pauses.filter((ms) => ms > 100).length * 60 / options.seconds);
    }
  }
  if (options.parts.includes('list')) {
    const release = options.slow > 1 ? holdBack((await processes()).filter((p) => p.kind === 'the pages').map((p) => p.pid), options.slow) : () => {};
    try { for (const ms of await pages[0].value('__bench.redraws(150)', 60000)) add('drawing the list again', 'ms', ms); } finally { release(); }
  }

  if (options.parts.includes('asks')) {
    say('ten sessions ask together');
    const ten = new Set([...everyone].slice(0, 10));
    const release = options.slow > 1 ? holdBack((await processes()).filter((p) => ['main', 'the pages'].includes(p.kind)).map((p) => p.pid), options.slow) : () => {};
    const work = async () => (await pages[0].send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value * 1000;
    try {
      await profiled('asks', async () => {
        for (let i = 0; i < 5; i++) {
          const [from, before] = [Date.now(), await work()];
          await tellAll('ask', ten);
          await pages[0].waitFor('all of them to ask', 'idsNeedingYou().length >= 10', 20000);
          add('ten that ask together, until all are known', 'ms', Date.now() - from);
          await sleep(1500);
          add('ten that ask together, work of the first window', 'ms', await work() - before);
          await tellAll('rest', ten);
          await pages[0].waitFor('none of them to ask', '!idsNeedingYou().length', 20000);
          await sleep(1500);
        }
      });
    } finally { release(); }
  }
  const errors = app.takeErrors();
  if (errors.length) console.log(`NOTE ${errors.length} errors were reported, the first: ${errors[0].split('\n')[0]}`);
  if (options.profile) await pages[0].screenshot(path.join(options.profile, `run-${n}.png`)).catch(() => {});
  main.ws.terminate();
  await app.kill();
}

async function start() {
  const options = parse(process.argv.slice(2));
  if (process.platform !== 'linux') throw new Error('it runs on Linux only');
  const numbers = new Map();
  const add = (name, unit, value) => { if (!numbers.has(name)) numbers.set(name, { unit, samples: [] }); numbers.get(name).samples.push(value); };
  for (let n = 1; n <= options.runs; n++) await many.inFolder(options, 'day-printer.js', (run) => scene(run, options, n, add));
  many.showTable(numbers);
  if (options.json) fs.writeFileSync(options.json, JSON.stringify(Object.fromEntries(numbers), null, 1) + '\n');
}

start().then(() => process.exit(0), (err) => { console.log(`FAIL ${err.message}`); process.exit(2); });
