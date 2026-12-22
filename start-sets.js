'use strict';
// start-sets.js: sets of sessions that start together, each with a name. Here: what a
// set holds, how it is kept, and every change to it. How one is started: start-sets-run.js.
//
//   set     { id, name, windows: [{ bounds, grid, active }], entries }
//           bounds: where the window stood. grid: it showed the grid. active: the entry it had on screen
//   entry   { id, kind, sessionId, projectPath, projectFolder, name, options, window, promptId, projectId, trackId }
//           kind      'session': goes on with that session. 'new': a new one in that folder each time
//           window    the index of its window. The entries stand in the order of the windows, and
//                     in one window in the order of its list, which is that of its grid
//           options   what was chosen for the session at its start (public/start-options.js)
//           promptId  only of a new one: the saved prompt that is its first message
//
// A session that went on under another id (/clear, a handoff, an accepted plan) is looked up
// when the set is read, by the links of session-links.js. The set keeps the id it was given.

const { randomUUID } = require('crypto');
const { clean: cleanOptions } = require('./public/start-options');

const SETS_KEY = 'startSets';
const MOST = Object.freeze({ sets: 50, entries: 60, name: 60, title: 200 });

/** An error whose text the user may read as it is. */
class Refusal extends Error {}

const isText = (value) => typeof value === 'string' && value !== '';
const textOrNull = (value) => (isText(value) ? value : null);
const oneLine = (text, most) => (typeof text === 'string' ? text.replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, most).trim() : '');
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

function cleanBounds(bounds) {
  if (!bounds || !['x', 'y', 'width', 'height'].every((key) => Number.isFinite(bounds[key]))) return null;
  return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
}

function cleanEntry(entry, windows) {
  if (!entry || !isText(entry.id) || !isText(entry.projectPath)) return null;
  const kind = entry.kind === 'new' ? 'new' : 'session';
  if (kind === 'session' && !isText(entry.sessionId)) return null;
  return {
    id: entry.id, kind,
    sessionId: textOrNull(entry.sessionId),
    projectPath: entry.projectPath,
    projectFolder: textOrNull(entry.projectFolder),
    name: oneLine(entry.name, MOST.title),
    options: cleanOptions(entry.options),
    window: Number.isInteger(entry.window) && entry.window >= 0 && entry.window < windows ? entry.window : 0,
    promptId: kind === 'new' ? textOrNull(entry.promptId) : null,
    projectId: textOrNull(entry.projectId),
    trackId: textOrNull(entry.trackId),
  };
}

const inOrder = (entries) => [...entries].sort((a, b) => a.window - b.window); // stable: the rest keeps its order

function cleanSet(set) {
  if (!set || !isText(set.id) || !oneLine(set.name, MOST.name) || !Array.isArray(set.entries)) return null;
  const windows = (Array.isArray(set.windows) ? set.windows : []).map((one) => ({ bounds: cleanBounds(one?.bounds), grid: one?.grid === true, active: textOrNull(one?.active) }));
  if (!windows.length) windows.push({ bounds: null, grid: false, active: null });
  const seen = new Set();
  const entries = set.entries.map((entry) => cleanEntry(entry, windows.length)).filter((entry) => entry && !seen.has(entry.id) && seen.add(entry.id));
  return { id: set.id, name: oneLine(set.name, MOST.name), windows, entries: inOrder(entries) };
}

/** What is stored, whatever it is, as sets. */
function cleanSets(stored) {
  if (stored?.v !== 1 || !Array.isArray(stored.sets)) return [];
  const seen = new Set();
  return stored.sets.map(cleanSet).filter((set) => set && !seen.has(set.id) && seen.add(set.id));
}

/** links: rows of session_links. → session id -> the ids that go on from it */
function partsAfter(links) {
  const after = new Map();
  for (const { sessionId: id, continues } of links) {
    if (!continues) continue;
    if (!after.has(continues)) after.set(continues, []);
    after.get(continues).push(id);
  }
  return after;
}

/**
 * The newest session that goes on from this one and is still there, else the session itself.
 * after: of partsAfter(). madeAt(id): when it began, in ms, or null when it is not there.
 */
function newestPart(sessionId, after, madeAt) {
  const seen = new Set([sessionId]);
  let newest = null;
  for (const id of seen) { // it grows while it is read
    for (const next of after.get(id) || []) {
      if (seen.has(next)) continue;
      seen.add(next);
      const at = madeAt(next);
      if (at !== null && (!newest || at > newest.at)) newest = { id: next, at };
    }
  }
  return newest ? newest.id : sessionId;
}

/** How far the middles of two places are from each other. Infinity when one is not known. */
function apart(a, b) {
  if (!a || !b) return Infinity;
  return Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2);
}

/**
 * links()      all rows of session_links
 * madeAt(id)   when a session began, in ms; null for one that is not there
 * changed()    the sets are others now
 */
function createStartSets({ getSetting, setSetting, links, madeAt, changed = () => {}, newId = () => randomUUID() }) {
  /** (id) => the session as it goes on now. The links are read once: for many ids, ask one of these. */
  function follower() {
    const after = partsAfter(links());
    return (sessionId) => newestPart(sessionId, after, madeAt);
  }
  const undos = new Map(); // token -> what takes one change back, until the app ends

  const list = () => cleanSets(getSetting(SETS_KEY));
  function write(sets) {
    setSetting(SETS_KEY, { v: 1, sets });
    changed();
  }

  const GONE = 'This set was deleted in the meantime.';
  /** Reads, changes one set and writes. change answers what the caller gets. */
  function withSet(id, change) {
    const sets = list();
    const set = sets.find((one) => one.id === id);
    if (!set) throw new Refusal(GONE);
    const answer = change(set, sets);
    set.entries = inOrder(set.entries);
    write(sets);
    return answer;
  }
  function entryOf(set, entryId) {
    const entry = set.entries.find((one) => one.id === entryId);
    if (!entry) throw new Refusal('This session was taken out in the meantime.');
    return entry;
  }
  function undoable(takeBack) {
    const token = newId();
    undos.set(token, takeBack);
    return token;
  }

  function nameFor(name, sets, id = null) {
    const tidy = oneLine(name, MOST.name);
    if (!tidy) throw new Refusal('Give it a name.');
    return { tidy, taken: sets.find((one) => one.id !== id && sameName(one.name, tidy)) || null };
  }

  const madeEntry = (fields) => ({ kind: 'session', window: 0, ...fields, id: newId() });

  /**
   * windows: [{ bounds, grid, activeSessionId, sessions: [entries without an id] }].
   * Answers { id }, or { taken: true } when a set has the name and `replace` was not said. A replaced one
   * keeps its id, for the setting that starts it with the app names it so.
   */
  function save({ name, windows, replace = false }) {
    const sets = list();
    const { tidy, taken } = nameFor(name, sets);
    if (taken && !replace) return { taken: true };
    if (!taken && sets.length >= MOST.sets) throw new Refusal(`There can be ${MOST.sets} sets. Delete one first.`);
    const filled = windows.filter((one) => one.sessions.length);
    const entries = filled.flatMap((one, window) => one.sessions.map((session) => madeEntry({ ...session, window })));
    if (!entries.length) throw new Refusal('No Claude session is open there.');
    if (entries.length > MOST.entries) throw new Refusal(`A set can have ${MOST.entries} sessions. These are ${entries.length}.`);
    const set = cleanSet({
      id: taken ? taken.id : newId(), name: tidy, entries,
      windows: filled.map((one, window) => ({
        bounds: one.bounds, grid: one.grid,
        active: entries.find((entry) => entry.window === window && entry.sessionId === one.activeSessionId)?.id,
      })),
    });
    if (!taken) { write([...sets, set]); return { id: set.id }; }
    write(sets.map((one) => (one.id === taken.id ? set : one)));
    return { id: set.id, undo: undoable(() => withSet(taken.id, (one) => { Object.assign(one, taken); })) };
  }

  function rename(id, name) {
    const sets = list();
    const { tidy, taken } = nameFor(name, sets, id);
    if (taken) throw new Refusal('Another set has this name.');
    return withSet(id, (set) => { set.name = tidy; return { id }; });
  }

  function remove(id) {
    const sets = list();
    const at = sets.findIndex((one) => one.id === id);
    if (at < 0) throw new Refusal(GONE);
    const [set] = sets.splice(at, 1);
    write(sets);
    return { name: set.name, undo: undoable(() => {
      const now = list();
      if (now.some((one) => one.id === id)) return;
      if (now.some((one) => sameName(one.name, set.name))) throw new Refusal('Another set has this name by now.');
      now.splice(at, 0, set);
      write(now);
    }) };
  }

  function removeEntry(id, entryId) {
    return withSet(id, (set) => {
      const entry = entryOf(set, entryId);
      const at = set.entries.indexOf(entry);
      set.entries.splice(at, 1);
      return { name: entry.name, undo: undoable(() => withSet(id, (now) => {
        if (!now.entries.some((one) => one.id === entryId)) now.entries.splice(at, 0, entry);
      })) };
    });
  }

  /** One place up (-1) or down (1). Past the end of its window it goes on into the next one. */
  function moveEntry(id, entryId, by) {
    return withSet(id, (set) => {
      const entry = entryOf(set, entryId);
      const at = set.entries.indexOf(entry);
      const step = by < 0 ? -1 : 1;
      const beside = set.entries[at + step];
      if (beside && beside.window === entry.window) [set.entries[at], set.entries[at + step]] = [beside, entry];
      else if (set.windows[entry.window + step]) entry.window += step; // the last of the one above, or the first of the one below
      else return { moved: false };
      return { moved: true };
    });
  }

  function add(id, fields) {
    return withSet(id, (set) => {
      if (set.entries.length >= MOST.entries) throw new Refusal(`A set can have ${MOST.entries} sessions.`);
      const entry = madeEntry(fields);
      set.entries.push(entry);
      return { entryId: entry.id };
    });
  }

  /** The session with this entry as it is saved now: fields of an entry, and where its window stands. */
  function addSession(id, session, bounds) {
    const set = list().find((one) => one.id === id);
    const follow = follower();
    const now = follow(session.sessionId);
    if (set?.entries.some((entry) => entry.kind === 'session' && follow(entry.sessionId) === now)) {
      throw new Refusal('This session is in the set already.');
    }
    const far = (set?.windows || []).map((one) => apart(one.bounds, bounds));
    return add(id, { ...session, window: Math.max(0, far.indexOf(Math.min(...far))) });
  }

  function addNew(id, { projectPath, promptId, projectId, trackId }) {
    if (!isText(projectPath)) throw new Refusal('Choose a folder.');
    const set = list().find((one) => one.id === id);
    return add(id, { kind: 'new', projectPath, promptId, projectId, trackId, name: '', window: (set?.windows.length || 1) - 1 });
  }

  /** kind and the saved prompt of an entry. One without a session can only be new. */
  function setEntry(id, entryId, { kind, promptId }) {
    return withSet(id, (set) => {
      const entry = entryOf(set, entryId);
      if (kind === 'session' && !entry.sessionId) throw new Refusal('There is no session to go on with.');
      if (kind === 'session' || kind === 'new') entry.kind = kind;
      if (promptId !== undefined) entry.promptId = textOrNull(promptId);
      return { id };
    });
  }

  function undo(token) {
    const takeBack = undos.get(token);
    if (!takeBack) throw new Refusal('It cannot be brought back any more.');
    takeBack();
    undos.delete(token); // not before: it can be refused, and tried again
    return {};
  }

  /** A session has another id, and nothing else says that it is the same one: a set that was saved while it was taken over from the cloud. */
  function rekey(oldId, newId) {
    const sets = list();
    const own = sets.flatMap((set) => set.entries).filter((entry) => entry.sessionId === oldId);
    if (!own.length) return;
    for (const entry of own) entry.sessionId = newId;
    write(sets);
  }

  /** The sets with each session as it goes on now. */
  function current(follow = follower()) {
    return list().map((set) => ({ ...set, entries: set.entries.map((entry) => (
      entry.kind === 'session' ? { ...entry, sessionId: follow(entry.sessionId) } : entry)) }));
  }

  return {
    list, current, follower,
    save, rename, remove, removeEntry, moveEntry, addSession, addNew, setEntry, undo, rekey,
  };
}

module.exports = { createStartSets, cleanSets, partsAfter, newestPart, apart, Refusal, SETS_KEY, MOST };
