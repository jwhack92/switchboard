'use strict';
// stop-rest.js: the last look before a session is stopped, or archived, without a question
// (public/stop-undo.js, public/archive-undo.js). The window saw it rest at an empty prompt. But what a
// window knows is a moment old, and some of it no window is told: that a command goes on in the
// background after the app was started again, that main is about to send the next message, that a
// key it typed is not drawn yet. So main looks once more, in the same step as the stop.
//
// It is only a reason to ask. What the user has agreed to is stopped as it is.

const { turnOf } = require('./public/session-state');
const { ALONE } = require('./typing-turns');

const LOOK_MS = 1500; // a drive that does not answer: then the user is asked

/**
 * findSession(id)    { id, session } under the id it has now
 * signalsOf(id)      its entry of session-signals.js, or null
 * wordNow(session)   the word for its state in its status file, read now; null without a file, '' when it cannot be read (cli-status.js)
 * work               { readNow(key, session), goesOn(key, session) }, of session-work.js
 * hasNext(id)        a message is sent to it by itself (next-messages.js, message-all.js)
 * turns              typing-turns.js
 */
function createStopRest({ findSession, signalsOf, wordNow, work, hasNext, turns = ALONE, log, lookMs = LOOK_MS }) {
  /** From what main knows, without waiting. */
  function known(id, session) {
    const signals = signalsOf(id);
    if (!signals) return 'unseen';
    if (signals.needsYou) return 'asking';
    if (turnOf(signals).running) return 'working';
    if (turnOf(signals).by === 'transcript' || signals.workflows?.count || signals.work?.agents || work.goesOn(id, session)) return 'behind';
    if (signals.limit?.goOn || hasNext(id)) return 'next';
    if (turns.isTaken(session, null)) return 'typed';
    return session._keyAt > (session._saidAt || 0) ? 'typed' : '';
  }

  const byWord = (word) => (word === null || word === 'idle' ? '' : { busy: 'working', waiting: 'asking', shell: 'behind' }[word] || 'unseen');

  /** What this session has to lose: '' for nothing, else the name of a sentence of public/stop-words.js. */
  return async function whyAsk(sessionId) {
    const { session } = findSession(sessionId);
    if (!session || session.exited || session.isPlainTerminal) return '';
    let timer;
    try {
      const late = new Promise((resolve) => { timer = setTimeout(resolve, lookMs, ['', false]); });
      const [word, isRead] = await Promise.race([Promise.all([wordNow(session), work.readNow(sessionId, session)]), late]);
      const now = findSession(sessionId);
      if (now.session !== session || session.exited) return '';
      return known(now.id, session) || byWord(word) || (isRead ? '' : 'unseen');
    } catch (err) {
      log.warn(`[stop-rest] ${err.message}`);
      return 'unseen';
    } finally { clearTimeout(timer); }
  };
}

module.exports = { createStopRest };
