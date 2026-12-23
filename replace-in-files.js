'use strict';
// replace-in-files.js: main's half of "replace in the files of a folder". The page
// says which files, as its list has them; a thread (workers/replace-in-files.js) reads
// each again and writes it. One thread for each job, apart from the one that searches:
// a new search ends that one, and what is written must not stop halfway for it.
//
// A file with text that is typed and not saved, in any window, is changed in the editor
// that has it (public/replace-in-editors.js) and not on the disk behind it. A window that
// does not say what it has stops the replace before the first file.
//
// For Undo the old pieces of text stay here, for each page, until it goes. Undo writes
// only what is still as the replace left it.
//
// No Electron: registerIpc() gets it.

const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');
const { cleanRequest } = require('./find-in-files');
const { madeFor } = require('./replace-in-files-disk');
const { begin } = require('./unfinished');

const FILE_MS = 25000;      // a file that takes longer has an expression without end
const STOP_MS = 1500;       // after Stop
const WINDOW_MS = 3000;     // for a window to say what it has
const HELD_MS = 60000;      // for a file that is being written, and for an editor to take its text: neither is broken off before
const KEPT_UNDOS = 50;
const KEPT_CHARS = 50 * 1024 * 1024;
const MAX_BY = 1000;

/** A request of a page, or null. */
function cleanReplace(request) {
  const search = cleanRequest(request);
  const { by, files } = request || {};
  if (!search || typeof by !== 'string' || by.length > MAX_BY || /[\0\r\n]/.test(by)) return null;
  if (!Array.isArray(files) || !files.length || !files.every((file) => typeof file?.path === 'string' && typeof file.sum === 'string'
    && (file.nth === undefined || Number.isSafeInteger(file.nth)))) return null;
  const { id, root, words, regex, matchCase, whole } = search;
  return { id, root, words, regex, matchCase, whole, by, files: files.map(({ path: file, sum, nth }) => ({ path: file, sum, nth })) };
}

/** told(event, folder): other windows read again what they show of it (folder-told.js) */
function createReplaceInFiles({
  log = console, windows, told = () => {}, createWorker = () => new Worker(path.join(__dirname, 'workers', 'replace-in-files.js')),
  setTimer = setTimeout, clearTimer = clearTimeout, fileMs = FILE_MS, stopMs = STOP_MS, windowMs = WINDOW_MS,
}) {
  const undos = new Map(); // page -> [{ id, root, files }], the last one at the end
  const jobs = new Map();  // page -> Map: id of the request -> what stops it
  const questions = new Map(); // token -> { win, settle }
  let lastToken = 0;
  let lastUndo = 0;
  let lastMark = 0;

  // ── The windows ─────────────────────────────────────────────────────────

  /** Asks the page of a window; null when it does not answer, or goes. */
  function ask(win, what, data, ms = windowMs) {
    const token = ++lastToken;
    return new Promise((resolve) => {
      const page = win.webContents;
      const ends = ['destroyed', 'render-process-gone', 'did-navigate'];
      const gone = () => settle(null);
      const settle = (answer) => { clearTimer(timer); questions.delete(token); for (const end of ends) page.off?.(end, gone); resolve(answer); };
      const timer = setTimer(gone, ms);
      for (const end of ends) page.on?.(end, gone);
      questions.set(token, { page: win.webContents, settle });
      try { win.webContents.send('replace-in-editors', what, token, data); } catch { settle(null); }
    });
  }

  /** One that is loading has no text yet: what it kept over a reload is compared with the disk when it is opened. */
  const hasPage = (win) => { try { const page = win.webContents; return !page.isDestroyed() && !page.isCrashed() && !page.isLoading(); } catch { return false; } };

  /** Every text that is typed and not saved: [{ win, filePath, text }]. */
  async function textsOfWindows() {
    const answers = await Promise.all(windows().filter(hasPage).map(async (win) => ({ win, texts: await ask(win, 'texts') })));
    // One that was closed meanwhile has nothing any more.
    if (answers.some(({ win, texts }) => !Array.isArray(texts) && hasPage(win))) throw new Error('A window of Switchboard does not answer, and it may have text that is not saved. Nothing was changed.');
    return answers.flatMap(({ win, texts }) => (texts || []).filter((one) => typeof one?.filePath === 'string' && path.isAbsolute(one.filePath) && typeof one.text === 'string')
      .map(({ filePath, text }) => ({ win, filePath, text })));
  }

  /** The same for a thread, which cannot be given a window. */
  const plain = (texts) => texts.map(({ filePath, text }) => ({ filePath, text }));
  const unsavedTexts = async () => plain(await textsOfWindows());

  // ── A job ───────────────────────────────────────────────────────────────

  function forget(page, id) {
    const running = jobs.get(page);
    running?.delete(id);
    if (!running?.size) jobs.delete(page);
  }

  /** Runs the thread to its end: { files, stopped, error }. */
  function runThread(page, id, message) {
    return new Promise((resolve) => {
      const worker = createWorker();
      const files = [];
      let timer;
      let over = false;
      const end = (how) => {
        if (over) return;
        over = true;
        clearTimer(timer);
        forget(page, id);
        Promise.resolve(worker.terminate()).catch(() => {});
        resolve({ files, ...how });
      };
      const wait = (ms, how) => { clearTimer(timer); timer = setTimer(() => end(how), ms); };
      let writing = null; // the file it writes now: ended in the middle, nobody would know what is on the disk
      worker.on('message', (said) => {
        if (said.type === 'writing') {
          writing = said.path;
          wait(HELD_MS, { stopped: true, error: `Writing ${said.path} did not end. Look at this file: it may have the new text.` });
          return;
        }
        writing = null;
        if (said.type === 'done') { end({ stopped: said.stopped, error: said.error }); return; }
        files.push(said);
        if (stopping) wait(stopMs, { stopped: true }); else wait(fileMs, late);
      });
      worker.on('error', (err) => { log.error('[replace-in-files] the thread ended:', err.message); end({ error: 'The replacing stopped by itself. The list shows which files were changed.' }); });
      worker.on('exit', () => end({ error: 'The replacing stopped by itself. The list shows which files were changed.' }));
      const late = { stopped: true, error: 'One file took too long, so the replace was stopped there.' };
      let stopping = false;
      jobs.get(page).set(id, () => {
        stopping = true;
        try { worker.postMessage({ type: 'stop' }); } catch {}
        if (writing === null) wait(stopMs, { stopped: true });
      });
      wait(fileMs, late);
      worker.postMessage(message);
    });
  }

  /** What the thread found for files with unsaved text goes into their editors. */
  async function intoEditors(files, unsaved, root) {
    for (const file of files) {
      if (file.state !== 'editor') continue;
      const { edits } = file;
      delete file.edits;
      const holder = unsaved.find(({ filePath }) => samePath(filePath, path.join(root, file.path)));
      const taken = holder && hasPage(holder.win) && await ask(holder.win, 'edit', { filePath: holder.filePath, text: holder.text, edits }, HELD_MS);
      file.state = taken === true ? 'done' : 'changed';
      file.editor = true;
      if (taken !== true) { delete file.undo; delete file.again; }
    }
  }

  async function job(page, id, message) {
    // Stop and a quit also count while the windows are asked.
    let halted = false;
    if (!jobs.has(page)) jobs.set(page, new Map());
    jobs.get(page).set(id, () => { halted = true; });
    let unsaved;
    try { unsaved = await textsOfWindows(); } catch (err) { forget(page, id); throw err; }
    if (halted) { forget(page, id); return { files: [], stopped: true }; }
    // One the app is ended in stays in the user's folder; the note says so to the next start.
    const mark = `${process.pid}-${++lastMark}`;
    const end = begin(message.files.map((file) => madeFor(path.resolve(message.root, file.path), mark)));
    const answer = await runThread(page, id, { ...message, unsaved: plain(unsaved), mark }).finally(end);
    await intoEditors(answer.files, unsaved, realRoot(message.root));
    return answer;
  }

  async function replace(page, asked) {
    const request = cleanReplace(asked);
    if (!request) return { error: 'Nothing was replaced: the search is not complete. Search again first.', files: [] };
    const { id, ...message } = request;
    const { files, stopped, error } = await job(page, id, { type: 'replace', ...message });
    const undo = keepUndo(page, request.root, files.filter((file) => file.state === 'done' && file.undo).map(({ path: file, undo: how }) => ({ path: file, ...how })));
    return { files: files.map(({ undo: _undo, type: _type, ...file }) => file), left: request.files.length - files.length, stopped, error, undo };
  }

  // ── Undo ────────────────────────────────────────────────────────────────

  const charsOf = ({ files }) => files.reduce((sum, { path: file, edits }) => sum + file.length + edits.reduce((size, { insert }) => size + insert.length + 16, 0), 0);

  function keepUndo(page, root, files) {
    if (!files.length || page.isDestroyed()) return null;
    if (!undos.has(page)) {
      undos.set(page, []);
      // A page that is loaded again has no button for it any more.
      const forget = () => {
        undos.delete(page);
        for (const event of ['destroyed', 'render-process-gone', 'did-navigate']) page.off(event, forget);
      };
      for (const event of ['destroyed', 'render-process-gone', 'did-navigate']) page.on(event, forget);
    }
    const kept = undos.get(page);
    const entry = { id: ++lastUndo, root, files };
    entry.chars = charsOf(entry);
    kept.push(entry);
    let chars = kept.reduce((sum, one) => sum + one.chars, 0);
    // The last one stays, however large it is.
    while (kept.length > 1 && (kept.length > KEPT_UNDOS || chars > KEPT_CHARS)) chars -= kept.shift().chars;
    return entry.id;
  }

  async function undo(page, id) {
    const entry = undos.get(page)?.find((one) => one.id === id);
    if (!entry) return { error: 'This cannot be taken back any more.', files: [] };
    // The other list of this folder in the same window does it.
    if (entry.busy) return { error: 'This is being taken back already.', files: [], undo: id };
    entry.busy = true;
    try {
      const { files, stopped, error } = await job(page, `undo ${id}`, { type: 'undo', root: entry.root, files: entry.files });
      // What was only in the way may be out of it at the next try. What has changed never comes back.
      const over = new Set(files.filter(({ state }) => !['failed', 'protected', 'owner'].includes(state)).map((file) => file.path));
      entry.files = entry.files.filter((file) => !over.has(file.path));
      const kept = undos.get(page);
      if (!entry.files.length && kept) kept.splice(kept.indexOf(entry), 1);
      return { files: files.map(({ type: _type, ...file }) => file), left: 0, stopped, error, undo: entry.files.length ? id : null };
    } catch (err) {
      log.warn('[replace-in-files]', err.message);
      return { error: err.message, files: [], undo: id }; // nothing was begun: it can be tried again
    } finally { entry.busy = false; }
  }

  const stop = (page, id) => jobs.get(page)?.get(id)?.();

  function registerIpc(ipcMain) {
    const answered = (act, rootOf) => async (event, asked) => {
      const root = rootOf(event.sender, asked);
      try {
        const answer = await act(event.sender, asked);
        if (answer.files.some(({ state }) => state === 'done')) told(event, root);
        return answer;
      } catch (err) {
        log.warn('[replace-in-files]', err.message);
        return { error: err.message, files: [] };
      }
    };
    ipcMain.handle('replace-in-files', answered(replace, (_page, asked) => asked?.root));
    ipcMain.handle('replace-in-files-undo', answered(undo, (page, id) => undos.get(page)?.find((one) => one.id === id)?.root));
    ipcMain.on('replace-in-files-stop', (event, id) => stop(event.sender, id));
    ipcMain.on('replace-in-editors-answer', (event, token, answer) => {
      const question = questions.get(token);
      if (question?.page === event.sender) question.settle(answer);
    });
  }

  return {
    registerIpc, replace, undo, stop, unsavedTexts,
    /** Before a quit: the file it is at is written to its end, no other one is begun. */
    shutdown() { for (const running of jobs.values()) for (const halt of [...running.values()]) halt(); },
  };
}

function realRoot(root) { try { return fs.realpathSync(root); } catch { return root; } }

function samePath(a, b) {
  const same = (one) => { const real = realRoot(one); return process.platform === 'linux' ? real : real.toLowerCase(); };
  return same(a) === same(b);
}

module.exports = { createReplaceInFiles, cleanReplace };
