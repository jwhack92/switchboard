// --- The turn to type into a session ------------------------------------------
//
// Only one part of the app types into a session at a time (typing-turns.js in the
// root). What types from a window takes the turn here before it looks at the
// screen, and gives it back when it is done. Main waits a moment when another one
// is typing. The keys of the user never come here.

(function () {
  'use strict';

  const TAKEN = 'Switchboard is typing something else into the session. Try again in a moment.';

  /** → { ok, why, give(typed) }. give: once, whatever happened; typed: something was, or may have been. */
  async function take(sessionId) {
    const { ok, token } = await window.api.takeTypingTurn(sessionId);
    let isGiven = !ok || token === null;
    return {
      ok,
      why: ok ? '' : TAKEN,
      give(typed) {
        if (isGiven) return;
        isGiven = true;
        window.api.giveTypingTurn(token, typed);
      },
    };
  }

  const api = { take };
  if (typeof window !== 'undefined') window.TypingTurn = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
