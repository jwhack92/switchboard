'use strict';
// find-in-files.js: main's half of "find in the files of a folder". The work is
// done by a thread for each page that searches (workers/find-in-files.js).
//
// A new search ends the one before it. The thread sees to that itself, unless an
// expression keeps it busy: some take longer than anybody waits. Then the thread
// is ended from here, with the git it has started.
//
// Pure Node: the ipc is wired by registerIpc().

const path = require('path');
const { Worker } = require('worker_threads');
const { LIMITS } = require('./workers/find-in-files-limits');

const GRACE_MS = 300;       // for the thread to say that it has heard, and twice as long each time a new one was no better
const GRACE_MOST_MS = 10000;
const LATE_MS = 1500;       // over its own time limit
const IDLE_MS = 30000;      // it has the list of files, which the next search uses
const MAX_WORDS = 1000;

const isRoot = (root) => typeof root === 'string' && path.isAbsolute(root) && !root.includes('\0');

/** What is typed after "@", as it goes to the thread, or null. Nothing yet is a request too. */
function cleanCompletion(request) {
  const { root, words, more } = request || {};
  if (!isRoot(root) || typeof words !== 'string' || words.length > MAX_WORDS || /[\0\r\n]/.test(words)) return null;
  return { type: 'complete', root, words, more: more === true };
}

/** The request of a page as it goes to the thread, or null. */
function cleanRequest(request) {
  const { id, root, words, regex, matchCase, whole, fresh, replace } = request || {};
  if (!Number.isSafeInteger(id) || !isRoot(root)) return null;
  if (typeof words !== 'string' || !words.trim() || words.length > MAX_WORDS || /[\0\r\n]/.test(words)) return null;
  return { type: 'find', id, root, words, regex: regex === true, matchCase: matchCase === true, whole: whole === true, fresh: fresh === true, replace: replace === true };
}

function createFindInFiles({
  log = console, createWorker = () => new Worker(path.join(__dirname, 'workers', 'find-in-files.js')),
  kill = (pid) => process.kill(pid, 'SIGKILL'), setTimer = setTimeout, clearTimer = clearTimeout, limitMs = LIMITS.ms,
  unsavedTexts = async () => [], // what is typed in the windows and not saved: a list for a replace has it
}) {
  const boxes = new Map();     // page -> { worker, request, completing, waits, late, idle, children }
  const heard = new WeakSet(); // the pages whose end we hear of
  let closed = false;
  let lastCompletion = 0;
  let graceMs = GRACE_MS;      // on a busy computer a thread that is well is late, and a new one only makes it busier

  const send = (page, message) => { if (!page.isDestroyed()) page.send('find-in-files', message); };

  /** Ends a thread, and every git it has started. */
  function discard(page) {
    const box = boxes.get(page);
    if (!box) return;
    boxes.delete(page);
    for (const timer of [box.waits, box.late, box.idle]) clearTimer(timer);
    // It says when one has ended, so these are still its own.
    for (const pid of box.children) try { kill(pid); } catch {} // ended just now
    Promise.resolve(box.worker.terminate()).catch(() => {});
    for (const answer of [...box.completing.values()]) answer({ items: [], lost: true });
  }

  function finish(page, message) {
    const box = boxes.get(page);
    const { id } = box.request;
    box.request = null;
    clearTimer(box.late);
    rest(page, box);
    send(page, { type: 'done', limits: [], large: 0, ...message, id });
  }

  function rest(page, box) {
    clearTimer(box.idle);
    if (box.request || box.completing.size) return;
    box.idle = setTimer(() => discard(page), IDLE_MS);
    box.idle.unref?.();
  }

  function onMessage(page, box, message) {
    if (boxes.get(page) !== box) return;
    if (message.type === 'child') {
      if (message.runs) box.children.add(message.pid); else box.children.delete(message.pid);
      return;
    }
    if (message.type === 'begin' || message.type === 'stopped') {
      box.answered = true;
      if (box.waits !== null) graceMs = Math.max(GRACE_MS, graceMs / 2);
      clearTimer(box.waits);
      box.waits = null;
      return;
    }
    if (message.type === 'completed') { box.completing.get(message.id)?.({ items: message.items, error: message.error }); return; }
    if (message.id !== box.request?.id) return;
    if (message.type === 'done') finish(page, message); else send(page, message);
  }

  function boxOf(page) {
    if (boxes.has(page)) return boxes.get(page);
    const worker = createWorker();
    const box = { worker, request: null, completing: new Map(), waits: null, late: null, idle: null, children: new Set(), answered: false };
    boxes.set(page, box);
    worker.on('message', (message) => onMessage(page, box, message));
    const failed = (why) => {
      if (boxes.get(page) !== box) return;
      log.error('[find-in-files] the thread ended:', why);
      const { request } = box;
      discard(page);
      if (request) send(page, { type: 'done', id: request.id, error: 'The search stopped by itself, so more may match. Search again.', limits: [], large: 0 });
    };
    worker.on('error', (err) => failed(err.message));
    worker.on('exit', (code) => failed(`exit code ${code}`));
    return box;
  }

  /** To the thread. One that was heard from before and does not answer is busy with an expression. */
  function tell(page, box, message, busy) {
    clearTimer(box.waits);
    box.waits = box.answered ? setTimer(() => { graceMs = Math.min(graceMs * 2, GRACE_MOST_MS); busy(); }, graceMs) : null;
    box.worker.postMessage(message);
  }

  /** A page that closes, crashes or is loaded again wants no answer any more. */
  function hearEnd(page) {
    if (heard.has(page)) return;
    heard.add(page);
    for (const end of ['destroyed', 'render-process-gone', 'did-navigate']) page.on(end, () => discard(page));
  }

  /**
   * The files and folders for what is typed after "@", in the thread and from the list of files of the
   * page's searches: { items, error }. lost: the thread ended before it answered; asked again, a new one does.
   */
  function complete(page, asked) {
    const request = cleanCompletion(asked);
    if (closed || !request) return Promise.resolve({ items: [], error: 'No files can be listed here.' });
    hearEnd(page);
    const box = boxOf(page);
    clearTimer(box.idle);
    const id = ++lastCompletion;
    return new Promise((resolve) => {
      const late = setTimer(() => {
        box.completing.get(id)?.({ items: [], error: 'The folder does not answer.' });
        if (!box.request && boxes.get(page) === box) discard(page); // a search has a time limit of its own
      }, limitMs + LATE_MS);
      box.completing.set(id, (answer) => {
        box.completing.delete(id);
        clearTimer(late);
        if (boxes.get(page) === box) rest(page, box);
        resolve(answer);
      });
      box.worker.postMessage({ ...request, id });
    });
  }

  function find(page, asked) {
    if (closed) return;
    const request = cleanRequest(asked);
    if (!request) {
      if (Number.isSafeInteger(asked?.id)) send(page, { type: 'done', id: asked.id, error: 'The search did not start. Type the words again.', limits: [], large: 0 });
      return;
    }
    hearEnd(page);
    const box = boxOf(page);
    clearTimer(box.idle);
    clearTimer(box.late);
    box.request = request;
    box.late = setTimer(() => {
      discard(page);
      send(page, { type: 'done', id: request.id, limits: ['time'], large: 0 });
    }, limitMs + LATE_MS);
    const begin = (message) => tell(page, box, message, () => { discard(page); find(page, asked); });
    if (!request.replace) { begin(request); return; }
    unsavedTexts().catch(() => []).then((unsaved) => {
      if (boxes.get(page) === box && box.request === request) begin({ ...request, unsaved });
    });
  }

  /** The page has closed the search `id`, or changes its words. */
  function stop(page, id) {
    const box = boxes.get(page);
    if (!box?.request || box.request.id !== id) return;
    box.request = null;
    clearTimer(box.late);
    rest(page, box);
    // A thread that has not said a word yet gets its time too: it may be starting.
    box.answered = true;
    tell(page, box, { type: 'stop' }, () => discard(page));
  }

  function registerIpc(ipcMain) {
    ipcMain.on('find-in-files-start', (event, request) => find(event.sender, request));
    ipcMain.handle('complete-paths', (event, request) => complete(event.sender, request));
    ipcMain.on('find-in-files-stop', (event, id) => stop(event.sender, id));
  }

  return {
    find, stop, complete, registerIpc,
    shutdown() { closed = true; for (const page of [...boxes.keys()]) discard(page); },
  };
}

module.exports = { createFindInFiles, cleanRequest, cleanCompletion, LATE_MS };
