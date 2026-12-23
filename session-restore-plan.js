'use strict';
// session-restore-plan.js: the record of the open Claude sessions, per window. A
// plain terminal is in it once the user gave it a name, a pin or a color: these are
// kept by its id, so it comes back under that id, as a new shell in its folder.
//
//   buildSnapshot   what is open now -> the snapshot that is saved
//   planRestore     a saved snapshot -> what the next start reopens
//
// Pure functions: no Electron, no file system, no clock. When to save and when
// to stop saving is session-restore.js.

const { isUsable } = require('./start-size');

const VERSION = 1;

/** Whether the user made something of a plain terminal that would be lost with it. meta: its row in the database. */
const isKeptTerminal = (session, meta) => !!session.isPlainTerminal && !session.cloud && !!(meta?.name || meta?.starred || meta?.color);

/** Whether an open session belongs in the record: a Claude session or a kept terminal that nobody stopped. */
const isRecorded = (session) => !((session.isPlainTerminal && !session.keptTerminal) || session.exited || session.stopRequested);

/**
 * closed   [{ bounds, activeSessionId, sessions: [id] }] (window-return.js): windows that were closed, with
 *          those of their sessions that still run and that no window shows. Without a "Quit" several windows
 *          are closed one after the other at night, and each comes back as it was.
 */
const placeOfClosed = (closed) => new Map(closed.flatMap((w, index) => w.sessions.map((id) => [id, index])));

// cols, rows: the size its terminal had. The next one starts with it.
const toEntry = ({ sessionId, projectPath, projectFolder, type, cols, rows }) => ({ sessionId, projectPath, projectFolder, ...(type === 'terminal' && { type }), ...(isUsable({ cols, rows }) && { cols, rows }) });

/**
 * windows   [{ id, bounds, activeSessionId, isFront }], in creation order. isFront: the user was in this one last
 * sessions  [{ id, projectPath, projectFolder, cols, rows, ownerWindowId, isPlainTerminal, keptTerminal, exited, stopRequested, isKept }]
 *           isKept: it goes on without the app (kept-sessions.js). Then its window is recorded, whatever it is
 * pending   [{ windowIndex, closedIndex, sessionId, projectPath, projectFolder, isKept }]: sessions of the last
 *           run that are still waiting to be reopened. They stay in the record, or a quit partway through a
 *           restore would lose them. One that is live already is listed where it lives.
 *           closedIndex: it goes into this one of the closed windows, and not into an open one.
 * closed    see placeOfClosed. They come last, so that windowIndex still counts the others.
 */
function buildSnapshot({ windows, sessions, pending, closed = [], nowIso }) {
  const saved = windows.map(({ bounds, activeSessionId, isFront }) => ({ bounds, activeSessionId, ...(isFront && { isFront }), sessions: [] }));
  const gone = closed.map(({ bounds, activeSessionId }) => ({ bounds, activeSessionId, sessions: [] }));
  const goneAt = placeOfClosed(closed);
  const unowned = [];
  const keptUnowned = [];
  const seen = new Set();

  for (const session of sessions) {
    const index = windows.findIndex((w) => w.id === session.ownerWindowId);
    const place = index !== -1 ? saved[index] : gone[goneAt.get(session.id)];
    if (session.isKept && !session.exited) (place ? (place.kept ||= []) : keptUnowned).push(session.id);
    if (!isRecorded(session)) continue;
    const list = place?.sessions || unowned;
    list.push(toEntry({ ...session, sessionId: session.id, type: session.isPlainTerminal ? 'terminal' : undefined }));
    seen.add(session.id);
  }

  for (const entry of pending) {
    if (seen.has(entry.sessionId)) continue;
    seen.add(entry.sessionId);
    while (saved.length <= entry.windowIndex) saved.push({ bounds: null, activeSessionId: null, sessions: [] });
    const place = gone[entry.closedIndex] || saved[entry.windowIndex];
    place.sessions.push(toEntry(entry));
    if (entry.isKept) (place.kept ||= []).push(entry.sessionId);
  }

  return {
    version: VERSION, savedAt: nowIso, unowned, ...(keptUnowned.length && { keptUnowned }),
    windows: [...saved, ...gone.filter((w) => w.sessions.length || w.kept)],
  };
}

const isText = (value) => typeof value === 'string' && value !== '';
// A terminal has no folder of transcripts.
const isEntry = (e) => !!e && isText(e.sessionId) && isText(e.projectPath) && (e.type === 'terminal' || isText(e.projectFolder));
const listOf = (value) => (Array.isArray(value) ? value : []);

function usableBounds(bounds) {
  if (!bounds || !['x', 'y', 'width', 'height'].every((k) => Number.isFinite(bounds[k]))) return null;
  return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
}

/**
 * What a snapshot brings back. A session without a transcript is left out:
 * resuming it would open an empty session under its id, not the old one. A terminal
 * never had one.
 * The snapshot comes from disk, so a damaged part is passed over.
 *
 * running: the ids of the sessions that went on without the app. Those are not
 * reopened, their windows only show them again: windows[].kept. One that was in no
 * window stays without; one the record does not know goes into the first.
 *
 * unsure: whether those that went on still run cannot be told. They are not
 * reopened, for they could run twice then: windows[].held.
 */
function planRestore(snapshot, { transcriptExists, running = [], reopens = true, unsure = false }) {
  if (!snapshot || typeof snapshot !== 'object' || snapshot.version !== VERSION) snapshot = {};

  const seen = new Set(running);
  const isRunning = new Set(running);
  const placed = new Set(listOf(snapshot.keptUnowned));
  const keptIn = (list) => listOf(list).filter((id) => isRunning.has(id) && !placed.has(id) && placed.add(id));
  const wentOn = new Set(unsure ? [snapshot.keptUnowned, ...listOf(snapshot.windows).map((w) => w?.kept)].flatMap(listOf) : []);
  const hold = (list) => listOf(list).filter((entry) => {
    if (!isEntry(entry) || !wentOn.has(entry.sessionId) || seen.has(entry.sessionId)) return false;
    return seen.add(entry.sessionId);
  }).map(toEntry);
  const keep = (list) => listOf(list).filter((entry) => {
    if (!isEntry(entry) || seen.has(entry.sessionId)) return false;
    seen.add(entry.sessionId);
    return reopens && (entry.type === 'terminal' || transcriptExists(entry.projectFolder, entry.sessionId));
  }).map(toEntry);

  const windows = listOf(snapshot.windows).filter((w) => w && typeof w === 'object')
    .map((w) => ({ bounds: usableBounds(w.bounds), activeSessionId: w.activeSessionId, ...(w.isFront === true && { isFront: true }), held: hold(w.sessions), sessions: keep(w.sessions), kept: keptIn(w.kept) }));
  if (!windows.length) windows.push({ bounds: null, activeSessionId: null, held: [], sessions: [], kept: [] });
  windows[0].held.push(...hold(snapshot.unowned));
  windows[0].sessions.push(...keep(snapshot.unowned));
  windows[0].kept.push(...keptIn(running));

  for (const w of windows) {
    if (!w.sessions.some((entry) => entry.sessionId === w.activeSessionId) && !w.kept.includes(w.activeSessionId)) w.activeSessionId = null;
  }
  const filled = windows.filter((w) => w.sessions.length || w.kept.length || w.held.length);
  return { windows: filled, total: filled.reduce((sum, w) => sum + w.sessions.length, 0) };
}

/** Which of these windows gets the keyboard: the one the user was in last, if it is made, else the first. */
const frontOf = (windows, isMade = () => true) => Math.max(0, windows.findIndex((w, index) => w.isFront && (!index || isMade(w))));

module.exports = { buildSnapshot, planRestore, frontOf, isRecorded, isKeptTerminal, usableBounds };
