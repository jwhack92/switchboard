// away-go-on.js: "Continue the 3 that failed", over the list of "Since you were away"
// (while-away.js). The computer slept, or the network was gone, and the turns of several
// sessions ended with an error: before, one kept in mind which, went to each, and typed the same word.
//
// The word is the one that goes to sessions after a usage limit (plan-use.js), "continue" at
// first. It goes the way of "Message all sessions" (message-all.js): not into an open question
// or a line half written, and what waits is told and taken back there. One whose program has
// ended is not started again.
//
// Reads when called: makeEl (utils.js), showStatusNote (status-note.js), sessionSignals (signals-client.js).

(function () {
  'use strict';

  /** Those that can go on: the service ended the turn, the program still runs, and nothing was sent to it since. */
  const failedOf = (items, signals) => items.filter(({ row, toldWith }) => row.state === 'failed' && !row.exit && !toldWith && !!signals.get(row.sessionId)?.failed);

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
      const n = failedOf(items(), sessionSignals).length;
      button.hidden = !n;
      if (n) button.textContent = labelOf(n);
    }

    async function send() {
      if (isSending) return;
      const chosen = failedOf(items(), sessionSignals);
      if (!chosen.length) { sent(); return; }
      isSending = true;
      let error = '';
      try {
        const { words } = await window.api.planUse();
        const answer = await window.api.messageAllCreate(words, chosen.map(({ row }) => row.sessionId));
        if (answer.ok) for (const item of chosen) item.toldWith = words;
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
