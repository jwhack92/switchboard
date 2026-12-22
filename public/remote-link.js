// --- Remote Control of a session: seen, opened, turned on ---------------------------
//
// Claude Code can connect a session to Remote Control, so that it goes on at
// claude.ai/code or on a phone. While it is connected the program shows "/rc" or
// "/rc active" under its input box, a link to the session, and "/rc failed" when
// the connection broke (code.claude.com/docs/en/remote-control, "Check connection
// status", and the changelog). Not every version shows it (2.1.355 did not), and
// the console of Windows 10 takes the link off it. Newer versions have the
// session in their status file, and then main knows it from there (cli-status.js).
//
// For the others the window that owns the terminal reads the rows under the box, at the
// check it makes of an idle screen anyway (checkOwnedScreens, signals-client.js),
// and tells main, which holds the answer for all windows (remote-link.js in the
// root). Only those rows: above the box stands the conversation, and anybody can
// write "/rc" with a link there. For that reason the full-screen mode of Claude
// Code is not read. It has the sign at the top of the conversation.
//
// The address comes from a program. addressOf lets one kind through, here and
// again in main, and main opens only what it holds itself.
//
// Reads when called: openSessions, sessionMap (app.js), sessionSignals
// (signals-client.js), openSessionHere (quick-switcher.js), copyText,
// showCopyNote (copy-text.js), showContextMenu (projects-view.js), PromptTyping,
// PromptScreen.

(function () {
  'use strict';

  const COMMAND = '/remote-control';
  const TITLE = 'Connected to Remote Control';
  const ICON = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4"/><path d="M4.4 4.4a10.8 10.8 0 0 0 0 15.2"/><path d="M19.6 4.4a10.8 10.8 0 0 1 0 15.2"/></svg>';
  // The sign, with a word after it or none. Never a part of a path or of "/rcfile".
  const SIGN = /(?:^|\s)(\/rc)(?: (\p{L}+))?(?=$|[\s\u00b7|])/u;
  // Something else can stand in its place for a moment ("Press Ctrl-C again to exit").
  const LOOKS_WITHOUT = 2;

  /** The address of a session at claude.ai as it may be opened, or null for any other text. What is behind "?" or "#" goes. */
  function addressOf(value) {
    if (typeof value !== 'string' || value.length > 500 || !/^https:\/\/claude\.ai\/code\/[\w-]{1,200}(?:[?#][!-~]*)?$/.test(value)) return null;
    return value.replace(/[?#].*$/, '');
  }

  /**
   * What the rows under the input box say: { on: true, address } with address
   * null when the program made no link of it, { on: false }, or null when they
   * do not tell.
   *   rows      the screen as text, linkAt(y, x) the address behind a cell, or null
   *   PromptScreen   prompt-screen.js
   */
  function readSign({ rows, cursorY, cursorX }, linkAt, { promptScreen, PROMPT_MARKS }) {
    // With text in the box, the list of commands that begin with it can stand there.
    if (promptScreen({ rows, cursorY, cursorX }).state !== 'empty') return null;
    for (let y = cursorY + 2; y < rows.length; y++) {
      if (PROMPT_MARKS.RULE.test(rows[y])) return null; // no foot of an input box
      const found = SIGN.exec(rows[y]);
      if (!found) continue;
      const word = found[2] || '';
      const address = addressOf(linkAt(y, found.index + found[0].indexOf('/rc')));
      // "/rc" alone, without a link, may be from a status line of the user's own.
      return word === 'active' || (!word && address) ? { on: true, address } : { on: false };
    }
    return { on: false, missing: true };
  }

  /** The address behind a cell of the screen. xterm has no public word for it. */
  function linkReader(terminal) {
    const buffer = terminal.buffer.active;
    return (y, column) => {
      const line = buffer.getLine(buffer.baseY + y);
      // A wide character takes two cells and one place in the text.
      let x = 0;
      for (let at = 0; line && x < line.length; x++) {
        const cell = line.getCell(x);
        if (!cell.getWidth()) continue;
        if (at >= column) return terminal._core?._oscLinkService?.getLinkData(cell.extended?.urlId)?.uri ?? null;
        at += cell.getChars().length || 1;
      }
      return null;
    };
  }

  const lastLooks = new WeakMap(); // terminal entry → { cols: how wide it was when the sign was there, without: looks since then }

  /** One look at a session's screen. read: from handoffScreenRead. Tells main when the answer is a new one. */
  function look(id, entry, read) {
    const { terminal } = entry;
    if (!read) return;
    const held = sessionSignals.get(id)?.remote || null;
    if (held?.fromFile) return;
    const said = terminal.buffer.active.type === 'alternate' ? { on: false, missing: true } : readSign(read, linkReader(terminal), window.PromptScreen);
    if (!said) return;
    const last = lastLooks.get(entry) || { cols: held?.cols || 0, without: 0 };
    lastLooks.set(entry, last);
    last.without = said.missing ? last.without + 1 : 0;
    if (said.on) last.cols = terminal.cols;
    else if (!held) return;
    // The program leaves the sign out where it has no room for it.
    else if (said.missing && (terminal.cols < last.cols || last.without < LOOKS_WITHOUT)) return;
    if (said.on && held && held.address === said.address) return;
    window.api.reportRemoteLink(id, said.on ? { address: said.address, cols: terminal.cols } : null).catch(() => {});
  }

  const remoteOf = (id) => sessionSignals.get(id)?.remote || null;

  // --- What a user can do with it ---

  async function open(id) {
    const done = await window.api.openRemoteLink(id).catch(() => false);
    if (!done) showCopyNote('Not opened: the session is not connected any more, or there is no browser to open it.');
  }

  async function copy(id) {
    const address = remoteOf(id)?.address;
    if (!address) { showCopyNote('Not copied: the session is not connected any more.'); return; }
    if (await copyText(address)) showCopyNote('Link copied.');
  }

  /** Puts the command at the prompt and shows the session. Enter is the user's to press. */
  async function putCommand(entry) {
    const id = entry.session.sessionId;
    try {
      const { typed, why } = await window.PromptTyping.typeSlashCommand({ id, entry }, COMMAND);
      if (!typed) { showCopyNote(`Nothing was typed. ${why}`); return; }
      const now = entry.session.sessionId;
      await openSessionHere(sessionMap.get(now) || entry.session);
      showCopyNote(`${COMMAND} is at the prompt. Press Enter to send it.`);
    } catch (err) {
      console.warn('[remote-link]', err);
      showCopyNote('Something went wrong. Look at the prompt before you press Enter.');
    }
  }

  /** What can be done for a session: [{ id, name, also, run, blocked }]. blocked: why not now, or ''. */
  function actionsFor(id) {
    const remote = remoteOf(id);
    if (remote?.address) {
      return [
        { id: 'remote-open', name: 'Open in the browser', also: 'remote control phone claude.ai', run: () => open(id) },
        { id: 'remote-copy', name: 'Copy the link', also: 'remote control address url clipboard', run: () => copy(id) },
      ];
    }
    const entry = openSessions.get(id);
    if (!entry || entry.closed || entry.session.type === 'terminal') return [];
    return [{
      id: 'remote-on', also: 'remote control phone claude.ai link',
      // Sent once more while it is on, the command shows the address.
      name: remote ? 'Show the Remote Control link' : 'Turn on Remote Control',
      run: () => putCommand(entry),
      blocked: window.PromptTyping.whyNot({ id, entry }, { onScreen: false }),
    }];
  }

  const menuItems = (id) => actionsFor(id).map(({ name, run, blocked }) => ({
    label: name, onClick: run, disabled: !!blocked, hint: blocked ? 'not at its prompt' : remoteOf(id) ? 'Remote Control' : '', title: blocked || '',
  }));

  // --- The marks ---

  /** The mark in a row of the Sessions tab, or null. */
  function buildMark(id) {
    if (!remoteOf(id)) return null;
    const mark = document.createElement('span');
    mark.className = 'session-remote';
    mark.title = TITLE;
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', TITLE);
    mark.innerHTML = ICON;
    return mark;
  }

  let button = null;

  /** The header's mark, a button with the menu. id null: no session is on screen. */
  function showInHeader(id) {
    const remote = id ? remoteOf(id) : null;
    if (!button) {
      const controls = remote && document.getElementById('terminal-header-controls');
      if (!controls) return;
      button = document.createElement('button');
      button.id = 'remote-mark';
      button.type = 'button';
      button.title = TITLE;
      button.setAttribute('aria-label', TITLE);
      button.setAttribute('aria-haspopup', 'menu');
      button.innerHTML = `${ICON}<span class="remote-word">Remote</span>`;
      button.addEventListener('click', () => showContextMenu(menuItems(button.dataset.sessionId), { anchor: button }));
      controls.prepend(button);
    }
    button.hidden = !remote;
    button.dataset.sessionId = remote ? id : '';
  }

  const api = { addressOf, readSign, linkReader, look, actionsFor, menuItems, buildMark, showInHeader, titleOf: (id) => (remoteOf(id) ? TITLE : '') };
  if (typeof window !== 'undefined') window.RemoteLink = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
