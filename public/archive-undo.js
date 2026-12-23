// archive-undo.js: the question before an archive stops one running session, and
// the "Archived ..., Undo" line after any archive (sidebar.js, projects-view.js).
// And the way back for a whole folder, "Unarchive all sessions" in its menu.
//
// Depends on globals: sessionSignals (signals-client.js), SessionState, PromptScreen,
// handoffScreenRead (ctx-handoff.js), sessionBusyState, sessionMap, activePtyIds, openSessions, openSession,
// loadProjects (app.js), cleanDisplayName (utils.js), showStatusNote
// (status-note.js), archiveSessionList (sidebar.js), sayFailure (failure-note.js)

const ARCHIVE_UNDO_MS = 6000;

/** After a session that was to be archived did not stop. */
const ARCHIVE_NEXT = 'Look at its terminal, press Stop, and archive it when it has ended. If it does not end, stop its program under Processes in the status bar.';

function archivedName(session) {
  const title = typeof SessionChains === 'undefined' ? session.name || session.aiTitle || session.summary : SessionChains.titleOf(session);
  const part = typeof SessionChains === 'undefined' ? '' : SessionChains.partText(session);
  return (cleanDisplayName(title) || 'New session') + part;
}

// What was typed this short a time ago may not be drawn yet, and a turn it began not be told.
const JUST_TYPED_MS = 2000;

/**
 * Whether archiving this running session is asked first. Not when it rests at an empty prompt, seen in
 * this window: nothing is cut off, its conversation stays, and the line below has Undo.
 * typed: false for who looks once more after a question.
 */
function archiveAsks({ sessionId }, { typed = true } = {}) {
  const signals = sessionSignals.get(sessionId);
  const isAtRest = !!signals?.live && !signals.needsYou && sessionBusyState.get(sessionId) !== true && !SessionState.turnOf(signals).running
    && !signals.workflows?.count && !signals.work?.more && !signals.work?.list.some((task) => task.endMs === null) && !signals.isTerminal && !signals.limit?.goOn;
  if (!isAtRest) return true;
  const entry = openSessions.get(sessionId);
  if (typed && entry && Date.now() - (window.PromptTyping?.typedAt(entry) || 0) < JUST_TYPED_MS) return true;
  if (entry?.history) return true; // its page has just been loaded: what is on screen is of some time ago
  try {
    if (typeof catchUpTerminal === 'function' && !catchUpTerminal(sessionId)) return true; // more has arrived than is drawn
    const { state, isShown, isPutAside } = window.PromptScreen.promptScreen(handoffScreenRead(sessionId));
    // Text that looks like an example or a suggestion of the program can be the user's own.
    return state !== 'empty' || !!isPutAside || (!!isShown && typed && !!window.UnsentText?.mayBeTyped(sessionId));
  } catch { return true; }
}

/** { message, title, confirm, danger } for confirmDialog. found: what main found to lose (stop-rest.js). */
function archiveRunningQuestion(session, found = '') {
  // Of one that is only shown here, or in the cloud, nothing is stopped: the text says so.
  const stops = !StopWords.isOnlyView(session.sessionId) && !session.cloud?.attach;
  return {
    message: StopWords.ofOne(session, session.sessionId) || StopWords[found] || '',
    title: `${stops ? 'Stop and archive' : 'Archive'} “${archivedName(session)}”?`,
    confirm: stops ? 'Stop and archive' : 'Archive',
    danger: stops,
  };
}

/**
 * Says what was archived, with Undo.
 *   stopped   the ones of them that were stopped for it
 *   shown     the one that was on screen when it was stopped, or null: Undo
 *             opens it again. The turn it was in is not brought back.
 */
function noteArchived(sessions, { stopped = [], shown = null } = {}) {
  if (!sessions.length) return;
  const one = sessions.length === 1;
  const what = `${one && stopped.length ? 'Stopped and archived' : 'Archived'} ${one ? `“${archivedName(sessions[0])}”` : `${sessions.length} sessions`}`;
  const how = one || !stopped.length ? '' : `. ${stopped.length} of them ${stopped.length === 1 ? 'was' : 'were'} stopped`;
  // Many at once are not asked about, so their Undo is not lost to the next archive: it waits behind that line, and has its time after it.
  showStatusNote({
    key: one ? 'archived' : `archived ${++manyArchived}`,
    text: what + how,
    ms: ARCHIVE_UNDO_MS,
    waits: !one,
    action: { label: 'Undo', run: () => undoArchive(sessions, shown), still: () => sessions.some(({ sessionId }) => sessionMap.get(sessionId)?.archived) },
  });
}
let manyArchived = 0;

async function undoArchive(sessions, shown) {
  const done = [];
  const left = [];
  let why = null;
  for (const session of sessions) {
    const { sessionId } = session;
    try {
      await window.api.archiveSession(sessionId, 0);
      const row = sessionMap.get(sessionId);
      if (row) row.archived = 0;
      done.push({ ...session, archived: 0 });
    } catch (err) {
      console.error('[archive] not unarchived:', sessionId, err);
      left.push(sessionId);
      why = err;
    }
  }
  loadProjects();
  if (left.length) globalThis.sayFailure?.(left.length === 1 ? 'One session is still in the archive' : `${left.length} sessions are still in the archive`, why, 'Choose “Unarchive all sessions” in the menu of the folder.');
  if (sessions.length > 1) noteUnarchived(done); // nobody finds the same ones again after an Undo by mistake
  // Not one whose row is gone: a session with no transcript leaves the lists when it is stopped.
  const row = shown && sessionMap.get(shown.sessionId);
  if (row) await openSession(row);
}

/** Not asked before: nothing is stopped or lost by it, and it has Undo. */
async function unarchiveAll(sessions) {
  const done = [];
  const left = [];
  let why = null;
  for (const session of sessions.filter((one) => one.archived)) {
    const { sessionId } = session;
    try {
      await window.api.archiveSession(sessionId, 0, window.SessionChains?.ownRows(sessionId));
      const row = sessionMap.get(sessionId);
      if (row) row.archived = 0;
      done.push({ ...session, archived: 0 });
    } catch (err) {
      left.push(session);
      why = err;
    }
  }
  loadProjects();
  if (left.length) {
    globalThis.sayFailure?.(left.length === 1 ? `“${archivedName(left[0])}” is still in the archive` : `${left.length} sessions are still in the archive`,
      why, 'Choose “Unarchive all sessions” again.');
  }
  noteUnarchived(done);
}

function noteUnarchived(done) {
  if (!done.length) return;
  const again = () => done.filter(({ sessionId }) => !activePtyIds.has(sessionId) && sessionMap.has(sessionId) && !sessionMap.get(sessionId).archived);
  showStatusNote({
    key: 'archived',
    text: done.length === 1 ? `Unarchived “${archivedName(done[0])}”` : `Unarchived ${done.length} sessions`,
    ms: ARCHIVE_UNDO_MS,
    // One that was opened since then would be stopped for it.
    action: { label: 'Undo', run: () => archiveSessionList(again().map((session) => ({ ...session, agreed: 'ended' }))), still: () => again().length > 0 },
  });
}
