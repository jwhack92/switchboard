'use strict';
// link-again.js: a session that went on while the app was closed, and whose Claude Code did
// not connect to the app again (mcp-bridge.js), gets the line that makes it connect.
//
// message-all.js types it, by its rules for the model and the effort: only at an empty
// prompt, only when the turn has ended. Here is what comes of it: the connection, or none
// some seconds after the line. What Claude Code says when it does not work is not known,
// so its words decide nothing. The button is public/link-again.js.
//
// With the setting connectAgain the line comes by itself, once for each session, and waits
// like one that was clicked.

const LINK = { what: 'ide', value: 'connect' };
/** The connection was there in less than a second (Claude Code 2.1.358). */
const ARRIVE_MS = 5000;
/** The line was typed, or may have been; any other end of a copy means that nothing was tried. */
const TRIED = ['stuck', 'lost', 'asks'];

/**
 * isAuto()   the setting connectAgain
 * choose(choice, ids), list(), cancel(messageId, copyId)   message-all.js
 * findSession(id): { session } of a live one, by an earlier id too. idOf(session): the id it has now, or null
 * noteTry(id, lost)   to the bridge: true when a try begins, 'failed' when it brought nothing. Nothing happens when the link is there.
 */
function createLinkAgain({ isAuto = () => false, choose, list, cancel, findSession, idOf, noteTry, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const states = new Map();     // copyId -> the state it had
  const awaited = new WeakMap(); // session record -> the timer until its try has failed
  const had = new WeakSet();     // sessions whose link was lost: none gets the line by itself a second time
  const byItself = new Set();    // the messages that nobody clicked

  const copiesIn = (messages) => messages.filter(({ choice }) => choice?.what === LINK.what)
    .flatMap(({ id, copies }) => copies.map((copy) => ({ ...copy, messageId: id })));

  function stopWaiting(session) {
    clearTimer(awaited.get(session));
    awaited.delete(session);
  }

  /** The list of messages is another one now. */
  function listChanged(messages) {
    const copies = copiesIn(messages);
    const listed = new Set(copies.map(({ copyId }) => copyId));
    for (const copyId of states.keys()) if (!listed.has(copyId)) states.delete(copyId);
    for (const id of byItself) if (!copies.some(({ messageId }) => messageId === id)) byItself.delete(id);
    for (const { copyId, sessionId, state, reason } of copies) {
      const before = states.get(copyId);
      if (before === state) continue;
      states.set(copyId, state);
      const { session } = findSession(sessionId);
      if (!session) continue;
      if (!before) { stopWaiting(session); noteTry(sessionId, true); }
      if (state !== 'sent' && !(state === 'dropped' && TRIED.includes(reason))) continue;
      stopWaiting(session);
      awaited.set(session, setTimer(() => {
        awaited.delete(session);
        const id = idOf(session);
        if (id !== null) noteTry(id, 'failed');
      }, ARRIVE_MS));
    }
  }

  /** From the bridge. Claude Code can connect by itself while the line still waits. */
  function lostChanged(sessionId, lost) {
    const { session } = findSession(sessionId);
    if (lost) {
      if (lost !== true || !session || had.has(session)) return;
      had.add(session);
      if (!isAuto()) return;
      const { ok, id } = choose(LINK, [sessionId]);
      if (ok) byItself.add(id);
      return;
    }
    if (session) stopWaiting(session);
    for (const copy of copiesIn(list())) {
      if (copy.state === 'waiting' && copy.sessionId === sessionId) cancel(copy.messageId, copy.copyId);
    }
  }

  /** now: the settings that were just written. */
  function settingsSaved(now) {
    if (now.connectAgain === false) for (const id of byItself) cancel(id);
  }

  return { listChanged, lostChanged, settingsSaved };
}

module.exports = { createLinkAgain, LINK, ARRIVE_MS };
