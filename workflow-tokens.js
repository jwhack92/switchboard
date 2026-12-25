'use strict';
// workflow-tokens.js: how many tokens each workflow at work has used, for the
// cards of the Sessions list. Told by each scan of workflow-scanner.js which
// workflows run and which of their agents have ended.
//
// All reading is done by a thread (workers/workflow-tokens.js), which runs while a
// workflow does. An agent that has ended is read once more and never again. While
// no window is on the screen nothing is read. It also sees which agents have long
// written nothing.
//
// Pure Node: no Electron.

const path = require('path');
const { Worker } = require('worker_threads');
const { READING_THREAD } = require('./reading-thread');

/** Every second scan: they come 5 s apart, and not to the millisecond. */
const READ_EVERY_MS = 9500;
/** The first reading of the largest workflows takes a second or two: a thread this long without an answer hangs. */
const ANSWER_MS = 60000;
/** A thread that failed this often within this time stays away until it is over. */
const FAILURES_MAX = 3;
const FAILURES_MS = 60 * 60 * 1000;
/** Between two phases nothing runs for a moment: what was read of a workflow is kept this long. */
const KEEP_MS = 10 * 60 * 1000;
/** An agent at work writes sooner: of 6000 that were looked at, 22 were ever silent this long. */
const SILENT_MS = 5 * 60 * 1000;

/** Three digits: a small change is not worth telling every window. */
const rounded = (tokens) => Number(tokens.toPrecision(3));

/** isSeen(): whether a window of the app is on the screen. */
function createWorkflowTokens({
  log, isSeen = () => true, now = Date.now, later = setImmediate,
  createWorker = () => new Worker(path.join(__dirname, 'workers', 'workflow-tokens.js'), READING_THREAD),
}) {
  let worker = null;
  let failures = []; // when
  let closed = false;
  // folder of a workflow -> { agents: Map(id -> { size, tokens, isFinal, isSilent }), toldMs, askedMs, ended, sum }
  // ended: those of the agents asked about that had ended by then, null when no answer is awaited
  const known = new Map();

  function stop() {
    const old = worker;
    worker = null;
    for (const one of known.values()) if (one.ended) Object.assign(one, { ended: null, askedMs: -Infinity });
    if (old) Promise.resolve(old.terminate()).catch(() => {});
  }

  function failed(err) {
    failures.push(now());
    log.error('[workflow-tokens] the reading thread failed', err);
    stop();
  }

  function start() {
    if (worker) return true;
    failures = failures.filter((ms) => now() - ms < FAILURES_MS);
    if (closed || failures.length >= FAILURES_MAX) return false;
    const mine = worker = createWorker();
    const gone = (err) => { if (worker === mine) failed(err); };
    mine.on('message', (msg) => { if (worker === mine) take(msg); });
    mine.on('error', gone);
    mine.on('exit', (code) => gone(new Error(`exit code ${code}`)));
    return true;
  }

  function take({ dir, agents }) {
    const one = known.get(dir);
    if (!one?.ended) return; // over by now
    for (const { id, size, tokens, writtenMs } of agents) {
      one.agents.set(id, {
        size, tokens: tokens ?? one.agents.get(id)?.tokens ?? 0, isFinal: one.ended.has(id), isSilent: now() - writtenMs >= SILENT_MS,
      });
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
    for (const { dir } of workflows) {
      if (!known.has(dir)) known.set(dir, { agents: new Map(), askedMs: -Infinity, ended: null, sum: 0 });
      known.get(dir).toldMs = now();
    }
    for (const [dir, { toldMs }] of known) if (now() - toldMs >= KEEP_MS) known.delete(dir);
    if (!workflows.length) { stop(); return; }
    if (!isSeen()) return;
    if ([...known.values()].some(({ ended, askedMs }) => ended && now() - askedMs >= ANSWER_MS)) failed(new Error('no answer'));
    for (const { dir, agents } of workflows) {
      const one = known.get(dir);
      const since = now() - one.askedMs;
      if (one.ended || (since >= 0 && since < READ_EVERY_MS)) continue;
      const asked = agents.filter(({ id, isEnded }) => !(isEnded && one.agents.get(id)?.isFinal));
      if (!asked.length) continue;
      if (!start()) { known.clear(); return; } // no number is better than one that stands still
      one.askedMs = now();
      one.ended = new Set(asked.filter(({ isEnded }) => isEnded).map(({ id }) => id));
      worker.postMessage({ dir, agents: asked.map(({ id }) => ({ id, size: one.agents.get(id)?.size ?? 0 })) });
    }
  }

  return {
    look,
    /** 0 while that is not known. */
    of: (dir) => rounded(known.get(dir)?.sum ?? 0),
    /** Whether an agent had long written nothing when it was looked at last. False while that is not known. */
    isSilent: (dir, id) => known.get(dir)?.agents.get(id)?.isSilent ?? false,
    shutdown() { closed = true; stop(); },
  };
}

module.exports = { createWorkflowTokens, READ_EVERY_MS, ANSWER_MS, FAILURES_MAX, FAILURES_MS, KEEP_MS, SILENT_MS };
