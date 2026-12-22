'use strict';
// typing-turns.js: one at a time. Three parts of the app type into a session by
// themselves: the list of next messages (next-messages.js), the message to go on
// after a usage limit (plan-use.js), and "Message all sessions" with the changes of
// the model and the effort (message-all.js). Each looks at the prompt before it
// types, but what another one typed a moment ago is not on the screen yet. So each
// takes the session here first, and gives it back when it knows what came of it.
//
// After something was sent the others wait a little longer: that a turn has begun
// is not known in the same moment, and what they do goes by it.
//
// Everything here is in main and in one step, whichever window does the typing.

const SENT_MS = 5000;

/** onFree(session)   nobody types into it any more */
function createTypingTurns({ onFree = () => {}, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const held = new WeakMap(); // session record -> { who, timer, waiting }

  /** Whether another one than `who` has it. */
  const isTaken = (session, who) => (held.get(session)?.who ?? who) !== who;

  function free(session) {
    const { waiting } = held.get(session);
    held.delete(session);
    for (const go of waiting) go();
    onFree(session);
  }

  return {
    isTaken,
    /** False when another one has it. */
    take(session, who) {
      if (isTaken(session, who)) return false;
      const one = held.get(session);
      if (one) clearTimer(one.timer);
      held.set(session, { who, timer: null, waiting: one?.waiting || [] });
      return true;
    },
    /** sent: something was, or may have been. */
    give(session, who, { sent = false } = {}) {
      const one = held.get(session);
      if (one?.who !== who || one.timer !== null) return;
      if (sent) one.timer = setTimer(() => free(session), SENT_MS);
      else free(session);
    },
    /** Resolves when it was given back. Another one can be first again. */
    whenFree(session, who) {
      return new Promise((resolve) => {
        if (isTaken(session, who)) held.get(session).waiting.push(resolve);
        else resolve();
      });
    },
  };
}

/** For a part that is tested without the others. */
const ALONE = { isTaken: () => false, take: () => true, give() {}, whenFree: async () => {} };

module.exports = { createTypingTurns, ALONE, SENT_MS };
