// grid-all.js: the two buttons over the session grid for all of its cards:
// "Mark all as read", with Undo, and "Stop all that are shown…", which asks once.
//
// Reads when called: gridCards (grid-view.js), openSessions, activePtyIds,
// sessionBusyState, attentionSessions, responseReadySessions, unreadByHand,
// markUnread, clearUnread, refreshSidebar (app.js), confirmStopWork,
// stopRunningWork (projects-view.js), showStatusNote (status-note.js)
(function () {
  'use strict';

  const NOTE_MS = 8000;

  // The record of an open session keeps its place when the session gets a new id.
  const cards = () => [...gridCards.keys()].map((id) => openSessions.get(id)).filter((entry) => entry && !entry.closed);
  const idOf = (entry) => entry.session.sessionId;

  function markAllRead() {
    const read = cards().filter((entry) => responseReadySessions.has(idOf(entry)))
      .map((entry) => ({ entry, byHand: unreadByHand.has(idOf(entry)) }));
    if (!read.length) { showStatusNote({ key: 'grid-read', text: 'No session in the grid is unread', ms: NOTE_MS }); return; }
    for (const { entry } of read) clearUnread(idOf(entry));
    showStatusNote({
      key: 'grid-read',
      text: `Marked ${read.length} ${read.length === 1 ? 'session' : 'sessions'} as read`,
      ms: NOTE_MS,
      action: { label: 'Undo', run: () => undoRead(read), still: () => read.some(({ entry }) => !entry.closed && !responseReadySessions.has(idOf(entry))) },
    });
  }

  function undoRead(read) {
    for (const { entry, byHand } of read) {
      const id = idOf(entry);
      // It has gone on since, and says so itself. A mark by hand stays through that.
      if (entry.closed || (!byHand && (attentionSessions.has(id) || sessionBusyState.get(id)))) continue;
      markUnread(id);
      if (!byHand) unreadByHand.delete(id);
    }
    refreshSidebar({ reason: 'sessions' });
  }

  async function stopAll() {
    const sessions = cards().map((entry) => entry.session).filter((session) => activePtyIds.has(session.sessionId));
    if (!sessions.length) { showStatusNote({ key: 'grid-stop', text: 'No session in the grid is running', ms: NOTE_MS }); return; }
    const running = { sessions, tasks: [] };
    if (!await confirmStopWork({ name: 'the grid' }, running)) return;
    await stopRunningWork(running);
    refreshSidebar();
  }

  document.getElementById('grid-read-btn').addEventListener('click', markAllRead);
  document.getElementById('grid-stop-btn').addEventListener('click', stopAll);
})();
