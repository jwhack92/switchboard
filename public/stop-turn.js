// stop-turn.js: "Only this turn" in the question before a session that works is
// stopped (confirmAndStopSession in app.js). Stop ends the program, and who only
// wanted Claude to leave off had to start it again. This sends the Esc that
// Claude Code takes for that, as the keyboard would.
//
// Whether it is sent is decided in main (stop-turn.js in the root), which looks at
// the session once more: the window's own picture of it is a moment old.
//
// Depends on globals, when called: openSessions, activeSessionId (app.js),
// focusSessionView (terminal-manager.js), sessionSignals (signals-client.js),
// SessionState, PromptScreen, handoffScreenRead (ctx-handoff.js),
// StopWords (stop-words.js), confirmDialog (dialogs.js), showStatusNote (status-note.js), window.api.

(function () {
  'use strict';

  const WHY = {
    ended: 'the session has ended.',
    terminal: 'this is a plain terminal.',
    elsewhere: 'the session is in another window now. Stop its turn there.',
    asks: 'the session asks you something now.',
    over: 'the turn is over already.',
    again: 'Esc was sent a moment ago. If it goes on, press Esc in the session.',
    typing: 'Switchboard is typing something into the session. Try again in a moment.',
  };

  /** Whether a turn of it runs, in a terminal of this window. With a question on screen Esc would be its answer. */
  function works(id) {
    const entry = openSessions.get(id);
    const signals = sessionSignals.get(id);
    return !!entry && !entry.closed && !!signals?.live && !signals.isTerminal && !signals.needsYou && SessionState.turnOf(signals).running;
  }

  /** A question or a menu is drawn. An older Claude Code tells of it seconds later. */
  const isAsked = (id) => window.PromptScreen?.promptScreen(handoffScreenRead(id)).state === 'question';

  /** true: the session, 'other': only the turn, false: nothing. */
  async function ask(name, id) {
    const isView = StopWords.isOnlyView(id);
    const text = isView ? StopWords.ofOne(null, id) : [StopWords.working, StopWords.lost([{ sessionId: id }])].filter(Boolean).join(' ');
    return await confirmDialog(text, { title: `Stop ${name}?`, confirm: 'Stop', other: 'Only this turn', danger: !isView });
  }

  /** Why the Esc was not sent, or ''. sinceMs: only the turn that began then. */
  async function send(id, sinceMs) {
    let answer;
    try { answer = isAsked(id) ? { ok: false, why: 'asks' } : await window.api.stopTurn(id, sinceMs); } catch (err) { answer = { ok: false, error: err.message }; }
    return answer.ok ? '' : WHY[answer.why] || answer.error;
  }

  async function stop(id) {
    if (activeSessionId === id && openSessions.has(id)) focusSessionView(openSessions.get(id));
    const why = await send(id);
    const text = why ? `Nothing was sent: ${why}` : 'Esc was sent to stop the turn. If it goes on, press Esc in the session.';
    showStatusNote({ key: 'stop-turn', ms: 12000, text });
  }

  window.StopTurn = { works, ask, stop, send };
})();
