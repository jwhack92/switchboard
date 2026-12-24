// --- Typing a next message into its session -----------------------------------
//
// Main says which message is due (next-messages.js in the root); the window that
// shows the session types it here, with the gate and the typing every other text
// uses (prompt-typing.js), and says what came of it. On top of the gate only one
// thing: the box must be empty in the very step the text goes in.
//
// When it could not type, the terminal is what will change that: a line the user
// deletes, a box that is drawn. So its output is listened to until the box is
// empty, and main is told once. Nothing polls.
//
// Reads when called: openSessions (app.js), handoffScreenRead (ctx-handoff.js),
// PromptTyping, PromptScreen.

(function () {
  'use strict';

  const LOOK_MS = 1000; // after output, at the most once in this time
  const DRAFT = 'There is text at the prompt. Send it or delete it, then the list goes on.';
  const TYPED = 'The message stands at the prompt, but Enter was not pressed: the box does not show just this text, or you were typing. It is still in the list.';

  const ON_ITS_WAY = 'A message was typed a moment ago, and the terminal does not show it yet.';
  const ON_ITS_WAY_MS = 30000; // after that it does not come any more

  const watches = new WeakMap(); // entry → stop()
  const undrawn = new WeakMap(); // entry → when a message was typed that its prompt has not shown yet

  const boxOf = (entry) => window.PromptScreen.promptBox(handoffScreenRead(entry.session.sessionId));
  const isOnItsWay = (entry) => Date.now() - (undrawn.get(entry) ?? -Infinity) < ON_ITS_WAY_MS;
  /** Without a text that is still on its way there: a second one would stand behind it, and one Enter send both. */
  const isEmpty = (entry) => boxOf(entry) === '' && !isOnItsWay(entry);

  /** The program is busy, or the computer: it can take longer to show the text than send() waits for it. → over() */
  function noteTyped(entry) {
    undrawn.set(entry, Date.now());
    const heard = entry.terminal.onWriteParsed(look);
    function look() { if (openSessions.get(entry.session.sessionId) !== entry || !isOnItsWay(entry) || boxOf(entry)) over(); }
    function over() { undrawn.delete(entry); heard.dispose(); }
    look();
    return over;
  }

  function watch(entry) {
    watches.get(entry)?.();
    let timer = null;
    const heard = entry.terminal.onWriteParsed(() => {
      timer ??= setTimeout(() => {
        timer = null;
        if (openSessions.get(entry.session.sessionId) !== entry) stop();
        else if (isEmpty(entry)) { stop(); window.api.nextMessageLook(entry.session.sessionId); }
      }, LOOK_MS);
    });
    function stop() {
      clearTimeout(timer);
      heard.dispose();
      watches.delete(entry);
    }
    watches.set(entry, stop);
  }

  /** → { outcome: 'sent', 'typed' or 'not', why } */
  async function type({ sessionId, text, untilMs = Infinity }) {
    const entry = openSessions.get(sessionId);
    if (!entry) return { outcome: 'not', why: 'The session is not open in its window yet.' };
    const typing = window.PromptTyping;
    const target = { id: sessionId, entry };
    // Main has given up on it by then, or another conversation is in the terminal (/clear, /resume): it was not for that one.
    const stop = () => Date.now() > untilMs || openSessions.get(sessionId) !== entry;
    watch(entry); // before the look: what is drawn in between counts
    const typed = await typing.typeText(target, text, { inTurn: true, onScreen: false, atEmpty: true, wanted: () => !stop() && !typing.whyNot(target, { onScreen: false }) && isEmpty(entry) });
    // Nothing the terminal prints may say that this is over.
    if (!typed.typed && isOnItsWay(entry)) setTimeout(() => window.api.nextMessageLook(entry.session.sessionId), ON_ITS_WAY_MS);
    if (!typed.typed) return { outcome: 'not', why: typed.why || typing.whyNot(target, { onScreen: false }) || (stop() ? 'The window could not type it in time.' : isOnItsWay(entry) ? ON_ITS_WAY : DRAFT) };
    watches.get(entry)?.();
    // Main lets no text through that the user has just stopped: that one is not on its way.
    const isDrawn = await window.api.inputArrived?.() === false ? () => {} : noteTyped(entry);
    if (!await typing.send(target, text, { ...typed, stop })) return { outcome: 'typed', why: TYPED };
    isDrawn();
    return { outcome: 'sent' };
  }

  async function run(job) {
    let result;
    try { result = await type(job); } catch (err) {
      console.error('[next-messages]', err);
      result = { outcome: 'typed', why: 'Something went wrong while it was typed. Look at the terminal.' };
    }
    window.api.nextMessageDone(job.no, result);
  }

  window.api.onNextMessageSend(run);
})();
