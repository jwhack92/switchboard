'use strict';
// test-support/worker-probe.js: asks a worker thread whether it has finished.
//
// What it is for. "The worker posts nothing more" can be shown by waiting a
// few hundred milliseconds and looking, which is slow, and proves nothing when
// the computer is so busy that the worker had no turn in that time. This file
// is loaded into the worker before its own file (--require), and answers a
// question of the test once everything that was sent before the question has
// been dealt with. The answer comes down the same channel as the worker's own
// messages, so whatever the worker posted is there before it.
//
//   const probe = createProbe();
//   const w = new Worker(file, { execArgv: probe.execArgv,
//     workerData: { ...data, probe: probe.port }, transferList: [probe.port] });
//   probe.ask(id)     the worker answers { type: ANSWER, id, timers }
//
// `timers` is the number of timers the worker has set and that have not fired:
// with one of those it may still post something, however quiet it is now.
//
// Same rules as source-cut.js: no assertions, and outside test/ so that
// "node --test" does not run it.

const { MessageChannel, isMainThread, parentPort, workerData } = require('worker_threads');

const ANSWER = 'worker-probe-answer';

function createProbe() {
  const { port1, port2 } = new MessageChannel();
  port1.unref();
  return { port: port2, execArgv: ['--require', __filename], ask: (id) => port1.postMessage(id) };
}

module.exports = { createProbe, ANSWER };

// ------------------------------------------------------------- in the worker ----

/** Counts the timers this thread has waiting, those that are unref'd too. */
function countTimers() {
  const timers = require('timers');
  const waiting = new Set();
  for (const [set, clear, once] of [['setTimeout', 'clearTimeout', true], ['setInterval', 'clearInterval', false]]) {
    const realSet = timers[set];
    const realClear = timers[clear];
    timers[set] = globalThis[set] = (fn, ms, ...args) => {
      const timer = realSet((...given) => {
        if (once) waiting.delete(timer);
        return fn(...given);
      }, ms, ...args);
      waiting.add(timer);
      return timer;
    };
    timers[clear] = globalThis[clear] = (timer) => {
      waiting.delete(timer);
      realClear(timer);
    };
  }
  return waiting;
}

if (!isMainThread && workerData && workerData.probe) {
  const waiting = countTimers();
  const { probe } = workerData;
  const turn = () => new Promise((resolve) => { setImmediate(resolve); });
  // File calls and the like that are still out: what they bring is still to come.
  const requests = () => process.getActiveResourcesInfo().filter((name) => /Req/.test(name)).length;
  probe.on('message', async (id) => {
    // The question has a channel of its own (the scanner empties the worker's
    // inbox by itself and would swallow it), so it can be read a moment before
    // a message that was sent earlier. That one is read within the turn.
    for (let quiet = 0; quiet < 3; quiet = requests() === 0 ? quiet + 1 : 0) await turn();
    parentPort.postMessage({ type: ANSWER, id, timers: waiting.size });
  });
  // The worker must stay alive by its own doing, not because of the probe.
  probe.unref();
}
