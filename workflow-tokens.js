'use strict';
// workflow-tokens.js: how many tokens each workflow at work has used, for the
// cards of the Sessions list. Told by each scan of workflow-scanner.js which
// workflows run and which of their agents have ended.
//
// All reading is done by a thread (workers/workflow-tokens.js), which runs while a
// workflow does. An agent that has ended is read once more and never again. While
// no window is on the screen nothing is read.
//
// Pure Node: no Electron.

const path = require('path');
const { Worker } = require('worker_threads');
const { READING_THREAD } = require('./reading-thread');

/** Every second scan: they come 5 s apart, and not to the millisecond. */
const READ_EVERY_MS = 9500;
/** A thread that ends by itself this often stays away until the app starts again. */
const FAILURES_MAX = 3;

/** Three digits: a small change is not worth telling every window. */
const rounded = (tokens) => Number(tokens.toPrecision(3));

/** isSeen(): whether a window of the app is on the screen. */
function createWorkflowTokens({
  log, isSeen = () => true, now = Date.now, later = setImmediate,
  createWorker = () => new Worker(path.join(__dirname, 'workers', 'workflow-tokens.js'), READING_THREAD),
}) {
  let worker = null;
  let failures = 0;
  let closed = false;
  // folder of a workflow -> { agents: Map(id -> { size, tokens, isFinal }), askedMs, ended, sum }
  // ended: those of the agents asked about that had ended by then, null when no answer is awaited
  const known = new Map();

  function stop() {
    const old = worker;
    worker = null;
    for (const one of known.values()) one.ended = null;
    if (old) Promise.resolve(old.terminate()).catch(() => {});
  }

  function start() {
    if (worker) return true;
    if (closed || failures >= FAILURES_MAX) return false;
    const mine = worker = createWorker();
    const gone = (err) => {
      if (worker !== mine) return;
      failures++;
      log.error('[workflow-tokens] the reading thread ended', err);
      stop();
    };
    mine.on('message', (msg) => { if (worker === mine) take(msg); });
    mine.on('error', gone);
    mine.on('exit', (code) => gone(new Error(`exit code ${code}`)));
    return true;
  }

  function take({ dir, agents }) {
    const one = known.get(dir);
    if (!one?.ended) return; // over by now
    for (const { id, size, tokens } of agents) {
      one.agents.set(id, { size, tokens: tokens ?? one.agents.get(id)?.tokens ?? 0, isFinal: one.ended.has(id) });
    }
    one.ended = null;
    one.sum = 0;
    for (const { tokens } of one.agents.values()) one.sum += tokens;
  }

  let told = null; // what the last scan said, until it is looked at

  /** workflows: [{ dir, agents: [{ id, isEnded }] }], all that run now. Not in the same go as the scan, which has read files. */
  function look(workflows) {
    const isWaiting = !!told;
    told = workflows;
    if (!isWaiting) later(() => { const list = told; told = null; askFor(list); });
  }

  function askFor(workflows) {
    const dirs = new Set(workflows.map(({ dir }) => dir));
    for (const dir of known.keys()) if (!dirs.has(dir)) known.delete(dir);
    if (!workflows.length) { stop(); return; }
    if (!isSeen()) return;
    for (const { dir, agents } of workflows) {
      if (!known.has(dir)) known.set(dir, { agents: new Map(), askedMs: -Infinity, ended: null, sum: 0 });
      const one = known.get(dir);
      const since = now() - one.askedMs;
      if (one.ended || (since >= 0 && since < READ_EVERY_MS)) continue;
      const asked = agents.filter(({ id, isEnded }) => !(isEnded && one.agents.get(id)?.isFinal));
      if (!asked.length || !start()) continue;
      one.askedMs = now();
      one.ended = new Set(asked.filter(({ isEnded }) => isEnded).map(({ id }) => id));
      worker.postMessage({ dir, agents: asked.map(({ id }) => ({ id, size: one.agents.get(id)?.size ?? 0 })) });
    }
  }

  return {
    look,
    /** 0 while that is not known. */
    of: (dir) => rounded(known.get(dir)?.sum ?? 0),
    shutdown() { closed = true; stop(); },
  };
}

module.exports = { createWorkflowTokens, READ_EVERY_MS, FAILURES_MAX };
