'use strict';
// typing-turns.js: one at a time. Some parts of the app type into a session by
// themselves: the list of next messages (next-messages.js), the message to go on
// after a usage limit (plan-use.js), and "Message all sessions" with the changes of
// the model and the effort (message-all.js). Others do it because the user pressed
// a button: an answer from "Needs you" (session-answer.js), and what a window types
// (typing-turns-page.js). Each looks at the prompt before it types, but what another
// one typed a moment ago is not on the screen yet. So each takes the session here
// first, and gives it back when it knows what came of it.
//
// After something was typed the others wait a little longer: that a turn has begun
// is not known in the same moment, and what they do goes by it. What the user has
// just pressed does not wait for that, only for the typing itself.
//
// The keys of the user take no turn and wait for nobody.
//
// Everything here is in main and in one step, whichever window does the typing.

const SENT_MS = 5000;
const BY_HAND_MS = 3000; // so long a button waits for its turn, then it says why nothing was typed

/** onFree(session)   nobody types into it any more */
function createTypingTurns({ onFree = () => {}, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now } = {}) {
  // session record -> { who, timer, waiting, hands, restsTo }. timer: it was given back, and rests.
  // hands: buttons that wait. restsTo: the end of a rest that a button broke off.
  const held = new WeakMap();

  /** Whether another one than `who` has it. */
  const isTaken = (session, who) => (held.get(session)?.who ?? who) !== who;

  function free(session) {
    const { waiting, hands } = held.get(session);
    held.delete(session);
    for (const go of [...hands, ...waiting]) go();
    onFree(session);
  }

  /** False when another one has it. */
  function take(session, who, { byHand = false } = {}) {
    const one = held.get(session);
    const isOther = isTaken(session, who);
    if (isOther && !(byHand && one.timer !== null)) return false;
    if (one) clearTimer(one.timer);
    held.set(session, { who, timer: null, waiting: one?.waiting || [], hands: one?.hands || [], restsTo: isOther ? one.restsTo : 0 });
    return true;
  }

  return {
    isTaken,
    take,
    /** For what the user pressed: waits until nobody types, but not for long. → whether it has the turn */
    async takeByHand(session, who) {
      if (take(session, who, { byHand: true })) return true;
      let isLate = false;
      let wake = null;
      const timer = setTimer(() => { isLate = true; wake(); }, BY_HAND_MS);
      while (!isLate) {
        await new Promise((resolve) => { wake = resolve; held.get(session).hands.push(resolve); });
        if (take(session, who, { byHand: true })) { clearTimer(timer); return true; }
      }
      return false;
    },
    /** sent: something was typed, or may have been. */
    give(session, who, { sent = false } = {}) {
      const one = held.get(session);
      if (one?.who !== who || one.timer !== null) return;
      const restMs = sent ? SENT_MS : Math.min(SENT_MS, one.restsTo - now());
      if (!(restMs > 0)) { free(session); return; }
      one.restsTo = now() + restMs;
      one.timer = setTimer(() => free(session), restMs);
      for (const go of one.hands.splice(0)) go();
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
const ALONE = { isTaken: () => false, take: () => true, takeByHand: async () => true, give() {}, whenFree: async () => {} };

module.exports = { createTypingTurns, ALONE, SENT_MS, BY_HAND_MS };
