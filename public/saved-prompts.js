// --- Saved prompts ------------------------------------------------------------
//
// Texts used again and again. Cmd/Ctrl+Shift+E lists them over the page: Enter
// puts one at the prompt of the session on screen, Ctrl+Enter sends it too.
// Under them stand the commands, skills and agents of that session (command-list.js).
// One of these is typed at an empty prompt only, and never sent.
// The same list is offered for the first message of a new session and in the
// dialog of a scheduled task. "Edit list" opens the place to keep them.
//
// Here is only what the user sees. The rules of the text are in prompt-text.js,
// the typing is in prompt-typing.js, the list is kept by main (saved-prompts.js).
// Names and texts can come from a file: all text goes in through textContent.
//
// Reads when called: openSessions, sessionMap, cachedAllProjects,
// cachedProjectTreeAll, launchNewSession (app.js), ignoreHeldKey
// (quick-switcher.js), holdDialogKeys (dialog-keys.js), confirmDialog,
// resolveDefaultSessionOptions, showNewSessionDialog (dialogs.js),
// SessionChains (session-chains.js), shortProjectPath (utils.js), pathBasename (projects-view.js),
// CompletePaths (complete-paths.js), FieldFiles (field-files.js).

(function () {
  'use strict';

  const T = window.PromptText;
  const MAX_ROWS = 100;
  const NOTE_MS = 7000;

  let shown = null; // { close, refresh, target } of the list or the editor on screen; target: the session a list types into

  const mac = () => window.api.platform === 'darwin';
  const call = async (...args) => {
    const reply = await window.api.savedPrompts(...args);
    if (reply && reply.error) throw new Error(reply.error);
    return reply;
  };

  const el = (...args) => makeWith(...args); // utils.js
  const button = (className, label, onclick, props = {}) => el('button', className, { type: 'button', textContent: label, onclick, ...props });

  let noteTimer = 0;
  function say(text) {
    document.querySelector('.quick-switch-note')?.remove(); // also one of the quick switcher: they have one place
    document.body.appendChild(el('div', 'quick-switch-note sp-note', { role: 'status', textContent: text }));
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => document.querySelector('.sp-note')?.remove(), NOTE_MS);
  }

  // --- The layer both use ---

  /** An overlay that keeps the keyboard. onKey(e) sees each key first; true: it is done with it. */
  function openLayer({ className, label, onKey, onBackdrop }) {
    document.querySelector('.sp-note')?.remove(); // about the time before, and in the way
    // new-session-overlay: one of the classes by which the app knows a dialog.
    const overlay = el('div', 'new-session-overlay ' + className);
    const box = el('div', className + '-box', { 'aria-label': label });
    overlay.append(box);
    overlay.addEventListener('keydown', (e) => {
      // Nothing typed here is a shortcut of the page or the dialog underneath.
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229) return;
      if (onKey(e)) e.preventDefault();
    });
    let pressed = false;
    overlay.addEventListener('mousedown', (e) => { pressed = e.target === overlay; if (pressed) e.preventDefault(); });
    overlay.addEventListener('click', (e) => { if (pressed && e.target === overlay) onBackdrop(); });

    document.body.appendChild(overlay);
    const keys = holdDialogKeys(overlay);
    return {
      box,
      close() {
        overlay.remove();
        shown = null;
        // A dialog that is still open under this one takes the keyboard from the terminal again.
        keys.release();
      },
    };
  }

  const isListKey = (e) => AppKeys.actionOf(e) === 'prompts';

  // --- Where a text is used ---

  /** The project's name, else the name of its folder. */
  function placeOf(session) {
    const folder = session.projectPath || '';
    const projects = (typeof cachedProjectTreeAll !== 'undefined' && cachedProjectTreeAll?.projects) || [];
    const has = (list) => (list || []).some((s) => s && s.sessionId === session.sessionId);
    const project = projects.find((p) => (session.projectId ? p.id === session.projectId
      : has(p.sessions) || (p.tracks || []).some((t) => has(t.sessions))));
    return { folder, name: project?.name || '' };
  }
  const folderName = (folder) => pathBasename(T.promptProjectOf(folder)) || folder;

  /** The text with everything filled in that has a value: { text, left }. */
  async function fill(prompt, place, answers) {
    const { names } = T.placeholdersIn(prompt.text);
    const wanted = names.filter((name) => name === 'branch' || name === 'clipboard');
    const read = wanted.length ? await call('values', place.folder, wanted) : {};
    // The clipboard is cleaned here too: it goes into fields as well as terminals.
    if (read.clipboard) read.clipboard = T.storedPromptText(read.clipboard);
    return T.fillPlaceholders(prompt.text, {
      project: place.name || folderName(place.folder), folder: place.folder, date: T.dateValue(new Date()), ...read,
    }, answers);
  }

  // --- The list ---

  /**
   * place: { folder, name } it is used in. hint: what the keys do.
   * use({ text, left, names, second, wanted, isTyped }): puts the text where it belongs,
   * and is called with the list still open; the list closes after it, then
   * calls what it returned. second: it was Ctrl+Enter. isTyped: the user filled in values. wanted(): false once
   * the user has closed the list.
   * check(): why it could not be used now, or ''. Asked when the list opens and
   * again before any question is asked.
   * commands(): the commands, skills and agents to list too. useCommand(command, { wanted }): puts one of them.
   */
  function openList(options) {
    const { title, place, hint, target = null, second = false, check = async () => '', use, commands = null, useCommand } = options;
    if (shown) shown.close();
    let prompts = null;
    let known = [];   // the commands
    let missing = ''; // why they are not there
    let rows = [];    // prompts, then commands, which have a `text` but no `name`
    let selected = 0;
    let working = false;
    let open = true;
    let form = null; // { back } while the values are asked

    const layer = openLayer({ className: 'sp-list', label: 'Saved prompts', onKey, onBackdrop: () => close() });
    const input = el('input', 'quick-switch-input', {
      type: 'text', spellcheck: false, placeholder: commands ? 'Saved prompt, / command or skill, @ agent' : 'Saved prompt: name or text',
      role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'sp-rows', 'aria-label': commands ? 'Filter the saved prompts, commands, skills and agents' : 'Filter the saved prompts',
    });
    const listEl = el('div', 'sp-rows', { id: 'sp-rows', role: 'listbox', 'aria-label': 'Saved prompts' });
    const preview = el('pre', 'sp-preview', { tabIndex: 0, role: 'region', 'aria-label': 'Text of the chosen prompt' });
    const status = el('div', 'sp-status', { role: 'status' });
    const hintEl = el('span', 'sp-hint', { textContent: hint });
    const edit = button('sp-btn', 'Edit list…', () => { close(); openEditor(place, () => openList(options)); });
    const main = el('div', 'sp-main', {}, listEl, preview);
    const footer = el('div', 'sp-footer', {}, hintEl, edit);
    layer.box.append(el('div', 'sp-title', { textContent: title }), input, main, status, footer);

    function close() {
      if (!open) return;
      open = false;
      layer.close();
    }

    /** scroll: false for the pointer, under which the list must not move. */
    function select(index, scroll = true) {
      selected = index;
      markChosen(listEl.querySelectorAll('.sp-row'), index, scroll);
      if (rows[index]) input.setAttribute('aria-activedescendant', 'sp-row-' + index);
      else input.removeAttribute('aria-activedescendant');
      const row = rows[index];
      preview.textContent = !row ? '' : !row.kind ? row.text : [`${row.text} ${row.takes}`.trim(), '', row.what || 'It has no description.', '', whoseCommand(row)].join('\n');
      hintEl.textContent = row?.kind ? 'Enter puts it at the empty prompt, and does not send it · Esc closes' : hint;
      preview.scrollTop = 0;
    }

    /** keep: the id of the prompt that stays chosen when the list changes under the user. */
    function render(keep) {
      if (!prompts) return;
      const offered = T.promptsFor(prompts, place.folder);
      const found = [
        ...(commands && window.CommandList.asksFor(input.value) ? [] : T.filterPrompts(offered, input.value)),
        ...(commands ? window.CommandList.inGroups(window.CommandList.findCommands(known, input.value)) : []),
      ];
      rows = found.slice(0, MAX_ROWS);
      const headingOf = (one) => (one.kind ? window.CommandList.HEADINGS[one.kind] : 'Saved prompts');
      listEl.replaceChildren(...rows.flatMap((prompt, i) => {
        const row = el('div', prompt.kind ? 'sp-row is-command' : 'sp-row', { id: 'sp-row-' + i, role: 'option' },
          el('div', 'sp-name', { textContent: prompt.kind ? prompt.text : prompt.name }),
          el('div', 'sp-for', { textContent: prompt.kind ? prompt.what : prompt.projectPath ? 'This folder' : 'All folders' }));
        row.addEventListener('mousedown', (e) => e.preventDefault()); // the field keeps the keyboard
        // As in every list of this kind a click takes it. What it says is beside the list while the pointer is on it.
        row.addEventListener('mousemove', (e) => { if (i !== selected && (e.movementX || e.movementY)) select(i, false); });
        row.addEventListener('click', () => { select(i); choose(false); });
        if (!commands || (i > 0 && headingOf(rows[i - 1]) === headingOf(prompt))) return [row];
        return [el('div', 'sp-heading', { role: 'presentation', textContent: headingOf(prompt) }), row];
      }));
      if (!found.length) listEl.append(el('div', 'sp-empty', { textContent: known.length ? 'Nothing matches' : offered.length ? 'No prompt matches' : 'No saved prompts yet. Edit list… is where you add one.' }));
      if (missing) listEl.append(el('div', 'sp-empty', { textContent: missing }));
      if (found.length > rows.length) listEl.append(el('div', 'sp-empty', { textContent: `${found.length - rows.length} more: type to narrow the list` }));
      select(Math.max(0, rows.findIndex((prompt) => idOf(prompt) === keep)));
    }

    function onKey(e) {
      if (isListKey(e)) { if (!e.repeat) { ignoreHeldKey(); close(); } return true; }
      if (e.key === 'Escape') { ignoreHeldKey(); if (form) form.back(); else close(); return true; }
      if (form) return false;
      if (e.key === 'Enter') {
        if (document.activeElement === edit) return false;
        const withCtrl = e.ctrlKey || (mac() && e.metaKey);
        if (!e.repeat && !(withCtrl && !second)) { ignoreHeldKey(); choose(withCtrl); }
        return true;
      }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && document.activeElement === input && rows.length) {
        if (selected < 0) select(0);
        else select((selected + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
        return true;
      }
      return false;
    }

    /** One field for each question, in place of the list. → Map, or null for Back. */
    function askValues(prompt, questions, doIt) {
      return new Promise((resolve) => {
        // By the question, so that they are there after the prompt was edited (typed-drafts.js).
        const kept = window.TypedDrafts?.take(valuesOf(prompt)) || {};
        const fields = questions.map((question) => el('input', 'settings-input', { type: 'text', spellcheck: false, value: kept[question] || '' }));
        const valuesNow = () => Object.fromEntries(questions.map((question, i) => [question, fields[i].value]));
        const problem = el('div', 'sp-error', { role: 'alert' });
        const done = (value) => { form = null; body.remove(); for (const part of [input, main, footer]) part.hidden = false; resolve(value); };
        const submit = () => {
          const empty = fields.find((field) => !field.value.trim());
          if (empty) { problem.textContent = 'Fill in every field.'; empty.focus(); return; }
          done(new Map(questions.map((question, i) => [question, fields[i].value])));
        };
        const body = el('form', 'sp-form', {
          onsubmit: (e) => { e.preventDefault(); submit(); }, oninput: () => window.TypedDrafts?.keep(valuesOf(prompt), valuesNow()),
        },
          el('div', 'sp-form-name', { textContent: prompt.name }),
          ...questions.map((question, i) => el('label', 'sp-field', {}, el('span', 'settings-label', { textContent: question }), fields[i])),
          problem,
          el('div', 'sp-form-actions', {},
            button('new-session-cancel-btn', 'Back', () => done(null)),
            el('button', 'new-session-start-btn', { type: 'submit', textContent: doIt })));
        // Enter goes on to the next empty field first. A held one does nothing.
        fields.forEach((field) => field.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' || e.isComposing) return;
          e.preventDefault();
          if (e.repeat) return;
          const next = fields.slice(fields.indexOf(field) + 1).find((f) => !f.value.trim());
          if (next && field.value.trim()) next.focus();
          else { ignoreHeldKey(); submit(); }
        }));
        for (const part of [input, main, footer]) part.hidden = true;
        layer.box.insertBefore(body, status);
        form = { back: () => done(null) };
        const filled = fields.find((field) => field.value);
        if (filled) window.KeptText?.mark(filled);
        fields[0].focus();
      });
    }

    async function choose(withSecond) {
      const prompt = rows[selected];
      if (!prompt || working) return;
      working = true;
      let after = null;
      try {
        after = prompt.kind ? await useCommand(prompt, { wanted: () => open }) : await choosePrompt(prompt, withSecond);
      } catch (err) {
        after = () => say(`Nothing was done: ${err.message}`);
      } finally {
        working = false;
      }
      if (!open) return;
      if (after === STAY) { input.focus(); return; }
      close();
      if (after) after();
    }

    const STAY = {};
    const valuesOf = (prompt) => `prompt-values:${prompt.id}`;
    /** What to do once the list is closed, or null; STAY: the user went back to the list. */
    async function choosePrompt(prompt, withSecond) {
      const { names, questions } = T.placeholdersIn(prompt.text);
      // Not after the user has filled in three fields.
      const problem = questions.length ? await check() : '';
      if (!open) return null;
      if (problem) return () => say(`Nothing was typed. ${problem}`);
      const answers = questions.length ? await askValues(prompt, questions, 'Use it') : new Map();
      if (!open) return null;
      if (!answers) return STAY;
      const { text, left } = await fill(prompt, place, answers);
      if (!open) return null;
      window.TypedDrafts?.drop(valuesOf(prompt)); // in the text now
      return use({ text, left, names, second: withSecond, wanted: () => open, isTyped: answers.size > 0 });
    }

    /** They come a moment after the prompts, and move no chosen one. */
    async function loadCommands() {
      if (!commands) return;
      const reply = await commands().catch((err) => ({ error: err.message }));
      if (!open) return;
      known = reply?.commands || [];
      missing = reply?.error ? `The commands could not be read: ${reply.error}` : '';
      if (!form) render(rows[selected] && idOf(rows[selected]));
    }

    async function load() {
      const chosen = () => rows[selected] && idOf(rows[selected]);
      try {
        prompts = await call('list');
      } catch (err) {
        if (open) tellIn(status, `The list could not be read. ${err.message}`);
        return;
      }
      if (!open || form) return;
      const had = chosen();
      render(had);
      // The chosen one was deleted elsewhere: Enter must not take another in its place.
      if (had && chosen() !== had) select(-1);
    }

    shown = { close, refresh: load, target };
    input.addEventListener('input', () => render());
    input.focus();
    load();
    loadCommands();
    check().then((problem) => { if (open && problem) status.textContent = `Nothing can be typed now. ${problem}`; }, () => {});
  }

  const idOf = (row) => row.id ?? row.text;
  /** "Skill of this project" */
  const whoseCommand = ({ kind, from }) => (from === 'You' ? `Your own ${kind}`
    : `${kind[0].toUpperCase()}${kind.slice(1)} of ${from === 'Claude Code' ? from : `${from.startsWith('Plugin ') ? 'the ' : ''}${from[0].toLowerCase()}${from.slice(1)}`}`);

  // --- Into the session on screen ---

  const STAYS = (left) => `${left.join(', ')} ${left.length === 1 ? 'has' : 'have'} no value here and ${left.length === 1 ? 'stays' : 'stay'} in the text.`;

  /** The key, and the button in the status bar. Without a session on screen the list is there to be edited. */
  function openForSession() {
    const typing = window.PromptTyping;
    const target = typing.targetOnScreen();
    if (!target || target.entry.session.type === 'terminal') { openEditor(null); return; }
    const session = sessionMap.get(target.id) || target.entry.session;
    const title = SessionChains.nameOf(session) || 'New session';
    openList({
      title: `For the prompt of “${title}”`,
      place: placeOf(session),
      target,
      hint: `Enter puts it at the prompt · ${mac() ? 'Cmd' : 'Ctrl'}+Enter sends it too · Esc closes`,
      second: true,
      check: () => typing.check(target),
      commands: () => window.api.getSessionCommands(target.id),
      async useCommand(command, { wanted }) {
        const { typed, why } = await typing.typeSlashCommand(target, command.text, { wanted, onScreen: true });
        return typed || !why ? null : () => say(`Nothing was typed. ${why}`);
      },
      async use({ text, left, second, wanted }) {
        const typed = await typing.typeText(target, text, { wanted, keep: second && !left.length });
        if (!typed.typed) return () => { if (typed.why) say(`Nothing was typed. ${typed.why}`); };
        if (left.length) return () => say(`${second ? 'Typed but not sent' : 'Typed'}: ${STAYS(left)}`);
        if (!second) return null;
        if (!wanted()) { typed.turn.give(true); return null; } // the list was closed: nobody presses Enter
        return async () => {
          if (!await typing.send(target, text, typed)) {
            say('Typed but not sent: the input box does not show just this text. Look at it, then press Enter.');
          }
        };
      },
    });
  }

  /** The user went to a session, by its notification: a list for another one is in the way there. */
  function leaveSession() {
    if (shown?.target) shown.close();
  }

  // --- As the first message of a new session ---

  function firstMessageProblem(text) {
    return text.length > T.LIMITS.firstMessage
      ? `The first message can have ${T.LIMITS.firstMessage} characters. This one has ${text.length}.` : '';
  }

  /** Puts the text into the options as the first message. Answers what is wrong with it, or ''. */
  function putFirstMessage(options, text) {
    const message = T.storedPromptText(text);
    if (!message.trim()) return '';
    const problem = firstMessageProblem(message);
    if (!problem) options.initialPrompt = message;
    return problem;
  }

  /** Whether somebody has to look first: it asks for a value, or takes the clipboard, whatever is in it then. */
  function needsUser(text) {
    const { names, questions } = T.placeholdersIn(text);
    return questions.length > 0 || names.includes('clipboard');
  }

  /** A saved prompt as the first message of a session that starts by itself (start-sets.js): { text }, or { why } it cannot be. */
  async function firstMessageOf(id, project) {
    const prompt = (await call('list')).find((one) => one.id === id);
    if (!prompt) return { why: 'Its saved prompt was deleted.' };
    if (needsUser(prompt.text)) return { why: `“${prompt.name}” has to be filled in by hand.` };
    const { text, left } = await fill(prompt, { folder: project.projectPath, name: placeOf(project).name });
    return left.length ? { why: `${left.join(', ')} in “${prompt.name}” has no value here.` } : { text };
  }

  /** From the menus of the + buttons. project: what launchNewSession takes. */
  function startSession(project) {
    openList({
      title: `New session in ${shortProjectPath(project.projectPath)}`,
      place: { folder: project.projectPath, name: placeOf(project).name },
      hint: `Enter starts Claude with it · ${mac() ? 'Cmd' : 'Ctrl'}+Enter shows the options first · Esc closes`,
      second: true,
      async use({ text, left, second, wanted, isTyped }) {
        // Something to look at first: nobody sees the message before it is sent.
        if (second || left.length || firstMessageProblem(text)) return () => showNewSessionDialog(project, { firstMessage: text, isTyped });
        const options = await resolveDefaultSessionOptions(project);
        if (!wanted()) return null;
        options.initialPrompt = text;
        return () => launchNewSession(project, options);
      },
    });
  }

  /** A text goes in at the cursor, so that Ctrl+Z takes it out again. */
  function insertIntoField(field, text) {
    field.focus();
    if (document.execCommand('insertText', false, text)) return;
    field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /**
   * A "Saved prompts…" button under a text field. place(): where the text will
   * be used. repeats: the text is used many times, so a value filled in now is
   * the same every time, and that is said.
   */
  function addButton(field, { place, repeats = false }) {
    const note = el('div', 'sp-field-note', { role: 'status' });
    const open = button('sp-btn', 'Saved prompts…', () => {
      openList({
        title: 'Saved prompt for this field',
        place: place(),
        hint: 'Enter puts it into the field · Esc closes',
        use: async ({ text, left, names }) => () => {
          insertIntoField(field, text);
          const now = names.filter((name) => ['date', 'branch', 'clipboard'].includes(name) && !left.includes(`{${name}}`));
          note.textContent = [
            left.length ? STAYS(left) : '',
            repeats && now.length ? `${now.map((name) => `{${name}}`).join(', ')} was filled in now and is the same at every run.` : '',
          ].filter(Boolean).join(' ');
        },
      });
    });
    field.after(el('div', 'sp-field-row', {}, open, note));
  }

  /** @files, /commands, and files that are dropped or pasted, in a field whose text goes to Claude. */
  function takesPaths(field, folder, { why, problem } = {}) {
    window.CompletePaths.attach(field, { folder, why });
    return window.FieldFiles.attach(field, { folder, problem });
  }

  /**
   * The field "First message" of the New Session dialog. addTo(options) puts
   * it into them, and answers what is wrong with it, or ''. text(): what stands there.
   */
  function addFirstMessage(dialog, project, text = '') {
    const field = el('textarea', 'settings-input sp-first-message', { rows: 3, 'aria-label': 'First message' });
    field.value = text;
    dialog.querySelector('.session-config-fields').before(el('div', 'settings-field settings-field-wide', {},
      el('div', 'settings-field-info', {},
        el('span', 'settings-label', { textContent: 'First message' }),
        el('div', 'settings-description', { textContent: 'Sent when the session starts. Leave it empty to start at the prompt.' })),
      el('div', 'settings-field-control', {}, field)));
    addButton(field, { place: () => ({ folder: project.projectPath, name: placeOf(project).name }) });
    const files = takesPaths(field, () => project.projectPath);
    return {
      text: () => field.value,
      setText: (value) => { field.value = value; },
      addTo: (options) => (files.isBusy() ? 'A file is still being put into the first message. Try again.' : putFirstMessage(options, field.value)),
    };
  }

  // --- The list to edit ---

  const forLabel = (projectPath) => (projectPath ? shortProjectPath(projectPath) : 'All folders');

  /** The project folders a prompt can be for, each once. */
  function projectFolders(prompts, place) {
    const folders = new Map();
    const add = (folder) => { const own = T.promptProjectOf(folder); if (own && !folders.has(T.promptProjectKey(own))) folders.set(T.promptProjectKey(own), own); };
    for (const prompt of prompts) add(prompt.projectPath);
    add(place?.folder);
    for (const project of (typeof cachedAllProjects !== 'undefined' && cachedAllProjects) || []) add(project.projectPath);
    return [...folders.values()].sort((a, b) => forLabel(a).localeCompare(forLabel(b)));
  }

  /** back(): what comes when the user closes it, for one that was opened from a list. */
  function openEditor(place, back = null) {
    if (shown) shown.close();
    let prompts = [];
    let editing = null; // { isChanged, leave, save } while one prompt is open
    let open = true;

    const layer = openLayer({
      className: 'sp-editor', label: 'Saved prompts', onKey,
      onBackdrop: () => { if (!editing) leave(); },
    });
    const problem = el('div', 'sp-error', { role: 'alert' });
    const notice = el('div', 'sp-notice', { role: 'status' });
    const body = el('div', 'sp-body');
    layer.box.append(el('h3', '', { textContent: 'Saved prompts' }), body);

    function close() {
      if (!open) return;
      open = false;
      layer.close();
    }

    /** The user is done with it. Closed for something else that opens, it leads nowhere. */
    function leave() { close(); back?.(); }

    function onKey(e) {
      if (isListKey(e)) return true;
      if (e.key === 'Escape') { ignoreHeldKey(); if (editing) editing.leave(); else leave(); return true; }
      if (editing && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { if (!e.repeat) editing.save(); return true; }
      return false;
    }

    /** Runs one action of main, shows what went wrong, and draws the list again. */
    async function act(action, focus) {
      problem.textContent = '';
      try {
        const reply = await action();
        await refresh();
        if (open && !editing && focus) focus(reply);
        return reply;
      } catch (err) {
        if (open) problem.textContent = err.message;
        return null;
      }
    }

    async function refresh() {
      let list;
      try { list = await call('list'); } catch (err) { if (open) problem.textContent = err.message; return; }
      prompts = list;
      if (open && !editing) renderList();
    }

    const buttonOf = (id, action) => body.querySelector(`.sp-item[data-id="${CSS.escape(id)}"] [data-action="${action}"]`);
    function focusOn(id, action) {
      (buttonOf(id, action) || body.querySelector('.sp-new'))?.focus();
    }

    function renderList() {
      const at = document.activeElement;
      const had = body.contains(at) ? { id: at.closest('.sp-item')?.dataset.id, action: at.dataset.action } : null;
      const scroll = body.querySelector('.sp-items')?.scrollTop || 0;
      const groups = new Map();
      for (const prompt of prompts) {
        const key = T.promptProjectKey(prompt.projectPath);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(prompt);
      }
      // All projects first, the project of the session on screen next.
      const mine = T.promptProjectKey(place?.folder);
      const rank = (key) => (key === '' ? 0 : key === mine ? 1 : 2);
      const items = [...groups].sort(([a], [b]) => rank(a) - rank(b)).flatMap(([, list]) => [
        el('h4', 'sp-group', { textContent: forLabel(list[0].projectPath), title: list[0].projectPath || '' }),
        ...list.map((prompt, i) => itemOf(prompt, i > 0, i < list.length - 1)),
      ]);
      if (!items.length) items.push(el('div', 'sp-empty', { textContent: 'No saved prompts yet.' }));
      body.replaceChildren(
        el('div', 'sp-toolbar', {},
          button('sp-btn sp-new', 'New prompt', () => openForm(null), { 'data-action': 'new' }),
          button('sp-btn', 'Import…', () => act(importFile), { 'data-action': 'import' }),
          button('sp-btn', 'Export…', () => act(exportFile), { 'data-action': 'export', hidden: !prompts.length })),
        problem, notice,
        el('div', 'sp-items', {}, ...items),
        el('div', 'new-session-actions', {}, button('new-session-cancel-btn', 'Close', leave, { 'data-action': 'close' })));
      body.querySelector('.sp-items').scrollTop = scroll;
      if (!had) return;
      if (had.id) focusOn(had.id, had.action);
      else (body.querySelector(`:scope [data-action="${had.action}"]`) || body.querySelector('.sp-new')).focus();
    }

    function itemOf(prompt, canUp, canDown) {
      const { id, name } = prompt;
      const tool = (action, label, title, onclick, off = false) => button('sp-btn sp-tool', label, onclick,
        { 'data-action': action, title, 'aria-label': `${title}: ${name}`, 'aria-disabled': String(off) });
      const move = (by, action) => () => act(() => call('move', id, by), () => focusOn(id, action));
      return el('div', 'sp-item', { 'data-id': id },
        el('div', 'sp-item-text', {},
          el('div', 'sp-name', { textContent: name }),
          el('div', 'sp-for', { textContent: prompt.text.trim().split('\n')[0].slice(0, 200) })),
        tool('edit', 'Edit', 'Edit', () => openForm(prompt)),
        tool('copy', 'Copy', 'Make a copy', () => act(() => call('duplicate', id), (made) => focusOn(made.id, 'edit'))),
        tool('up', '↑', 'Move up', move(-1, 'up'), !canUp),
        tool('down', '↓', 'Move down', move(1, 'down'), !canDown),
        tool('delete', 'Delete', 'Delete', () => act(() => call('remove', id), (gone) => {
          if (gone.gone) return;
          // For when this box is closed.
          const kept = window.UndoList?.add({ text: `Deleted the saved prompt “${gone.name}”`, run: () => call('restore', id)
            .catch((err) => sayFailure(`“${gone.name}” was not brought back`, err, '')) });
          notice.replaceChildren(`“${gone.name}” was deleted. `, button('sp-btn sp-undo', 'Undo', () => act(() => call('restore', id), () => {
            window.UndoList?.drop(kept);
            notice.replaceChildren();
            focusOn(id, 'delete');
          })));
          notice.querySelector('.sp-undo').focus();
        })));
    }

    const markPicker = () => { try { window.TermDiag && window.TermDiag.focusMark('browse-folder'); } catch {} };
    async function importFile() {
      markPicker();
      const reply = await call('import');
      if (reply.canceled) return;
      notice.textContent = [
        `${reply.added} added.`,
        reply.skipped ? `${reply.skipped} already in the list.` : '',
        reply.unread.length ? `Without a text that can be used: ${reply.unread.slice(0, 5).join(', ')}${reply.unread.length > 5 ? '…' : ''}.` : '',
      ].filter(Boolean).join(' ');
    }
    async function exportFile() {
      markPicker();
      const reply = await call('export');
      if (!reply.canceled) notice.textContent = `${reply.count} written to ${reply.file}.`;
    }

    function openForm(prompt) {
      problem.textContent = '';
      notice.replaceChildren();
      const name = el('input', 'settings-input', { type: 'text', value: prompt?.name || '', maxLength: T.LIMITS.name });
      const own = prompt?.projectPath || '';
      const scope = el('select', 'settings-select', {}, el('option', '', { value: '', textContent: 'All folders' }),
        ...projectFolders(prompts, place).map((folder) => el('option', '', {
          value: folder, textContent: forLabel(folder), title: folder, selected: !!own && T.promptProjectKey(folder) === T.promptProjectKey(own),
        })));
      const text = el('textarea', 'settings-input sp-text', { rows: 10, value: prompt?.text || '' });
      const files = takesPaths(text, () => scope.value, {
        why: () => 'Choose a folder under “For” to have its files listed.', problem: (words) => { problem.textContent = words; },
      });
      const start = [name.value, scope.value, text.value];
      const saveBtn = button('new-session-start-btn', 'Save', () => editing.save());
      KeyTitles.put(saveBtn, 'Save the prompt', 'dialog-save');
      let saving = false;

      const back = (id) => {
        draft.drop();
        editing = null;
        renderList();
        if (id) focusOn(id, 'edit');
        else body.querySelector('.sp-new').focus();
      };
      editing = {
        isChanged: () => [name.value, scope.value, text.value].some((value, i) => value !== start[i]),
        async leave() {
          if (editing.isChanged() && !await confirmDialog('What you changed is lost.', { title: 'Close without saving the prompt?', confirm: 'Discard', danger: true })) return;
          problem.textContent = '';
          if (open) back(prompt?.id);
        },
        async save() {
          if (saving) return;
          saving = true;
          problem.textContent = '';
          try {
            if (files.isBusy() && !await files.done()) return;
            const { id } = await call('save', { id: prompt?.id, was: prompt?.modified, name: name.value, text: text.value, projectPath: scope.value || null });
            draft.drop();
            prompts = await call('list');
            if (open) back(id);
          } catch (err) {
            if (open) problem.textContent = err.message;
          } finally { saving = false; }
        },
      };
      const field = (label, control, help) => el('label', 'sp-field', {}, el('span', 'settings-label', { textContent: label }), control,
        help ? el('span', 'settings-description', { textContent: help }) : null);
      body.replaceChildren(
        field('Name', name),
        field('For', scope),
        field('Text', text, 'Filled in when you use it: {project} {folder} {branch} {date} {clipboard}. {?Which file?} asks you for a value first.'),
        problem,
        el('div', 'new-session-actions', {}, button('new-session-cancel-btn', 'Cancel', () => editing.leave()), saveBtn));
      const draft = keepFields([name, text, scope], `prompt:${prompt?.id || 'new'}`, { // dialogs.js
        field: text, verb: 'save', isThere: !!prompt,
        texts: () => ({ name: name.value, text: text.value, scope: scope.value }),
        put(kept) {
          name.value = kept.name || '';
          text.value = kept.text || '';
          if ([...scope.options].some((one) => one.value === kept.scope)) scope.value = kept.scope;
        },
      });
      name.focus();
    }

    shown = { close, refresh };
    renderList();
    body.querySelector('.sp-new').focus();
    refresh();
  }

  window.api.onSavedPromptsChanged?.(() => shown?.refresh());
  const openButton = document.getElementById('saved-prompts-btn');
  openButton?.addEventListener('click', openForSession);

  window.SavedPrompts = { openForSession, leaveSession, openEditor, startSession, addButton, addFirstMessage, putFirstMessage, firstMessageOf, needsUser, insertIntoField };
})();
