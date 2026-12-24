// stop-words.js: the sentences of every question before sessions are stopped, so that each says the same
// in the same words: only what ends unfinished or is lost, and nothing where nothing is. That conversations
// and files stay is so of every stop, and is not said. The button is named after what it does: "Stop",
// "Stop and archive", "Stop and remove".
//
// Reads when called, where they are there: sessionBusyState, activePtyIds (app.js), sessionSignals
// (signals-client.js), SessionState (session-state.js), sessionsElsewhere (session-elsewhere.js), archiveAsks
// (archive-undo.js).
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
    working: 'It is working, and that ends unfinished.',

    asking: 'It waits for your answer, and what it was doing ends unfinished.',

    behind: 'What it started in the background ends unfinished.',

    // What main found when nothing was seen here (stop-rest.js).
    next: 'A message is about to go to it, and is not sent then.',
    typed: 'What was typed into it may be lost.',
    unseen: 'Whether something of it goes on could not be seen.',

    /** Claude Code runs it in its background service, and here is a view of it. */
    isOnlyView: (id) => typeof sessionsElsewhere !== 'undefined' && !!sessionsElsewhere[id]?.background && activePtyIds.has(id),

    /**
     * What a stop cuts off: 'working', 'asking', 'behind' (its turn is over, and its agents, a workflow or a command
     * such as a server go on) or ''. Nothing in a terminal, and nothing of one that goes on without this view.
     */
    doing(session, id) {
      if (session?.type === 'terminal' || api.isOnlyView(id)) return '';
      const signals = typeof sessionSignals !== 'undefined' ? sessionSignals.get(id) : null;
      // It stays busy while only a workflow of it runs: then main says that the turn is over.
      const isOver = !!signals?.turnOverMs;
      if (!isOver && typeof sessionBusyState !== 'undefined' && sessionBusyState.get(id) === true) return 'working';
      if (signals?.needsYou) return 'asking';
      // sessionBusyState has only the sessions of this window, the signals those of every one.
      if (typeof SessionState !== 'undefined' && SessionState.turnOf(signals).running) return 'working';
      const work = signals?.work;
      return (isOver && signals.busy) || signals?.workflows?.count > 0 || work?.agents > 0 || work?.more > 0 || work?.list?.some((task) => task.endMs === null) ? 'behind' : '';
    },

    /** What the one session that the question names loses, or that nothing of it ends; or ''. */
    ofOne(session, id) {
      if (api.isOnlyView(id)) return 'Only this view closes. The session goes on in the background.';
      if (session?.cloud?.attach) return 'Only this terminal ends. The cloud session goes on.';
      if (session?.type === 'terminal') return 'What runs in it ends.';
      return [api[api.doing(session, id)], api.lost([session])].filter(Boolean).join(' ');
    },

    /** Whether a stop takes anything. Only one seen to rest at an empty prompt, and what is only a view, lose nothing. */
    loses(session, id) {
      if (api.isOnlyView(id) || session?.cloud?.attach) return false;
      return typeof archiveAsks !== 'function' || archiveAsks({ ...session, sessionId: id });
    },

    /** So many of several are in the middle of a turn, for they work or wait for an answer; or what they started goes on. */
    unfinished(working, asking = 0, behind = 0) {
      const all = working + asking + behind;
      if (!all) return '';
      const parts = [
        working && `${working === 1 ? 'is' : 'are'} working`,
        asking && `${asking === 1 ? 'waits' : 'wait'} for your answer`,
        behind && `${behind === 1 ? 'works' : 'work'} in the background`,
      ];
      const counts = [working, asking, behind].flatMap((n, i) => (n ? [[n, parts[i]]] : []));
      return `${counts.map(([n, does], i) => `${i ? n : sessions(n)} ${does}`).join(', ')}. ${cutOff(all)}`;
    },

    /** The same for these sessions, as they are now. */
    unfinishedOf(stopped) {
      const doing = stopped.map((session) => api.doing(session, session.sessionId));
      return api.unfinished(...['working', 'asking', 'behind'].map((what) => doing.filter((one) => one === what).length));
    },

    /** Text at a prompt that goes with the stop, that one was to go on after a limit (plan-use.js), and which of them go on without their view. stopped: the sessions. */
    lost(stopped) {
      const talks = stopped.filter((session) => session?.type !== 'terminal');
      const n = talks.length;
      const views = talks.filter((session) => api.isOnlyView(session?.sessionId)).length;
      const unsent = stopped.filter((session) => session?.sessionId && root.UnsentText?.holds?.(session.sessionId)).length;
      const later = talks.filter((session) => typeof sessionSignals !== 'undefined' && sessionSignals.get(session?.sessionId)?.limit?.goOn).length;
      return [
        n === 1 && !views && typeof sessionSignals !== 'undefined' && sessionSignals.get(talks[0]?.sessionId)?.remote && 'Its Remote Control ends.',
        later && (n === 1 ? 'It does not go on by itself after the limit.' : `${later} of them ${later === 1 ? 'does' : 'do'} not go on by ${later === 1 ? 'itself' : 'themselves'} after the limit.`),
        unsent && (n === 1 ? 'The text at its prompt is lost.' : `The text at the prompt of ${unsent === 1 ? 'one' : unsent} of them is lost.`),
        views && (n === 1 ? 'Only its view closes: it goes on in the background.' : `${views} of them ${views === 1 ? 'goes' : 'go'} on in the background.`),
      ].filter(Boolean).join(' ');
    },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StopWords = api;
})(typeof window !== 'undefined' ? window : globalThis);
