'use strict';
// Which sessions wait for an answer from the user. Kept here and not in a
// window, so that every window shows the same and a session that moves to
// another window keeps it. The "needs you" highlight in public/app.js is the
// other half: it goes as soon as the user looks, this stays until he answers.
//
// Three fields of the session record are used:
//   _asked    the texts of the questions since the CLI last worked. The CLI
//             repeats an open question minutes later, when the time since the idle
//             title no longer tells it from a finished turn.
//   _waiting  true while an answer is wanted
//   _waitingSince  when that began, for the list of session-answer.js

// One key that answers or dismisses a question: Enter, Esc, Ctrl+C or the
// number of an option. Moving through the options is no answer. A permission
// that is refused starts no new work, so waiting for "busy" alone would leave
// the session marked.
const ANSWER_KEY = /^[\r\x1b\x03\d]$/;
const DISMISS_KEY = /^[\x1b\x03]$/;

function createSessionWaiting({ activeSessions, broadcast, now = Date.now }) {
  function ids() {
    const waiting = [];
    for (const [id, session] of activeSessions) if (session._waiting && !session.exited) waiting.push(id);
    return waiting;
  }

  function end(session) {
    if (!session._waiting) return;
    session._waiting = false;
    broadcast('waiting-sessions', ids());
  }

  return {
    ids,
    /** A notification came; `notice` is what the harness made of it. */
    noticed(session, notice) {
      if (notice.kind !== 'attention') return;
      (session._asked || (session._asked = new Set())).add(notice.text);
      if (session._waiting) return;
      session._waiting = true;
      session._waitingSince = now();
      broadcast('waiting-sessions', ids());
    },
    /** The CLI works again, so the question is answered. */
    working(session) {
      session._asked = null;
      end(session);
    },
    /** The user typed into the session. */
    typed(session, data) {
      if (!ANSWER_KEY.test(data)) return;
      if (DISMISS_KEY.test(data)) session._asked = null;
      end(session);
    },
    ended: end,
    /** The session has a new id (session-transitions.js). The windows know the list by the old one. */
    rekeyed(session) { if (session._waiting) broadcast('waiting-sessions', ids()); },
  };
}

module.exports = { createSessionWaiting };
