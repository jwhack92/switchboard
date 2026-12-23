'use strict';
// Sessions the user set aside until later: which, until when, and what brings
// them back. Whether one counts now is said by public/session-state.js, from
// what of() answers; every surface asks there.
//
// A session comes back
//   - at its time
//   - when the user takes it back
//   - when it asks something new, unless the user chose otherwise. The question
//     that was open when it was set aside is not new (session-signals.js)
//   - with no time ("until it does something new"): also when it ends a turn,
//     and the agents that go on after it have ended
//
// No timer: look() is called with the scanner's tick (main.js), and compares with
// the clock, so that a computer that slept past the time is no special case.

const KEEP_MS = 90 * 24 * 60 * 60 * 1000; // one without a time whose session never came back

const isTime = (value) => Number.isFinite(value) && value > 0;

/** The saved list, without what is damaged. */
function readSaved(saved) {
  const list = new Map();
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return list;
  for (const [id, one] of Object.entries(saved)) {
    if (!one || typeof one !== 'object' || !(one.untilMs === null || isTime(one.untilMs)) || !isTime(one.atMs)) continue;
    list.set(id, { untilMs: one.untilMs, sooner: one.sooner !== false, atMs: one.atMs, error: '', isTerminal: one.isTerminal === true });
  }
  return list;
}

/**
 * load(), save(object)   what is kept over a restart
 * findSession(id)        { id, session } under the id it has now; session is null when it does not run
 * isArchived(id)         asked at the start: an older version of the app archives, and does not know this list
 * comesBack(id)          a terminal of the last run that is still to be reopened (session-restore.js)
 * errorOf(id)            the error it shows now, or ''
 * changed(id)            its signals are to be sent to the windows again
 */
function createSessionAside({ ipcMain, registry, log, load, save, findSession, isArchived = () => false, errorOf, changed, comesBack = () => false, now = Date.now }) {
  const list = readSaved(load());
  const putAway = new Map(); // archived while it was set aside: for the Undo of that
  let returned = []; // came back while the app was closed: for the window that shows it, else the first that asks

  function write() {
    save(Object.fromEntries([...list].map(([id, { untilMs, sooner, atMs, isTerminal }]) => [id, { untilMs, sooner, atMs, ...(isTerminal && { isTerminal }) }])));
  }

  /** For callers that a failed write must not stop: a terminal's output, the tick. */
  function keep() {
    try { write(); } catch (err) { log.error('[aside] not saved:', err); }
  }

  const isOver = (one) => one.untilMs !== null && one.untilMs <= now();

  const before = list.size;
  for (const [id, one] of list) {
    if (isArchived(id)) { list.delete(id); continue; }
    if (isOver(one)) { if (!one.isTerminal) returned.push(id); }
    else if (one.untilMs !== null || now() - one.atMs < KEEP_MS) continue;
    list.delete(id);
  }
  if (list.size < before) keep();

  /**
   * { id, session } of the one a page means by an id. One in the list is meant itself: a terminal can have
   * left it for another conversation (/resume). Else the page may not know yet of the id it has now.
   */
  function meant(id) {
    const found = findSession(id);
    return found.id !== id && list.has(id) ? { id, session: null } : found;
  }

  function set(id, { untilMs = null, sooner = true } = {}) {
    if (typeof id !== 'string' || !id) return { ok: false, error: 'This is no session.' };
    if (untilMs !== null && !(isTime(untilMs) && untilMs > now())) return { ok: false, error: 'Pick a time in the future.' };
    const { id: liveId, session } = meant(id);
    if (session?.sig?.needsYou) session.sig.movedOn = false; // whatever was typed into it: this question is not new
    const before = list.get(liveId);
    list.set(liveId, {
      untilMs, sooner: untilMs === null || sooner !== false, atMs: now(),
      error: errorOf(liveId), isTerminal: !!session?.isPlainTerminal,
    });
    try { write(); } catch (err) {
      if (before) list.set(liveId, before);
      else list.delete(liveId);
      log.error('[aside] not saved:', err);
      return { ok: false, error: 'It could not be saved.' };
    }
    log.info(`[aside] session=${liveId} until=${untilMs === null ? 'news' : new Date(untilMs).toISOString()}`);
    changed(liveId);
    return { ok: true };
  }

  function remove(id, why) {
    if (!list.delete(id)) return false;
    log.info(`[aside] session=${id} back: ${why}`);
    keep();
    return true;
  }

  function takeBack(id) {
    const { id: liveId } = meant(id);
    if (remove(liveId, 'taken back')) changed(liveId);
    return { ok: true };
  }

  /** This one and no other: the session that went on from it can be set aside still. */
  function archived(id) {
    putAway.delete(id); // of an earlier time in the archive
    const one = list.get(id);
    if (!remove(id, 'archived')) return;
    putAway.set(id, one);
    changed(id);
  }

  /** It is out of the archive again, by Undo for one: set aside as it was, if its time is not over. */
  function unarchived(id) {
    const one = putAway.get(id);
    putAway.delete(id);
    if (!one || isOver(one) || list.has(id)) return;
    list.set(id, one);
    keep();
    changed(id);
  }

  /** The question it still has is asked once more; one with none is marked as not read. */
  function tellReturned(id) {
    const found = findSession(id);
    const session = found.id === id ? found.session : null; // else its terminal is with another conversation
    const owner = registry.ownerId(id);
    if (session?.sig?.needsYou && !session.exited) {
      // One that no window shows is told of by session-outside.js.
      const text = [...(session._asked || [])].at(-1) || 'Claude has a question for you';
      if (owner != null) registry.sendTo(owner, 'terminal-notification', id, text, { kind: 'attention', text });
      return;
    }
    const target = owner ?? registry.allWindows()[0]?.id;
    if (target != null) registry.sendTo(target, 'session-returned', id);
    else returned.push(id);
  }

  ipcMain.handle('set-session-aside', (_event, id, wish) => set(id, wish || undefined));
  ipcMain.handle('take-session-back', (_event, id) => takeBack(id));
  ipcMain.handle('returned-sessions', (event) => {
    const windowId = registry.windowIdOf(event);
    const mine = returned.filter((id) => (registry.ownerId(id) ?? windowId) === windowId);
    returned = returned.filter((id) => !mine.includes(id));
    return mine;
  });

  return {
    takeBack, archived, unarchived,
    /** These ended a turn while the app was closed or before, and nobody has seen it. */
    noteReturned(ids) { ids.forEach(tellReturned); },
    /** { untilMs, sooner, error } or null. One whose time is over is still in it until the next look(). */
    of(id) {
      const one = list.get(id);
      return one ? { untilMs: one.untilMs, sooner: one.sooner, error: one.error } : null;
    },
    ids: () => [...list.keys()],
    /** kind: 'question' (a new one) or 'finished'. True when that brings the session back; its signals are the caller's to send. */
    news(id, kind) {
      const one = list.get(id);
      if (!one) return false;
      if (!isOver(one) && !(kind === 'question' ? one.sooner : one.untilMs === null)) return false;
      return remove(id, kind);
    },
    /** Its program was started: an error from before that is over, and the same one again is a new one. */
    began(id) {
      putAway.delete(id); // opened out of the archive: no Undo is about it any more
      const one = list.get(id);
      if (one) one.error = errorOf(id);
    },
    look() {
      for (const [id, one] of [...list]) {
        if (one.isTerminal && !findSession(id).session) { // one with a name comes back after a restart, and is set aside still
          if ((isOver(one) || !comesBack(id)) && remove(id, 'the terminal has ended')) changed(id);
          continue;
        }
        if (!isOver(one)) continue;
        remove(id, 'its time');
        changed(id);
        tellReturned(id);
      }
    },
    /** The session goes on under another id (session-transitions.js). */
    rekey(oldId, newId) {
      const one = list.get(oldId);
      if (!one) return;
      list.delete(oldId);
      list.set(newId, one);
      keep();
    },
  };
}

module.exports = { createSessionAside, KEEP_MS };
