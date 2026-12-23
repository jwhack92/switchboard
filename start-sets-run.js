'use strict';
// start-sets-run.js: starts a set of sessions (start-sets.js), one after the other, and
// is the channel of the pages for all that has to do with sets.
//
// The queue is that of the restore at start (runRestore in public/session-restore-runner.js),
// with its pause between two starts. It runs here and not in a page: it goes over several
// windows, and Stop is for all of them. A page opens what it is asked to, in its own window:
//   'start-set-ask' (askId, what, data) goes to the page, its answer comes back over the channel.
//   what: 'place'   how its sessions stand: { grid, order }
//         'open'    one entry of the set: {} or { sessionId, note }, or { error }
//         'show'    a session, when nothing else is on screen
// A page is asked only once it has said that it is ready, which is after its own share of
// the restore: two queues at once would start twice as much in the same time.
//
// One set at a time. 'start-set-progress' tells every window how far it is.

const { randomUUID } = require('crypto');
const { runRestore } = require('./public/session-restore-runner');
const { isRecorded } = require('./session-restore-plan');
const { createStartSets, apart, Refusal } = require('./start-sets');

const READY_MS = 120000; // a window with ten sessions of the last run to reopen first
const OPEN_MS = 90000;
const PLACE_MS = 3000;
const NO_ANSWER = 'The window did not answer.';
const CLOSED = 'Its window was closed.';

/**
 * Which window of now each window of the set gets: a Map of index -> window id, without those that have to be made.
 *   wanted   [{ index, bounds }]    open   [{ id, bounds }]
 *   shownIn  index -> the window that shows sessions of it already
 *   from     the window that was clicked: all of a set with one window goes there
 * No window is made as long as there is one that has no part of the set yet.
 */
function placeWindows({ wanted, open, shownIn = new Map(), from = null }) {
  const placed = new Map();
  const free = new Map(open.map((one) => [one.id, one]));
  const give = (index, id) => { placed.set(index, id); free.delete(id); };
  for (const { index } of wanted) if (free.has(shownIn.get(index))) give(index, shownIn.get(index));
  if (wanted.length === 1 && !placed.size && free.has(from)) give(wanted[0].index, from);
  // The nearest pair first, or a window would lose its own place to one further away.
  const rest = wanted.filter(({ index }) => !placed.has(index));
  const pairs = rest.flatMap(({ index, bounds }) => [...free.values()].map((one) => ({ index, id: one.id, far: apart(bounds, one.bounds) })));
  pairs.sort((a, b) => (a.far === b.far ? 0 : a.far - b.far));
  for (const { index, id } of pairs) if (!placed.has(index) && free.has(id)) give(index, id);
  return placed;
}

/**
 * registry              window-registry.js
 * makeWindow(bounds)    a new window at that place
 * boundsOf(win)
 * liveSessions()        [{ id, projectPath, projectFolder, ownerWindowId, isPlainTerminal, exited, stopRequested }]
 * findLive(id)          { id } of the running session, also under an id it had before, or null
 * infoOf(id)            { name, options, projectId, trackId } of a session
 * activeIn(windowId)    the session a window shows
 * whatIsWrong(folder)   why nothing can start there, or null
 * hasConversation(folder, id)
 * ending()              the app quits: nothing is started any more
 * atLaunch()            the id of the set that starts with the app, or nothing
 */
function createStartSetsRun({
  store, registry, makeWindow, boundsOf, liveSessions, findLive, infoOf, activeIn, whatIsWrong, hasConversation, ending, log, atLaunch = () => null,
  newId = () => randomUUID(), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  setTimeout: later = setTimeout, clearTimeout: never = clearTimeout,
}) {
  // --- Asking a page ---

  const pages = new Map(); // window id -> { ready: a promise, isReady(answer), was: it has said so }
  const asked = new Map(); // ask id -> { windowId, settle }

  function pageOf(windowId) {
    if (!pages.has(windowId)) {
      const page = { was: false };
      page.ready = new Promise((resolve) => { page.isReady = (answer) => { page.was = true; resolve(answer); }; });
      pages.set(windowId, page);
    }
    return pages.get(windowId);
  }

  /** The page is a new one: what the one before was asked, nobody answers. */
  function pageLoads(windowId) {
    if (pages.get(windowId)?.was) pages.delete(windowId); // else somebody may wait for this very page
    for (const one of asked.values()) if (one.windowId === windowId) one.settle({ error: NO_ANSWER });
  }

  function windowClosed(windowId) {
    pages.get(windowId)?.isReady({ error: CLOSED });
    pages.delete(windowId);
    for (const one of asked.values()) if (one.windowId === windowId) one.settle({ error: CLOSED });
  }

  function within(promise, ms) {
    let timer;
    const late = new Promise((resolve) => { timer = later(() => resolve({ error: NO_ANSWER }), ms); timer.unref?.(); });
    return Promise.race([promise, late]).finally(() => never(timer));
  }

  async function ask(windowId, what, data, ms) {
    const askId = newId();
    const answer = new Promise((settle) => asked.set(askId, { windowId, settle }));
    try {
      if (!registry.sendTo(windowId, 'start-set-ask', askId, what, data)) return { error: CLOSED };
      return await within(answer, ms) || {};
    } finally {
      asked.delete(askId);
    }
  }

  // --- Saving ---

  const openWindows = () => registry.allWindows().sort((a, b) => a.id - b.id).map((win) => ({ id: win.id, bounds: boundsOf(win) }));

  /** The fields of an entry for a session that runs. */
  const entryFor = ({ id, projectPath, projectFolder }) => ({ sessionId: id, projectPath, projectFolder, ...infoOf(id) });

  /** What the windows show now. all: every window, else only this one. */
  async function whatIsOpen(windowId, all, mustKnow = false) {
    const sessions = liveSessions().filter(isRecorded);
    const windows = openWindows().filter((one) => all || one.id === windowId);
    return Promise.all(windows.map(async ({ id, bounds }) => {
      const own = sessions.filter((session) => session.ownerWindowId === id);
      // A page that is stuck or loading says nothing: then they stand in the order they were started in.
      const { grid, order, error } = own.length ? await ask(id, 'place', {}, PLACE_MS) : {};
      if (error && mustKnow) throw new Refusal('A window did not answer in time, so nothing was saved: the set would lose its order and its grid. Try again in a moment.');
      const at = new Map((Array.isArray(order) ? order : []).map((one, i) => [one, i]));
      const place = (session) => at.get(session.id) ?? at.size;
      return { bounds, grid: grid === true, activeSessionId: activeIn(id), sessions: own.sort((a, b) => place(a) - place(b)).map(entryFor) };
    }));
  }

  async function save(windowId, { name, all, replace } = {}) {
    return store.save({ name, replace: replace === true, windows: await whatIsOpen(windowId, all === true, replace === true) });
  }

  /** How many sessions and windows each choice would take. */
  function counts(windowId) {
    const own = liveSessions().filter(isRecorded).filter((session) => session.ownerWindowId != null);
    return { here: own.filter((session) => session.ownerWindowId === windowId).length, all: own.length, windows: new Set(own.map((session) => session.ownerWindowId)).size };
  }

  function addSession(windowId, id, sessionId) {
    const session = liveSessions().filter(isRecorded).find((one) => one.id === sessionId);
    if (!session) throw new Refusal('Only a Claude session that runs can be added.');
    return store.addSession(id, entryFor(session), openWindows().find((one) => one.id === windowId)?.bounds);
  }

  // --- Starting ---

  let run = null;              // the one that goes on, or the last one
  const made = new Map();      // entry of a new session -> the session it started, while the app runs

  const isRunning = () => !!run && !run.over;
  /** at: which one it is at. problems: [{ name, why }]. The window that is told of the end is `tellIn`. */
  const state = () => run && {
    runId: run.id, name: run.set.name, total: run.set.entries.length, at: run.at, stopping: run.stopped, over: run.over,
    open: run.open, problems: run.problems, tellIn: registry.windowById(run.from) ? run.from : openWindows()[0]?.id ?? null,
  };
  const tell = () => registry.broadcast('start-set-progress', state());

  /** The running session of an entry: { id }, or null. */
  const liveOf = (entry, follow = store.follower()) => {
    const id = entry.kind === 'new' ? made.get(entry.id) : entry.sessionId;
    return id ? findLive(follow(id)) || findLive(id) : null;
  };

  function startRun(set, from) {
    run = { id: newId(), set, from, at: 0, open: 0, launched: 0, stopped: false, over: false, problems: [], placed: null, opened: new Map() };
    run.stopping = new Promise((resolve) => { run.stop = () => { run.stopped = true; resolve(); }; });
    return run;
  }

  /** The window an entry goes to, with its page ready. It is made for the first entry that needs it. */
  async function windowFor(one, index) {
    const wanted = one.set.windows.map(({ bounds }, i) => ({ index: i, bounds })).filter(({ index: i }) => one.set.entries.some((entry) => entry.window === i));
    if (!one.placed) {
      const shownIn = new Map();
      for (const entry of one.set.entries) {
        const live = liveOf(entry);
        const owner = live && registry.ownerId(live.id);
        if (owner != null && !shownIn.has(entry.window)) shownIn.set(entry.window, owner);
      }
      one.placed = placeWindows({ wanted, open: openWindows(), shownIn, from: one.from });
    }
    let id = one.placed.get(index);
    if (id != null && !registry.windowById(id)) id = (registry.windowById(one.from) ? one.from : openWindows()[0]?.id) ?? null; // the user has closed it: not again
    id ??= makeWindow(one.set.windows[index].bounds).id;
    one.placed.set(index, id);
    const page = await Promise.race([within(pageOf(id).ready, READY_MS), one.stopping]);
    if (page?.error) throw new Error(page.error);
    return id;
  }

  /** Answers false when nothing was launched: then there is nothing to pause for. */
  async function openEntry(one, entry) {
    one.at++;
    tell();
    const live = liveOf(entry);
    const owner = live && registry.ownerId(live.id);
    if (owner != null) { // it is on screen somewhere, and stays there
      one.open++;
      one.opened.set(entry.id, { sessionId: live.id, windowId: owner });
      return false;
    }
    if (!live) {
      const why = await whatIsWrong(entry.projectPath);
      if (why) throw new Error(why);
      if (entry.kind === 'session' && !await hasConversation(entry.projectFolder || '', entry.sessionId)) throw new Error('Its conversation is not there any more.');
    }
    const windowId = await windowFor(one, entry.window);
    if (one.stopped || ending()) return false;
    const { grid } = one.set.windows[entry.window];
    const { sessionId, projectPath, kind, name, options, promptId, projectId, trackId } = entry;
    const answer = await ask(windowId, 'open', {
      runId: one.id, entryId: entry.id, grid, kind: live ? 'running' : kind, sessionId: live ? live.id : sessionId, projectPath, name, options, promptId, projectId, trackId,
    }, OPEN_MS);
    if (answer.error) throw new Error(String(answer.error));
    const id = live ? live.id : typeof answer.sessionId === 'string' ? answer.sessionId : sessionId;
    if (kind === 'new') made.set(entry.id, id);
    one.open++;
    one.launched++;
    one.opened.set(entry.id, { sessionId: id, windowId });
    if (answer.note) one.problems.push({ entryId: entry.id, name: entry.name || 'New session', why: String(answer.note) });
    return true;
  }

  /** Each window gets the session it showed. Where the user is at something by now, its page leaves that. */
  async function showLast(one) {
    if (!one.launched) { // all of them ran: the click still has to lead somewhere
      const { active } = one.set.windows[one.set.entries[0].window];
      const first = one.opened.get(active) || one.opened.values().next().value;
      if (first && one.isClick) registry.focusSession(first.sessionId);
      return;
    }
    await Promise.all(one.set.windows.map(({ active }, index) => {
      const own = one.set.entries.filter((entry) => entry.window === index); // the one it showed can have been moved to another
      const there = (own.some((entry) => entry.id === active) && one.opened.get(active)) || own.map((entry) => one.opened.get(entry.id)).find(Boolean);
      return there && ask(there.windowId, 'show', { sessionId: findLive(there.sessionId)?.id || there.sessionId }, PLACE_MS);
    }));
  }

  async function go(one) {
    try {
      await runRestore({ sessions: one.set.entries.map((entry) => ({ sessionId: entry.id, entry })), activeSessionId: null }, {
        openOne: async ({ entry }) => {
          try { return await openEntry(one, entry); } catch (err) {
            one.problems.push({ entryId: entry.id, name: entry.name || 'New session', why: err.message });
            return false; // it is told, and nothing was launched
          }
        },
        showActive() {},
        wait: (ms) => Promise.race([wait(ms), one.stopping]),
        stopped: () => one.stopped || ending(),
      });
      if (!ending()) await showLast(one);
    } catch (err) {
      log.error('[start-sets] a set was not started to its end:', err);
    }
    one.over = true;
    log.info(`[start-sets] ${one.open} of ${one.set.entries.length} are open${one.stopped ? ', stopped' : ''}`);
    if (!ending()) tell();
  }

  /** Answers once it has begun. isClick: the user is there and wants to see it. */
  function start(windowId, id, { isClick = true } = {}) {
    if (isRunning()) throw new Refusal(`“${run.set.name}” is still being started. Wait for it, or stop it.`);
    const set = store.current().find((one) => one.id === id);
    if (!set) throw new Refusal('This set was deleted in the meantime.');
    // After a /clear and a handoff two entries can lead to one session.
    const seen = new Set();
    set.entries = set.entries.filter((entry) => entry.kind === 'new' || (!seen.has(entry.sessionId) && seen.add(entry.sessionId)));
    if (!set.entries.length) throw new Refusal('There is no session in this set.');
    const one = startRun(set, windowId);
    one.isClick = isClick;
    tell();
    one.done = go(one);
    return { runId: one.id };
  }

  /** The set that starts with the app, once: with the first page that is ready, and not before the windows of the last run have their sessions. */
  let hasStarted = false;
  async function withTheApp(windowId) {
    if (hasStarted) return;
    hasStarted = true;
    const id = atLaunch();
    if (!id || !store.list().some((set) => set.id === id && set.entries.length)) return;
    await Promise.all(openWindows().map((one) => within(pageOf(one.id).ready, READY_MS)));
    if (ending() || isRunning() || !registry.allWindows().length) return;
    try { start(windowId, id, { isClick: false }); } catch (err) { log.warn(`[start-sets] not started with the app: ${err.message}`); }
  }

  function stop() {
    if (!isRunning() || run.stopped) return {};
    run.stop();
    tell();
    return {};
  }

  /** The program of one that was opened has ended at once. It can be known only after the end. */
  function notStarted(runId, entryId, why) {
    if (run?.id !== runId || run.problems.some((one) => one.entryId === entryId)) return {};
    const entry = run.set.entries.find((one) => one.id === entryId);
    if (!entry) return {};
    run.open--;
    run.problems.push({ entryId, name: entry.name || 'New session', why: String(why || 'It ended at once.') });
    if (run.over) tell();
    return {};
  }

  /** For the lists of the page: whether each one runs, and what is wrong with a folder. */
  function list() {
    const follow = store.follower();
    return store.current(follow).map((set) => ({ ...set, entries: set.entries.map((entry) => ({ ...entry, running: !!liveOf(entry, follow) })) }));
  }
  async function goneFolders(id) {
    const folders = [...new Set((store.list().find((set) => set.id === id)?.entries || []).map((entry) => entry.projectPath))];
    const wrong = await Promise.all(folders.map((folder) => whatIsWrong(folder)));
    return Object.fromEntries(folders.map((folder, i) => [folder, wrong[i]]).filter(([, why]) => why));
  }

  const actions = {
    list: () => list(),
    counts: (windowId) => counts(windowId),
    folders: (_windowId, id) => goneFolders(id),
    save: (windowId, spec) => save(windowId, spec),
    rename: (_windowId, id, name) => store.rename(id, name),
    remove: (_windowId, id) => store.remove(id),
    'remove-entry': (_windowId, id, entryId) => store.removeEntry(id, entryId),
    'move-entry': (_windowId, id, entryId, by) => store.moveEntry(id, entryId, by),
    'set-entry': (_windowId, id, entryId, spec) => store.setEntry(id, entryId, spec || {}),
    'add-session': (windowId, id, sessionId) => addSession(windowId, id, sessionId),
    'add-new': (_windowId, id, spec) => store.addNew(id, spec || {}),
    undo: (_windowId, token) => store.undo(token),
    start: (windowId, id) => start(windowId, id),
    stop: () => stop(),
    state: () => state(),
    // Of the page about itself.
    loads: (windowId) => { pageLoads(windowId); },
    ready: (windowId) => { pageOf(windowId).isReady({}); withTheApp(windowId); },
    answer: (windowId, askId, reply) => { const one = asked.get(askId); if (one?.windowId === windowId) one.settle(reply); },
    'not-started': (_windowId, runId, entryId, why) => notStarted(runId, entryId, why),
  };

  function registerIpc(ipcMain) {
    ipcMain.handle('start-sets', async (event, action, ...args) => {
      const windowId = registry.windowIdOf(event);
      if (windowId == null || !Object.hasOwn(actions, action)) return { error: 'Not known.' };
      try { return await actions[action](windowId, ...args); } catch (err) {
        if (err instanceof Refusal) return { error: err.message };
        log.error(`[start-sets] ${action} failed:`, err);
        return { error: `It did not work: ${err.message}` };
      }
    });
  }

  return { registerIpc, actions, start, stop, windowClosed, state, rekey: store.rekey, done: () => run?.done };
}

/** For main.js: the sets with their store. changed(): the pages read the list again. */
function registerStartSets({ app, ipcMain, getSetting, setSetting, links, madeAt, ...rest }) {
  const store = createStartSets({ getSetting, setSetting, links, madeAt, changed: () => rest.registry.broadcast('start-sets-changed') });
  const sets = createStartSetsRun({ store, ...rest });
  sets.registerIpc(ipcMain);
  app.on('browser-window-created', (_event, win) => {
    const { id } = win; // cannot be read any more once it is closed
    win.once('closed', () => sets.windowClosed(id));
  });
  return sets;
}

module.exports = { registerStartSets, createStartSetsRun, placeWindows };
