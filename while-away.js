'use strict';
// while-away.js: main's half of "Since you were away": what each session did since
// the user last looked at it, for the panel of any window (public/while-away.js).
//
// What a session did is taken from its signals (session-signals.js) as they
// change. When the user looked is told by the pages, for the sessions that were
// in front of them. What a session said and which files it changed is only read
// when a panel is open, by the thread of session-files.js.
//
// The marks of a live session sit on its record (session.away), so they follow
// it to a new id. One that ended has no record any more and is held here.
//
//   doneAt, waitAt   when its last turn ended, when it began to wait for an answer
//   startedAt        when the turn that runs began, else null
//   workedMs         how long it worked in the turns the user has not seen
//   stoppedAt        the end of the last stretch of work: a turn that goes on after
//                    an answer counts from there, not from its beginning again
//   seenAt           the user had it on screen then
//   toldAt           a line in the status bar has told of everything up to then
//
// Pure Node: the ipc is wired by registerIpc().

const { turnOf } = require('./public/session-state');

/** A session that works is no news right after the user has left it. */
const WORKING_MS = 60 * 1000;
const ENDED_MAX = 200;
const IDS_MAX = 500;

/**
 * createWhileAway({ activeSessions, registry, findSession, waitingIds, isAside, readAway, readAnswer })
 *   findSession(id)      { id, session } under the id it has now; session is null when it has ended
 *   waitingIds()         the sessions that wait for an answer (session-signals.js)
 *   isAside(id)          the user set it aside (session-aside.js): it is no news then, unless it failed
 *   readAway(id, since)  what it said last and the files it changed: { text, more, files } (session-files.js)
 *   readAnswer(id, since)  the whole answer that text is from: { text, isCut }
 */
function createWhileAway({ activeSessions, registry, findSession, waitingIds, isAside = () => false, readAway, readAnswer, now = Date.now }) {
  const records = new Map(); // the record of a session that ran -> the id it had last
  const ended = new Map();   // id -> { away, at, exit, projectPath, priorIds, since }
  const notes = new Map();   // window id -> the sessions its line in the status bar is about

  const awayOf = (session) => (session.away ||= {
    doneAt: 0, waitAt: 0, startedAt: null, workedMs: 0, stoppedAt: 0, seenAt: 0, toldAt: 0,
  });
  const sinceOf = (session) => session.away.seenAt || session._openedAt || 0;
  const lastNews = (away) => Math.max(away.doneAt, away.waitAt);

  function start(away, sinceMs) {
    if (lastNews(away) <= away.seenAt) away.workedMs = 0;
    away.startedAt = Math.max(sinceMs ?? now(), away.stoppedAt);
  }

  function stop(away, at = now()) {
    away.workedMs += Math.max(0, at - away.startedAt);
    away.startedAt = null;
    away.stoppedAt = at;
  }

  /** A session's signals changed. entry: session-signals.js, null when there is nothing to say of it. */
  function changed(id, entry) {
    for (const [session, was] of [...records]) if (session.exited) finish(session, was, id, entry);
    const session = activeSessions.get(id);
    if (!session || session.exited || session.isPlainTerminal || !entry) return;
    ended.delete(id);
    records.set(session, id);
    const away = awayOf(session);
    const turn = turnOf(entry);
    // As its row has it: agents that go on after the turn are work, and it is done when they are.
    const works = turn.running || entry.work?.agents > 0;
    if (works && away.startedAt === null) start(away, turn.sinceMs);
    else if (!works && away.startedAt !== null) {
      stop(away);
      away.doneAt = now();
    }
    if (entry.needsYou && !away.waits) away.waitAt = now();
    away.waits = entry.needsYou;
  }

  /** The program has ended. Its record leaves the list a moment after it is marked so. */
  function finish(session, was, id, entry) {
    if ([...activeSessions.values()].includes(session)) return;
    records.delete(session);
    if (session.stopRequested) return; // the user did that
    const away = awayOf(session);
    const at = session.endedAtMs ?? now(); // it can have ended while the app was closed (kept-return.js)
    if (away.startedAt !== null) stop(away, at);
    ended.set(session.realSessionId || was, {
      away, at, exit: (session.realSessionId || was) === id ? entry?.exit || null : null,
      projectPath: session.projectPath, priorIds: session.priorIds || [], since: sinceOf(session),
    });
    if (ended.size > ENDED_MAX) ended.delete(ended.keys().next().value);
  }

  function rowOf(id, session, waits) {
    const away = awayOf(session);
    const row = {
      sessionId: id, priorIds: session.priorIds || [], projectPath: session.projectPath, windowId: registry.ownerId(id),
      since: sinceOf(session), workedMs: away.workedMs, exit: null,
    };
    if (waits) {
      // A notification alone can say it too (session-waiting.js).
      const at = Math.max(away.waitAt, session._waiting ? session._waitingSince || 0 : 0);
      return at > away.seenAt ? { ...row, state: 'waits', at } : null; // one that was seen stays in the count of the status bar
    }
    if (away.startedAt !== null) {
      return now() - Math.max(away.seenAt, away.startedAt) >= WORKING_MS ? { ...row, state: 'works', at: away.startedAt } : null;
    }
    return away.doneAt > away.seenAt ? { ...row, state: session.sig?.failed ? 'failed' : 'done', at: away.doneAt } : null;
  }

  /** What each session did that the user has not seen: [{ sessionId, state, at, workedMs, since, exit, windowId, projectPath, priorIds }]. */
  function rows() {
    const waiting = new Set(waitingIds());
    const list = [];
    for (const [id, session] of activeSessions) {
      if (session.exited || session.isPlainTerminal || !session.away || isAside(id)) continue;
      const row = rowOf(id, session, session.away.waits || waiting.has(id));
      if (row) list.push(row);
    }
    for (const [id, one] of ended) {
      if (!one.exit && isAside(id)) continue;
      list.push({
        sessionId: id, priorIds: one.priorIds, projectPath: one.projectPath, windowId: null, since: one.since,
        workedMs: one.away.workedMs, exit: one.exit, state: one.exit ? 'failed' : 'ended', at: one.at,
      });
    }
    return list;
  }

  const idsOf = (ids) => (Array.isArray(ids) ? ids.filter((id) => typeof id === 'string').slice(0, IDS_MAX) : []);

  /** The user had these on screen at that time. */
  function seen(ids, at) {
    const when = Math.min(Number.isFinite(at) ? at : 0, now());
    for (const given of idsOf(ids)) {
      const { id, session } = findSession(given);
      if (session) {
        const away = awayOf(session);
        away.seenAt = Math.max(away.seenAt, when);
      } else if (ended.get(given)?.at <= when) ended.delete(given);
      takeFromNotes([given, id]);
    }
  }

  /** A line in the status bar that is about nothing else goes. */
  function takeFromNotes(ids) {
    for (const [windowId, about] of notes) {
      for (const id of ids) about.delete(id);
      if (!about.size) dropNote(windowId);
    }
  }

  function dropNote(windowId) {
    notes.delete(windowId);
    registry.sendTo(windowId, 'away-note-over');
  }

  /** A panel is open: it says all that the lines in the status bars offer. */
  function list() {
    for (const windowId of [...notes.keys()]) dropNote(windowId);
    const all = rows();
    markTold(all);
    return all;
  }

  function markTold(all) {
    for (const { sessionId, at } of all) {
      const away = activeSessions.get(sessionId)?.away || ended.get(sessionId)?.away;
      if (away) away.toldAt = Math.max(away.toldAt, at);
    }
  }

  /** Another line names these (ended-unheard.js): the one for the way back does not say it again, or goes. */
  function told(ids) {
    markTold(rows().filter((row) => ids.includes(row.sessionId)));
    takeFromNotes(ids);
  }

  /** The user is back in a window: what no window has told of yet, [{ sessionId, state }]. */
  function back(windowId) {
    const news = rows().filter((row) => row.state !== 'works'
      && row.at > (activeSessions.get(row.sessionId)?.away || ended.get(row.sessionId)?.away).toldAt);
    markTold(news);
    if (news.length && windowId != null) notes.set(windowId, new Set(news.map((row) => row.sessionId)));
    return news.map(({ sessionId, state }) => ({ sessionId, state }));
  }

  /** "Mark all as seen": the windows take their own marks off too. */
  function mark(ids, at) {
    seen(ids, at);
    registry.broadcast('away-marked', idsOf(ids));
  }

  const read = (reader) => (_event, sessionId, since) => (
    typeof sessionId === 'string' ? reader(sessionId, Number.isFinite(since) ? since : 0) : null);

  function registerIpc(ipcMain) {
    ipcMain.on('away-seen', (_event, ids, at) => seen(ids, at));
    ipcMain.on('away-mark', (_event, ids, at) => mark(ids, at));
    ipcMain.handle('away-back', (event) => back(registry.windowIdOf(event)));
    ipcMain.handle('away-list', () => list());
    ipcMain.handle('away-read', read(readAway));
    ipcMain.handle('away-answer', read(readAnswer));
  }

  return { changed, rows, seen, list, back, told, mark, registerIpc };
}

module.exports = { createWhileAway, WORKING_MS };
