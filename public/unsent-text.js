// unsent-text.js: a message that was typed into a session and never sent. The user went on to
// another session, a question or another program, and the row looks idle for hours. Now it
// says "not sent", in every window, until the user looks at the session or it works again.
//
// Nothing here runs on a clock: a session is looked at when the user leaves it, and once more
// when a turn ends that ran at that moment. Only text that somebody typed or put there counts,
// for Claude Code suggests a next message in the empty box, and the console of Windows 10
// drops the look by which that is told from typed text.
//
// Main keeps the mark (session-signals.js), session-state.js says when a row shows it.
//
// Reads when called: openSessions, isOwnedElsewhere, activeSessionId (app.js), sessionSignals
// (signals-client.js), SessionState, sessionAlerts (session-alerts.js), handoffScreenRead (ctx-handoff.js),
// PromptScreen, PromptTyping.

(function () {
  'use strict';

  const LOOKS_MS = [400, 1200, 3000];   // the last keys, or the end of a turn, may not be drawn yet

  /** Whether the box holds text that is somebody's: true, false, or null when that cannot be told. typedAt, busySince: ms, or 0. */
  function holdsText(read, box, { typedAt, busySince }) {
    if (box === null) return null;
    if (box === '') return false;
    if (!typedAt || typedAt <= busySince) return null;         // typed before the last turn: that was sent
    const isBefore = read.cursorX === 2 && !!read.rows[read.cursorY]?.startsWith(window.PromptScreen.PROMPT_MARKS.POINTER);
    return isBefore ? null : true;                             // the cursor stands before what is only suggested
  }

  const waiting = new Set();            // terminals to look at when their turn has ended
  const busySince = new WeakMap();      // terminal -> when its last turn began
  const over = new WeakMap();           // its turn is over, and its program says "busy" all the same: a workflow runs -> when an Enter came after that, or 0
  const inSight = new Set();            // left for another card of the grid, so still seen
  const marked = new WeakMap();         // terminal -> when its text was seen that had the mark: after a reload nobody knows of keys
  let shown = null;                     // the terminal the user looked at last

  /** The terminals here. None while the page is loading: a window can get or lose the focus before app.js has run. */
  const all = () => (typeof openSessions === 'undefined' ? [] : [...openSessions.values()]);
  const idOf = (entry) => entry.session.sessionId;
  const isHere = (entry) => !entry.closed && entry.session.type !== 'terminal' && openSessions.get(idOf(entry)) === entry && !isOwnedElsewhere(idOf(entry));
  const typedAt = (entry) => Math.max(window.PromptTyping.typedAt(entry), marked.get(entry) || 0);
  const boxOf = (read) => window.PromptScreen.promptBox(read) ?? window.PromptScreen.shellBox(read);
  const signalsOf = (entry) => sessionSignals.get(idOf(entry));
  const inTurn = (entry) => SessionState.mayBeInTurn(signalsOf(entry));

  function report(entry, unsent) {
    if (!!signalsOf(entry)?.unsent !== unsent) window.api.reportUnsentText(idOf(entry), unsent).catch(() => {});
  }

  function look(entry, nth = 0) {
    setTimeout(() => {
      if (!isHere(entry)) return;
      if (window.sessionAlerts.isSeen(idOf(entry))) { inSight.add(entry); return; }
      if (inTurn(entry)) { waiting.add(entry); return; }
      const read = handoffScreenRead(idOf(entry));
      const holds = holdsText(read, boxOf(read), { typedAt: typedAt(entry), busySince: busySince.get(entry) || 0 });
      if (holds !== null) report(entry, holds);
      if (holds !== false && nth + 1 < LOOKS_MS.length) look(entry, nth + 1); // text that was sent just now can still stand there
    }, LOOKS_MS[nth]);
  }

  /** The user does not look at it any more, or text was put there while another session was on screen. */
  function leave(entry) {
    if (entry && typedAt(entry)) look(entry);
  }

  /** The user sees the text itself now. */
  function back(entry) {
    if (!entry) return;
    waiting.delete(entry);
    if (!isHere(entry)) return;
    if (signalsOf(entry)?.unsent) marked.set(entry, Date.now());
    report(entry, false);
  }

  /** From setActiveSession (app.js): this session is on screen, or none. */
  function screenChanged(id) {
    const entry = (id && openSessions.get(id)) || null;
    for (const other of new Set([shown, ...inSight])) if (other !== entry) { inSight.delete(other); leave(other); }
    shown = entry;
    if (document.hasFocus()) back(entry);
  }

  /** Text stands at its prompt now, as far as this window can tell. */
  const holds = (entry) => !inTurn(entry) && isTyped(entry);

  /** The same, also of what was typed since the turn began that runs now. */
  function isTyped(entry) {
    if (!isHere(entry)) return false;
    const read = handoffScreenRead(idOf(entry));
    return holdsText(read, window.PromptScreen.promptBox(read), { typedAt: typedAt(entry), busySince: busySince.get(entry) || 0 }) === true;
  }

  const api = {
    holdsText, screenChanged, leave: (id) => leave(openSessions.get(id)),
    /** Whether somebody typed into it since its last turn began, or left text there. Whatever its prompt looks like. */
    mayBeTyped: (id) => { const entry = openSessions.get(id); return !entry || !!signalsOf(entry)?.unsent || typedAt(entry) > (busySince.get(entry) || 0); },
    /** Before a question whether a session may end: also of the one on screen, which has no mark. */
    holds: (id) => { const entry = openSessions.get(id); return entry && isHere(entry) ? holds(entry) : !!sessionSignals.get(id)?.unsent; },
    /** Main is to know of all of them now: a quit is about to end them (quit-question.js). */
    reportAll() { for (const entry of openSessions.values()) if (holds(entry)) report(entry, true); },
    /** Before a move: the window it goes to knows of no keys, only of the mark. Its user sees the text, and the mark goes there. */
    async handOver(id) { const entry = openSessions.get(id); if (entry && isTyped(entry)) await window.api.reportUnsentText(id, true, true); },
    /** The app stays, and the user looks at some of them. */
    seen() { if (document.hasFocus()) for (const entry of openSessions.values()) if (window.sessionAlerts.isSeen(idOf(entry))) back(entry); },
  };
  window.UnsentText = api;

  window.addEventListener('blur', () => { if (!document.hasFocus()) for (const entry of all()) leave(entry); }); // not when a preview in the page takes it
  // The next page, or the window that opens it next, knows of no keys either.
  window.addEventListener('pagehide', () => {
    const ids = all().filter(isTyped).map(idOf);
    if (ids.length) window.api.leaveUnsent(ids);
  });
  window.addEventListener('focus', () => { for (const entry of all()) if (window.sessionAlerts.isSeen(idOf(entry))) back(entry); }); // every card of the grid
  window.api.onSessionSignals((id, signals) => {
    const entry = all().length ? openSessions.get(id) : null;
    if (!entry) return;
    if (SessionState.mayBeInTurn(signals)) {
      // "Busy" can be older than several turns: then this one began with that Enter, once it is certain that it began.
      // One that began by itself took nothing from the prompt: what stands there was not sent.
      if (signals.turnUnsure && over.get(entry) === 0) over.set(entry, Date.now());
      const began = (!signals.turnUnsure && over.get(entry)) || signals.busySinceMs || 0;
      if (!signals.turnUnsure) over.delete(entry);
      busySince.set(entry, Math.max(began, busySince.get(entry) || 0));
      return;
    }
    if (signals?.busy) over.set(entry, 0);
    else over.delete(entry);
    if (waiting.delete(entry)) look(entry);
  });
})();
