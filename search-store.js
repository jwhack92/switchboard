'use strict';
const { Worker } = require('worker_threads');
const { READING_THREAD } = require('./reading-thread');

/**
 * Main's side of the search worker (workers/search.js): starts it, starts it again when it ends by
 * itself, and passes changes and searches on. Nothing here reads a file or a database.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */

const RESTART_AFTER_MS = [1000, 10000, 60000];   // more ends than this within an hour: it is left alone
const RESTARTS_WITHIN_MS = 60 * 60 * 1000;
const ANSWER_WITHIN_MS = 10000;
const PASSES = /^(SQLITE_(BUSY|LOCKED|CANTOPEN|IOERR)|EBUSY|EPERM|EACCES)/;

/**
 * workerData: { dbPath, projectsDir }. onState(state): what state() answers has changed.
 *   ready         every conversation was read once
 *   behind        what changed while nothing watched (the app was closed, events were missed) is not read yet
 *   failed        there is no worker until the next app start
 *   late          a search had no answer in time and is still at work; a new one is worth it once this is false
 *   done, files   how far it is
 */
function createSearchStore({
  workerPath, workerData, log, onState = () => {},
  spawn = (file, options) => new Worker(file, options), setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now,
}) {
  let worker = null;
  let restart = null;
  let closed = false;
  let state = { ready: false, behind: true, failed: false, done: 0, files: 0 };
  let ends = [];
  let nextId = 1;
  const waiting = new Map();   // id → { resolve, timer }
  const late = new Set();      // ids nobody waits for any more, but whose answer says that the worker is quick again

  function settle(id, answer) {
    const asked = waiting.get(id);
    if (!asked) return;
    waiting.delete(id);
    clearTimer(asked.timer);
    asked.resolve(answer);
  }
  const settleAll = () => { for (const id of [...waiting.keys()]) settle(id, null); late.clear(); };
  /** The worker has ended it, or nobody wants it. */
  function noLonger(id) { if (late.delete(id) && !late.size) setState({ late: false }); }

  function setState(next) {
    if (Object.keys(next).every((key) => state[key] === next[key])) return;
    state = { ...state, ...next };
    onState(state);
  }

  function letGo() {
    const old = worker;
    worker = null;
    if (old) Promise.resolve(old.terminate()).catch(() => {});
    settleAll();
  }

  function giveUp(why) {
    log.error(`[search] only the start of each conversation is searched until the next app start: ${why}`);
    letGo();
    setState({ ready: false, failed: true });
  }

  function ended(why) {
    worker = null;
    settleAll();
    if (state.late) setState({ late: false });
    ends = ends.filter((at) => now() - at < RESTARTS_WITHIN_MS);
    if (ends.length >= RESTART_AFTER_MS.length) { giveUp(why); return; }
    const delay = RESTART_AFTER_MS[ends.length];
    ends.push(now());
    log.warn(`[search] the worker ended (${why}), starting it again in ${delay / 1000} s`);
    restart = setTimer(() => { restart = null; start(); }, delay);
  }

  function onMessage(msg) {
    if (msg.type === 'state') setState({ ready: msg.ready, behind: msg.behind, done: msg.done, files: msg.files });
    else if (msg.type === 'log') log[msg.level === 'warn' ? 'warn' : 'info']('[search] ' + msg.text);
    else if (msg.type === 'failed') {
      if (!PASSES.test(msg.code || '')) { giveUp(msg.error); return; }
      // Another program holds the file for a moment: tried again as after a crash.
      Promise.resolve(worker.terminate()).catch(() => {});
      ended(msg.error);
    }
    else if (msg.type === 'answer') {
      noLonger(msg.id);
      if (msg.error) log.warn('[search] a search failed: ' + msg.error);
      settle(msg.id, msg.error ? null : { places: msg.places, passages: msg.passages, ...(msg.points && { points: msg.points }), ...(msg.instead && { instead: msg.instead }) });
    }
  }

  function start() {
    if (worker || restart || closed || state.failed) return;
    let made;
    try { made = spawn(workerPath, { workerData, ...READING_THREAD }); } catch (err) { ended(err.message); return; }
    worker = made;
    made.on('message', (msg) => { if (made === worker) onMessage(msg); });
    made.on('error', (err) => { if (made === worker) ended(err.message); });
    made.on('exit', (code) => { if (made === worker) ended('exit code ' + code); });
  }

  return {
    start,
    state: () => state,
    /** ids: a Set of session ids, or null for the whole folder. Without a worker there is nothing to tell: it looks at every folder when it starts. */
    changed(folder, ids) { worker?.postMessage({ type: 'changed', folder, ids: ids && [...ids] }); },
    check() { worker?.postMessage({ type: 'check' }); },
    /**
     * { places, passages } as search() in search-index.js answers, or null: ask elsewhere. Never rejects.
     * signal: an AbortSignal, or none. When it aborts, the search ends and the answer is null.
     */
    query(request, signal) {
      start();
      if (!worker) return Promise.resolve(null);
      return new Promise((resolve) => {
        const id = nextId++;
        const stop = () => {
          if (!waiting.has(id) && !late.has(id)) return;
          worker?.postMessage({ type: 'cancel', id });
          settle(id, null);
          noLonger(id);
        };
        signal?.addEventListener('abort', stop, { once: true });
        waiting.set(id, { resolve, timer: setTimer(() => {
          // Not ended: begun anew it would take as long again. When it answers, the page asks once more.
          log.warn('[search] no answer within ' + ANSWER_WITHIN_MS / 1000 + ' s, it goes on');
          for (const other of [...late]) { worker?.postMessage({ type: 'cancel', id: other }); late.delete(other); }
          late.add(id);
          settle(id, null);
          setState({ late: true });
        }, ANSWER_WITHIN_MS) });
        worker.postMessage({ type: 'query', id, request });
      });
    },
    /** At quit. What was being written is taken back by SQLite at the next start. */
    close() {
      closed = true;
      if (restart) { clearTimer(restart); restart = null; }
      letGo();
    },
  };
}

module.exports = { createSearchStore };
