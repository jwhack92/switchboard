// stop-words.js: the sentences of every question before sessions are stopped, so that each says the same
// in the same words and the same order: what is stopped, what ends unfinished, and in a paragraph of its own
// what stays. The button is named after what it does: "Stop", "Stop and archive", "Stop and remove".
//
// The question before a quit has a list and sentences of its own (quit-work.js).
(function (root) {
  'use strict';

  const sessions = (n) => `${n} ${n === 1 ? 'session' : 'sessions'}`;

  const cutOff = (n) => `What ${n === 1 ? 'it is' : 'they are'} doing ends unfinished.`;

  const api = {
    /** When nobody can say whether they work. */
    cutOff,

    /** The one session the question names. */
    working: `It is working right now. ${cutOff(1)}`,

    /** So many of several are in the middle of a turn: they work, or wait for an answer. */
    unfinished(working, asking = 0) {
      return [
        working && `${sessions(working)} ${working === 1 ? 'is' : 'are'} working right now. ${cutOff(working)}`,
        asking && `${sessions(asking)} ${asking === 1 ? 'waits' : 'wait'} for your answer. What ${asking === 1 ? 'it was' : 'they were'} doing ends unfinished.`,
      ].filter(Boolean).join(' ');
    },

    /** What a stop leaves. stopped: the sessions; a terminal has no conversation. */
    stays(stopped) {
      const n = stopped.filter((session) => session?.type !== 'terminal').length;
      if (!n) return '';
      const unsent = stopped.filter((session) => session?.sessionId && root.UnsentText?.holds?.(session.sessionId)).length;
      const lost = !unsent ? '' : n === 1 ? 'The text at its prompt was not sent, and is lost. ' : `The text at the prompt of ${unsent === 1 ? 'one of them' : `${unsent} of them`} was not sent, and is lost. `;
      return `${lost}${n === 1 ? 'Its conversation stays.' : 'Their conversations stay.'} The files of your project stay as they are.`;
    },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StopWords = api;
})(typeof window !== 'undefined' ? window : globalThis);
