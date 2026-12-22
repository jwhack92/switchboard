// stop-turn.js: "Only this turn" in the question before a session that works is
// stopped (confirmAndStopSession in app.js). Stop ends the program, and who only
// wanted Claude to leave off had to start it again. This sends the Esc that
// Claude Code takes for that, as the keyboard would.
//
// Depends on globals, when called: openSessions, activeSessionId (app.js),
// focusSessionView (terminal-manager.js), sessionSignals (signals-client.js),
// SessionState, confirmDialog (dialogs.js), showStatusNote (status-note.js), window.api.

(function () {
  'use strict';

  /** Whether a turn of it runs, in a terminal of this window. With a question on screen Esc would be its answer. */
  function works(id) {
    const entry = openSessions.get(id);
    const signals = sessionSignals.get(id);
    return !!entry && !entry.closed && !!signals?.live && !signals.isTerminal && !signals.needsYou && SessionState.turnOf(signals).running;
  }

  /** true: the session, 'other': only the turn, false: nothing. */
  async function ask(name) {
    const text = `Stop ${name}?\n\nIt is working. Stop ends the session, and its conversation stays. “Only this turn” is what Esc does in it: the session waits for your next message.`;
    return await confirmDialog(text, { confirm: 'Stop', other: 'Only this turn', danger: true });
  }

  /** Asked again: the turn can have ended while the question was open, and then Esc means something else. */
  function stop(id) {
    const isAtWork = works(id);
    if (isAtWork) window.api.sendInput(id, '\x1b');
    if (activeSessionId === id) focusSessionView(openSessions.get(id));
    const text = isAtWork ? 'Esc was sent to stop the turn. Press Esc twice to go back to an earlier message.'
      : sessionSignals.get(id)?.needsYou ? 'Nothing was sent: the session asks you something now.' : 'Nothing was sent: the turn is over already.';
    showStatusNote({ key: 'stop-turn', ms: 12000, text });
  }

  window.StopTurn = { works, ask, stop };
})();
