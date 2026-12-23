'use strict';
// leave-text.js: the terminals of this page outlive the page.
//
// Main keeps the last 256 KB of what a session printed, and a session that works has
// printed that after some minutes. A reload (View > Reload), or a window that was closed
// and opened again, brought only that back, though the terminal had 10,000 lines. So a
// page that goes hands over its terminals, as at a move (session-snapshot.js): also those
// of which main has all, for the place one had scrolled to. After a crash there is nobody
// to do that: crash-copy.js. One that is still being filled is left out: main has kept what it is filled with.
//
// Depends on globals: openSessions, activeSessionId (app.js), flushTerminalBuffer
// (terminal-manager.js), toHandOver (session-snapshot.js)
(function () {
  // The window waits for it: some milliseconds for each terminal, and more only when one
  // has much to read yet. This is for a page in which something hangs. Without the time in
  // which main is busy: it was nobody's fault here, and the text was lost by it.
  const MOST_MS = 5000;

  /** Has xterm read all it was given? It reads for some milliseconds at a time, and there is no public way to ask for more. */
  function readAll(terminal, until) {
    const queue = terminal._core?._writeBuffer;
    if (typeof queue?._innerWrite !== 'function') return false;
    while (queue._pendingData > 0 && Date.now() < until) queue._innerWrite();
    return !(queue._pendingData > 0);
  }

  function hand() {
    let left = MOST_MS;
    // The one on screen comes first.
    const ids = window.api.textWanted().sort((a, b) => (b === activeSessionId) - (a === activeSessionId));
    for (const id of ids) {
      if (left <= 0) return; // main has the last 256 KB of the others
      const entry = openSessions.get(id);
      if (!entry || entry.closed || !entry.outputMark) continue;
      const from = Date.now();
      const mark = entry.outputMark;
      flushTerminalBuffer(id);
      const taken = readAll(entry.terminal, from + left) ? toHandOver(entry) : null;
      left -= Date.now() - from;
      if (taken) window.api.leaveText(id, { ...taken, mark });
    }
  }

  addEventListener('pagehide', () => {
    try { hand(); } catch (err) { console.warn('[terminal] the text could not be handed over', err); }
    window.api.textLeft(); // also after a fault: what was sent before it is on its way
  });
})();
