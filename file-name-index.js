'use strict';
// The main process's side of the file name index (workers/index-file-names.js).
// The worker starts on the first lookup and ends after a minute without one, or
// when it crashes or stops answering; what it had indexed goes with it.

const path = require('node:path');
const { Worker } = require('node:worker_threads');

const WORKER = path.join(__dirname, 'workers', 'index-file-names.js');
// Above the worker's own time limit for a walk: a worker still silent is stuck.
const DEADLINE_MS = 8000;

const missed = () => ({ matches: [], total: 0, partial: true });

function createFileNameIndex({ workerPath = WORKER, WorkerClass = Worker, idleMs = 60000 } = {}) {
  let current = null; // { worker, pending: id -> finish, idle }
  let lastId = 0;
  let stopped = false;

  function discard(box) {
    if (current === box) current = null;
    clearTimeout(box.idle);
    for (const finish of [...box.pending.values()]) finish(missed());
    try { box.worker.terminate()?.catch?.(() => {}); } catch {}
  }

  function start() {
    const worker = new WorkerClass(workerPath);
    const box = { worker, pending: new Map(), idle: null };
    worker.on('message', message => {
      const { id, matches, total, partial } = message || {};
      box.pending.get(id)?.({ matches, total, partial });
    });
    worker.on('error', () => discard(box));
    worker.on('exit', () => discard(box));
    // After the listeners: adding a message listener refs the thread again.
    worker.unref?.();
    return box;
  }

  /** `{ matches: [{ root, relative }], total, partial }`. Never rejects. */
  function lookup(roots, name, { suffix, limit, deadlineMs = DEADLINE_MS } = {}) {
    if (!Array.isArray(roots) || !roots.length) return Promise.resolve({ matches: [], total: 0, partial: false });
    if (stopped) return Promise.resolve(missed());
    try { current = current || start(); } catch { return Promise.resolve(missed()); }
    const box = current;
    return new Promise(resolve => {
      const id = ++lastId;
      clearTimeout(box.idle);
      const timer = setTimeout(() => discard(box), deadlineMs);
      box.pending.set(id, answer => {
        box.pending.delete(id);
        clearTimeout(timer);
        resolve(answer);
        if (current === box && !box.pending.size) {
          box.idle = setTimeout(() => discard(box), idleMs);
          box.idle.unref?.();
        }
      });
      try { box.worker.postMessage({ id, type: 'lookup', roots, name, suffix, limit }); } catch { discard(box); }
    });
  }

  /** For quit: ends the worker, and no lookup after this starts another. */
  function stop() {
    stopped = true;
    if (current) discard(current);
  }

  return { lookup, stop };
}

module.exports = { createFileNameIndex };
