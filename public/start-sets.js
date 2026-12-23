// --- Sets of sessions that start together ---------------------------------------
//
//   StartSets.open(id)    the box "Start sets": start, edit or delete one. id: edit this one at once
//   StartSets.save()      the box "Save as a set": a name, and of which windows
//   StartSets.start(id)
//   StartSets.menuItems() for the menu beside + (view-menu.js)
//   StartSets.setsToStart()  for the quick switcher (switcher-actions.js)
//
// Main keeps the sets (start-sets.js in the root) and starts them (start-sets-run.js). Here is what
// the user sees, the line in the status bar while one starts, and what main asks of this
// window: to open one session of a set in it, and to say how its sessions stand.
//
// Names and paths come from sessions and folders: all text goes in through textContent.
//
// Reads when it is called:
//   app.js: openSessions, activeSessionId, sessionMap, gridViewActive, cachedAllProjects, cachedProjectTreeAll,
//     openRestoredSession, showRestoredSession, launchNewSession, initialViewReady, sessionRestore, sidebarContent, terminalsEl, terminalArea, activeTaskView
//   dialogs.js: resolveDefaultSessionOptions, alertDialog; dialog-keys.js: holdDialogKeys; quick-switcher.js: ignoreHeldKey, closeCoveringViews
//   status-note.js: showStatusNote, clearStatusNote; saved-prompts.js: SavedPrompts; start-options.js: StartOptions
//   session-chains.js: SessionChains; utils.js: makeEl, cleanDisplayName, shortProjectPath; grid-view.js: showGridView
//   projects-view.js: PICONS

(function () {
  'use strict';

  const NOTE_MS = 8000;
  const NONE = 'no session open';
  const el = makeEl; // utils.js

  let sets = [];
  let shown = null; // { close, refresh } of the box on screen

  /** An action of main (start-sets-run.js). Throws what the user may read. */
  async function call(action, ...args) {
    const reply = await window.api.startSets(action, ...args);
    if (reply?.error) throw new Error(reply.error);
    return reply;
  }

  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const windowsOf = (set) => new Set(set.entries.map((entry) => entry.window)).size;
  const foldersOf = (set) => new Set(set.entries.map((entry) => entry.projectPath)).size;
  const sizeOf = (set) => [count(set.entries.length, 'session'), count(foldersOf(set), 'folder'), windowsOf(set) > 1 && count(windowsOf(set), 'window')].filter(Boolean).join(', ');

  /** As the list of sessions names it now, else as it was called when it was saved. */
  function titleOf(entry) {
    if (entry.kind === 'new') return entry.name || 'New session';
    const session = sessionMap.get(entry.sessionId);
    return cleanDisplayName((session && SessionChains.titleOf(session)) || entry.name) || 'New session';
  }

  async function load() {
    try { sets = await call('list'); } catch (err) { console.warn('[start-sets] the sets could not be read', err); return; }
    shown?.refresh();
  }

  const failed = (err) => showStatusNote({ key: 'start-set', text: err.message, error: true, ms: NOTE_MS });

  async function start(id) {
    clearStatusNote('start-set');
    try { await call('start', id); } catch (err) { failed(err); }
  }

  // --- How far it is ---

  let line = null; // { box, text, stop } in the status bar

  function showLine(state) {
    if (!line) {
      const box = el('span', 'start-set-line');
      const text = el('span', 'start-set-line-text');
      text.setAttribute('role', 'status');
      const stop = el('button', '', 'Stop');
      stop.addEventListener('click', () => call('stop').catch(failed));
      box.append(text, stop);
      document.getElementById('status-bar-info').before(box);
      line = { box, text, stop };
    }
    // The button stays the same one: the keyboard can be on it.
    line.text.textContent = state.stopping ? `Stopping “${state.name}”…` : `Starting “${state.name}”: ${Math.max(1, state.at)} of ${state.total}`;
    line.text.title = line.text.textContent;
    line.stop.setAttribute('aria-label', `Stop starting “${state.name}”`);
    line.stop.setAttribute('aria-disabled', String(state.stopping));
  }

  function hideLine() {
    const hadKeyboard = line?.box.contains(document.activeElement);
    line?.box.remove();
    line = null;
    if (hadKeyboard) restoreFocusAfterAppDialog(null);
  }

  async function showWhy({ name, problems }) {
    await alertDialog(problems.map((one) => `${cleanDisplayName(one.name) || 'New session'}\n${one.why}`).join('\n\n'), { title: `Not all of “${name}” is open` });
  }

  function progress(state) {
    if (!state) return;
    if (!state.over) { showLine(state); return; }
    hideLine();
    if (state.tellIn !== window._getMyWindowId()) return;
    const { problems, name, open, total, stopping } = state;
    const isAll = open === total && !problems.length;
    const text = isAll ? `“${name}” is open: ${count(total, 'session')}` : `“${name}”${stopping ? ' was stopped' : ''}: ${open} of ${total} are open`;
    showStatusNote({
      key: 'start-set', error: problems.length > 0, ms: problems.length ? 0 : NOTE_MS,
      text: problems.length === 1 ? `${text}. ${cleanDisplayName(problems[0].name) || 'New session'}: ${problems[0].why}` : text,
      action: problems.length ? { label: 'Show why', run: () => showWhy(state) } : null,
    });
  }

  // --- What main asks of this window ---

  /** How the sessions stand here: in the grid, else as in the list, which is the order of the grid. */
  function place() {
    const rows = gridViewActive ? terminalsEl.querySelectorAll('.grid-card') : sidebarContent.querySelectorAll('.session-item[data-session-id]');
    return { grid: gridViewActive, order: [...rows].map((row) => row.dataset.sessionId).filter((id) => openSessions.has(id)) };
  }

  async function openNew(entry) {
    const project = { projectPath: entry.projectPath };
    // A project that is gone would take the start with it.
    if ((cachedProjectTreeAll?.projects || []).some((one) => one.id === entry.projectId)) Object.assign(project, { projectId: entry.projectId, trackId: entry.trackId });
    const options = StartOptions.apply(await resolveDefaultSessionOptions(project), entry.options);
    let note = '';
    if (entry.promptId) {
      const { text, why } = await window.SavedPrompts.firstMessageOf(entry.promptId, project);
      note = why || window.SavedPrompts.putFirstMessage(options, text);
    }
    const sessionId = await launchNewSession(project, options, { focus: false, name: entry.name || null });
    if (!sessionId) throw new Error('It did not start. Its row in the list shows why.');
    return { sessionId, note: note && `It started without its first message. ${note}` };
  }

  async function open(entry) {
    if (entry.grid && !gridViewActive && !openSessions.size && !activeTaskView && terminalArea.style.display !== 'none') showGridView();
    if (entry.kind === 'new') return openNew(entry);
    await openRestoredSession({ sessionId: entry.sessionId, projectPath: entry.projectPath, running: entry.kind === 'running' },
      (why) => call('not-started', entry.runId, entry.entryId, String(why?.message || why || '')).catch(() => {}));
    return {};
  }

  const asked = { place, open, show: ({ sessionId }) => { showRestoredSession(sessionId); return {}; } };

  window.api.onStartSetAsk(async (askId, what, data) => {
    let reply;
    try { reply = await asked[what](data); } catch (err) { reply = { error: err.message }; }
    call('answer', askId, reply).catch(() => {});
  });

  // --- The boxes ---

  /** A box over the page. onKey(e) sees each key first; true: it is done with it. isIdle(): nothing is typed in it, so a click beside it closes it. */
  function openBox(name, onKey = () => false, isIdle = () => false) {
    shown?.close();
    // new-session-overlay: one of the classes by which the app knows a dialog.
    const overlay = el('div', 'new-session-overlay');
    const box = el('div', 'new-session-dialog start-sets');
    const title = el('h3', '', name);
    const problem = el('div', 'sp-error');
    problem.setAttribute('role', 'alert');
    const notice = el('div', 'start-sets-notice');
    notice.setAttribute('role', 'status');
    const body = el('div', 'start-sets-body');
    box.append(title, problem, notice, body);
    overlay.append(box);
    overlay.addEventListener('keydown', (e) => {
      e.stopPropagation(); // nothing typed here is a shortcut of the page
      if (e.isComposing || e.keyCode === 229) return;
      if (onKey(e)) { e.preventDefault(); return; }
      if (e.key === 'Escape') { e.preventDefault(); ignoreHeldKey(); close(); }
    });
    overlay.addEventListener('click', (e) => { if (e.target === overlay && isIdle()) close(); });
    document.body.append(overlay);
    const keys = holdDialogKeys(overlay);
    function close() {
      if (!overlay.isConnected) return;
      overlay.remove();
      shown = null;
      keys.release();
    }
    const view = { box, title, body, problem, notice, close, isOpen: () => overlay.isConnected, refresh() {} };
    /** Runs one action of main; what is wrong stands in the box. */
    view.act = async (...args) => {
      problem.textContent = '';
      try { return await call(...args); } catch (err) {
        if (view.isOpen()) problem.textContent = err.message; else failed(err);
        return null;
      }
    };
    shown = view;
    return view;
  }

  function button(className, label, onClick, props = {}) {
    const node = el('button', className, label);
    for (const [key, value] of Object.entries(props)) node.setAttribute(key, value);
    node.addEventListener('click', () => { if (node.getAttribute('aria-disabled') !== 'true') onClick(node); });
    return node;
  }
  const actions = (...buttons) => { const row = el('div', 'new-session-actions'); row.append(...buttons); return row; };

  /** What was done, with Undo. later: the same for the list of Undos, where nothing says that it is about a set. The keyboard goes to Undo: the button that was pressed is gone. */
  function offerUndo(view, text, token, later) {
    const kept = window.UndoList?.add({ text: later, run: () => call('undo', token).catch(failed) }); // for when this box is closed
    const undo = button('sp-btn', 'Undo', async () => {
      if (!await view.act('undo', token)) return;
      window.UndoList?.drop(kept);
      view.notice.replaceChildren();
      await load();
      view.box.querySelector('.start-sets-body button')?.focus();
    });
    view.notice.replaceChildren(el('span', '', text), undo);
    undo.focus();
  }

  // --- Save as a set ---

  /** fromList: it was opened there, and Cancel and Escape lead back. */
  const NAME_PLACE = 'set-name'; // what is typed there outlives Escape, the page and the window (typed-drafts.js)
  async function save({ fromList = false } = {}) {
    let open;
    try { open = await call('counts'); } catch (err) { failed(err); return; }
    const leave = () => { view.close(); if (fromList) openSets(); };
    const view = openBox('Save as a set', (e) => {
      if (e.key !== 'Escape') return false;
      ignoreHeldKey();
      leave();
      return true;
    });
    const label = el('label', 'sp-field');
    const name = el('input', 'settings-input');
    Object.assign(name, { type: 'text', maxLength: 60, spellcheck: false, placeholder: 'Morning', value: window.TypedDrafts?.take(NAME_PLACE) || '' });
    label.append(el('span', 'settings-label', 'Name'), name);

    const choices = el('div', 'start-sets-choices');
    choices.setAttribute('role', 'radiogroup');
    choices.setAttribute('aria-label', 'Which sessions');
    const choice = (value, text, n) => {
      const row = el('label', 'start-sets-choice');
      const input = el('input');
      Object.assign(input, { type: 'radio', name: 'start-set-of', value, disabled: n === NONE });
      row.append(input, el('span', '', text), el('span', 'start-sets-quiet', n));
      choices.append(row);
      return input;
    };
    const here = choice('here', 'This window', open.here ? count(open.here, 'session') : NONE);
    const all = choice('all', 'All windows', !open.all ? NONE : count(open.all, 'session') + (open.windows > 1 ? ` in ${open.windows} windows` : ''));
    (open.windows > 1 || !open.here ? all : here).checked = open.all > 0;

    let replace = null; // the name that Save replaces when it is pressed again
    const go = button('new-session-start-btn', 'Save', async () => {
      go.setAttribute('aria-disabled', 'true');
      const wanted = name.value.trim();
      const reply = await view.act('save', { name: wanted, all: all.checked, replace: replace === wanted });
      go.removeAttribute('aria-disabled');
      if (!reply) { name.focus(); return; }
      if (reply.taken) {
        replace = wanted;
        go.textContent = 'Replace';
        view.problem.textContent = `There is a set “${wanted}”. Press Replace to save over it, or choose another name.`;
        return;
      }
      window.TypedDrafts?.drop(NAME_PLACE);
      view.close();
      showStatusNote({
        key: 'start-set', ms: NOTE_MS, text: `“${wanted}” is saved. It is under Start sets, beside the +.`,
        action: reply.undo ? { label: 'Undo', run: () => call('undo', reply.undo).catch(failed), what: `Replaced the start set “${wanted}”` } : { label: 'Edit', run: () => openSets(reply.id) },
      });
    });
    if (!open.all) go.setAttribute('aria-disabled', 'true');
    name.addEventListener('input', () => { window.TypedDrafts?.keep(NAME_PLACE, name.value); });
    name.addEventListener('input', () => { if (replace !== null) { replace = null; go.textContent = 'Save'; view.problem.textContent = ''; } });
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (!e.repeat) { ignoreHeldKey(); go.click(); } } });
    view.body.append(label, choices,
      el('p', 'settings-description', 'The set keeps the folder, the options, the window and the order of each session. Plain terminals are not part of it.'),
      actions(button('new-session-cancel-btn', 'Cancel', leave), go));
    if (!open.all) view.problem.textContent = 'No Claude session is open. Open the ones you want in the set first.';
    name.focus();
  }

  // --- The list, and one set to edit ---

  function openSets(editId = null) {
    let editing = sets.some((set) => set.id === editId) ? editId : null;
    let prompts = [];
    let gone = {};       // folder -> what is wrong with it
    let adding = false;  // the row for a new session is open
    let typed = null;    // the name in the field while it is not saved: a change in another window draws the box again
    let folderFor = null; // the folder chosen for a new session, as long
    const view = openBox('Start sets', (e) => {
      if (e.key !== 'Escape' || !editing) return false;
      ignoreHeldKey();
      if (adding) { adding = false; draw('[data-do="add-new"]'); } else back();
      return true;
    }, () => !editing);

    const setNow = () => sets.find((set) => set.id === editing);

    /** Draws it again with the keyboard where it was, or at `focus`, a selector. */
    function draw(focus = null) {
      const at = view.body.contains(document.activeElement) ? document.activeElement : null;
      const had = at && { row: at.closest('[data-id]')?.dataset.id, what: at.dataset.do, from: at.selectionStart };
      const top = view.body.querySelector('.start-sets-rows')?.scrollTop || 0;
      if (editing && !setNow()) { editing = null; view.problem.textContent = 'This set was deleted.'; }
      view.title.textContent = editing ? 'Edit a start set' : 'Start sets';
      if (editing) drawSet(setNow()); else drawList();
      const rows = view.body.querySelector('.start-sets-rows');
      if (rows) rows.scrollTop = top;
      const inRow = had?.what && view.body.querySelector(`${had.row ? `[data-id="${CSS.escape(had.row)}"] ` : ''}[data-do="${had.what}"]`);
      const to = (focus && view.body.querySelector(focus)) || inRow || (at || focus ? view.body.querySelector('button, input') : null);
      to?.focus();
      if (!focus && inRow && had.what === 'name') inRow.setSelectionRange(had.from, had.from); // its text: drawSet
    }

    const tool = (what, label, title, onClick, off = false) => button('sp-btn sp-tool', label, onClick, { 'data-do': what, 'aria-label': title, title, 'aria-disabled': String(off) });

    function drawList() {
      const rows = el('div', 'start-sets-rows');
      for (const set of sets) {
        const row = el('div', 'start-sets-row');
        row.dataset.id = set.id;
        const text = el('div', 'start-sets-text');
        text.append(el('div', 'start-sets-name', set.name), el('div', 'start-sets-quiet', sizeOf(set)));
        row.append(text,
          button('sp-btn start-sets-go', 'Start', () => { view.close(); start(set.id); }, { 'data-do': 'start', 'aria-label': `Start “${set.name}”`, 'aria-disabled': String(!set.entries.length) }),
          tool('edit', 'Edit', `Edit “${set.name}”`, () => edit(set.id)),
          tool('delete', 'Delete', `Delete “${set.name}”`, async () => {
            const reply = await view.act('remove', set.id);
            if (reply) { await load(); offerUndo(view, `“${reply.name}” was deleted.`, reply.undo, `Deleted the start set “${reply.name}”`); }
          }));
        rows.append(row);
      }
      if (!sets.length) rows.append(el('div', 'start-sets-empty', 'No set yet. Open the sessions you start your day with, then save them as a set.'));
      view.body.replaceChildren(rows, actions(
        button('new-session-cancel-btn', 'Save as a set…', () => save({ fromList: true }), { 'data-do': 'save' }),
        button('new-session-cancel-btn', 'Close', view.close, { 'data-do': 'close' })));
    }

    function edit(id) {
      editing = id;
      adding = false;
      typed = folderFor = null;
      gone = {};
      view.notice.replaceChildren();
      view.problem.textContent = '';
      draw('[data-do="name"]');
      call('folders', id).then((wrong) => { gone = wrong; if (view.isOpen() && editing === id) draw(); }, () => {});
    }

    async function back() {
      if (!await rename()) return;
      const id = editing;
      editing = null;
      adding = false;
      view.notice.replaceChildren();
      draw(`[data-id="${CSS.escape(id)}"] [data-do="edit"]`);
    }

    /** What stands in the field for the name is kept when the keyboard leaves it, and before the box goes on. */
    async function rename() {
      const field = view.body.querySelector('[data-do="name"]');
      const set = setNow();
      if (!field || !set || field.value.trim() === set.name) { typed = null; return true; }
      const reply = await view.act('rename', set.id, field.value);
      if (reply) { typed = null; await load(); } else field.focus();
      return !!reply;
    }

    function drawSet(set) {
      const label = el('label', 'sp-field');
      const name = el('input', 'settings-input');
      Object.assign(name, { type: 'text', maxLength: 60, spellcheck: false, value: typed ?? set.name });
      name.dataset.do = 'name';
      name.addEventListener('input', () => { typed = name.value; });
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); rename(); } });
      name.addEventListener('change', rename);
      label.append(el('span', 'settings-label', 'Name'), name);

      const rows = el('div', 'start-sets-rows');
      const several = set.windows.length > 1;
      let at = -1;
      set.entries.forEach((entry, i) => {
        if (several && entry.window !== at) rows.append(el('h4', 'start-sets-window', `Window ${entry.window + 1}`));
        at = entry.window;
        rows.append(entryRow(set, entry, i));
      });
      if (!set.entries.length) rows.append(el('div', 'start-sets-empty', 'There is no session in this set.'));

      const onScreen = openSessions.get(activeSessionId);
      const canAdd = !!onScreen && !onScreen.closed && onScreen.session.type !== 'terminal';
      const more = el('div', 'start-sets-more');
      more.append(
        button('sp-btn', 'Add the session on screen', async () => {
          const reply = await view.act('add-session', set.id, activeSessionId);
          if (reply) { await load(); draw(`[data-id="${CSS.escape(reply.entryId)}"] button`); }
        }, { 'data-do': 'add', 'aria-disabled': String(!canAdd), title: canAdd ? '' : 'No Claude session is on screen' }),
        button('sp-btn', 'Add a new session…', () => { adding = !adding; draw(adding ? '[data-do="folder"]' : '[data-do="add-new"]'); }, { 'data-do': 'add-new', 'aria-expanded': String(adding) }));
      view.body.replaceChildren(label, rows, ...(adding ? [newRow(set)] : []), more, actions(
        button('new-session-cancel-btn', 'Back', back, { 'data-do': 'back' }),
        button('new-session-start-btn', 'Start', async () => { if (await rename()) { view.close(); start(set.id); } }, { 'data-do': 'start', 'aria-disabled': String(!set.entries.length) })));
    }

    function entryRow(set, entry, i) {
      const row = el('div', 'start-sets-row');
      row.dataset.id = entry.id;
      const title = titleOf(entry);
      const text = el('div', 'start-sets-text');
      const nameLine = el('div', 'start-sets-name', title);
      nameLine.title = title;
      const wrong = gone[entry.projectPath];
      const where = el('div', wrong ? 'start-sets-wrong' : 'start-sets-quiet', wrong || shortProjectPath(entry.projectPath) + (entry.running ? ' · runs now' : ''));
      where.title = entry.projectPath;
      text.append(nameLine, where);

      const how = el('select', 'settings-select');
      how.dataset.do = 'kind';
      how.setAttribute('aria-label', `What starts: ${title}`);
      const option = (value, label, selected) => { const one = el('option', '', label); Object.assign(one, { value, selected }); return one; };
      if (entry.sessionId) how.append(option('session', 'Go on with it', entry.kind === 'session'));
      how.append(option('new', 'New session here', entry.kind === 'new'));
      how.addEventListener('change', () => change({ kind: how.value }));
      const change = async (spec) => { if (!await view.act('set-entry', set.id, entry.id, spec)) draw(); };
      const under = el('div', 'start-sets-how');
      if (entry.sessionId) under.append(how);
      if (entry.kind === 'new') under.append(promptSelect(entry, (promptId) => change({ promptId })));
      if (under.childElementCount) text.append(under);

      const last = set.entries.length - 1;
      const canUp = i > 0 || entry.window > 0;
      const canDown = i < last || entry.window < set.windows.length - 1;
      const move = (by) => async () => { if (await view.act('move-entry', set.id, entry.id, by)) await load(); };
      row.append(text,
        tool('up', '↑', `Move up: ${title}`, move(-1), !canUp),
        tool('down', '↓', `Move down: ${title}`, move(1), !canDown),
        tool('out', 'Take out', `Take out of the set: ${title}`, async () => {
          const reply = await view.act('remove-entry', set.id, entry.id);
          if (reply) { await load(); offerUndo(view, `“${title}” was taken out.`, reply.undo, `Took “${title}” out of the start set “${set.name}”`); }
        }));
      return row;
    }

    /** The saved prompts for the folder. One that has to be filled in by hand cannot start by itself. */
    function promptSelect(entry, choose) {
      const select = el('select', 'settings-select');
      select.dataset.do = 'prompt';
      select.setAttribute('aria-label', `First message: ${titleOf(entry)}`);
      const option = (value, label) => { const one = el('option', '', label); one.value = value; select.append(one); return one; };
      option('', 'No first message');
      const offered = window.PromptText.promptsFor(prompts, entry.projectPath);
      for (const prompt of offered) {
        const asks = window.SavedPrompts.needsUser(prompt.text);
        option(prompt.id, prompt.name + (asks ? ' (has to be filled in)' : '')).disabled = asks;
      }
      if (entry.promptId && !offered.some((prompt) => prompt.id === entry.promptId)) option(entry.promptId, 'A prompt that is not in the list any more');
      select.value = entry.promptId || '';
      select.addEventListener('change', () => choose(select.value || null));
      return select;
    }

    function newRow(set) {
      const box = el('div', 'start-sets-new');
      const label = el('label', 'sp-field');
      const folder = el('select', 'settings-select');
      folder.dataset.do = 'folder';
      const folders = new Set([...set.entries.map((entry) => entry.projectPath), ...cachedAllProjects.map((project) => project.projectPath)].filter(Boolean));
      for (const path of folders) { const one = el('option', '', shortProjectPath(path)); one.value = path; one.title = path; folder.append(one); }
      if (folders.has(folderFor)) folder.value = folderFor;
      folder.addEventListener('change', () => { folderFor = folder.value; });
      label.append(el('span', 'settings-label', 'A new session each time, in this folder'), folder);
      box.append(label, button('sp-btn', 'Add', async () => {
        const reply = await view.act('add-new', set.id, { projectPath: folder.value });
        if (!reply) return;
        adding = false;
        await load();
        draw(`[data-id="${CSS.escape(reply.entryId)}"] select`);
      }, { 'data-do': 'add-folder' }));
      return box;
    }

    view.refresh = () => { if (view.isOpen()) draw(); };
    window.api.savedPrompts('list').then((list) => { if (Array.isArray(list)) { prompts = list; view.refresh(); } }, () => {});
    load(); // what runs may be another by now
    if (editing) edit(editing);
    else draw(sets.length ? '[data-do="start"]' : '[data-do="save"]');
  }

  // --- Where they are offered ---

  const menuItems = () => [
    ...sets.map((set) => ({ label: set.name, hint: count(set.entries.length, 'session'), title: `Start: ${sizeOf(set)}`, disabled: !set.entries.length, onClick: () => start(set.id) })),
    ...(sets.length ? [{ sep: true }] : []),
    { label: 'Save as a set…', onClick: () => save() },
    ...(sets.length ? [{ label: 'Edit sets…', onClick: () => openSets() }] : []),
  ];

  const setsToStart = () => sets.filter((set) => set.entries.length)
    .map((set) => ({ id: `start-set:${set.id}`, name: `Start the set “${set.name}”`, where: sizeOf(set), run: () => start(set.id) }));

  window.StartSets = { open: openSets, save, start, menuItems, setsToStart, all: () => sets };

  window.api.onStartSetsChanged(load);
  window.api.onStartSetProgress(progress);
  call('loads').catch(() => {});
  load();
  call('state').then((state) => { if (state && !state.over) progress(state); }, () => {});

  // After app.js, which has the two promises: what the last run had here comes back first.
  document.addEventListener('DOMContentLoaded', () => {
    Promise.resolve(initialViewReady).catch(() => {}).then(() => sessionRestore.settled).then(() => call('ready')).catch(() => {});
  });
})();
