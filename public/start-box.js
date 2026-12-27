// --- A new session from one field --------------------------------------------
//
// Type what the session is to do, choose the folder beside it, Enter. The field
// stands on the page before a session is chosen (first-start.js), and
// Cmd/Ctrl+Shift+B opens it over everything else (grid-view.js WINDOW_SHORTCUTS).
// The page of a folder has one for that folder alone, with a text of its own (forFolder, folder-page.js).
//
// Alt+Enter starts the session without it and puts the text at its prompt, unsent,
// by the way and the rules of a saved prompt (typeWhenReady in prompt-typing.js).
//
// It starts what the + of that folder starts: the same target and settings, and
// launchNewSession. The text goes along as a first message does (saved-prompts.js).
// What is typed stays until a session has started with it (typed-drafts.js).
//
// The functions down to foldersByLastStart are pure. The rest reads when called:
// switcherProjects, readPicks, rememberPick, launchInView (switcher-actions.js),
// filterQuickSwitchItems, ignoreHeldKey (quick-switcher.js), openSessions,
// launchNewSession (app.js), resolveDefaultSessionOptions (dialogs.js),
// takeViewTurn (view-turn.js), holdDialogKeys, KEY_LAYERS (dialog-keys.js),
// SavedPrompts, CompletePaths, FieldFiles, isMac (terminal-manager.js).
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

  const draft = { text: '', key: null, ...window.TypedDrafts?.take('start') }; // key: the folder it is for, once there is a text or one was chosen
  // A text that somebody else put there (openWith): { text, says, key }, key: the folder chosen before. Until it is changed it is no draft, and goes with the field.
  let given = null;
  const isGiven = () => !!given && draft.text === given.text;
  const keepDraft = () => !isGiven() && window.TypedDrafts?.keep('start', draft.text ? { ...draft } : null);
  let inlineBox = null; // the one of the empty page: made once, so that it keeps its text and its cursor
  let layer = null;     // { close, refresh } while the field lies over the page
  let boxes = 0;
  // Whose text a field holds: this is the one for any folder, forFolder makes the others.
  const common = {
    draft, save: keepDraft, isGiven,
    refresh() { inlineBox?.refresh(); layer?.refresh(); },
    items: () => folders(),
    label: 'New session: what is it to do?',
  };

  const el = (...args) => makeWith(...args); // utils.js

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

  /** onStart(background): the text was taken, and the session is about to start. its: of one folder (forFolder), then there is none to choose. */
  function build({ onStart, its = common }) {
    const { draft, save, isGiven } = its;
    const isFixed = its !== common;
    const id = `start-box-${++boxes}`;
    const mod = isMac ? 'Cmd' : 'Ctrl';
    let items = [];
    let chosen = null;
    let rows = null; // the folders listed now; null: the list is closed
    let selected = 0;
    let filtered = false; // letters were typed: until then the field shows the name of the chosen one
    let busy = false;
    let left = false;     // the user has closed it

    const field = el('textarea', 'start-box-text', {
      rows: 2, placeholder: its.label, 'aria-label': its.label, 'aria-describedby': `${id}-hint`,
    });
    const folder = el('input', 'start-box-folder-name', {
      type: 'text', spellcheck: false, autocomplete: 'off', placeholder: 'Choose a folder', role: 'combobox', 'aria-label': 'Folder',
      'aria-expanded': 'false', 'aria-controls': `${id}-folders`, 'aria-autocomplete': 'list',
    });
    const listEl = el('div', 'start-box-folders', { id: `${id}-folders`, role: 'listbox', 'aria-label': 'Folders', hidden: true });
    const startBtn = el('button', 'new-session-start-btn start-box-start', { type: 'button', textContent: 'Start', title: 'Starts the session and sends the text (Enter)', onclick: (e) => start(e.ctrlKey || e.metaKey) });
    const unsentBtn = el('button', 'new-session-cancel-btn start-box-start', { type: 'button', textContent: 'Start without sending', title: `Starts the session with the text at its prompt, for you to send (${isMac ? 'Option' : 'Alt'}+Enter)`, onclick: (e) => start(e.ctrlKey || e.metaKey, false) });
    const problem = el('div', 'start-box-problem', { role: 'alert' });
    // Enter and Alt+Enter are what the two buttons do, and stand in their titles.
    const hint = el('div', 'start-box-hint', { id: `${id}-hint`, textContent: `${mod}+Enter: starts it in the background · Shift+Enter: new line` });
    const foot = el('div', 'start-box-foot', {}, hint);
    const root = el('div', `start-box${isFixed ? ' is-fixed' : ''}`, { role: 'group', 'aria-label': 'New session' },
      field,
      ...(isFixed ? [] : [el('div', 'start-box-row', {}, el('span', 'start-box-in', { textContent: 'in' }), el('div', 'start-box-folder', {}, folder, listEl), unsentBtn, startBtn)]),
      problem, foot);
    window.SavedPrompts.addButton(field, { place: () => ({ folder: chosen?.target.projectPath || '', name: chosen?.target.projectName || '' }) });
    foot.append(field.nextElementSibling);
    if (isFixed) foot.append(unsentBtn, startBtn);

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
      items = its.items();
      if (field.value !== draft.text) { field.value = draft.text; window.KeptText?.mark(field, isGiven() ? { says: given.says } : {}); }
      const used = root.contains(document.activeElement) && chosen;
      const wanted = draft.key || used?.key;
      choose(wanted ? items.find((item) => item.key === wanted) : items[0]);
    }

    function select(index) {
      selected = index;
      markChosen(listEl.querySelectorAll('.start-box-option'), index);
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
      save();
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
      save();
      problem.textContent = '';
    });

    const itsFolder = () => chosen?.target.projectPath || '';
    window.CompletePaths.attach(field, { folder: itsFolder });
    const files = window.FieldFiles.attach(field, { folder: itsFolder, problem: (text) => { problem.textContent = text; }, note, isGone: () => left });

    // --- The start ---

    /** What the + of the folder would start it with, and with `send` the text. Throws the reason why it cannot start. */
    async function optionsFor(item, text, send) {
      const { projectPath } = item.target;
      if (!await window.api.folderExists(projectPath)) throw new Error(`The folder ${projectPath} does not exist any more.`);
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
        if (!await files.done()) return;
        const text = field.value;
        const item = chosen;
        if (!text.trim()) { problem.textContent = 'Type what the session is to do.'; field.focus(); return; }
        if (!item) { problem.textContent = 'Choose a folder.'; folder.focus(); return; }
        field.readOnly = true;
        // The look at the folder can take a while. Who has gone to a session meanwhile stays there.
        const stillWanted = background ? null : takeViewTurn();
        let options;
        try { options = await optionsFor(item, text, send); } catch (err) {
          tellIn(problem, `Not started. Your text is still here. ${err.message}`);
          return;
        }
        if (left) return;
        const there = !!stillWanted?.();
        // Nobody could type meanwhile, but a text that no session took can have come back below this one (keepUnsent).
        const rest = draft.text.startsWith(text) ? draft.text.slice(text.length).trimStart() : '';
        if (!isFixed) given = null;
        Object.assign(draft, { text: rest, key: rest ? draft.key : null });
        save();
        field.value = rest;
        window.KeptText?.mark(field);
        rememberPick(localStorage, item.key, Date.now());
        onStart(there);
        launch(item, options, text, there, send, its);
      } finally {
        busy = false;
        field.readOnly = false;
      }
      if (!left) refresh();
    }

    return { root, field, refresh, tell: (text) => { problem.textContent = text; }, leave: () => { left = true; } };
  }

  /** The text of a session that did not start is in the field again, unless there is a new one. Says whether it is. */
  function keep(text, key, its) {
    const isFree = !its.draft.text;
    if (isFree) { Object.assign(its.draft, { text, key }); its.save(); }
    its.refresh();
    return isFree;
  }

  async function launch(item, options, text, there, send, its) {
    let id = null;
    window.SidebarMotion?.letGo();    // the user asked for it: its row does not wait for the pointer to leave the list
    const run = async () => { id = await launchNewSession(item.target, options, { focus: there }); };
    try { await (there ? launchInView(run) : run()); } catch (err) { console.error('[start-box] the session was not started:', err); }
    let isOver = false;
    const failed = () => {
      isOver = true;
      if (!send) { note(`The session in ${item.name} did not start. Its row in the list shows why. Your text is in the field ${keepUnsent(text, item.key, its)}.`); return; }
      const kept = keep(text, item.key, its);
      if (!there) note(`The session in ${item.name} did not start. Its row in the list shows why${kept ? ', and your text is in the field again' : ' and can start it again with your text'}.`);
    };
    if (!id) { failed(); return; }
    const entry = openSessions.get(id);
    if (entry) entry.onNotStarted = failed; // on Windows it can fail after the answer (open-failure.js)
    if (!there) note(`Started in ${item.name}. It is in the list.`);
    if (send || !entry) return;
    const { typed, why } = await window.PromptTyping.typeWhenReady({ id, entry }, text);
    if (typed || isOver) return;
    note(`The text was not put at the prompt of the session in ${item.name}. ${why} It is in the field for a new session ${keepUnsent(text, item.key, its)}.`);
  }

  /** For a text no session has: it is never dropped. Says where it is now. */
  function keepUnsent(text, key, its) {
    if (keep(text, key, its)) return 'again';
    its.draft.text += `\n\n${text}`;
    its.save();
    its.refresh();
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

  // --- On the page of a folder ---

  /**
   * One that starts in this folder and asks for none, for folder-page.js: { root, field, refresh, leave }. What is typed in
   * it is kept for the folder alone. name: as the page calls it.
   */
  function forFolder(projectPath, name) {
    const place = `start:${promptProjectKey(projectPath)}`;
    const draft = { text: '', key: null, ...window.TypedDrafts?.take(place) };
    const itself = { key: `folder:${projectPath}`, name, target: { projectPath, sessions: [] } };
    let box = null;
    const its = {
      draft, isGiven: () => false, save: () => window.TypedDrafts?.keep(place, draft.text ? { ...draft } : null),
      refresh: () => box?.refresh(), label: `What do you want done in ${name}?`,
      // A project that starts there has settings of its own, as with its + (switcherProjects).
      items: () => [folders().find(({ target }) => samePathKey(target.projectPath) === samePathKey(projectPath)) || itself],
    };
    box = build({ onStart: () => {}, its });
    box.refresh();
    return box;
  }

  // --- Over the page ---

  /** For whatever takes its place. False when it was not open. The text stays. */
  function close(back) {
    if (!layer) return false;
    layer.close(back);
    return true;
  }

  function open({ isOver = false } = {}) {
    ignoreHeldKey();
    if (!isOver && isInlineShown() && !document.querySelector(KEY_LAYERS)) { inlineBox.field.focus(); return; }
    if (layer) return;
    // new-session-overlay: one of the classes by which the app knows a dialog.
    const overlay = el('div', 'new-session-overlay start-box-overlay');
    if (!draft.text) Object.assign(draft, window.TypedDrafts?.take('start')); // of a window that was closed meanwhile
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
      tell: box.tell,
      close(back) {
        layer = null;
        box.leave();
        if (given && (isGiven() || !draft.text.trim())) Object.assign(draft, { text: '', key: given.key }); // emptied: its folder goes too
        given = null;
        overlay.remove();
        keys.release(back);
        refreshInline();
      },
    };
    box.refresh();
    box.field.focus();
    box.field.setSelectionRange(box.field.value.length, box.field.value.length);
    box.field.scrollTop = box.field.scrollHeight;    // a long text that was put there: one writes below it
  }

  const NOT_HERE = 'The other message was not put here. Start or empty this one, then choose the entry in the menu again.';

  /**
   * The field over the page with a text and the folder of a session in it, for the user to read, change
   * and send. says: where it is from. A text that was typed there and not sent stays, and the field says why.
   */
  function openWith({ text, projectPath, says }) {
    // Opened by hand while the text was read, which can take seconds.
    if (layer) { layer.tell(NOT_HERE); return; }
    if (!draft.text) Object.assign(draft, window.TypedDrafts?.take('start'));
    if (draft.text.trim()) {
      open({ isOver: true });
      layer.tell(NOT_HERE);
      return;
    }
    // As with any start: one from a worktree goes to its project.
    const wanted = promptProjectKey(projectPath);
    const item = folders().find(({ target }) => !IS_WORKTREE.test(target.projectPath) && promptProjectKey(target.projectPath) === wanted);
    given = { text, says, key: draft.key };
    Object.assign(draft, { text, key: item ? item.key : `folder:${projectPath}` }); // one that is not listed: none is chosen, and not another
    open({ isOver: true });
  }

  window.StartBox = { open, openWith, close, inline, forFolder, refresh: refreshInline };
})();
