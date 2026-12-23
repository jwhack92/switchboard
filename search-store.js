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
const KEPT_MS = 60000;         // what came late is there for who asks the same again: begun anew it would be late again
const KEPT_ANSWERS = 4;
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
  const late = new Map();      // ids nobody waits for any more → what was asked; their answer says that the worker is quick again
  let kept = [];               // { asked, answer, at }, the newest first

  function settle(id, answer) {
    const asked = waiting.get(id);
    if (!asked) return;
    waiting.delete(id);
    clearTimer(asked.timer);
    asked.resolve(answer);
  }
  /** Without the points: they change with the clock. */
  const sameAs = (request) => JSON.stringify({ ...request, points: !!request?.points });
  function keep(asked, answer) {
    kept = [{ asked, answer, at: now() }, ...kept.filter((one) => one.asked !== asked)].slice(0, KEPT_ANSWERS);
  }
  function keptFor(request) {
    kept = kept.filter((one) => now() - one.at < KEPT_MS);
    if (!kept.length) return null;
    const asked = sameAs(request);
    return kept.find((one) => one.asked === asked)?.answer || null;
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
    setState({ ready: false, failed: true, late: false });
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
      if (msg.error) log.warn('[search] a search failed: ' + msg.error);
      const answer = msg.error ? null : { places: msg.places, passages: msg.passages, ...(msg.points && { points: msg.points }), ...(msg.instead && { instead: msg.instead }) };
      if (answer && late.has(msg.id)) keep(late.get(msg.id), answer);
      noLonger(msg.id); // the page asks again now
      settle(msg.id, answer);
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
      const known = keptFor(request);
      if (known) return Promise.resolve(known);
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
          for (const other of [...late.keys()]) { worker?.postMessage({ type: 'cancel', id: other }); late.delete(other); }
          late.set(id, sameAs(request));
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
