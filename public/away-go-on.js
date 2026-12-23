// away-go-on.js: "Continue the 3 that failed", over the list of "Since you were away"
// (while-away.js). The computer slept, or the network was gone, and the turns of several
// sessions ended with an error: before, one kept in mind which, went to each, and typed the same word.
//
// The word is the one that goes to sessions after a usage limit (plan-use.js), "continue" at
// first. It goes the way of "Message all sessions" (message-all.js), and what waits is told and
// taken back there. Not to one with a question, a limit, text at its prompt or a message that
// waits; and when one goes on by hand before the word is typed, it gets none. One whose program
// has ended is not started again.
//
// Reads when called: makeEl (utils.js), showStatusNote (status-note.js), sessionSignals (signals-client.js),
// messageAllList (message-all-delivery.js).

(function () {
  'use strict';

  /** Those that can go on: the service ended the turn, the program rests, and nothing was sent to it since. Main looks once more (goOn). */
  function failedOf(items, signals, messages) {
    const waits = new Set(messages.flatMap(({ copies }) => copies).filter(({ state }) => state === 'waiting' || state === 'sending').map(({ sessionId }) => sessionId));
    return items.filter(({ row, toldWith }) => {
      const now = signals.get(row.sessionId);
      return row.state === 'failed' && !row.exit && !toldWith && !!now?.failed && !now.needsYou && !now.limit && !now.unsent && !waits.has(row.sessionId);
    });
  }

  const labelOf = (n) => (n === 1 ? 'Continue the one that failed' : `Continue the ${n} that failed`);

  /** What the line over the list says of those that were told, or ''. */
  function toldText(items) {
    const told = items.filter(({ toldWith }) => toldWith);
    return told.length ? `\u201c${told[0].toldWith}\u201d goes to ${told.length}` : '';
  }

  /**
   * items()   the blocks of the list: { row, toldWith }. toldWith is set here: the word that goes to it
   * sent()    they have changed
   * rest()    puts the keyboard somewhere when the button goes
   * \u2192 { button, paint() }
   */
  function create({ items, sent, rest }) {
    const button = makeEl('button', 'gg-btn');
    button.hidden = true;
    let isSending = false;

    function paint() {
      const n = failedOf(items(), sessionSignals, messageAllList).length;
      button.hidden = !n;
      if (n) button.textContent = labelOf(n);
    }

    async function send() {
      if (isSending) return;
      const chosen = failedOf(items(), sessionSignals, messageAllList);
      if (!chosen.length) { sent(); return; }
      isSending = true;
      let error = '';
      try {
        const { words } = await window.api.planUse();
        const answer = await window.api.messageAllGoOn(words, chosen.map(({ row }) => row.sessionId));
        if (answer.ok) for (const item of chosen.filter(({ row }) => answer.ids.includes(row.sessionId))) item.toldWith = words;
        else ({ error } = answer);
      } catch (err) { error = err.message; }
      isSending = false;
      if (error) { showStatusNote({ key: 'away-go-on', error: true, text: `Nothing was sent. ${error}` }); return; }
      const had = document.activeElement === button;
      sent();
      if (had && button.hidden) rest();
    }

    button.addEventListener('click', send);
    return { button, paint };
  }

  const api = { create, failedOf, labelOf, toldText };
  if (typeof window !== 'undefined') window.AwayGoOn = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
