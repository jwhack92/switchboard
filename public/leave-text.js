'use strict';
// leave-text.js: what the terminals of this page say outlives the page.
//
// Main keeps the last 256 KB of what a session printed, and a session that works has
// printed that after some minutes. A reload (View > Reload), or a window that was closed
// and opened again, brought only that back, though the terminal had 10,000 lines. So a
// page that goes hands over the text of those terminals of which main has less, as at a
// move (session-snapshot.js). After a crash there is nobody to do that.
//
// Depends on globals: openSessions, activeSessionId (app.js), flushTerminalBuffer
// (terminal-manager.js), textToHandOver, isHalfDrawn (session-snapshot.js)
(function () {
  // The window waits for it. The one on screen comes first, and one that is left over has
  // what main keeps.
  const MOST_MS = 1500;

  /** Has xterm read all it was given? It reads for some milliseconds at a time, and there is no public way to ask for more. */
  function readAll(terminal, until) {
    const queue = terminal._core?._writeBuffer;
    if (typeof queue?._innerWrite !== 'function') return false;
    while (queue._pendingData > 0 && Date.now() < until) queue._innerWrite();
    return !(queue._pendingData > 0);
  }

  function leave() {
    const until = Date.now() + MOST_MS;
    const ids = window.api.textWanted().sort((a, b) => (b === activeSessionId) - (a === activeSessionId));
    for (const id of ids) {
      if (Date.now() >= until) return;
      const entry = openSessions.get(id);
      if (!entry || entry.closed || !entry.outputMark) continue;
      const mark = entry.outputMark;
      flushTerminalBuffer(id);
      if (!readAll(entry.terminal, until)) continue;
      const text = textToHandOver(entry);
      if (text !== null) window.api.leaveText(id, { text, mark, isHalf: isHalfDrawn(entry.terminal) });
    }
  }

  addEventListener('pagehide', () => {
    try { leave(); } catch (err) { console.warn('[terminal] the text could not be handed over', err); }
  });
})();
