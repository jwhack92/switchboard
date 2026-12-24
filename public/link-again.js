// "Connect again" in the terminal header: Claude Code has lost its connection to the app, so
// diffs and files of this session do not open here. There is no button while all is well.
//
// A click asks main to type /mcp reconnect ide by the rules of the model and the effort
// (message-all.js): until it can be typed it waits, and a click takes it back. Whether it
// worked is told by the connection alone (link-again.js). file-panel.js puts the button
// into the header and says which session is on screen.
//
// Reads when called: messageAllList (message-all-delivery.js), messageCopyText
// (message-all-view.js), showCopyNote (copy-text.js), ignoreHeldKey (quick-switcher.js).

(function () {
  'use strict';

  const MISSING = 'Claude Code has lost its connection to Switchboard: diffs and files of this session do not open here.';
  const REOPEN = 'To get that back, stop the session and open it again.';
  /** The line was typed, or may have been: the connection can still come. */
  const TRIED = ['stuck', 'lost', 'asks'];

  let button = null;
  let leave = () => {};
  let shown = { id: null, lost: false };
  const mine = new Set(); // the messages asked for in this window, until what became of them was said
  const told = new Set(); // those of them that said why they wait

  const tries = () => messageAllList.filter(({ choice }) => choice?.what === 'ide')
    .flatMap(({ id, copies }) => copies.map((copy) => ({ ...copy, messageId: id })));
  const lastTry = (id) => tries().findLast((copy) => copy.sessionId === id);

  /**
   * What the button says. lost: false; true; 'failed', a try brought no connection; or 'closed',
   * none can come. does: what a click does, null for nothing.
   */
  function view(lost, copy) {
    if (lost === 'closed') return { text: 'No IDE emulation', title: `${MISSING} Switchboard cannot open the connection again where Claude Code looks for it. ${REOPEN}`, does: 'say' };
    if (copy?.state === 'waiting') return { text: 'Connects later', title: `${MISSING} /mcp reconnect ide will be typed into the session. ${messageCopyText(copy)}. Click to take it back.`, does: 'cancel' };
    const isTried = copy?.state === 'sent' || (copy?.state === 'dropped' && TRIED.includes(copy.reason));
    if (copy?.state === 'sending' || (isTried && lost === true)) return { text: 'Connecting\u2026', title: MISSING, does: null };
    if (lost === 'failed') return { text: 'Connect again', title: `The last try did not work. ${MISSING} Click to try once more, or stop the session and open it again.`, does: 'connect' };
    return { text: 'Connect again', title: `${MISSING} Click to ask Claude Code to connect again: /mcp reconnect ide is typed into the session.`, does: 'connect' };
  }

  function paint() {
    if (!button) return;
    const { id, lost } = shown;
    if (!id || !lost) {
      if (!button.hidden && document.activeElement === button) leave();
      button.hidden = true;
      return;
    }
    const { text, title, does } = view(lost, lastTry(id));
    if (button.textContent !== text) button.textContent = text;
    button.title = title;
    button.setAttribute('aria-disabled', String(!does)); // not disabled: the keyboard would be nowhere
    button.hidden = false;
  }

  function press(event) {
    if (event.detail > 1) return; // the second click of two would take back what the first one asked for
    // Not after a key: one that is held would go on into the terminal. Nor does it press again and again.
    if (event.detail > 0) leave(); else ignoreHeldKey();
    return act();
  }

  /** only: what the entry of an open menu said; when that is over by now, nothing. */
  async function act(only = null) {
    const { id, lost } = shown;
    const copy = lastTry(id);
    const { does, title } = view(lost, copy);
    if (only && does !== only) return;
    if (does === 'say') showCopyNote(title);
    if (does === 'cancel') window.api.messageAllCancel(copy.messageId, copy.copyId);
    if (does !== 'connect') return;
    const reply = await window.api.sessionModelChoose({ what: 'ide', value: 'connect' }, [id]).catch(() => null);
    if (!reply?.ok) { showCopyNote(`Not connected. ${reply?.error || 'Whether it was asked for is not known: look at the session.'}`); return; }
    mine.add(reply.id);
    listChanged(); // the list can be here before the answer
  }

  /** The list of messages is another one now. */
  function listChanged() {
    for (const copy of tries()) {
      const { messageId, state, reason } = copy;
      if (!mine.has(messageId)) continue;
      if (state === 'waiting' && reason && !told.has(messageId)) {
        told.add(messageId);
        showCopyNote(`Connect again: ${messageCopyText(copy).toLowerCase()}. The button takes it back.`);
      }
      if (state === 'dropped') showCopyNote(messageCopyText(copy));
      if (state === 'dropped' || state === 'canceled') forget(messageId);
    }
    paint();
  }

  function forget(messageId) {
    mine.delete(messageId);
    told.delete(messageId);
  }

  /** The session on screen, or null, and whether its link is lost. */
  function show(id, lost) {
    shown = { id, lost: lost || false };
    const last = id && lost !== true ? lastTry(id) : null;
    if (last && mine.has(last.messageId) && last.state === 'sent') {
      forget(last.messageId);
      if (lost === 'failed') showCopyNote(`Connect again did not work. ${REOPEN}`);
    }
    paint();
  }

  /** For the "…" menu of the header: a very narrow one has no room for the button (looks.css). */
  function menuItems() {
    const { id, lost } = shown;
    if (!id || !lost) return [];
    const { text, title, does } = view(lost, lastTry(id));
    return [{ label: text, title, disabled: !does, onClick: () => act(does) }];
  }

  /** The button, for the header. leave(): the keyboard goes to the terminal. */
  function create(options) {
    ({ leave } = options);
    button = document.createElement('button');
    button.id = 'link-again-btn';
    button.type = 'button';
    button.className = 'mcp-toggle';
    button.hidden = true;
    button.addEventListener('click', press);
    return button;
  }

  window.LinkAgain = { create, show, listChanged, menuItems };
})();
