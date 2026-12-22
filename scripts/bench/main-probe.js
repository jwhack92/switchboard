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

/** What each process of the app has used so far. A thread of the main process counts there. */
probe.processes = () => require('electron').app.getAppMetrics()
  .map(({ type, cpu, memory }) => ({ type, cpuSeconds: cpu.cumulativeCPUUsage, memoryMb: memory.workingSetSize / 1024 }));
