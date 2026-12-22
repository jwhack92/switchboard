'use strict';

// Loaded into the main process by Electron's own switch --require, before the
// first line of the app. Notes when the event loop did not come round, and which
// transcripts are opened. The bench asks for it through the debugging port.
//
// Not --inspect-brk, which would also hold the app before its first line: it
// holds every worker thread as well, and the first scan would never end.
//
// A worker thread has an fs of its own: what one reads is not counted.

const fs = require('fs');

const TICK_MS = 10;
const NOTE_FROM_MS = 10;

const probe = globalThis.__bench = { pauses: [], opened: [] };

let last, ticker;
probe.tick = () => {
  last = performance.now();
  ticker = setInterval(() => {
    const now = performance.now();
    const late = now - last - TICK_MS;
    if (late >= NOTE_FROM_MS) probe.pauses.push({ at: Date.now(), ms: late });
    last = now;
  }, TICK_MS);
};
/** The ticking costs a little itself, which would be seen while nothing else happens. */
probe.rest = () => clearInterval(ticker);
probe.tick();

const note = (file) => { if (typeof file === 'string' && file.endsWith('.jsonl')) probe.opened.push(file); };
function watch(owner, name) {
  const real = owner[name];
  owner[name] = function (...args) { note(args[0]); return Reflect.apply(real, this, args); };
}
// None of these calls another one of them, so a read counts once.
for (const name of ['open', 'openSync', 'readFile', 'readFileSync']) watch(fs, name);
for (const name of ['open', 'readFile']) watch(fs.promises, name);

/** What the pages ask main, and what main tells them, by channel. */
probe.asked = {};
probe.told = {};
const count = (list, channel) => { list[channel] = (list[channel] || 0) + 1; };
const { ipcMain, app } = require('electron');
for (const name of ['handle', 'on']) {
  const real = ipcMain[name];
  ipcMain[name] = function (channel, fn) {
    const counted = (...args) => { count(probe.asked, channel); return fn(...args); };
    counted.listener = fn; // removeListener(channel, fn) finds it by this
    return real.call(this, channel, counted);
  };
}
app.on('web-contents-created', (_event, contents) => {
  const real = contents.send;
  contents.send = function (channel, ...args) { count(probe.told, channel); return real.call(this, channel, ...args); };
});

/** The worker threads that run now, by their file: most of the memory of the main process is theirs. */
const threads = new Map();
const workerThreads = require('worker_threads');
workerThreads.Worker = class extends workerThreads.Worker {
  constructor(file, options) {
    super(file, options);
    threads.set(this, String(file).split(/[\\/]/).pop());
    this.on('exit', () => threads.delete(this));
  }
};
probe.threads = async () => {
  const list = [];
  for (const [worker, name] of threads) {
    const heap = await worker.getHeapStatistics?.().catch(() => null);
    list.push({ name, heapMb: heap && heap.total_physical_size / 1048576, externalMb: heap && heap.external_memory / 1048576 });
  }
  return list;
};
probe.endThread = (name) => [...threads].find(([, one]) => one === name)?.[0].terminate();

/** What each process of the app has used so far. A thread of the main process counts there. */
probe.processes = () => require('electron').app.getAppMetrics()
  .map(({ type, cpu, memory }) => ({ type, cpuSeconds: cpu.cumulativeCPUUsage, memoryMb: memory.workingSetSize / 1024 }));
