'use strict';

// What the endurance run (endurance.js) measures after each round, and how it
// tells growth from noise. Everything is read from outside, over the debugging
// protocol: the app has no code for this.

const fs = require('fs');
const path = require('path');

const MB = 1048576;
const round1 = (n) => Math.round(n * 10) / 10;

/**
 * Counts the timers of a page from here on. Those set while the page loaded
 * are not in it, but a poll that sets itself anew is after one turn.
 */
const COUNT_TIMERS = `(() => {
  if (window.smokeTimers) return;
  const timers = window.smokeTimers = { timeouts: new Set(), intervals: new Set() };
  const { setTimeout: later, setInterval: often, clearTimeout: stopLater, clearInterval: stopOften } = window;
  window.setTimeout = (fn, ms, ...args) => {
    const id = later(() => { timers.timeouts.delete(id); if (typeof fn === 'function') fn(...args); }, ms);
    timers.timeouts.add(id);
    return id;
  };
  window.setInterval = (...args) => { const id = often(...args); timers.intervals.add(id); return id; };
  // One id space for both, as in the page itself.
  window.clearTimeout = window.clearInterval = (id) => { timers.timeouts.delete(id); timers.intervals.delete(id); stopLater(id); stopOften(id); };
})()`;

/** Call it once per window, before the first round it is measured in. */
async function preparePage(page) {
  await page.send('Performance.enable');
  await page.eval(COUNT_TIMERS);
}

/** What `count` makes of the list (`all`) of the objects with this prototype that are alive after a garbage collection. */
async function alive(target, prototype, count = 'all.length') {
  const objectGroup = 'smoke-measure';
  const { result } = await target.send('Runtime.evaluate', { expression: prototype, objectGroup });
  const { objects } = await target.send('Runtime.queryObjects', { prototypeObjectId: result.objectId, objectGroup }, 60000);
  const { result: counted } = await target.send('Runtime.callFunctionOn', {
    objectId: objects.objectId, returnByValue: true, functionDeclaration: `function () { const all = this; return ${count}; }`,
  });
  await target.send('Runtime.releaseObjectGroup', { objectGroup });
  return counted.value;
}

/**
 * The terminals of a page that are alive. Only those that were made as one: what was made from a
 * terminal with Object.create(), as searchOnScreen() does for the search, has its prototype too.
 */
const aliveTerminals = (page) => alive(page, 'Terminal.prototype', 'all.filter((it) => !(Object.getPrototypeOf(it) instanceof Terminal)).length');

/** The entries of every Map and Set together. A list by session id that nobody empties hardly shows in the size of the heap. */
async function entriesOf(target) {
  let entries = 0;
  for (const kind of ['Map', 'Set']) entries += await alive(target, `${kind}.prototype`, `all.reduce((sum, it) => { try { return sum + it.size; } catch { return sum; } }, 0)`);
  return entries;
}

/** The size of each Map and Set that a script of the page has at its top, by name. */
async function namedLists(page) {
  const { names } = await page.send('Runtime.globalLexicalScopeNames');
  return page.eval(`Object.fromEntries([${names.map((n) => `['list ${n}', typeof ${n} === 'undefined' ? null : ${n}]`)}]
    .filter(([, it]) => it instanceof Map || it instanceof Set).map(([name, it]) => [name, it.size]))`);
}

async function collectGarbage(target) {
  // The debugger itself keeps the last 1000 console messages and what is in them.
  await target.send('Runtime.discardConsoleEntries');
  // Twice: what a finalizer lets go of in the first is taken by the second.
  for (let i = 0; i < 2; i++) await target.send('HeapProfiler.collectGarbage', {}, 60000);
}

async function heapSnapshot(target, file) {
  await collectGarbage(target);
  const out = fs.createWriteStream(file);
  target.onEvent = (method, params) => { if (method === 'HeapProfiler.addHeapSnapshotChunk') out.write(params.chunk); };
  await target.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false }, 300000);
  target.onEvent = null;
  await new Promise((resolve) => out.end(resolve));
}

async function measurePage(page) {
  await collectGarbage(page);
  const metrics = Object.fromEntries((await page.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const timers = await page.eval('({ timeouts: smokeTimers.timeouts.size, intervals: smokeTimers.intervals.size })');
  return {
    heapMB: round1(metrics.JSHeapUsedSize / MB),
    nodes: metrics.Nodes,
    listeners: metrics.JSEventListeners,
    webgl: await alive(page, 'WebGL2RenderingContext.prototype', 'all.filter((it) => !it.isContextLost()).length'),
    terminals: await aliveTerminals(page),
    timers: timers.timeouts + timers.intervals,
    entries: await entriesOf(page),
    ...await namedLists(page),
  };
}

// Runs in the main process, where no name of the app is known: require is made for its folder.
const ASK_MAIN = `(() => {
  const { createRequire } = process.getBuiltinModule('module');
  const { app, BrowserWindow } = createRequire(process.execPath)('electron');
  const log = createRequire(app.getAppPath() + '/main.js')('electron-log');
  const memory = process.memoryUsage();
  const resources = {};
  for (const name of process.getActiveResourcesInfo()) resources[name] = (resources[name] || 0) + 1;
  const pages = BrowserWindow.getAllWindows().map((w) => w.webContents.getOSProcessId());
  const processes = app.getAppMetrics().map(({ pid, type, memory: m }) => ({ pid, type, mb: m.workingSetSize / 1024, isPage: pages.includes(pid) }));
  return { memory, resources, processes, log: log.transports.file.getFile().path };
})()`;

const sizeOf = (file) => { try { return fs.statSync(file).size; } catch { return 0; } };

/** Open files and inotify watches of a process, by kind. Null where there is no /proc. */
function openHandles(pid) {
  const dir = `/proc/${pid}`;
  if (!fs.existsSync(dir)) return null;
  let watches = 0;
  const fds = fs.readdirSync(`${dir}/fd`);
  for (const fd of fds) {
    try {
      if (fs.readlinkSync(`${dir}/fd/${fd}`) !== 'anon_inode:inotify') continue;
      watches += (fs.readFileSync(`${dir}/fdinfo/${fd}`, 'utf8').match(/^inotify /gm) || []).length;
    } catch { /* closed meanwhile */ }
  }
  return { fds: fds.length, watches };
}

/** How many processes are below this one. Null where there is no /proc. */
function childCount(pid) {
  if (!fs.existsSync('/proc/1')) return null;
  const parents = new Map();
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try { parents.set(Number(name), Number(/\) \S (\d+)/.exec(fs.readFileSync(`/proc/${name}/stat`, 'utf8'))[1])); } catch { /* ended meanwhile */ }
  }
  const isBelow = (child) => { for (let p = parents.get(child); p; p = parents.get(p)) if (p === pid) return true; return false; };
  return [...parents.keys()].filter(isBelow).length;
}

/** dataDir: where the app keeps its database. */
async function measureMain(main, { pid, dataDir }) {
  await collectGarbage(main);
  const { memory, resources, processes, log } = await main.eval(ASK_MAIN);
  const sum = (list) => Math.round(list.reduce((mb, p) => mb + p.mb, 0));
  const handles = openHandles(pid);
  const db = path.join(dataDir, 'switchboard.db');
  return {
    heapMB: round1(memory.heapUsed / MB),
    outsideHeapMB: round1(memory.external / MB),
    memoryMB: sum(processes.filter((p) => p.type === 'Browser')),
    pagesMB: sum(processes.filter((p) => p.isPage)),
    gpuMB: sum(processes.filter((p) => p.type === 'GPU')),
    timers: resources.Timeout || 0,
    entries: await entriesOf(main),
    watchers: (resources.FSEventWrap || 0) + (resources.StatWatcher || 0),
    watches: handles && handles.watches,
    handles: handles && handles.fds,
    children: childCount(pid),
    dbMB: round1(sizeOf(db) / MB),
    walMB: round1(sizeOf(db + '-wal') / MB),
    logKB: Math.round((sizeOf(log) + sizeOf(log.replace(/\.log$/, '.old.log'))) / 1024),
  };
}

const middle = (values) => { const s = [...values].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null; };

/**
 * One number per round. perRound is the median of the slopes between all pairs
 * of rounds, which one odd round does not move. steady goes from -1 to 1: how
 * many of the pairs go up, less those that go down. It grows when most pairs
 * go up and the sum of it is more than a hundredth of the value.
 */
function trend(values) {
  const slopes = [];
  let up = 0;
  for (let i = 0; i < values.length; i++) {
    for (let j = i + 1; j < values.length; j++) {
      slopes.push((values[j] - values[i]) / (j - i));
      up += Math.sign(values[j] - values[i]);
    }
  }
  const perRound = middle(slopes) || 0;
  const steady = slopes.length ? up / slopes.length : 0;
  const total = perRound * (values.length - 1);
  return { perRound, steady, grows: steady > 0.4 && total > Math.abs(middle(values)) / 100 };
}

module.exports = { preparePage, measurePage, measureMain, collectGarbage, heapSnapshot, alive, aliveTerminals, entriesOf, trend, middle };
