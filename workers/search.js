'use strict';
const { parentPort, workerData, isMainThread } = require('worker_threads');
const { createSearchIndex, isDamage } = require('../search-index');

/**
 * The search worker: the only place that opens search.db. It reads the transcripts itself; main only
 * says which ones changed (search-store.js).
 *
 *   main → worker   { type: 'changed', folder, ids }   ids null: look at the whole folder
 *                   { type: 'check' }                  look at every folder
 *                   { type: 'query', id, request }     request: see search() in search-index.js
 *                   { type: 'cancel', id }             nobody waits for that search: it ends without an answer
 *   worker → main   { type: 'state', ready, behind, done, files }
 *                                                      behind: changes the watcher did not report are not read yet
 *                   { type: 'answer', id, places, passages } or { type: 'answer', id, error }
 *                   { type: 'log', level, text }
 *                   { type: 'failed', error, code }    nothing works any more, or the file is held (code)
 *
 * Searches run in slices. Between two slices messages come in, every other search has its slice,
 * and there is a short step of reading.
 */

const STEP_MS = 100;   // of reading at a time: a search waits for the step in front of it
const SLICE_MS = 50;   // of one search at a time
const STEP_BESIDE_SEARCH_MS = 20;
const TELL_MS = 500;

function createSearchWorker({ index, post, pause = () => new Promise(setImmediate), now = Date.now }) {
  const searches = new Map();   // id → { request, steps }; steps: search() of the index, once it has begun
  let sliceEnd = 0;
  let queue = [];          // paths to read, the next one first
  let notes = [];          // { folder, ids } main reported
  let toCheck = false;     // look at every folder before anything else
  let checking = false;    // what is in the queue comes from such a look
  let working = false;
  let ended = false;
  let repaired = false;
  let files = 0;
  let toldAt = -Infinity;
  let startedAt = 0;

  function tell(always) {
    if (!always && now() - toldAt < TELL_MS) return;
    toldAt = now();
    post({ type: 'state', ready: index.complete(), behind: toCheck || checking, done: Math.max(0, files - queue.length), files });
  }

  /** They let go of the file, which can then be deleted or closed. Those that are still wanted begin again. */
  function stopSearches() {
    for (const search of searches.values()) { search.steps?.return(); search.steps = null; }
  }

  /** Runs one piece of work. A damaged file is thrown away once and made anew; anything else ends the worker. */
  function attempt(fn) {
    try {
      return fn();
    } catch (err) {
      if (isDamage(err) && !repaired) {
        repaired = true;
        post({ type: 'log', level: 'warn', text: `the index is damaged (${err.code}), making a new one` });
        return attempt(() => {
          stopSearches();
          index.remove();
          index.open();
          queue = [];
          notes = [];
          checking = false;
          toCheck = true;
          tell(true);
          return true;
        });
      }
      ended = true;
      try { stopSearches(); searches.clear(); index.close(); } catch {}
      post({ type: 'failed', error: err.message, code: err.code });
      return false;
    }
  }

  /** One step of work. False: there is nothing left to do. */
  function step() {
    if (toCheck) {
      toCheck = false;
      notes = [];
      startedAt = now();
      const found = index.changed();
      files = found.files;
      queue = found.changed.map((f) => f.path);
      checking = true;
      tell(true);
      return true;
    }
    if (notes.length) {
      const { folder, ids } = notes.shift();
      const first = index.changedIn(folder, ids).map((f) => f.path);
      const again = new Set(first);
      queue = [...first, ...queue.filter((name) => !again.has(name))];
      return true;
    }
    if (queue.length) {
      if (index.readSome(queue[0], now() + (searches.size ? STEP_BESIDE_SEARCH_MS : STEP_MS))) queue.shift();
      tell(false);
      return true;
    }
    if (checking) {
      checking = false;
      const first = !index.complete();
      index.finish();
      tell(true);
      if (first) {
        const { files: read, messages, bytes } = index.counts();
        post({ type: 'log', level: 'info', text: `read ${read} conversations in ${Math.round((now() - startedAt) / 1000)} s: ${messages} messages, ${Math.round(bytes / 1e6)} MB` });
      }
    }
    return false;
  }

  async function work() {
    if (working) return;
    working = true;
    for (;;) {
      const searched = searches.size > 0;
      for (const [id, search] of searches) searchOn(id, search);
      if (ended || (!attempt(step) && !searched)) break;
      await pause();   // messages come in here
    }
    working = false;
  }

  /** One slice of a search. */
  function searchOn(id, search) {
    try {
      search.steps ||= index.search(search.request, () => now() >= sliceEnd);
      sliceEnd = now() + SLICE_MS;
      const { done, value } = search.steps.next();
      if (!done) return;
      searches.delete(id);
      post({ type: 'answer', id, ...value });
    } catch (err) {
      searches.delete(id);
      post({ type: 'answer', id, error: err.message });
      if (isDamage(err)) attempt(() => { throw err; });
    }
  }

  function cancel(id) {
    searches.get(id)?.steps?.return();
    searches.delete(id);
  }

  return {
    start() {
      if (!attempt(() => { index.open(); return true; })) return Promise.resolve();
      toCheck = true;
      tell(true);
      return work();
    },
    /** Resolves when the work it caused is done. */
    handle(msg) {
      if (ended) return Promise.resolve();
      if (msg.type === 'query') {
        cancel(msg.id);   // one with the same number would keep its connection
        searches.set(msg.id, { request: msg.request, steps: null });
      }
      else if (msg.type === 'cancel') cancel(msg.id);
      else if (msg.type === 'check') toCheck = true;
      else if (msg.type === 'changed') notes.push(msg);
      return work();
    },
  };
}

if (!isMainThread && parentPort) {
  const worker = createSearchWorker({ index: createSearchIndex(workerData), post: (msg) => parentPort.postMessage(msg) });
  parentPort.on('message', worker.handle);
  worker.start();
}

module.exports = { createSearchWorker };
