'use strict';
// tidy-sessions.js: main's half of the page "Tidy up sessions" (public/tidy-sessions.js).
//
// The page gets one list when it opens, and then asks for sizes, a few sessions at a
// time: a thread of its own reads them (workers/tidy-sessions.js), and lives as
// long as the page is open. Nothing is asked for while the window is hidden, so
// nothing runs then.
//
// Archiving goes through here, in groups. Deleting does not: the page asks
// session-delete.js for each one, with all its rules.

const path = require('path');
const { Worker } = require('worker_threads');
const { inSlices } = require('./slices');
const { ID } = require('./session-delete');

const NAME_LENGTH = 300;
const MOST_AT_ONCE = 500; // what a page may ask for in one go
const RUNS = 'It is running.';
const RUNS_ELSEWHERE = 'It is open in another program.';
const GONE = 'It is not in the list any more.';

const isOwn = (list) => Array.isArray(list) && list.length <= MOST_AT_ONCE;

/** Written by the user (session-labels.js); a version without labels has none. */
function hasLabels(text) {
  if (!text) return false;
  try { return JSON.parse(text).length > 0; } catch { return true; } // it says something: keep it
}

/** What other things of the app point to: session id -> the names of its marks. */
function pointedTo(db) {
  const marks = new Map();
  const add = (id, mark) => {
    if (!id) return;
    if (!marks.has(id)) marks.set(id, new Set());
    marks.get(id).add(mark);
  };
  for (const { id } of db.listProjects()) for (const link of db.listPlanLinks(id)) add(link.sessionId, 'project');
  for (const schedule of db.listSchedules()) add(schedule.lastSessionId, 'schedule');
  for (const run of db.listScheduleRuns()) add(run.sessionId, 'schedule');
  return marks;
}

function marksOf(meta, projects, marks = new Set()) {
  if (projects.has(meta?.projectId)) marks.add('project');
  if (meta?.starred) marks.add('pinned');
  if (hasLabels(meta?.labels)) marks.add('label');
  return [...marks];
}

/** One step for each session. runs(id): it is left out, but what its history points to still counts. */
function* listSteps(db, runs) {
  const metas = db.getAllMeta();
  yield;
  const cached = db.getAllCached();
  yield;
  const pointed = pointedTo(db);
  const projects = new Set(db.listProjects().map(({ id }) => id));
  const sessions = [];
  const running = [];
  for (const row of cached) {
    const id = row.sessionId;
    if (runs(id)) { running.push(id); continue; }
    const meta = metas.get(id);
    sessions.push({
      id,
      name: String(meta?.name || row.aiTitle || row.summary || '').slice(0, NAME_LENGTH),
      folder: row.projectPath || '',
      used: Date.parse(row.modified) || 0,
      messages: row.messageCount || 0,
      archived: !!meta?.archived,
      byProgram: row.scripted === 1 || !!meta?.scheduleId,
      marks: marksOf(meta, projects, pointed.get(id)),
      fileMs: Date.parse(row.fileMtime) || 0, // the time of its transcript when the lists read it
    });
    yield;
  }
  return { sessions, running };
}

/**
 * db                   db.js
 * runsHere(id)         a terminal of this app runs it
 * elsewhere()          { id: ... } of those that run in another program, as far as it is known
 * archivedNow(id, is)   it went into the archive, or came out of it
 * changed()            the lists of all windows are old
 */
function createTidySessions({ db, claudeDir, projectsDir, runsHere, elsewhere, archivedNow, changed, log, createWorker }) {
  const pages = new Map(); // the page (webContents) -> { worker, asked, ids }
  const heard = new WeakSet();
  let asks = 0;

  const runs = (id) => (runsHere(id) ? RUNS : id in elsewhere() ? RUNS_ELSEWHERE : null);

  function close(page) {
    const one = pages.get(page);
    if (!one) return;
    pages.delete(page);
    endWorker(one, 'The page was closed.');
  }

  function endWorker(one, why) {
    const { worker } = one;
    one.worker = null;
    for (const resolve of one.asked.values()) resolve({ error: why });
    one.asked.clear();
    if (worker) Promise.resolve(worker.terminate()).catch(() => {});
  }

  /** { sessions, running }, or null when the page was closed or opened again in between. */
  async function open(page) {
    close(page);
    if (!heard.has(page)) {
      heard.add(page);
      // A page that closes, crashes or is loaded again says nothing any more.
      for (const end of ['destroyed', 'render-process-gone', 'did-navigate']) page.on(end, () => close(page));
    }
    const one = { worker: null, asked: new Map(), ids: [] };
    pages.set(page, one);
    const stopped = () => pages.get(page) !== one;
    const list = await inSlices(listSteps(db, runs), { stopped });
    if (!list || stopped()) return null;
    one.ids = [...list.sessions.map(({ id }) => id), ...list.running];
    return list;
  }

  function ask(page, question) {
    const one = pages.get(page);
    if (!one) return Promise.resolve({ error: 'The page was closed.' });
    if (!one.worker) {
      const worker = one.worker = createWorker({ claudeDir, projectsDir, ids: one.ids.filter((id) => ID.test(id)) });
      const gone = (err) => {
        if (one.worker !== worker) return;
        log.error('[tidy-sessions] the reading thread ended', err);
        endWorker(one, 'Reading the sessions failed.');
      };
      worker.on('message', ({ ask: number, ...answer }) => {
        one.asked.get(number)?.(answer);
        one.asked.delete(number);
      });
      worker.on('error', gone);
      worker.on('exit', (code) => gone(new Error(`exit code ${code}`)));
    }
    return new Promise((resolve) => {
      one.asked.set(++asks, resolve);
      one.worker.postMessage({ ...question, ask: asks });
    });
  }

  /** { sizes: [{ id, bytes, usedMs, points }] }. An id that is none gets no answer: it never becomes a path. */
  const measure = (page, ids) => (isOwn(ids) ? ask(page, { type: 'measure', ids }) : Promise.resolve({ sizes: [] }));

  /** { gone }: those of the folders the sessions worked in that are not there any more. */
  const folders = (page, list) => (Array.isArray(list) ? ask(page, { type: 'folders', folders: list.filter((one) => typeof one === 'string') }) : Promise.resolve({ gone: [] }));

  /** How they are now, without those that run or are gone: the page can be older than a pin, by hours. */
  function now(ids) {
    if (!isOwn(ids)) return { sessions: [] };
    const pointed = pointedTo(db);
    const projects = new Set(db.listProjects().map((one) => one.id));
    return { sessions: ids.filter((id) => typeof id === 'string' && db.getCachedFolder(id) && !runs(id)).map((id) => {
      const meta = db.getMeta(id);
      return { id, archived: !!meta?.archived, marks: marksOf(meta, projects, pointed.get(id)) };
    }) };
  }

  /** { done, left: [{ id, why }] }. One that is as it should be already is in neither: Undo must not turn it. */
  function archive(ids, archived) {
    const done = [];
    const left = [];
    if (!isOwn(ids)) return { done, left };
    for (const id of ids) {
      try {
        if (typeof id !== 'string' || !db.getCachedFolder(id)) { left.push({ id, why: GONE }); continue; }
        if (!!db.getMeta(id)?.archived === !!archived) continue;
        const why = archived ? runs(id) : null; // out of it any can come, as when one is opened
        if (why) { left.push({ id, why }); continue; }
        db.setArchived(id, archived ? 1 : 0);
        done.push(id);
      } catch (err) {
        log.error('[tidy-sessions] not archived:', err);
        left.push({ id, why: err.message });
        continue;
      }
      archivedNow(id, !!archived);
    }
    if (done.length) changed();
    return { done, left };
  }

  return { open, measure, folders, now, archive, close, closeAll() { for (const page of [...pages.keys()]) close(page); } };
}

function registerTidySessions({ ipcMain, app, ...options }) {
  const tidy = createTidySessions({
    createWorker: (workerData) => new Worker(path.join(__dirname, 'workers', 'tidy-sessions.js'), { workerData }), ...options,
  });
  const handle = (channel, run) => ipcMain.handle(channel, async (event, ...args) => {
    try { return await run(event.sender, ...args); } catch (err) {
      options.log.error(`[tidy-sessions] ${channel}`, err);
      return { error: err.message };
    }
  });
  handle('tidy-sessions-open', tidy.open);
  handle('tidy-sessions-measure', tidy.measure);
  handle('tidy-sessions-folders', tidy.folders);
  handle('tidy-sessions-now', (_page, ids) => tidy.now(ids));
  handle('tidy-sessions-archive', (_page, ids, archived) => tidy.archive(ids, archived));
  handle('tidy-sessions-close', tidy.close);
  app.once('will-quit', tidy.closeAll);
}

module.exports = { createTidySessions, registerTidySessions };
