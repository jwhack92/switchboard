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
// same: a message typed while Claude was at something else must not end that. What was done
// already stays done, and the message stays in the conversation there.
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

  const nameOf = (id) => sessionNameOf(id) || 'New session';

  /** Whether the turn that runs began with what was typed last: no key came after it. */
  function beganWithIt(entry) {
    const id = entry.session.sessionId;
    const since = sessionSignals.get(id)?.busySinceMs;
    return !!since && window.StopTurn.works(id) && window.PromptTyping.typedAt(entry) <= since + KEY_MS;
  }

  const isThatTurn = (got, sinceMs) => got.how === 'turn' && Math.abs(got.atMs - sinceMs) <= TOGETHER_MS;

  /** In the window that shows the session: on screen, and with the text at its prompt. about: what is said before the rest. */
  async function receive(id, text, about) {
    let why = '', before = '';
    try {
      const target = openSessions.get(id) && window.PromptTyping.targetOnScreen();
      if (target?.entry.session.sessionId !== id) why = 'The session did not come on screen.';
      else ({ why, before = '' } = await window.PromptTyping.typeText(target, text));
    } catch (err) {
      console.warn('[take-back]', err);
      why = 'Something went wrong.';
    }
    if (!why) { showCopyNote([`At the prompt of \u201c${nameOf(id)}\u201d, not sent yet.`, before && 'It stands behind what you had typed there.', about].filter(Boolean).join(' ')); return; }
    const isCopied = await copyText(text);
    showCopyNote([`Nothing was typed. ${why}`, isCopied && 'The message is in the clipboard instead.', about].filter(Boolean).join(' '));
  }

  async function take(entry, to, stops) {
    const from = entry.session.sessionId;
    const name = nameOf(from);
    ignoreHeldKey();    // the Enter that chose it may still be down, and the prompt is next
    const sinceMs = sessionSignals.get(from)?.busySinceMs;
    const got = await window.api.sessionLastTyped(from).catch((err) => ({ error: err.message }));
    if (!got || got.error || got.isTooLong) {
      showCopyNote(got?.isTooLong ? 'The message is too long to be typed. It is in the message history.'
        : got ? `Your last message cannot be read. ${got.error}` : `No message of yours was found in \u201c${name}\u201d.`);
      return;
    }
    const about = [];
    if (got.hasPicture) about.push('Its picture is not in it.');
    if (stops) {
      const isStopped = isThatTurn(got, sinceMs) && (await window.api.stopTurn(from).catch(() => null))?.ok;
      about.push(isStopped ? `\u201c${name}\u201d was told to stop.` : `\u201c${name}\u201d was not stopped: look at what it does.`);
    } else if (got.how === 'waiting') about.push(`It still waits in \u201c${name}\u201d too: take it back there.`);
    const said = about.join(' ');
    const go = (session) => goToSession({ session, running: true }).catch((err) => console.warn('[take-back]', err));    // receive() sees that it is not there
    if (isOwnedElsewhere(to)) {
      await go(sessionMap.get(to) || { sessionId: to });
      if (isOwnedElsewhere(to)) {
        if (await window.api.passMessage(to, got.text, said).catch(() => false)) return;
        const isCopied = await copyText(got.text);
        showCopyNote(`No window shows \u201c${nameOf(to)}\u201d now.${isCopied ? ' The message is in the clipboard.' : ''}`);
        return;
      }
    } else await go(sessionMap.get(to) || openSessions.get(to)?.session);
    await receive(to, got.text, said);
  }

  /** The running Claude sessions of all windows, the one that was on screen last first. */
  function others(id) {
    return [...sessionSignals].filter(([other, signals]) => other !== id && signals.live && !signals.isTerminal && (isOwnedElsewhere(other) || openSessions.get(other)?.closed === false))
      .map(([other]) => ({ id: other, name: nameOf(other), rank: SessionRecent.rank(other) }))
      .sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name));
  }

  /** The entry of the menu, or null. */
  function item(entry) {
    if (entry.closed || entry.session.type === 'terminal') return null;
    const stops = beganWithIt(entry);
    const rows = others(entry.session.sessionId).map(({ id, name }) => ({ label: name, hint: isOwnedElsewhere(id) ? 'other window' : '', onClick: () => take(entry, id, stops) }));
    return rows.length ? { label: stops ? 'Stop, and take my last message to' : 'Take my last message to', submenu: rows } : null;
  }

  const api = { item, isThatTurn };
  if (typeof window !== 'undefined') {
    window.TakeBack = api;
    window.api?.onMessagePassed?.(async (id, text, about) => {
      ignoreHeldKey();
      if (sessionMap.has(id)) await openSessionHere(sessionMap.get(id));
      await receive(id, text, about);
    });
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
