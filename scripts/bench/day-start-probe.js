'use strict';

// Loaded into the main process by Electron's own switch --require, for day-start.js.
// Notes what a start goes through and what the app does in the minute after it, in the
// file BENCH_START_FILE names. No debugger is connected in that time: one slows a start down.
//
// BENCH_CLICK: the page clicks the first row as soon as it is there.
// BENCH_STACKS: also who set each timer, read each file and started each program. That
// costs time itself, so such a run is for reading and not for its numbers.

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { app, session, ipcMain } = require('electron');

const file = process.env.BENCH_START_FILE;
const stacks = !!process.env.BENCH_STACKS;
// BENCH_PROFILE: a file for the processor profile of the main thread, from its first line on.
let endProfile = () => {};
if (process.env.BENCH_PROFILE) {
  const inspector = new (require('inspector').Session)();
  inspector.connect();
  inspector.post('Profiler.enable');
  inspector.post('Profiler.setSamplingInterval', { interval: 500 });
  inspector.post('Profiler.start');
  endProfile = () => inspector.post('Profiler.stop', (_err, { profile } = {}) => { if (profile) writeFileSync(process.env.BENCH_PROFILE, JSON.stringify(profile)); });
}
const writeFileSync = fs.writeFileSync;
const readFileSync = fs.readFileSync;
const marks = { mainBegins: Date.now(), looks: {} };
const counts = { asked: {}, told: {}, programs: {}, timers: {}, reads: {} };
const add = (list, name, ms = null) => {
  if (ms === null) { list[name] = (list[name] || 0) + 1; return; }
  const one = list[name] ||= { times: 0, ms: 0 };
  one.times++; one.ms += ms;
};

/** The first line of the app's own code below this file. */
function caller() {
  const lines = new Error().stack.split('\n').slice(3);
  const own = lines.filter((line) => !line.includes(__filename) && !line.includes('node:') && !line.includes('node_modules'));
  return own.slice(0, 2).map((line) => /([^/\\(]+:\d+):\d+\)?$/.exec(line)?.[1] || '?').join(' < ') || 'not the app';
}

for (const name of ['handle', 'on']) {
  const real = ipcMain[name];
  ipcMain[name] = function (channel, fn) {
    const counted = (...args) => { add(counts.asked, channel); return fn(...args); };
    counted.listener = fn;
    return real.call(this, channel, counted);
  };
}
app.on('web-contents-created', (_event, contents) => {
  const real = contents.send;
  contents.send = function (channel, ...args) { add(counts.told, channel); return real.call(this, channel, ...args); };
});
for (const name of ['spawn', 'execFile', 'exec', 'fork', 'spawnSync', 'execFileSync', 'execSync']) {
  const real = childProcess[name];
  childProcess[name] = function (program, ...rest) {
    const args = Array.isArray(rest[0]) ? rest[0].filter((arg) => !String(arg).startsWith('/')).slice(0, 4).join(' ') : '';
    add(counts.programs, `${name} ${path.basename(String(program)).slice(0, 60)} ${args}${stacks ? ` @ ${caller()}` : ''}`);
    return Reflect.apply(real, this, [program, ...rest]);
  };
}
// Threads: when each began and ended, and what one that still runs has used.
const workerThreads = require('worker_threads');
const workers = [];
workerThreads.Worker = class extends workerThreads.Worker {
  constructor(program, options) {
    super(program, options);
    const one = { name: path.basename(String(program)), from: Date.now(), to: null };
    workers.push(one);
    this.on('exit', () => { one.to = Date.now(); });
  }
};
if (stacks) {
  // What each file of the app costs to load, with what it loads itself.
  const Module = require('module');
  const load = Module._load;
  marks.loaded = [];
  Module._load = function (request, ...rest) {
    const began = performance.now();
    try { return Reflect.apply(load, this, [request, ...rest]); } finally { const ms = performance.now() - began; if (ms > 2) marks.loaded.push([request, Math.round(ms * 10) / 10]); }
  };
  for (const name of ['setTimeout', 'setInterval', 'setImmediate']) {
    const real = global[name];
    const wrapped = function (fn, ...rest) {
      const from = `${name === 'setImmediate' ? name : `${name} ${rest[0]}`} @ ${caller()}`;
      return real(function (...args) {
        const began = performance.now();
        try { return Reflect.apply(fn, this, args); } finally { add(counts.timers, from, performance.now() - began); }
      }, ...rest);
    };
    for (const key of Object.getOwnPropertySymbols(real)) wrapped[key] = real[key];
    global[name] = wrapped;
  }
  const watch = (owner, name, prefix) => {
    const real = owner[name];
    if (typeof real !== 'function') return;
    owner[name] = function (...args) {
      if (args[0] === file) return Reflect.apply(real, this, args);
      const began = performance.now();
      const from = `${prefix}${name} @ ${caller()}`;
      try { return Reflect.apply(real, this, args); } finally { add(counts.reads, from, performance.now() - began); }
    };
    for (const key of Object.getOwnPropertySymbols(real)) owner[name][key] = real[key];
    if (real.native) owner[name].native = real.native;
  };
  for (const name of ['open', 'openSync', 'readFile', 'readFileSync', 'stat', 'statSync', 'lstat', 'lstatSync', 'readdir', 'readdirSync', 'existsSync', 'access', 'accessSync', 'realpathSync']) watch(fs, name, 'fs.');
  for (const name of ['open', 'readFile', 'stat', 'lstat', 'readdir', 'access', 'realpath']) watch(fs.promises, name, 'fs.promises.');
}

// When this thread did not come round.
const TICK_MS = 10;
let last = performance.now();
const pauses = [];
const RealInterval = setInterval;
RealInterval(() => {
  const now = performance.now();
  if (now - last >= 2 * TICK_MS) pauses.push({ at: Date.now(), ms: now - last - TICK_MS });
  last = now;
}, TICK_MS).unref();

const threads = () => {
  const list = {};
  try {
    for (const tid of fs.readdirSync('/proc/self/task')) {
      const text = readFileSync(`/proc/self/task/${tid}/stat`, 'utf8');
      const name = tid === String(process.pid) ? 'main thread' : /\((.*)\)/.exec(text)[1];
      const fields = text.split(') ')[1].split(' ');
      list[name] = (list[name] || 0) + (Number(fields[11]) + Number(fields[12])) * 10;
    }
  } catch { /* not Linux */ }
  return list;
};
const ownMb = (pid) => {
  try { return [...readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8').matchAll(/^Private_(?:Clean|Dirty):\s+(\d+)/gm)].reduce((sum, m) => sum + Number(m[1]), 0) / 1024; } catch { return null; }
};
const ioNow = () => {
  try { const text = readFileSync('/proc/self/io', 'utf8'); return { mb: Number(/^rchar: (\d+)/m.exec(text)[1]) / 1048576, calls: Number(/^syscr: (\d+)/m.exec(text)[1]) }; } catch { return null; }
};
/** What was used and done until now. */
function look(name) {
  marks.looks[name] = {
    at: Date.now(), threads: threads(), io: ioNow(), pauses: pauses.map((p) => ({ ...p })),
    processes: app.getAppMetrics().map(({ pid, type, cpu, memory }) => ({ pid, type, cpuMs: cpu.cumulativeCPUUsage * 1000, ownMb: ownMb(pid) ?? memory.workingSetSize / 1024 })),
    counts: structuredClone(counts), workers: workers.map((w) => ({ ...w })),
  };
  writeFileSync(file, JSON.stringify(marks));
}
globalThis.__look = look;

app.whenReady().then(() => {
  marks.ready = Date.now();
  session.defaultSession.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'day-start-page.js') });
});
app.once('browser-window-created', () => { marks.windowMade = Date.now(); });
let isFirst = true;
ipcMain.on('bench-first', (event) => { event.returnValue = isFirst; isFirst = false; });
const realSetTimeout = setTimeout;
ipcMain.on('bench-mark', (_event, name, at) => {
  if (marks[name]) return;
  marks[name] = at;
  if (name === 'list' && !process.env.BENCH_CLICK) { look('list'); realSetTimeout(() => { endProfile(); look('minute'); }, Number(process.env.BENCH_IDLE_MS) || 60000); }
  if (name === 'drawn') { endProfile(); look('drawn'); }
  writeFileSync(file, JSON.stringify(marks));
});
