// --- @files and /commands in a text field ---------------------------------------
//
// In the terminal Claude Code completes them; a field of the app is a plain text
// field. attach() gives one the same: "@" after a blank lists the files and folders
// of the folder the text is for, "/" at the very start the commands and skills.
//
// The files come from the thread of "find in files" (find-in-files.js in the root),
// the commands from session-commands.js, and nothing is asked before "@" or "/" is
// typed. One question is under way at a time: letters typed meanwhile are asked
// for together, so a slow folder never holds up typing.
//
// Names and descriptions come from repositories: they go in through textContent.
//
// Reads when called: AtPath (at-path.js), CommandList (command-list.js),
// SavedPrompts.insertIntoField (saved-prompts.js), ICONS (icons.js).

(function () {
  'use strict';

  const MOST_COMMANDS = 60;
  const LOOK_BACK = 1000; // a longer path is none
  const HIGHEST = 300;
  const GAP = 4;

  /**
   * What is being typed at the caret: { kind, start, end, typed }, or null. start to end is what a
   * choice replaces. Only at the end of a word, so that nothing that stood there is lost.
   */
  function tokenAt(text, at, { commands = true } = {}) {
    if (commands && text[0] === '/' && at > 0 && !/\s/.test(text.slice(0, at)) && !/^\S/.test(text.slice(at))) {
      return { kind: 'command', start: 0, end: at, typed: text.slice(1, at) };
    }
    const from = Math.max(text.lastIndexOf('\n', at - 1) + 1, at - LOOK_BACK);
    const before = text.slice(from, at);
    const quoted = /(?:^|\s)@"([^"]*)$/.exec(before);
    const plain = !quoted && /(?:^|\s)@([^\s"]*)$/.exec(before);
    if (!quoted && !plain) return null;
    const typed = (quoted || plain)[1];
    const end = quoted && text[at] === '"' ? at + 1 : at;
    if (/^\S/.test(text.slice(end))) return null;
    return { kind: 'path', start: at - typed.length - (quoted ? 2 : 1), end, typed };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { tokenAt };
  if (typeof window === 'undefined') return;

  let lists = 0;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** `text` in `node`, with the parts [from, to] of it marked. */
  function marked(node, text, marks) {
    let at = 0;
    for (const [from, to] of marks) {
      node.append(el('span', '', text.slice(at, from)), el('mark', '', text.slice(from, to)));
      at = to;
    }
    node.append(el('span', '', text.slice(at)));
    return node;
  }

  function fileRow({ path, folder, marks }) {
    const cut = path.lastIndexOf('/') + 1;
    const within = (from, to) => marks.filter(([a, b]) => b > from && a < to).map(([a, b]) => [Math.max(a, from) - from, Math.min(b, to) - from]);
    const icon = el('span', 'cp-icon');
    icon.innerHTML = window.ICONS?.fileIcon(path.slice(cut), folder ? 'directory' : 'file') || ''; // picked by the name, which is never part of it
    icon.setAttribute('aria-hidden', 'true');
    const name = marked(el('bdi', 'cp-name'), path.slice(cut) + (folder ? '/' : ''), within(cut, path.length));
    return [icon, name, marked(el('bdi', 'cp-more'), path.slice(0, Math.max(0, cut - 1)), within(0, cut - 1))];
  }

  const commandRow = ({ text, takes, what }) => [el('span', 'cp-name', text), el('span', 'cp-takes', takes), el('span', 'cp-more', what)];

  /**
   * folder(): the folder the text is for, or ''. why(): what to say when there is none.
   * commands: false where a text with "/" at its start is not taken.
   */
  function attach(field, { folder, why = () => '', commands = true }) {
    const id = `complete-paths-${++lists}`;
    let box = null;       // { root, list, note, spoken } while something is shown
    let token = null;
    let dismissed = null; // where the "@" stands whose list was closed with Escape
    let rows = [];
    let selected = 0;
    let shownFor = null;  // the letters the rows are for
    let asking = false;
    let again = false;    // other letters were typed while it was asked
    let read = {};        // for this list. commands: they were read; files: they were, and more letters need no newer ones
    let takeSoon = null;  // Enter or Tab came before the answer
    let held = '';        // a key that did its work here, until it is up

    // --- What is shown ---

    function show() {
      if (box) return;
      const root = el('div', 'cp');
      // Above everything, whatever the field stands in, and where a dialog still counts it as its own.
      root.setAttribute('popover', 'manual');
      const list = el('div', 'cp-list');
      list.id = id;
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', token.kind === 'command' ? 'Commands and skills' : 'Files and folders');
      const note = el('div', 'cp-note');
      const spoken = el('div', 'cp-spoken');
      spoken.setAttribute('role', 'status');
      root.append(list, note, spoken);
      root.addEventListener('mousedown', (e) => e.preventDefault()); // the field keeps the keyboard
      (field.closest('[role=dialog]') || field.closest('.start-box') || document.body).append(root);
      root.showPopover?.();
      box = { root, list, note, spoken };
      window.addEventListener('resize', place);
      document.addEventListener('scroll', place, true);
    }

    function close() {
      again = false;
      token = takeSoon = shownFor = null;
      read = {};
      rows = [];
      if (!box) return;
      box.root.remove();
      box = null;
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
      for (const name of ['role', 'aria-expanded', 'aria-controls', 'aria-autocomplete', 'aria-activedescendant']) field.removeAttribute(name);
    }

    /** Under the field, or above it where there is more room. */
    function place(e) {
      if (!box || (e?.type === 'scroll' && box.root.contains(e.target))) return;
      if (!field.isConnected) { close(); return; }
      const at = field.getBoundingClientRect();
      const under = window.innerHeight - at.bottom - 2 * GAP;
      const over = at.top - 2 * GAP;
      const isUnder = under >= Math.min(HIGHEST, 180) || under >= over;
      Object.assign(box.root.style, {
        left: `${at.left}px`, width: `${at.width}px`, maxHeight: `${Math.min(HIGHEST, isUnder ? under : over)}px`,
        top: isUnder ? `${at.bottom + GAP}px` : 'auto', bottom: isUnder ? 'auto' : `${window.innerHeight - at.top + GAP}px`,
      });
    }

    function select(index) {
      selected = index;
      box.list.querySelectorAll('.cp-row').forEach((row, i) => {
        row.classList.toggle('selected', i === index);
        row.setAttribute('aria-selected', String(i === index));
        if (i === index) row.scrollIntoView({ block: 'nearest' });
      });
      field.setAttribute('aria-activedescendant', `${id}-${index}`);
    }

    /** found: the rows, or none and a text that says why. */
    function draw(found, text) {
      show();
      rows = found;
      box.list.replaceChildren(...rows.map((one, i) => {
        const row = el('div', 'cp-row');
        row.id = `${id}-${i}`;
        row.setAttribute('role', 'option');
        row.title = one.path || [one.text, one.what].filter(Boolean).join(' – ');
        row.append(...(one.path ? fileRow(one) : commandRow(one)));
        row.addEventListener('click', () => take(one));
        return row;
      }));
      box.list.hidden = !rows.length;
      const goesIn = rows.length && token.kind === 'path' && rows.some((one) => one.folder);
      box.note.textContent = rows.length ? `Enter takes it · ${goesIn ? 'Tab opens a folder · ' : ''}Esc closes` : text;
      box.spoken.textContent = rows.length ? `${rows.length} found` : text;
      if (rows.length) {
        // A text field that has a list open is a combobox; without one it stays what it is.
        for (const [name, value] of [['role', 'combobox'], ['aria-expanded', 'true'], ['aria-controls', id], ['aria-autocomplete', 'list']]) field.setAttribute(name, value);
        select(0);
      } else for (const name of ['role', 'aria-expanded', 'aria-controls', 'aria-autocomplete', 'aria-activedescendant']) field.removeAttribute(name);
      place();
    }

    // --- What is found ---

    async function find({ kind, typed }) {
      const mine = read; // the list can be closed meanwhile, and the next one reads for itself
      if (kind === 'command') {
        mine.commands ||= (await window.api.getFolderCommands(folder() || null)).commands || [];
        const found = window.CommandList.findCommands(mine.commands, `/${typed}`).slice(0, MOST_COMMANDS);
        return { found, text: 'No command or skill matches.' };
      }
      const root = folder();
      if (!root) return { found: [], text: why() || 'Choose a folder first.' };
      const ask = () => window.api.completePaths({ root, words: typed, more: !!mine.files });
      let answer = await ask();
      if (answer.lost) answer = await ask(); // its thread was ended for something else
      mine.files = !answer.error && !answer.lost;
      return { found: answer.items, text: answer.error || (answer.lost ? 'The files could not be listed. Type on to try again.' : 'No file or folder matches.') };
    }

    async function ask() {
      if (asking) { again = true; return; }
      asking = true;
      const mine = token;
      let answer;
      try { answer = await find(mine); } catch (err) { answer = { found: [], text: `Nothing can be listed: ${err.message}` }; }
      asking = false;
      const isLast = !again;
      again = false;
      if (!token) return;
      if (token.kind === mine.kind && token.start === mine.start) {
        shownFor = mine.typed;
        draw(answer.found, answer.text);
      }
      if (!isLast || token.typed !== mine.typed || token.kind !== mine.kind) { ask(); return; }
      if (!takeSoon) return;
      const { into } = takeSoon;
      takeSoon = null;
      if (rows.length) take(rows[selected], { into });
    }

    /** Looks at what stands before the caret. opens: a letter was typed, which may open a list. */
    function look(opens) {
      const at = field.selectionStart;
      const now = at === field.selectionEnd && !field.readOnly ? tokenAt(field.value, at, { commands }) : null;
      if (!now) { dismissed = null; close(); return; }
      const isNew = opens && at - now.start === 1; // its "@" or "/" was typed just now: the one that was closed is gone
      if ((now.start === dismissed && !isNew) || (!token && !opens)) return;
      dismissed = null;
      if (token && (token.kind !== now.kind || token.start !== now.start)) close();
      const isSame = token?.typed === now.typed;
      token = now;
      if (isSame) return;
      takeSoon = null;
      if (!box) draw([], 'Looking…');
      ask();
    }

    // --- What is taken ---

    /** into: go on in the folder that was taken, and list what is in it. */
    function take(one, { into = false } = {}) {
      const { start, end } = token;
      const text = one.path ? window.AtPath.atPath(one.path + (one.folder ? '/' : '')) : one.text;
      const goOn = into && one.folder;
      close();
      field.setSelectionRange(start, end);
      const hasBlank = /^\s/.test(field.value.slice(end));
      window.SavedPrompts.insertIntoField(field, text + (goOn || hasBlank ? '' : ' '));
      const after = start + text.length;
      // Inside the closing quotation mark: what is typed next belongs to the path.
      const caret = goOn ? after - (text.endsWith('"') ? 1 : 0) : after + 1;
      field.setSelectionRange(caret, caret);
      if (goOn) look(true);
    }

    field.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      const done = () => { e.preventDefault(); e.stopPropagation(); };
      if (e.repeat && held === e.key) { done(); return; } // held on, it is not meant for the dialog around the field
      held = '';
      if (!box) return;
      const isLate = asking || shownFor !== token.typed;
      if (e.key === 'Escape') {
        dismissed = token.start;
        held = e.key;
        close();
        done();
      } else if (e.key === 'Enter' && e.shiftKey) close();
      else if ((e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) && (rows.length || isLate)) {
        held = e.key;
        done();
        if (e.repeat) return;
        const into = e.key === 'Tab';
        if (isLate) takeSoon = { into }; // what is listed is for other letters
        else take(rows[selected], { into });
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        select((selected + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
        done();
      }
    });
    field.addEventListener('keyup', (e) => { if (e.key === held) held = ''; if (box && !e.isComposing) look(false); });
    field.addEventListener('click', () => { if (box) look(false); });
    // A text that was put in, by a paste or as a saved prompt, opens nothing.
    field.addEventListener('input', (e) => { if (!e.isComposing) look(!e.inputType || (e.inputType === 'insertText' && [...(e.data || '')].length === 1)); });
    field.addEventListener('compositionend', () => look(true));
    field.addEventListener('blur', () => close());
  }

  window.CompletePaths = { attach };
})();
