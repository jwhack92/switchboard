'use strict';
// The main process's side of the file name index (workers/index-file-names.js).
// The worker starts on the first lookup and ends after a minute without one, or
// when it crashes or stops answering; what it had indexed goes with it.

const path = require('node:path');
const { Worker } = require('node:worker_threads');
const folderAccess = require('./folder-access');

const WORKER = path.join(__dirname, 'workers', 'index-file-names.js');
// Above the worker's own time limit for a walk: a worker still silent is stuck.
const DEADLINE_MS = 8000;
// For a share to answer: a walk of one that does not would hold threads that all of the app reads with.
const SHARE_MS = 1000;

const missed = () => ({ matches: [], total: 0, partial: true });

function createFileNameIndex({ workerPath = WORKER, WorkerClass = Worker, idleMs = 60000, access = folderAccess } = {}) {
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
  function lookup(roots, name, options) {
    if (!Array.isArray(roots) || !roots.length) return Promise.resolve({ matches: [], total: 0, partial: false });
    return roots.every(root => access.mayLook(root, { tell: false })) ? walk(roots, name, options) : walkReachable(roots, name, options);
  }

  async function walkReachable(roots, name, options) {
    const there = await access.reachable(roots, SHARE_MS);
    if (there.length === roots.length) return walk(roots, name, options);
    return there.length ? { ...await walk(there, name, options), partial: true } : missed();
  }

  function walk(roots, name, { suffix, limit, deadlineMs = DEADLINE_MS } = {}) {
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
