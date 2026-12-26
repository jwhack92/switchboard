'use strict';
// agents-page.js: main's half of the Agents page of a session: what its agents
// do, how they ended and what they answered.
//
// All reading is done by a thread (workers/agents-page.js). It runs while a
// window has the page open, and is told of a transcript when the watch on the
// projects folder reports it. A page whose window is hidden is told nothing; it
// asks for the list again when it is seen.
//
// Pure Node: the ipc is wired by registerIpc().

const path = require('path');
const { Worker } = require('worker_threads');

/** Files are read once nothing was written for the first time, and at the latest after the second. */
const QUIET_MS = 250;
const LONGEST_MS = 1000;
const GONE = 'the reading failed. Close this page and open it again.'; // after a colon

/**
 * createAgentsPage({ projectsDir, registry, folderOf, aliveSince, log })
 *   folderOf(id)     the folder of a session's transcript, or null
 *   aliveSince(id)   since when the program of the session runs, 0 when nobody knows, or null: it does not run
 */
function createAgentsPage({
  projectsDir, registry, folderOf, aliveSince, log,
  createWorker = () => new Worker(path.join(__dirname, 'workers', 'agents-page.js')),
  setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let worker = null;
  let closed = false;
  const views = new Map();   // window id -> { id, visible, alive }
  const heard = new WeakSet(); // the pages whose end we hear of
  const pending = new Map(); // session id -> Set of names
  const asked = new Map();   // number of a question -> its resolve
  let asks = 0;
  let quiet = null, longest = null;

  function stop() {
    const old = worker;
    worker = null;
    clearTimer(quiet);
    clearTimer(longest);
    quiet = longest = null;
    pending.clear();
    for (const resolve of asked.values()) resolve({ error: GONE });
    asked.clear();
    if (old) Promise.resolve(old.terminate()).catch(() => {});
  }

  function start() {
    if (worker) return;
    const mine = worker = createWorker();
    const gone = (err) => {
      if (worker !== mine) return;
      log.error('[agents-page] the reading thread ended', err);
      stop();
      // Not started again by itself: what ended it is still in the files.
      for (const [windowId, view] of views) registry.sendTo(windowId, 'agents-page-news', view.id, { error: GONE });
    };
    mine.on('message', (msg) => {
      if (worker !== mine) return;
      if (msg.type === 'answer') {
        asked.get(msg.ask)?.(msg.answer);
        asked.delete(msg.ask);
      } else tell(msg.id, { agents: msg.agents, gone: msg.gone, runs: msg.runs, ...('isPart' in msg && { isPart: msg.isPart }) });
    });
    mine.on('error', gone);
    mine.on('exit', (code) => gone(new Error(`exit code ${code}`)));
  }

  function tell(id, news) {
    for (const [windowId, view] of views) if (view.id === id && view.visible) registry.sendTo(windowId, 'agents-page-news', id, news);
  }

  const viewed = (id) => [...views.values()].some((view) => view.id === id && view.visible);

  function setView(windowId, view) {
    const before = views.get(windowId);
    if (view) views.set(windowId, view); else views.delete(windowId);
    if (before && worker && before.id !== view?.id && ![...views.values()].some((one) => one.id === before.id)) {
      worker.postMessage({ type: 'close', id: before.id });
    }
    if (!views.size) stop();
  }

  function flush() {
    clearTimer(quiet);
    clearTimer(longest);
    quiet = longest = null;
    for (const [id, names] of pending) if (worker && viewed(id)) worker.postMessage({ type: 'changed', id, names: [...names] });
    pending.clear();
  }

  /** relative: "folder/id.jsonl" or a file below "folder/id", as the watch on the projects folder reports it. */
  function noteTranscript(relative) {
    if (!worker) return;
    const [, name = '', ...below] = relative.split(/[\\/]/);
    const id = path.basename(name, '.jsonl');
    if (!viewed(id)) return;
    if (!pending.has(id)) pending.set(id, new Set());
    pending.get(id).add(below.join('/'));
    clearTimer(quiet);
    quiet = setTimer(flush, QUIET_MS);
    if (longest === null) longest = setTimer(flush, LONGEST_MS);
  }

  /** The watch missed something: the pages ask again. */
  function recheck() {
    for (const [windowId, view] of views) if (view.visible) registry.sendTo(windowId, 'agents-page-news', view.id, { again: true });
  }

  /** A program started or ended. */
  function runningChanged() {
    for (const [windowId, view] of views) {
      const alive = aliveSince(view.id);
      if (alive === view.alive) continue;
      view.alive = alive;
      if (view.visible) registry.sendTo(windowId, 'agents-page-news', view.id, { aliveSince: alive });
    }
  }

  function ask(question) {
    if (!worker) return Promise.resolve({ error: GONE });
    return new Promise((resolve) => {
      asked.set(++asks, resolve);
      worker.postMessage({ ...question, ask: asks });
    });
  }

  /** The window shows the page of this session, or of one workflow (run), or with one agent that is looked for (task): { agents, runs, isPart, aliveSince } or { error }. */
  async function open(event, id, run, task) {
    const windowId = registry.windowIdOf(event);
    if (closed || windowId == null || typeof id !== 'string') return { error: GONE };
    const page = event.sender;
    if (!heard.has(page)) {
      heard.add(page);
      // A page that closes, crashes or is loaded again says nothing any more.
      for (const end of ['destroyed', 'render-process-gone', 'did-navigate']) page.on(end, () => setView(windowId, null));
    }
    const alive = aliveSince(id);
    setView(windowId, { id, visible: true, alive });
    const folder = folderOf(id);
    if (!folder) return { agents: [], runs: {}, aliveSince: alive };
    start();
    const list = await ask({ type: 'open', id, dir: path.join(projectsDir, folder, id), ...(typeof run === 'string' && { run }), ...(typeof task === 'string' && { task }) });
    return list.error ? list : { ...list, aliveSince: aliveSince(id) }; // it may have ended while the thread read
  }

  /** The page is 'hidden' with its window, or 'closed'. It opens again with open(). */
  function leave(event, state) {
    const windowId = registry.windowIdOf(event);
    const view = views.get(windowId);
    if (!view) return;
    if (state === 'hidden') view.visible = false; else setView(windowId, null);
  }

  /** What the page of this window asks about its own session. */
  function about(event, question) {
    const view = views.get(registry.windowIdOf(event));
    return view ? ask({ ...question, id: view.id }) : { error: GONE };
  }

  function registerIpc(ipcMain) {
    ipcMain.handle('agents-page-open', open);
    ipcMain.handle('agents-page-leave', leave);
    ipcMain.handle('agents-page-find', (event, text) => about(event, { type: 'find', text: String(text).slice(0, 1000) }));
    ipcMain.handle('agents-page-texts', (event, key) => about(event, { type: 'texts', key: String(key) }));
    ipcMain.handle('agents-page-workflow', (event, run) => about(event, { type: 'workflow', run: String(run) }));
    ipcMain.handle('agents-page-more', (event, key, from) => about(event, { type: 'more', key: String(key), from: Number.isSafeInteger(from) && from >= 0 ? from : null }));
  }

  return { registerIpc, noteTranscript, recheck, runningChanged, shutdown() { closed = true; views.clear(); stop(); } };
}

module.exports = { createAgentsPage };
