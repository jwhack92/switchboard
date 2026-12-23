// stop-words.js: the sentences of every question before sessions are stopped, so that each says the same
// in the same words and the same order: what is stopped, what ends unfinished, and in a paragraph of its own
// what stays. The button is named after what it does: "Stop", "Stop and archive", "Stop and remove".
//
// Reads when called, where they are there: pendingSessions, sessionBusyState, activePtyIds (app.js),
// sessionSignals (signals-client.js), sessionsElsewhere (session-elsewhere.js).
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

    asking: `It waits for your answer. What it was doing ends unfinished.`,

    /** Claude Code runs it in its background service, and here is a view of it. */
    isOnlyView: (id) => typeof sessionsElsewhere !== 'undefined' && !!sessionsElsewhere[id]?.background && activePtyIds.has(id),

    /** What a stop cuts off: 'working', 'asking' or ''. Nothing in a terminal, and nothing of one that goes on without this view. */
    doing(session, id) {
      if (session?.type === 'terminal' || api.isOnlyView(id)) return '';
      if (typeof sessionBusyState !== 'undefined' && sessionBusyState.get(id) === true) return 'working';
      return typeof sessionSignals !== 'undefined' && sessionSignals.get(id)?.needsYou ? 'asking' : '';
    },

    /** The paragraphs for one session: what ends unfinished, and what stays. always: the first also when it is empty. */
    ofOne(session, id, { always = false } = {}) {
      const paragraphs = api.isOnlyView(id) ? ['', 'Only this view is closed. The session goes on in the background.']
        : session?.cloud?.attach ? ['', 'Only this terminal ends. The cloud session goes on.']
          : session?.type === 'terminal' ? ['What runs in it ends.', '']
            : [api[api.doing(session, id)] || '', api.stays([session])];
      return paragraphs.filter((text, i) => text || (always && i === 0));
    },

    /** So many of several are in the middle of a turn: they work, or wait for an answer. */
    unfinished(working, asking = 0) {
      return [
        working && `${sessions(working)} ${working === 1 ? 'is' : 'are'} working right now. ${cutOff(working)}`,
        asking && `${sessions(asking)} ${asking === 1 ? 'waits' : 'wait'} for your answer. What ${asking === 1 ? 'it was' : 'they were'} doing ends unfinished.`,
      ].filter(Boolean).join(' ');
    },

    /** What a stop leaves. stopped: the sessions; a terminal has no conversation. */
    stays(stopped) {
      const talks = stopped.filter((session) => session?.type !== 'terminal');
      const n = talks.length;
      if (!n) return '';
      const unsent = stopped.filter((session) => session?.sessionId && root.UnsentText?.holds?.(session.sessionId)).length;
      const lost = !unsent ? '' : n === 1 ? 'The text at its prompt was not sent, and is lost. ' : `The text at the prompt of ${unsent === 1 ? 'one of them' : `${unsent} of them`} was not sent, and is lost. `;
      // Not in the list that was read last: nothing was said in it, or only just now.
      if (typeof pendingSessions !== 'undefined' && talks.every((session) => pendingSessions.has(session?.sessionId))) {
        return `${lost}${n === 1 ? 'What was said in it stays. If that is nothing yet, it leaves the list.' : 'What was said in them stays. One in which nothing was said yet leaves the list.'} The files of your project stay as they are.`;
      }
      return `${lost}${n === 1 ? 'Its conversation stays.' : 'Their conversations stay.'} The files of your project stay as they are.`;
    },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StopWords = api;
})(typeof window !== 'undefined' ? window : globalThis);
