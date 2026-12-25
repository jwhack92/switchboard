'use strict';
// main-stall.js: a log line when the main thread stood still, with what it was
// doing. While it stands still no window gets terminal output or an answer.
//
// The main thread beats every BEAT_MS. A beat that comes late is a stall, and
// the calls timed since the last beat say what held it: every IPC handler
// (wrapIpc) and the methods named in main.js (nameMethods). Only the part of a
// call up to its first await counts, since after that others run. The line ends with how long the thread computed:
// when that is much less than the stall, it waited, for the disk or for a processor that others kept busy.
//
// Computer sleep makes a beat late too. A worker thread (workers/stall-watch.js)
// keeps its own beat: time in which it stood still as well was not the main
// thread's doing and is taken off. The same worker writes a line to the fault
// file while a stall is still going on, for a freeze the app never leaves.

const path = require('path');
const { PerformanceObserver } = require('perf_hooks');
const { Worker } = require('worker_threads');

const BEAT_MS = 250;
const LOG_FROM_MS = 500;
const WARN_FROM_MS = 1000;
const QUIET_MS = 60000;      // a stall under WARN_FROM_MS is logged once in this time for each cause
const NAME_FROM_MS = 50;     // a call shorter than this is not named in the line
const NAMES_IN_LINE = 3;
const HELD_AT_MS = [5000, 30000, 120000];   // a stall still going on after these gets a line in the fault file

// The memory shared with the worker: these counters, then a table of names.
const SLOT = { BEAT: 0, CALL: 1, STILL_MS: 2, STOP: 3 };
const SLOTS = 4;
const NAME_BYTES = 64;
const NAME_MAX = 512;

/** How long this thread has computed so far, in ms; null where nobody can say. */
function threadMs() {
  try {
    const { user, system } = process.threadCpuUsage();
    return (user + system) / 1000;
  } catch { return null; }
}

/** Tells of each time V8 freed memory: heard({ startTime, duration }), a moment later. */
function watchMemoryFreed(heard) {
  new PerformanceObserver((list) => list.getEntries().forEach(heard)).observe({ entryTypes: ['gc'] });
}

function createMainStall({ log, clock = () => performance.now(), computed = threadMs, watchFreed = watchMemoryFreed, startWorker, setTimer = setInterval } = {}) {
  const shared = new SharedArrayBuffer(SLOTS * 4 + NAME_MAX * NAME_BYTES);
  const slots = new Int32Array(shared, 0, SLOTS);
  const names = new Uint8Array(shared, SLOTS * 4);
  const ids = new Map();

  let base = 'start-up';     // what time outside every named call is called
  let open = null;           // the innermost call that is running
  let spent = new Map();     // since the last beat: call path to its own ms, without the calls inside it
  let before = null;         // the name that started last before the current beat
  let latest = null;
  let lastBeat = null;
  let stillSeen = 0;
  let pending = null;
  let suspendedAt = null;
  let asleep = false;        // suspend was reported and neither resume nor the late beat after it has come
  let sleptMs = 0;
  let computedMs = null;     // at the last beat
  let freed = [];            // [start, ms] of what took long enough to matter, of the last beats
  let timer = null;
  const quiet = new Map();

  /** The number of a name in the shared table; 0 is "none". */
  function idOf(name) {
    let id = ids.get(name);
    if (id === undefined) {
      id = ids.size + 1 < NAME_MAX ? ids.size + 1 : 0;
      if (id) names.set(Buffer.from(name).subarray(0, NAME_BYTES - 1), id * NAME_BYTES);
      ids.set(name, id);
    }
    return id;
  }

  /** fn, timed under this name each time it is called. */
  function named(name, fn) {
    const id = idOf(name);
    return function (...args) {
      const call = { name: open ? `${open.name} > ${name}` : name, id, outer: open, at: clock(), inside: 0 };
      open = call;
      latest = call.name;
      Atomics.store(slots, SLOT.CALL, id);
      try { return fn.apply(this, args); } finally {
        const ms = clock() - call.at;
        open = call.outer;
        if (open) open.inside += ms;
        Atomics.store(slots, SLOT.CALL, open ? open.id : 0);
        spent.set(call.name, (spent.get(call.name) || 0) + ms - call.inside);
      }
    };
  }

  /** Puts a timed version in the place of each method: { method: name in the log }. */
  function nameMethods(object, methods) {
    for (const [method, name] of Object.entries(methods)) {
      if (typeof object[method] === 'function') object[method] = named(name, object[method]);
    }
  }

  /** Every handler registered from here on is timed under its channel. */
  function wrapIpc(ipcMain) {
    for (const method of ['handle', 'on']) {
      const original = ipcMain[method];
      ipcMain[method] = function (channel, fn) {
        const timed = named('ipc:' + channel, fn);
        timed.listener = fn;   // removeListener(channel, fn) finds it by this
        return original.call(this, channel, timed);
      };
    }
  }

  function write(ms, stood, { calls, last, outside, computed: atWork, at, gap }) {
    // A beat is due up to BEAT_MS after the stall began, so the calls may add up to a little more.
    if (!stood) ms = Math.max(ms, [...calls.values()].reduce((sum, own) => sum + own, 0));
    const list = [...calls].filter(([, own]) => own >= NAME_FROM_MS).sort((a, b) => b[1] - a[1]).slice(0, NAMES_IN_LINE);
    const rest = ms - list.reduce((sum, [, own]) => sum + own, 0);
    if (rest >= Math.max(NAME_FROM_MS, ms / 5) || !list.length) list.push([outside, rest]);
    const cause = list[0][0];
    let text = `[stall] main thread blocked ${Math.round(ms)} ms: ` + list.map(([name, own]) => `${name} ${Math.round(own)} ms`).join(', ');
    if (cause === 'unnamed' && last) text += ` (last named call before it: ${last})`;
    if (atWork !== null) text += `; it computed for ${Math.round(atWork)} ms`;
    const freeing = freed.reduce((sum, [start, own]) => sum + (start >= at - gap - BEAT_MS && start <= at ? own : 0), 0);
    if (freeing >= NAME_FROM_MS) text += `, ${Math.round(freeing)} ms of it to free memory`;
    if (stood) text += `; the whole app stood still for ${(stood / 1000).toFixed(1)} s more`;
    if (ms >= WARN_FROM_MS) { log.warn(text); return; }
    const now = clock();
    const held = quiet.get(cause);
    if (held && now - held.at < QUIET_MS) {
      held.more += 1;
      held.longest = Math.max(held.longest, ms);
      return;
    }
    if (held && held.more) text += ` (${held.more} more like it since the last such line, longest ${Math.round(held.longest)} ms)`;
    quiet.set(cause, { at: now, more: 0, longest: 0 });
    log.info(text);
  }

  /** A late beat, judged one beat later: by then the worker has counted a sleep too. */
  function judge() {
    const late = pending;
    pending = null;
    const still = (Atomics.load(slots, SLOT.STILL_MS) - late.from) | 0;   // | 0: the counter may wrap around
    const stood = asleep ? late.gap : Math.min(late.gap, Math.max(still, sleptMs));
    asleep = false;
    if (late.gap - stood >= LOG_FROM_MS) write(late.gap - stood, stood, late);
  }

  function beat() {
    const now = clock();
    if (pending) judge();
    const gap = now - lastBeat - BEAT_MS;
    lastBeat = now;
    const computedNow = computed();
    const own = computedNow === null || computedMs === null ? null : computedNow - computedMs;
    computedMs = computedNow;
    Atomics.add(slots, SLOT.BEAT, 1);
    if (gap >= LOG_FROM_MS) pending = { gap, calls: spent, last: before, outside: base || 'unnamed', from: stillSeen, computed: own, at: now };
    else {
      sleptMs = 0;
      if (freed.length) freed = freed.filter(([start]) => start > now - 4 * BEAT_MS);
    }
    stillSeen = Atomics.load(slots, SLOT.STILL_MS);
    spent = new Map();
    before = latest;
    if (base === 'start-up') base = null;
  }

  /** Starts the beat. faultFile: where the worker writes. powerMonitor: Electron's. */
  function start({ faultFile, powerMonitor } = {}) {
    if (timer) return;
    try {
      const run = startWorker || ((data) => new Worker(path.join(__dirname, 'workers', 'stall-watch.js'), { workerData: data }));
      const worker = run({ shared, SLOT, SLOTS, NAME_BYTES, BEAT_MS, HELD_AT_MS, file: faultFile || null, pid: process.pid });
      worker.on('error', (err) => { log.warn('[stall] the watching thread stopped: ' + err.message); });
      worker.unref();
    } catch (err) {
      log.warn('[stall] no watching thread: ' + err.message);
    }
    if (powerMonitor) {
      powerMonitor.on('suspend', () => { suspendedAt = clock(); asleep = true; log.info('[power] suspend'); });
      powerMonitor.on('resume', () => {
        const ms = suspendedAt === null ? 0 : clock() - suspendedAt;
        suspendedAt = null;
        asleep = false;
        sleptMs += ms;
        log.info(`[power] resume after ${Math.round(ms / 1000)} s`);
      });
    }
    try { watchFreed(({ startTime, duration }) => { if (duration >= 10) freed.push([startTime, duration]); }); } catch { /* the line goes without it */ }
    lastBeat = clock();
    computedMs = computed();
    timer = setTimer(beat, BEAT_MS);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  /** From before-quit on, unnamed time is the quit's; the last beat never comes, so 'exit' judges it. */
  function watchQuit(app, proc) {
    app.on('before-quit', (event) => {
      base = 'quit';
      setImmediate(() => { if (event?.defaultPrevented) base = null; }); // a later handler held the quit
    });
    proc.on('exit', () => {
      if (!timer) return;
      Atomics.store(slots, SLOT.STOP, 1);
      Atomics.notify(slots, SLOT.STOP);
      beat();
      if (pending) judge();
    });
  }

  return { named, nameMethods, wrapIpc, start, watchQuit };
}

module.exports = { createMainStall, BEAT_MS, SLOT };
