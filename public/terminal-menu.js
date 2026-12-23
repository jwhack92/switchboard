// --- The menu of a terminal ------------------------------------------------------
//
// A right click opens it at the pointer, the Menu key and Shift+F10 at the
// cursor. It has only what can be done now.
//
// Before there was a menu, a right click did nothing that can be seen, except
// where the program asked for the mouse: then the click is the program's, and it
// still is. With Shift held nothing is changed either. The keys open the menu in
// both cases.
//
// Text of the terminal goes into no menu row. The names of sessions do, and
// showContextMenu writes them as text.
//
// Reads when called: openSessions, isMac, sessionNameOf, isOwnedElsewhere, searchInput,
// searchBar, searchTitlesOnly, searchTitlesToggle, runSearch (app.js), settleScroll,
// isAtBottom (terminal-manager.js), clickTab (view-history.js), showContextMenu
// (projects-view.js), copyText, showCopyNote (copy-text.js), PromptTyping,
// RunInTerminal (run-in-terminal.js), KeepIn (keep-in.js), UnsentText (unsent-text.js),
// TakeBack (take-back.js), ToAnother (to-another.js), LeftOff (left-off.js), SidebarMenu (sidebar-menu.js).

(function () {
  'use strict';

  // As in command-find.js: the text of a message can end this many columns before the edge.
  const MARGIN = 6;
  // Every cell of the rows is read when the menu opens. Nobody wants a whole session as one line.
  const MAX_ROWS = 500;
  const MAX_SEARCH = 200;
  const MARK = /^(?:[●⏺•*+\-–>❯⎿☐☒✔]|\d{1,3}[.)])$/u;
  const DRAWN = /^[\u2500-\u259f|]/;

  // --- The text without the line breaks of the program ---

  /** One row by columns. text[x] is '' for the second half of a wide character. */
  function readRow(buffer, y, cell) {
    const line = buffer.getLine(y);
    if (!line) return null;
    const row = { text: [], start: -1, end: 0, filled: 0, wrapped: line.isWrapped };
    for (let x = 0; x < line.length; x++) {
      line.getCell(x, cell);
      const chars = cell.getWidth() ? (cell.getChars() || ' ').replace(/\u00a0/g, ' ') : '';
      row.text.push(chars);
      if (!cell.getWidth() || cell.getChars()) row.filled = x + 1; // a blank that was written counts, one that never was does not
      if (chars === ' ') continue;
      if (row.start < 0) row.start = x;
      row.end = x + 1;
    }
    return row;
  }

  const wordAt = (row, x) => { let to = x; while (to < row.end && row.text[to] !== ' ') to++; return row.text.slice(x, to).join(''); };
  const lastWordLength = (row) => { let from = row.end; while (from > 0 && row.text[from - 1] !== ' ') from--; return row.end - from; };

  /** Where the text of a row begins: behind the mark of a list or a message. */
  function textStart(row) {
    if (!MARK.test(wordAt(row, row.start))) return row.start;
    let x = row.start + wordAt(row, row.start).length;
    while (x < row.end && row.text[x] === ' ') x++;
    return x < row.end ? x : row.start;
  }

  /**
   * What stands between two rows of one line of text, '' or ' ', or null when a
   * new line begins. from: the column its text began at.
   */
  function gapBetween(row, next, from, cols) {
    if (row.start < 0 || next.start < 0 || (next.start !== from && next.start !== row.start)) return null;
    const word = wordAt(next, next.start);
    if (MARK.test(word) || DRAWN.test(word) || DRAWN.test(row.text[row.start])) return null;
    if (row.end + 1 + word.length <= cols - MARGIN) return null; // it had room in the row above
    // A word that no row has room for is cut where the row ends.
    const cutUp = row.end >= cols - MARGIN && lastWordLength(row) + word.length > cols - MARGIN - from;
    return cutUp ? '' : ' ';
  }

  /** The selected text with the lines whole that the program broke at the edge, or null when it broke none. */
  function unwrapped(terminal, eol = '\n') {
    const at = terminal.getSelectionPosition();
    if (!at || at.end.y - at.start.y < 1 || at.end.y - at.start.y > MAX_ROWS) return null;
    // Dragged with Alt it is a block of columns. xterm has no public word for that.
    if (terminal._core?._selectionService?._activeSelectionMode === 3) return null;
    const buffer = terminal.buffer.active;
    const cell = buffer.getNullCell();
    const lines = [];
    let joined = false;
    let row = null;
    let from = 0;
    for (let y = at.start.y; y <= at.end.y; y++) {
      const next = readRow(buffer, y, cell);
      if (!next) return null;
      const to = Math.min(next.filled, y === at.end.y ? at.end.x : next.text.length);
      if (y === at.end.y && next.start >= 0 && to <= next.start) break; // nothing of its text is selected
      const part = (x) => next.text.slice(x, to).join('');
      // xterm marks a row that is only full as wrapped too. Then the next one is indented as text is.
      const isWrapped = row && next.wrapped && next.start <= 0;
      const gap = row && !isWrapped ? gapBetween(row, next, from, terminal.cols) : null;
      if (isWrapped) lines[lines.length - 1] += part(0);
      else if (gap !== null) {
        lines[lines.length - 1] = lines.at(-1).trimEnd() + gap + part(next.start);
        joined = true;
      } else {
        if (row && next.wrapped) lines[lines.length - 1] += part(0);
        else lines.push(part(row ? 0 : at.start.x));
        from = next.start < 0 ? 0 : textStart(next);
      }
      row = next;
    }
    return joined ? lines.map((line) => line.trimEnd()).join(eol) : null;
  }

  // --- What the rows of the menu do ---

  /** The keys and the clipboard go to the terminal: a paste is the same as with the keyboard. */
  function paste(entry) {
    entry.terminal.focus();
    window.api.pasteHere();
  }

  function copy(entry, text) {
    copyText(text);
    // As after Ctrl+C: the next one, meant to interrupt, would copy again.
    if (!isMac) entry.terminal.clearSelection();
  }

  const searchable = (text) => text.replace(/\s+/g, ' ').trim();

  function searchAll(text) {
    clickTab('sessions');
    document.getElementById('sidebar').classList.remove('collapsed');
    if (searchTitlesOnly) searchTitlesToggle.click(); // the words are from inside a session
    searchInput.value = text;
    searchBar.classList.add('has-query');
    searchInput.focus();
    runSearch();
  }

  /**
   * The lines above the screen go, the screen stays. terminal.clear() would take
   * the screen too, and a program that draws only what changed leaves it empty.
   */
  function clearScrollback(entry) {
    const { terminal } = entry;
    const { scrollback } = terminal.options;
    terminal.options.scrollback = 0;
    terminal.options.scrollback = scrollback;
    window.CrashCopy?.noteCleared(entry); // or it would be there again after a crash
    settleScroll(entry, true, entry.placed);
  }

  /** Nothing is sent: the user goes there and presses Enter. */
  async function putInto(target, name, text) {
    let result;
    try { result = await window.PromptTyping.typeText(target, text, { onScreen: false }); } catch (err) {
      console.warn('[terminal-menu]', err);
      showCopyNote(`Something went wrong. Look at the prompt of “${name}” before you press Enter there.`);
      return;
    }
    if (result.typed) window.UnsentText?.leave(target.entry.session.sessionId);
    showCopyNote(result.typed ? `At the prompt of “${name}”, not sent yet.` : `Nothing was typed into “${name}”. ${result.why}`);
  }

  /** A row for each other Claude session of this window. One that shows no prompt cannot be chosen. */
  function otherSessions(entry, text) {
    const rows = [];
    for (const [id, other] of openSessions) {
      if (other === entry || other.closed || other.session.type === 'terminal' || isOwnedElsewhere(id)) continue;
      const name = sessionNameOf(id) || 'New session';
      const target = { id, entry: other };
      const why = window.PromptTyping.whyNot(target, { onScreen: false });
      rows.push({ label: name, disabled: !!why, hint: why ? 'not at its prompt' : '', onClick: () => putInto(target, name, text) });
    }
    return rows.some((row) => !row.disabled) ? rows : [];
  }

  /** The link that xterm has underlined under the pointer. There is no public way to ask for it. */
  const linkUnderPointer = (terminal) => terminal._core?.linkifier?.currentLink?.link || null;
  const LINK_ROWS = { file: 'Open file', folder: 'Open folder', command: 'Put this command at the prompt' };

  /** link, event: only for a click with the mouse. */
  function itemsFor(entry, { link = null, event = null } = {}) {
    const { terminal } = entry;
    const key = (letter) => `${isMac ? 'Cmd' : 'Ctrl'}+${letter}`;
    const text = terminal.hasSelection() ? terminal.getSelection() : '';
    const whole = text ? unwrapped(terminal, window.api.platform === 'win32' ? '\r\n' : '\n') : null;
    const words = searchable(text);
    const others = words ? otherSessions(entry, text) : [];
    // Of a session, not of a terminal: there it is at a prompt already.
    const command = entry.session.type === 'terminal' ? '' : window.RunInTerminal?.commandIn(words ? whole ?? text : link?.kind === 'command' ? link.text : '');
    const keep = words ? window.KeepIn?.items(entry, whole ?? text) || [] : [];
    // The place is for the list of files with one name. fromMenu: the selection was not made by this click.
    const at = event && { clientX: event.clientX, clientY: event.clientY, target: event.target, fromMenu: true };
    const groups = [
      [link && { label: LINK_ROWS[link.kind] || 'Open link', onClick: () => link.activate(at, link.text) }],
      [
        text && { label: 'Copy', hint: key('C'), onClick: () => copy(entry, text) },
        whole !== null && { label: 'Copy without line breaks', onClick: () => copy(entry, whole) },
        !entry.closed && { label: 'Paste', hint: key('V'), onClick: () => paste(entry) },
        others.length > 0 && { label: 'Put at the prompt of', submenu: others },
        !text && window.TakeBack?.item(entry),
        !text && window.ToAnother?.answerItem(entry),
        keep.length > 0 && { label: 'Keep in', submenu: keep },
        command && { label: 'Put into a new terminal', onClick: () => window.RunInTerminal.putIntoNew(entry.session.projectPath, command) },
      ],
      [
        { label: 'Find', hint: key('F'), onClick: () => entry.openSearchBar() },
        words && words.length <= MAX_SEARCH && { label: 'Search the selection in all sessions', onClick: () => searchAll(words) },
        window.LeftOff?.item(entry),
        !isAtBottom(terminal) && { label: 'Scroll to the end', onClick: () => terminal.scrollToBottom() },
        { label: 'More', submenu: window.SidebarMenu.inGroups([[
          { label: 'Select all', onClick: () => terminal.selectAll() },
          { label: 'Repaint and save a report', hint: AppKeys.label('terminal-report'), onClick: () => window.TermDiag?.reportAndRepair() },
        ], [
          terminal.buffer.active.baseY > 0 && { label: 'Clear the scrollback', onClick: () => clearScrollback(entry) },
        ]]) },
      ],
    ];
    return window.SidebarMenu.inGroups(groups);
  }

  /** Below the cursor, or at the nearest edge when it is scrolled out of view. */
  function placeOfCursor(terminal) {
    const box = terminal.element.querySelector('.xterm-screen').getBoundingClientRect();
    const { cursorX, cursorY, baseY, viewportY } = terminal.buffer.active;
    const row = Math.max(0, Math.min(terminal.rows, baseY + cursorY - viewportY + 1));
    return { x: box.left + (cursorX * box.width) / terminal.cols, y: box.top + (row * box.height) / terminal.rows };
  }

  /** With the keyboard: at the cursor, and at the first item. */
  function open(entry) {
    const menu = showContextMenu(itemsFor(entry), placeOfCursor(entry.terminal));
    menu.querySelector('.ctx-item:not(.disabled)')?.focus({ preventScroll: true });
  }

  /** Is the click the program's, or does the user hold the key that says so? */
  const keepsClick = (terminal, event) => event.shiftKey || terminal.modes.mouseTrackingMode !== 'none';

  /** After terminal.open(): xterm's own listener is on this element too and has to come first. */
  function attach(entry) {
    const { terminal } = entry;
    terminal.element.addEventListener('contextmenu', (event) => {
      if (keepsClick(terminal, event)) return;
      event.preventDefault();
      const link = linkUnderPointer(terminal);
      const items = itemsFor(entry, { link, event });
      link?.leave?.(event, link.text); // its tooltip would lie beside the menu
      terminal.focus(); // where the keyboard goes back to
      showContextMenu(items, { x: event.clientX, y: event.clientY });
    });
  }

  const api = { attach, open, itemsFor, unwrapped };
  if (typeof window !== 'undefined') window.TerminalMenu = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
