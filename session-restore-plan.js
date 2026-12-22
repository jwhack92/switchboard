'use strict';
// session-restore-plan.js: the record of the open Claude sessions, per window.
//
//   buildSnapshot   what is open now -> the snapshot that is saved
//   planRestore     a saved snapshot -> what the next start reopens
//
// Pure functions: no Electron, no file system, no clock. When to save and when
// to stop saving is session-restore.js.

const VERSION = 1;

/** Whether an open session belongs in the record: a Claude session that nobody stopped. */
const isRecorded = (session) => !(session.isPlainTerminal || session.exited || session.stopRequested);

const toEntry = ({ sessionId, projectPath, projectFolder }) => ({ sessionId, projectPath, projectFolder });

/**
 * windows   [{ id, bounds, activeSessionId }], in creation order
 * sessions  [{ id, projectPath, projectFolder, ownerWindowId, isPlainTerminal, exited, stopRequested }]
 * pending   [{ windowIndex, sessionId, projectPath, projectFolder }]: sessions of the last run that
 *           are still waiting to be reopened. They stay in the record, or a quit partway through a
 *           restore would lose them. One that is live already is listed where it lives.
 */
function buildSnapshot({ windows, sessions, pending, nowIso }) {
  const saved = windows.map(({ bounds, activeSessionId }) => ({ bounds, activeSessionId, sessions: [] }));
  const unowned = [];
  const seen = new Set();

  for (const session of sessions) {
    if (!isRecorded(session)) continue;
    const index = windows.findIndex((w) => w.id === session.ownerWindowId);
    const list = index === -1 ? unowned : saved[index].sessions;
    list.push(toEntry({ ...session, sessionId: session.id }));
    seen.add(session.id);
  }

  for (const entry of pending) {
    if (seen.has(entry.sessionId)) continue;
    seen.add(entry.sessionId);
    while (saved.length <= entry.windowIndex) saved.push({ bounds: null, activeSessionId: null, sessions: [] });
    saved[entry.windowIndex].sessions.push(toEntry(entry));
  }

  return { version: VERSION, savedAt: nowIso, windows: saved, unowned };
}

const isText = (value) => typeof value === 'string' && value !== '';
const isEntry = (e) => !!e && isText(e.sessionId) && isText(e.projectPath) && isText(e.projectFolder);
const listOf = (value) => (Array.isArray(value) ? value : []);

function usableBounds(bounds) {
  if (!bounds || !['x', 'y', 'width', 'height'].every((k) => Number.isFinite(bounds[k]))) return null;
  return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
}

/**
 * What a snapshot brings back. A session without a transcript is left out:
 * resuming it would open an empty session under its id, not the old one.
 * The snapshot comes from disk, so a damaged part is passed over.
 */
function planRestore(snapshot, { transcriptExists }) {
  if (!snapshot || typeof snapshot !== 'object' || snapshot.version !== VERSION) return { windows: [], total: 0 };

  const seen = new Set();
  const keep = (list) => listOf(list).filter((entry) => {
    if (!isEntry(entry) || seen.has(entry.sessionId)) return false;
    seen.add(entry.sessionId);
    return transcriptExists(entry.projectFolder, entry.sessionId);
  }).map(toEntry);

  const windows = listOf(snapshot.windows).filter((w) => w && typeof w === 'object')
    .map((w) => ({ bounds: usableBounds(w.bounds), activeSessionId: w.activeSessionId, sessions: keep(w.sessions) }));
  if (!windows.length) windows.push({ bounds: null, activeSessionId: null, sessions: [] });
  windows[0].sessions.push(...keep(snapshot.unowned));

  for (const w of windows) {
    if (!w.sessions.some((entry) => entry.sessionId === w.activeSessionId)) w.activeSessionId = null;
  }
  const filled = windows.filter((w) => w.sessions.length);
  return { windows: filled, total: filled.reduce((sum, w) => sum + w.sessions.length, 0) };
}

module.exports = { buildSnapshot, planRestore, isRecorded };
