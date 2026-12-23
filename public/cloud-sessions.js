// The page "Cloud sessions", and the dialog that starts one.
//
//   CloudSessions.open()                the page, one more view of the panel over the window
//   CloudSessions.startNew(folder)      the dialog; from the menus of a new session
//   CloudSessions.terminalOptions(s)    what main is asked for when such a terminal starts
//
// Main keeps the list and says when it changed (cloud-sessions.js in the root). The
// page asks for it when it opens and at such a word, and while its window is hidden
// not at all. Names, folders and links are only ever set as text.
//
// The rest reads these when it is called:
//   git-graph-panel.js: openPanelOver, historyPanel; dialog-keys.js: holdDialogKeys, isTopLayer
//   quick-switcher.js: closeCoveringViews, ignoreHeldKey; open-menus.js: closeOpenMenus
//   switcher-actions.js: launchInView; dialogs.js: launchTerminalSession, resolveDefaultSessionOptions
//   app.js: launchNewSession, openSession, adoptSession, sessionMap, activeSessionId, activePtyIds, cachedAllProjects
//   sidebar.js: listedFolderName; copy-text.js: copyText, showCopyNote
//   utils.js: makeEl, shortProjectPath; cloud-link.js: CloudLink

(function () {
  'use strict';

  const ALL = 'https://claude.ai/code';
  const OTHER = '\0other'; // no path has it

  // What was typed for a new one, until it has started (typed-drafts.js).
  let draft = '';

  let panel = null; // of git-graph-panel.js
  let view = null;

  const isOpen = () => !!panel && historyPanel === panel;
  const el = makeEl; // utils.js

  function button(label, name, onClick, className = 'gg-btn') {
    const node = el('button', className, label);
    node.type = 'button';
    if (name) node.setAttribute('aria-label', `${label}: ${name}`);
    node.addEventListener('click', () => { ignoreHeldKey(); onClick(); }); // a held Enter presses again and again
    return node;
  }

  // --- The dialogs ---

  /** A field for a folder: those of the list, and any other. { nodes, value() } with '' for none. */
  function folderField(chosen, { none = null } = {}) {
    const select = el('select', 'cs-input');
    select.id = 'cs-folder';
    const add = (path, text) => { const option = el('option', '', text); option.value = path; select.append(option); return option; };
    if (none !== null) add('', none);
    const paths = [...new Set([chosen, ...cachedAllProjects.map((project) => project.projectPath)].filter(Boolean))];
    for (const path of paths) add(path, listedFolderName(path)).title = path;
    const other = add(OTHER, 'Another folder…');
    let last = select.value = chosen || (none !== null ? '' : paths[0] || '');
    const where = el('div', 'cs-path');
    const show = () => { last = select.value; where.textContent = last; };
    select.addEventListener('change', async () => {
      if (select.value !== OTHER) { show(); return; }
      select.value = last;
      const path = await window.api.browseFolder();
      if (!path || !select.isConnected) return;
      if (![...select.options].some((option) => option.value === path)) {
        const option = el('option', '', listedFolderName(path));
        option.value = path;
        other.before(option);
      }
      select.value = path;
      show();
    });
    if (!select.value) select.selectedIndex = -1;
    show();
    return { nodes: [label('Folder', select), select, where], value: () => (select.value === OTHER ? '' : select.value) };
  }

  function label(text, field) {
    const node = el('label', 'new-project-label', text);
    node.htmlFor = field.id;
    return node;
  }

  /**
   * A dialog that stays until submit() answers without a problem. It is over the page
   * of the list, or over nothing.
   *   submit(close)   resolves to a sentence that says what is wrong, or to nothing: then the dialog closes
   *              close() answers false when the user has closed it: then nothing is to start
   *   leaves     the user goes on to a terminal, not back to where the keyboard was
   */
  function showDialog({ title, hint, fields, confirm, submit, start, leaves = false }) {
    const overlay = el('div', 'add-project-overlay');
    const dialog = el('div', 'add-project-dialog cs-dialog');
    const error = el('div', 'add-project-error');
    error.setAttribute('role', 'alert');
    const cancel = el('button', 'add-project-cancel-btn', 'Cancel');
    const go = el('button', 'add-project-add-btn', confirm);
    cancel.type = go.type = 'button';
    const actions = el('div', 'add-project-actions');
    actions.append(cancel, go);
    dialog.append(el('h3', '', title), ...hint.map((text) => el('div', 'add-project-hint', text)), ...fields, error, actions);
    overlay.append(dialog);
    document.body.append(overlay);
    const keys = holdDialogKeys(overlay);
    (start || go).focus();

    let busy = false;
    function close(back) {
      if (!overlay.isConnected) return false;
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      keys.release(back);
      return true;
    }
    async function press() {
      if (busy) return; // a second press would be a second session
      busy = go.disabled = true;
      let problem;
      try { problem = await submit(() => close({ focus: !leaves })); } catch (err) { problem = `This did not work: ${err.message}`; }
      if (!overlay.isConnected) return;
      if (!problem) { close({ focus: !leaves }); return; }
      busy = go.disabled = false;
      error.textContent = problem;
      error.style.display = 'block';
    }
    function onKey(e) {
      if (!isTopLayer(overlay)) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key !== 'Enter' || e.repeat || e.isComposing || e.target.matches('button, select')) return;
      // In the field of several lines Enter makes one.
      if (e.target.matches('textarea') && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      press();
    }
    dialog.addEventListener('input', () => { error.style.display = 'none'; }); // it was about what stood there before
    document.addEventListener('keydown', onKey);
    cancel.addEventListener('click', () => close());
    go.addEventListener('click', press);
  }

  const folderNow = () => sessionMap.get(activeSessionId)?.projectPath || null;

  /** The dialog for a new one. folder: the one it was asked for in, or null. */
  function startNew(folder = null) {
    closeOpenMenus();
    const text = el('textarea', 'cs-input');
    text.id = 'cs-text';
    text.rows = 5;
    text.value = draft ||= window.TypedDrafts?.take('cloud') || '';
    text.addEventListener('input', () => { draft = text.value; window.TypedDrafts?.keep('cloud', draft); });
    const place = folderField(folder || folderNow());
    showDialog({
      title: 'New cloud session',
      hint: ['It works in the cloud, on the repository of this folder at the branch you are on, as it was pushed.',
        'If Claude Code cannot get the repository from GitHub, it uploads it from this computer, with changes to tracked files that are not committed.'],
      fields: [label('What it is to do', text), text, ...place.nodes],
      confirm: 'Start in the cloud', start: text, leaves: true,
      async submit(close) {
        const start = text.value.trim();
        const problem = CloudLink.whyNotStart(start);
        if (problem) return problem;
        const projectPath = place.value();
        if (!projectPath) return 'Choose the folder of the repository.';
        close();
        draft = '';
        window.TypedDrafts?.drop('cloud');
        await inTerminal(projectPath, { start });
      },
    });
    window.KeptText?.mark(text);
  }

  function addByLink() {
    const link = el('input', 'cs-input');
    link.id = 'cs-link';
    link.type = 'text';
    link.placeholder = `${ALL}/session_…`;
    link.autocomplete = 'off';
    link.spellcheck = false;
    const name = el('input', 'cs-input');
    name.id = 'cs-name';
    name.type = 'text';
    name.maxLength = 120;
    const place = folderField(null, { none: 'Not on this computer, or not known' });
    showDialog({
      title: 'Add a cloud session',
      hint: [],
      fields: [label('Link or session ID', link), link, label('Name, if you want one', name), name, ...place.nodes],
      confirm: 'Add', start: link,
      submit: async () => (await window.api.addCloudSession(link.value, name.value, place.value() || null)).error,
    });
  }

  // --- What can be done with one ---

  /** Opens a terminal of the app for a cloud session. cloud: { start: text } or { attach: id, name } */
  const inTerminal = (projectPath, cloud) => launchInView(() => {
    closeCoveringViews({ focus: false });
    return launchTerminalSession({ projectPath }, { cloud });
  });

  /** Shows the terminal that is attached to it already, if there is one. */
  async function showAttached(id) {
    const here = [...sessionMap.values()].find((session) => session.cloud?.attach === id && activePtyIds.has(session.sessionId));
    if (here) { closeCoveringViews({ focus: false }); await openSession(here); return true; }
    // One that another window has started is in no list of this one yet: main knows it, now and not when the page was drawn.
    const terminal = (await window.api.cloudSessions().catch(() => [])).find((one) => one.id === id)?.terminal;
    if (!terminal) return false;
    closeCoveringViews({ focus: false });
    await adoptSession({ sessionId: terminal, isPlainTerminal: true });
    return true;
  }

  let looking = false; // a second click while main is asked would be a second terminal

  async function attach(one) {
    if (looking) return;
    looking = true;
    try { if (await showAttached(one.id)) return; } finally { looking = false; }
    const cloud = { attach: one.id, name: one.name };
    if (one.folder) { await inTerminal(one.folder, cloud); return; }
    const place = folderField(null);
    showDialog({
      title: 'Attach to this cloud session',
      hint: ['The terminal needs a folder to start in. The session goes on in the cloud, whichever it is.'],
      fields: place.nodes, confirm: 'Attach', leaves: true,
      async submit(close) {
        if (!place.value()) return 'Choose a folder.';
        close();
        await inTerminal(place.value(), cloud);
      },
    });
  }

  function takeOver(one) {
    const place = folderField(one.folder);
    showDialog({
      title: 'Take it over here',
      hint: ['A new session on this computer goes on with a copy of the conversation, and Claude Code changes the folder to the branch of the session. The one in the cloud stays as it is.',
        'The folder has to be a clone of the same repository, and without changes that are not committed.'],
      fields: place.nodes, confirm: 'Take over', leaves: true,
      async submit(close) {
        const projectPath = place.value();
        if (!projectPath) return 'Choose the folder of the repository.';
        const options = await resolveDefaultSessionOptions({ projectPath });
        delete options.worktree;
        delete options.worktreeName;
        if (!close()) return;
        await launchInView(() => {
          closeCoveringViews({ focus: false });
          return launchNewSession({ projectPath }, { ...options, cloud: { takeOver: one.id } });
        });
      },
    });
  }

  async function openInBrowser(one) {
    if (!await window.api.openCloudSession(one.id).catch(() => false)) showCopyNote('Not opened: there is no browser to open it.');
  }

  async function openAll() {
    try { await window.api.openExternal(ALL); } catch { showCopyNote('Not opened: there is no browser to open it.'); }
  }

  // --- The page ---

  const nameOf = (one) => one.name || `Session ${one.id.slice('session_'.length, 'session_'.length + 10)}…`;
  // Not "5m ago": nothing draws the page again while it stays open, and after a night that is wrong.
  const times = new Intl.DateTimeFormat([], { dateStyle: 'medium', timeStyle: 'short' });
  const FROM = { started: 'Started from here', attached: 'Attached from here', linked: 'Named in a session', added: 'Added by its link' };

  function createView() {
    const root = el('div', 'cs-view');
    const top = el('div', 'cs-top');
    const does = el('div', 'cs-actions');
    does.append(button('All of them at claude.ai/code', '', openAll), button('Add by link…', '', addByLink), button('New cloud session…', '', () => startNew()));
    top.append(el('p', 'cs-about', 'Claude Code has no command that lists all cloud sessions with their state. These are the ones this app knows.'), does);
    const note = el('div', 'cs-note', 'Reading the list…');
    note.setAttribute('role', 'status');
    const list = el('ul', 'cs-list');
    const foot = el('p', 'cs-foot', 'Attach shows a session in a terminal here. Claude Code offers that only to some accounts, and says so in the terminal if yours is not one of them.');
    root.append(top, note, list, foot);
    let gone = false, loading = false, again = false, stale = false, shown = false;

    async function load() {
      if (document.hidden) { stale = true; return; }
      if (loading) { again = true; return; }
      loading = true;
      stale = false;
      let got, failed = null;
      try { got = await window.api.cloudSessions(); } catch (err) { failed = err; }
      loading = false;
      if (gone) return;
      if (failed) tellIn(note, `The list cannot be read. ${failed.message}`);
      else draw(got);
      if (again) { again = false; load(); }
    }

    async function remove(one) {
      if (!await window.api.removeCloudSession(one.id).catch(() => false)) { note.textContent = 'It could not be removed.'; return; }
      const kept = window.UndoList?.add({ text: `Removed ${nameOf(one)} from the cloud sessions`, run: async () => {
        const isBack = await window.api.putBackCloudSession(one.id).catch(() => null);
        if (!isBack) showStatusNote({ text: isBack === null ? `${nameOf(one)} could not be put back. Add it by its link` : `Nothing to take back: ${nameOf(one)} is in the list of cloud sessions again`, ms: 10000 });
      } }); // for when this box is closed
      const undo = button('Undo', `removing ${nameOf(one)}`, async () => {
        window.UndoList?.drop(kept);
        let problem = '';
        try { await window.api.putBackCloudSession(one.id); } catch { problem = 'It could not be put back. Add it by its link.'; }
        if (gone) return;
        note.textContent = problem;
        closestPanel().focus();
      });
      note.replaceChildren(`Removed from this list: ${nameOf(one)}. The session itself is still there. `, undo);
    }

    function item(one) {
      const name = nameOf(one);
      const box = el('li', 'cs-item');
      box.dataset.id = one.id;
      const title = el('div', 'cs-title');
      const where = el('span', 'cs-where', one.folder ? shortProjectPath(one.folder) : 'Folder not known');
      if (one.folder) where.title = one.folder;
      title.append(el('h3', 'cs-name', name), where);
      const seen = one.lookedAt ? `Last looked at here: ${times.format(one.lookedAt)}` : 'Not looked at here yet';
      const actions = el('div', 'cs-actions');
      actions.append(
        button('Attach', name, () => attach(one)),
        button('Open in the browser', name, () => openInBrowser(one)),
        button('Copy the link', name, async () => { if (await copyText(one.address)) showCopyNote('Link copied.'); }),
        button('Take it over here…', name, () => takeOver(one)),
        button('Remove from this list', name, () => remove(one)));
      box.append(title, el('div', 'cs-seen', `${FROM[one.from]} · ${seen}`), actions);
      return box;
    }

    function draw(all) {
      const at = list.contains(document.activeElement) ? document.activeElement : null;
      const rowAt = at?.closest('.cs-item');
      const [id, index, action] = at ? [rowAt.dataset.id, [...list.children].indexOf(rowAt), [...rowAt.querySelectorAll('button')].indexOf(at)] : [];
      const scrolled = list.scrollTop;
      list.replaceChildren(...all.map(item));
      list.scrollTop = scrolled;
      if (at) {
        // One that was removed is gone: then the one in its place.
        const row = [...list.children].find((one) => one.dataset.id === id) || list.children[Math.min(index, all.length - 1)];
        (row?.querySelectorAll('button')[action] || closestPanel()).focus({ preventScroll: true });
      }
      if (!shown || !note.querySelector('button')) note.textContent = '';
      if (!all.length && !note.textContent) note.textContent = 'None yet. Start one, or add one by its link.';
      shown = true;
    }

    const closestPanel = () => root.closest('.gg-panel');
    const seen = () => { if (!document.hidden && stale) load(); };
    document.addEventListener('visibilitychange', seen);
    return {
      mount(body) { body.append(root); load(); },
      focus() { if (!root.contains(document.activeElement)) closestPanel().focus(); },
      destroy() { gone = true; document.removeEventListener('visibilitychange', seen); },
      load,
    };
  }

  function open() {
    if (isOpen()) return;
    closeOpenMenus();
    closeCoveringViews({ focus: false });
    openPanelOver({ sessionId: null, title: 'Cloud sessions', view: () => (view = createView()) });
    panel = historyPanel;
  }

  /** For a terminal of the app that shows a cloud session: at its start, and when that is tried again. */
  async function terminalOptions(session) {
    const { preLaunchCmd } = await resolveDefaultSessionOptions({ projectPath: session.projectPath });
    return { type: 'terminal', cloud: session.cloud, ...(preLaunchCmd && { preLaunchCmd }) };
  }

  window.api.onCloudSessionsChanged(() => { if (isOpen()) view.load(); });
  window.CloudSessions = { open, isOpen, startNew, terminalOptions };
})();
