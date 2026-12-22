// --- A new session from one field --------------------------------------------
//
// Type what the session is to do, choose the folder beside it, Enter. The field
// stands on the page before a session is chosen (first-start.js), and
// Cmd/Ctrl+Shift+B opens it over everything else (grid-view.js WINDOW_SHORTCUTS).
//
// Alt+Enter starts the session without it and puts the text at its prompt, unsent,
// by the way and the rules of a saved prompt (typeWhenReady in prompt-typing.js).
//
// It starts what the + of that folder starts: the same target and settings, and
// launchNewSession. The text goes along as a first message does (saved-prompts.js).
// What is typed stays in this window until a session has started with it, and is
// in no file: relaunch-options.js has the same rule.
//
// The functions down to foldersByLastStart are pure. The rest reads when called:
// switcherProjects, readPicks, rememberPick, launchInView (switcher-actions.js),
// filterQuickSwitchItems, ignoreHeldKey (quick-switcher.js), openSessions,
// launchNewSession (app.js), resolveDefaultSessionOptions (dialogs.js),
// takeViewTurn (view-turn.js), holdDialogKeys, KEY_LAYERS (dialog-keys.js),
// SavedPrompts, SessionPaste, isMac (terminal-manager.js).
//
// Names and paths come from folders and projects: all text goes in through textContent.

(function () {
  'use strict';

  const { WORKTREE_PATH: IS_WORKTREE } = typeof require === 'function' ? require('./worktree-groups') : { WORKTREE_PATH };
  const { promptProjectKey } = typeof require === 'function' ? require('./prompt-text') : window.PromptText;

  /**
   * The folder a session was started in last comes first. Not the one with the
   * newest output: with ten sessions at work that is another one every minute.
   *   entries   { key, target, sessions } of switcherProjects()
   *   picks     key → when it was chosen here or in the quick switcher
   * A start in a worktree counts for its project: the next one belongs there, and
   * not into that worktree. What a schedule started, nobody chose.
   */
  function foldersByLastStart(entries, picks) {
    const started = new Map();
    for (const { target, sessions } of entries) {
      const key = promptProjectKey(target.projectPath);
      for (const s of sessions || []) {
        if (s.scheduleId || s.scripted) continue;
        started.set(key, Math.max(started.get(key) || 0, Date.parse(s.created) || 0));
      }
    }
    const last = ({ key, target }) => Math.max(picks.get(key) || 0,
      IS_WORKTREE.test(target.projectPath) ? 0 : started.get(promptProjectKey(target.projectPath)) || 0);
    return entries.map((entry) => ({ entry, at: last(entry) })).sort((a, b) => b.at - a.at).map(({ entry }) => entry);
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { foldersByLastStart };
  if (typeof window === 'undefined') return;

  const MAX_ROWS = 60;
  const NOTE_MS = 6000;

  const draft = { text: '', key: null }; // key: the folder it is for, once there is a text or one was chosen
  let inlineBox = null; // the one of the empty page: made once, so that it keeps its text and its cursor
  let layer = null;     // { close, refresh } while the field lies over the page
  let boxes = 0;

  function el(tag, className, props = {}, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    for (const [key, value] of Object.entries(props)) {
      if (key in node) node[key] = value;
      else node.setAttribute(key, value);
    }
    node.append(...children);
    return node;
  }

  let noteTimer = 0;
  function note(text) {
    document.querySelector('.quick-switch-note')?.remove(); // they have one place
    const line = el('div', 'quick-switch-note start-box-note', { role: 'status', textContent: text });
    document.body.append(line);
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => line.remove(), NOTE_MS);
  }

  const folders = () => foldersByLastStart(switcherProjects(), readPicks(localStorage));
  const isStartKey = (e) => AppKeys.actionOf(e) === 'start';

  /** onStart(background): the text was taken, and the session is about to start. */
  function build({ onStart }) {
    const id = `start-box-${++boxes}`;
    const mod = isMac ? 'Cmd' : 'Ctrl';
    let items = [];
    let chosen = null;
    let rows = null; // the folders listed now; null: the list is closed
    let selected = 0;
    let filtered = false; // letters were typed: until then the field shows the name of the chosen one
    let busy = false;
    let left = false;     // the user has closed it
    let pasted = Promise.resolve();

    const field = el('textarea', 'start-box-text', {
      rows: 2, placeholder: 'New session: what is it to do?', 'aria-label': 'New session: what is it to do?', 'aria-describedby': `${id}-hint`,
    });
    const folder = el('input', 'start-box-folder-name', {
      type: 'text', spellcheck: false, autocomplete: 'off', placeholder: 'Choose a folder', role: 'combobox', 'aria-label': 'Folder',
      'aria-expanded': 'false', 'aria-controls': `${id}-folders`, 'aria-autocomplete': 'list',
    });
    const listEl = el('div', 'start-box-folders', { id: `${id}-folders`, role: 'listbox', 'aria-label': 'Folders', hidden: true });
    const startBtn = el('button', 'new-session-start-btn start-box-start', { type: 'button', textContent: 'Start', onclick: (e) => start(e.ctrlKey || e.metaKey) });
    const unsentBtn = el('button', 'new-session-cancel-btn start-box-start', { type: 'button', textContent: 'Put at the prompt', title: `Starts the session and puts the text at its prompt. It is not sent (${isMac ? 'Option' : 'Alt'}+Enter)`, onclick: (e) => start(e.ctrlKey || e.metaKey, false) });
    const problem = el('div', 'start-box-problem', { role: 'alert' });
    const hint = el('div', 'start-box-hint', { id: `${id}-hint`, textContent: `Enter starts it · ${isMac ? 'Option' : 'Alt'}+Enter: at the prompt, not sent · ${mod}+Enter: starts it, stays here · Shift+Enter: new line` });
    const foot = el('div', 'start-box-foot', {}, hint);
    const root = el('div', 'start-box', { role: 'group', 'aria-label': 'New session' },
      field,
      el('div', 'start-box-row', {}, el('span', 'start-box-in', { textContent: 'in' }), el('div', 'start-box-folder', {}, folder, listEl), unsentBtn, startBtn),
      problem, foot);
    window.SavedPrompts.addButton(field, { place: () => ({ folder: chosen?.target.projectPath || '', name: chosen?.target.projectName || '' }) });
    foot.append(field.nextElementSibling);

    // --- The folder ---

    function choose(item) {
      chosen = item || null;
      folder.value = chosen ? chosen.name : '';
      folder.title = chosen ? chosen.target.projectPath : '';
      filtered = false;
    }

    /** The lists were read again, or the field comes on screen. A folder that was chosen stays, and is not exchanged for another when it is gone. */
    function refresh() {
      if (busy || rows) return;
      items = folders();
      if (field.value !== draft.text) field.value = draft.text;
      const used = root.contains(document.activeElement) && chosen;
      const wanted = draft.key || used?.key;
      choose(wanted ? items.find((item) => item.key === wanted) : items[0]);
    }

    function select(index) {
      selected = index;
      [...listEl.querySelectorAll('.start-box-option')].forEach((row, i) => {
        row.classList.toggle('selected', i === index);
        row.setAttribute('aria-selected', String(i === index));
        if (i === index) row.scrollIntoView({ block: 'nearest' });
      });
      if (rows[index]) folder.setAttribute('aria-activedescendant', `${id}-folder-${index}`);
      else folder.removeAttribute('aria-activedescendant');
    }

    function list() {
      const found = filterQuickSwitchItems(items.map((item) => ({ name: item.name, folder: item.target.projectPath, project: '', item })), filtered ? folder.value : '');
      rows = found.slice(0, MAX_ROWS).map(({ item }) => item);
      listEl.replaceChildren(...rows.map((item, i) => {
        const row = el('div', 'start-box-option', { id: `${id}-folder-${i}`, role: 'option', title: item.target.projectPath },
          el('div', 'start-box-option-name', { textContent: item.name }),
          el('div', 'start-box-option-path', { textContent: item.target.projectPath }));
        row.addEventListener('mousedown', (e) => e.preventDefault()); // the field keeps the keyboard
        row.addEventListener('click', () => pick(item));
        return row;
      }));
      if (!rows.length) listEl.append(el('div', 'start-box-none', { textContent: items.length ? 'No folder matches' : 'No folder yet. Add one with the button above the list of sessions.' }));
      if (found.length > rows.length) listEl.append(el('div', 'start-box-none', { textContent: `${found.length - rows.length} more: type to narrow the list` }));
      listEl.hidden = false;
      folder.setAttribute('aria-expanded', 'true');
      select(filtered ? 0 : Math.max(0, rows.indexOf(chosen)));
    }

    function closeList() {
      if (!rows) return;
      rows = null;
      listEl.hidden = true;
      folder.setAttribute('aria-expanded', 'false');
      folder.removeAttribute('aria-activedescendant');
      choose(chosen); // letters that were typed to find one are not its name
    }

    function pick(item, { stay = false } = {}) {
      choose(item);
      draft.key = item.key;
      problem.textContent = '';
      closeList();
      if (!stay) field.focus();
    }

    folder.addEventListener('focusin', () => { if (!rows) { list(); folder.select(); } });
    folder.addEventListener('click', () => { if (!rows) list(); });
    folder.addEventListener('blur', closeList);
    folder.addEventListener('input', () => { filtered = folder.value.trim() !== ''; list(); });

    /** True: the key was for the list of folders. */
    function onFolderKey(e) {
      if (e.key === 'Tab') { if (filtered && rows?.[selected]) pick(rows[selected], { stay: true }); return false; }
      if (e.key === 'Escape' && rows) { ignoreHeldKey(); closeList(); field.focus(); return true; }
      if (e.key === 'Enter') { if (!e.repeat && rows?.[selected]) { ignoreHeldKey(); pick(rows[selected]); } return true; }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        if (!rows) list();
        else if (rows.length) select((selected + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
        return true;
      }
      return false;
    }

    root.addEventListener('keydown', (e) => {
      // Enter and the arrows belong to an input method while it composes.
      if (e.isComposing || e.keyCode === 229) return;
      if (e.target === folder) {
        if (onFolderKey(e)) { e.preventDefault(); e.stopPropagation(); }
      } else if (e.target === field && e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (e.repeat) return;
        ignoreHeldKey(); // held, it would go on to answer the session that opens
        start(e.ctrlKey || e.metaKey, !e.altKey);
      }
    });

    // --- The text ---

    field.addEventListener('input', () => {
      draft.text = field.value;
      if (chosen) draft.key = chosen.key;
      problem.textContent = '';
    });

    // A picture becomes a file and files their paths, as in a session that cannot take a picture itself.
    field.addEventListener('paste', (e) => {
      const found = window.SessionPaste.readClipboard(e.clipboardData);
      if (found.kind === 'text') return;
      e.preventDefault();
      if (found.kind === 'none') { problem.textContent = found.why; return; }
      pasted = pasted.then(() => paste(found)).catch((err) => { problem.textContent = `Not pasted: ${err.message}`; });
    });

    async function paste({ kind, paths, picture }) {
      const at = { projectPath: chosen?.target.projectPath };
      const made = kind === 'files' ? await window.api.sessionPastePaths(at, paths)
        : await window.api.sessionPastePicture(at, await picture.arrayBuffer());
      if (made.error) { problem.textContent = made.error; return; }
      if (left) return;
      const before = field.value.slice(0, field.selectionStart);
      window.SavedPrompts.insertIntoField(field, (/\S$/.test(before) ? ' ' : '') + made.text);
      if (made.note) note(made.note);
    }

    // --- The start ---

    /** What the + of the folder would start it with, and with `send` the text. Throws the reason why it cannot start. */
    async function optionsFor(item, text, send) {
      const { projectPath } = item.target;
      if (!await window.api.folderExists(projectPath)) throw new Error(`the folder ${projectPath} does not exist any more.`);
      const options = await resolveDefaultSessionOptions(item.target);
      if (item.runtime) options.runtime = item.runtime;
      const why = send ? window.SavedPrompts.putFirstMessage(options, text) : '';
      if (why) throw new Error(why);
      return options;
    }

    async function start(background, send = true) {
      if (busy) return;
      problem.textContent = '';
      busy = true;
      try {
        await pasted;
        const text = field.value;
        const item = chosen;
        if (!text.trim()) { problem.textContent = 'Type what the session is to do.'; field.focus(); return; }
        if (!item) { problem.textContent = 'Choose a folder.'; folder.focus(); return; }
        field.readOnly = true;
        // The look at the folder can take a while. Who has gone to a session meanwhile stays there.
        const stillWanted = background ? null : takeViewTurn();
        let options;
        try { options = await optionsFor(item, text, send); } catch (err) {
          problem.textContent = `Not started: ${err.message}`;
          return;
        }
        if (left) return;
        const there = !!stillWanted?.();
        // Nobody could type meanwhile, but a text that no session took can have come back below this one (keepUnsent).
        const rest = draft.text.startsWith(text) ? draft.text.slice(text.length).trimStart() : '';
        Object.assign(draft, { text: rest, key: rest ? draft.key : null });
        field.value = rest;
        rememberPick(localStorage, item.key, Date.now());
        onStart(there);
        launch(item, options, text, there, send);
      } finally {
        busy = false;
        field.readOnly = false;
      }
      if (!left) refresh();
    }

    return { root, field, refresh, leave: () => { left = true; } };
  }

  /** The text of a session that did not start is in the field again, unless there is a new one. Says whether it is. */
  function keep(text, key) {
    const isFree = !draft.text;
    if (isFree) Object.assign(draft, { text, key });
    inlineBox?.refresh();
    layer?.refresh();
    return isFree;
  }

  async function launch(item, options, text, there, send) {
    let id = null;
    window.SidebarMotion?.letGo();    // the user asked for it: its row does not wait for the pointer to leave the list
    const run = async () => { id = await launchNewSession(item.target, options, { focus: there }); };
    try { await (there ? launchInView(run) : run()); } catch (err) { console.error('[start-box] the session was not started:', err); }
    let isOver = false;
    const failed = () => {
      isOver = true;
      if (!send) { note(`The session in ${item.name} did not start. Its row in the list shows why. Your text is in the field ${keepUnsent(text, item.key)}.`); return; }
      const kept = keep(text, item.key);
      if (!there) note(`The session in ${item.name} did not start. Its row in the list shows why${kept ? ', and your text is in the field again' : ' and can start it again with your text'}.`);
    };
    if (!id) { failed(); return; }
    const entry = openSessions.get(id);
    if (entry) entry.onNotStarted = failed; // on Windows it can fail after the answer (open-failure.js)
    if (!there) note(`Started in ${item.name}. It is in the list.`);
    if (send || !entry) return;
    const { typed, why } = await window.PromptTyping.typeWhenReady({ id, entry }, text);
    if (typed || isOver) return;
    note(`The text was not put at the prompt of the session in ${item.name}. ${why} It is in the field for a new session ${keepUnsent(text, item.key)}.`);
  }

  /** For a text no session has: it is never dropped. Says where it is now. */
  function keepUnsent(text, key) {
    if (keep(text, key)) return 'again';
    draft.text += `\n\n${text}`;
    inlineBox?.refresh();
    layer?.refresh();
    return 'below your new one';
  }

  // --- On the empty page ---

  /** The element for first-start.js. */
  function inline() {
    if (!inlineBox) {
      inlineBox = build({ onStart: () => {} });
      // Called when it comes on screen too: nothing is read for it while it is hidden.
      new ResizeObserver(refreshInline).observe(inlineBox.root);
      inlineBox.refresh();
    }
    return inlineBox.root;
  }

  const isInlineShown = () => !!inlineBox?.root.offsetParent;
  function refreshInline() { if (isInlineShown()) inlineBox.refresh(); }

  // --- Over the page ---

  /** For whatever takes its place. False when it was not open. The text stays. */
  function close(back) {
    if (!layer) return false;
    layer.close(back);
    return true;
  }

  function open() {
    ignoreHeldKey();
    if (isInlineShown() && !document.querySelector(KEY_LAYERS)) { inlineBox.field.focus(); return; }
    if (layer) return;
    // new-session-overlay: one of the classes by which the app knows a dialog.
    const overlay = el('div', 'new-session-overlay start-box-overlay');
    const box = build({ onStart: (there) => close({ focus: !there }) });
    box.root.setAttribute('role', 'dialog');
    overlay.append(box.root);
    overlay.addEventListener('keydown', (e) => {
      // Nothing typed here is a shortcut of the page underneath.
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229) return;
      if (!isStartKey(e) && e.key !== 'Escape') return;
      e.preventDefault();
      if (!e.repeat) close();
    });
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) { e.preventDefault(); close(); } });
    document.body.append(overlay);
    const keys = holdDialogKeys(overlay);
    layer = {
      refresh: box.refresh,
      close(back) {
        layer = null;
        box.leave();
        overlay.remove();
        keys.release(back);
        refreshInline();
      },
    };
    box.refresh();
    box.field.focus();
    box.field.setSelectionRange(box.field.value.length, box.field.value.length);
  }

  window.StartBox = { open, close, inline, refresh: refreshInline };
})();
