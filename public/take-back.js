// take-back.js: "Take my last message to" in the menu of a terminal (terminal-menu.js). A message
// was sent to the wrong session: before, one stopped it, selected the message where it still stood on
// the screen (a long paste does not), copied it, looked for the right session and pasted it there.
//
// The message comes whole from the transcript. It goes to the prompt of the session that is chosen,
// which comes on screen, and is not sent: the user reads it and presses Enter. When nothing can
// be typed there now, it is in the clipboard.
//
// The entry says "Stop, and take ..." when the turn that runs began with that message. Only then
// the turn is stopped (StopTurn, stop-turn.js in the root), and only if the transcript says the
// same: a message typed while Claude was at something else must not end that. It is stopped last,
// once the message stands at the other prompt: when that cannot be, the turn goes on. What was
// done already stays done, and the message stays in the conversation there.
//
// Reads when called: openSessions, sessionMap, isOwnedElsewhere, sessionNameOf (app.js), sessionSignals
// (signals-client.js), goToSession, openSessionHere, ignoreHeldKey (quick-switcher.js), SessionRecent
// (session-recent.js), StopTurn, PromptTyping, copyText, showCopyNote (copy-text.js).

(function () {
  'use strict';

  // The message is written down, and the title turns busy, within this time of each other.
  const TOGETHER_MS = 5000;
  // The Enter itself is typed a moment before the turn is known.
  const KEY_MS = 2000;
  // The line of the message can be written a moment after the turn began.
  const WRITTEN_MS = 400;
  const WRITTEN_TRIES = 3;
  const PASTE_MAX = 500000;    // TEXT_MAX in session-last-read.js

  const nameOf = (id) => sessionNameOf(id) || 'New session';

  /** Whether the turn that runs began with what was typed last: no key came after it. */
  function beganWithIt(entry) {
    const id = entry.session.sessionId;
    const since = sessionSignals.get(id)?.busySinceMs;
    return !!since && window.StopTurn.works(id) && window.PromptTyping.typedAt(entry) <= since + KEY_MS;
  }

  const isThatTurn = (got, sinceMs) => got.how === 'turn' && Math.abs(got.atMs - sinceMs) <= TOGETHER_MS;
  /** Of a message from before the turn that runs: that one began with something else, or its line is not written yet. */
  const isOlder = (got, sinceMs) => (got.how === 'turn' || got.how === 'over') && got.atMs < sinceMs - TOGETHER_MS;

  const readLast = (id) => window.api.sessionLastTyped(id).catch((err) => ({ error: err.message }));

  /** In the window that shows the session: on screen, and with the text at its prompt. { ok, said } */
  async function receive(id, text) {
    let why = '', before = '';
    try {
      const target = openSessions.get(id) && window.PromptTyping.targetOnScreen();
      if (target?.entry.session.sessionId !== id) why = 'The session did not come on screen.';
      else ({ why, before = '' } = await window.PromptTyping.typeText(target, text, { most: PASTE_MAX, apart: /^\s/.test(text) ? '' : '\n\n' }));
    } catch (err) {
      console.warn('[take-back]', err);
      why = 'Something went wrong.';
    }
    if (!why) return { ok: true, said: [`At the prompt of \u201c${nameOf(id)}\u201d, not sent yet.`, before && 'It stands behind what you had typed there.'].filter(Boolean).join(' ') };
    return { ok: false, said: [`Nothing was typed. ${why}`, await copyText(text) && 'The message is in the clipboard instead.'].filter(Boolean).join(' ') };
  }

  /** The other session comes on screen and gets it. { ok, said }, and isFar: the user looks at another window now. */
  async function deliver(to, text) {
    const go = (session) => goToSession({ session, running: true }).catch((err) => console.warn('[take-back]', err));    // receive() sees that it is not there
    if (!isOwnedElsewhere(to)) {
      await go(sessionMap.get(to) || openSessions.get(to)?.session);
      return receive(to, text);
    }
    await go(sessionMap.get(to) || { sessionId: to });
    if (!isOwnedElsewhere(to)) return receive(to, text);
    const answer = await window.api.passMessage(to, text).catch(() => null);
    if (answer && !answer.isLate) return { ...answer, isFar: true };
    const why = answer ? `The window of \u201c${nameOf(to)}\u201d does not answer.` : `No window shows \u201c${nameOf(to)}\u201d now.`;
    return { ok: false, isFar: !!answer, said: [why, await copyText(text) && 'The message is in the clipboard.'].filter(Boolean).join(' ') };
  }

  /** Stops the turn that began with it, and no other one. Why it was not stopped, or ''. */
  async function stopIt(from, got, sinceMs) {
    if (!sinceMs) return 'the turn is over already.';
    if (!isThatTurn(got, sinceMs)) return 'what it does did not begin with the message.';
    const now = await readLast(from);    // it had time to go on
    if (now?.how !== 'turn' || now.atMs !== got.atMs || now.text !== got.text) return 'that turn is over, or you sent it something else.';
    return window.StopTurn.send(from, sinceMs);
  }

  async function take(entry, to, stops) {
    const from = entry.session.sessionId;
    const name = nameOf(from);
    ignoreHeldKey();    // the Enter that chose it may still be down, and the prompt is next
    const sinceMs = sessionSignals.get(from)?.busySinceMs;
    let got = await readLast(from);
    for (let i = 0; i < WRITTEN_TRIES && stops && got && !got.error && isOlder(got, sinceMs); i++) {
      await new Promise((resolve) => setTimeout(resolve, WRITTEN_MS));
      got = await readLast(from);
    }
    const no = !got ? `No message of yours was found in \u201c${name}\u201d.`
      : got.error ? `Your last message cannot be read. ${got.error}`
        : got.isPicture ? 'Your last message is a picture without words. It cannot be taken along.'
          : got.isTooLong ? 'The message is too long to be typed. It is in the message history.'
            : stops && isOlder(got, sinceMs) ? `What \u201c${name}\u201d does now began with something that cannot be taken along.` : '';
    if (no) { showCopyNote(stops ? `${no} Nothing was stopped.` : no); return; }
    const { ok, said, isFar } = await deliver(to, got.text);
    const about = [said];
    if (got.hasPicture) about.push('Its picture is not in it.');
    if (got.how === 'waiting') about.push(`It still waits in \u201c${name}\u201d too: take it back there.`);
    // Last: when it did not arrive, the work on it goes on.
    if (stops) {
      const why = ok ? await stopIt(from, got, sinceMs) : '';
      about.push(!ok ? `\u201c${name}\u201d was not stopped.` : why ? `\u201c${name}\u201d was not stopped: ${why}` : `\u201c${name}\u201d was told to stop.`);
    }
    const text = about.join(' ');
    if (!isFar || !await window.api.passNote(to, text).catch(() => false)) showCopyNote(text, { isKept: ok });
  }

  /** The running Claude sessions of all windows, the one that was on screen last first. */
  function others(id) {
    return [...sessionSignals].filter(([other, signals]) => other !== id && signals.live && !signals.isTerminal && (isOwnedElsewhere(other) || openSessions.get(other)?.closed === false))
      .map(([other]) => ({ id: other, name: nameOf(other), rank: SessionRecent.rank(other) }))
      .sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name));
  }

  /** A row of a menu for each of them. go(id) */
  const rows = (id, go) => others(id).map((one) => ({ label: one.name, hint: isOwnedElsewhere(one.id) ? 'other window' : '', onClick: () => go(one.id) }));

  /** The entry of the menu, or null. */
  function item(entry) {
    if (entry.closed || entry.session.type === 'terminal') return null;
    const stops = beganWithIt(entry);
    const submenu = rows(entry.session.sessionId, (id) => take(entry, id, stops));
    return submenu.length ? { label: stops ? 'Stop, and take my last message to' : 'Take my last message to', submenu } : null;
  }

  const api = { item, isThatTurn, rows, deliver };    // the last two for to-another.js
  if (typeof window !== 'undefined') {
    window.TakeBack = api;
    window.api?.onMessagePassed?.(async (id, text) => {
      ignoreHeldKey();
      if (sessionMap.has(id)) await openSessionHere(sessionMap.get(id)).catch((err) => console.warn('[take-back]', err));
      return receive(id, text);
    });
    window.api?.onNotePassed?.((text) => showCopyNote(text, { isKept: true }));
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
