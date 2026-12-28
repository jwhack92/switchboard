// folder-page.js: the page of a folder, in the place of the terminal. Every folder of the Sessions list is a project:
// its page has a field that starts a session there, a few lines that say where the work stands, and its sessions.
//
//   FolderPage.open(path)     on screen, with the keyboard in the field. Of a worktree: the page of its project
//   FolderPage.toggle(path)   the same way again leads back
//   FolderPage.show(path)     as it was left: Back (view-history.js)
//   FolderPage.hide()         another page comes; what was typed stays (start-box.js)
//   FolderPage.isOpen(), folderNow()
//   FolderPage.refresh()      the lists were read or drawn again
//   FolderPage.screenChanged()     another session is the active one: the files beside the page stay the page's
//   FolderPage.folderOfPanel(id)   the folder the file panel shows for this page, or ''
//   FolderPage.dressCard(card, path)   the name of the project on a card becomes a button to its page
//   FolderPage.showProjectsTab(hasProjects)   the tab of the projects made by hand, only for who has one
//   FolderPage.ways()         { path, name, where } of each page there is, for the quick switcher
//
// It is only ever opened by the user, and the list of sessions does not move by it. Main writes "Where it stands"
// (folder-texts.js), only while a page asks. A new text waits while the pointer is over what stands under it.
//
// The rules are in folder-page-model.js. Names, paths and texts come from folders, sessions and a model: they go in
// as text and never as HTML.
//
// Reads when called: makeWith, cleanDisplayName (utils.js), cachedProjects, cachedAllProjects, activeSessionId, activeTab,
// openSessions, placeholder, terminalArea (app.js), viewHistory, goInViewHistory, closeMessages (view-history.js),
// hideAllViewers (plans-memory-view.js), hideProjectChrome (projects-view.js), closeCoveringViews, ignoreHeldKey
// (quick-switcher.js), closeNoteGraph, showWindowTitle (window-title.js), stateForSession, isSessionRunning, openSessionMenu
// (sidebar.js), sessionSignals (signals-client.js), openFromRow (read-first.js), createGitGraphView, openPanelOver
// (git-graph-panel.js), openFileBrowser, switchPanel, filePanelEl, filePanelResizeHandle, terminalSplitEl (file-panel.js),
// StartBox, SessionChains, ActiveModel, CardTexts, SidebarModel, PinColors, ActiveTop.
(function () {
  'use strict';

  const Model = window.FolderPageModel;
  const viewer = document.getElementById('folder-viewer');
  if (!viewer) return;
  const el = (...args) => makeWith(...args); // utils.js

  const LOOK_MS = 60000;      // between two looks for something new while the page stays open
  const TYPED_MS = 160;       // after the last key of a search
  const PANEL = 'folder:';    // what the file panel knows a page by

  let page = null;            // what stands for the folder on screen, made anew for another one
  const kept = new Map();     // key of a folder → { how far down it was read, how many rows }: for the next time in this window

  const quiet = (promise) => Promise.resolve(promise).catch((err) => { console.error('[folder-page]', err); return null; });
  const titleOf = (session) => SessionChains.nameOf(session) || 'New session';
  const isOpen = () => viewer.style.display !== 'none' && !!page;
  const folderNow = () => (isOpen() ? page.folder : null);
  const sessionsNow = (all = false) => Model.sessionsOf(all ? cachedAllProjects : cachedProjects, page.folder, { rowOf: SessionChains.rowOf });

  function button(className, text, onclick, more = {}) {
    return el('button', className, { type: 'button', textContent: text, onclick, ...more });
  }

  // --- What stands on it ---

  function build(folder) {
    const name = Model.leafOf(folder);
    const box = window.StartBox.forFolder(folder, name);
    const at = { folder, key: Model.pageKey(folder), name, box, said: { isOn: true, text: null, cards: {}, words: [], isWriting: false }, rows: Model.FIRST_ROWS, query: '', found: null, asks: 0, drawn: {} };
    Object.assign(at, kept.get(at.key));

    at.title = el('h1', 'folder-name', { textContent: name, dir: 'auto' });
    at.git = button('folder-link', 'Git history', () => showGit(at), { hidden: true, title: 'The commits and branches of this folder' });
    at.changes = button('folder-link', '', () => void window.ChangesPage.open(at.changed), { hidden: true, title: 'The files of this repository that are not committed' });
    at.files = button('folder-link', 'Files', () => showFiles(at), { title: 'The files of this folder, beside this page' });
    at.top = el('header', 'folder-top', {},
      at.title,
      el('div', 'folder-where', {}, el('span', 'folder-path', { textContent: folder, dir: 'ltr' }), at.files, at.git, at.changes));

    at.note = el('span', 'folder-note', { role: 'status' });
    at.lines = el('div', 'folder-lines');
    at.stands = el('section', 'folder-part folder-stands', { hidden: true, 'aria-label': 'Where it stands' },
      el('div', 'folder-part-head', {}, el('h2', '', { textContent: 'Where it stands' }), at.note), at.lines);

    at.search = el('input', 'folder-search', { type: 'search', placeholder: `Search in ${name}`, 'aria-label': `Search the sessions of ${name}`, spellcheck: false, autocomplete: 'off', value: at.query });
    at.count = el('span', 'folder-note', { role: 'status' });
    at.list = el('div', 'folder-sessions', { role: 'list' });
    at.more = button('folder-more', '', () => { at.rows += Model.MORE_ROWS; drawRows(at); void ask(at); });
    at.sessions = el('section', 'folder-part', { 'aria-label': 'Sessions' },
      el('div', 'folder-part-head', {}, el('h2', '', { textContent: 'Sessions' }), at.search, at.count), at.list, at.more);

    at.body = el('div', 'folder-body', {}, el('div', 'folder-column', {}, at.top, box.root, at.stands, at.sessions));
    at.split = el('div', 'folder-split', {}, at.body);
    at.root = el('div', 'folder-page', {},
      el('div', 'folder-head', {}, el('span', 'folder-kind', { textContent: 'Project' }), button('ask-btn', 'Close', () => closePage())),
      at.split);

    at.body.addEventListener('scroll', () => { if (isOpen()) at.scrollTop = at.body.scrollTop; }, { passive: true });
    at.sessions.addEventListener('pointerleave', () => { if (at.held) drawStanding(at); });
    let timer = 0;
    at.search.addEventListener('input', () => {
      clearTimeout(timer);
      at.query = at.search.value;
      if (!at.query.trim()) { void find(at); return; }
      timer = setTimeout(() => void find(at), TYPED_MS);
    });
    at.search.addEventListener('keydown', (e) => {
      // The first Escape empties the field, the next one leaves the page.
      if (e.key !== 'Escape' || !at.search.value || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      at.search.value = at.query = '';
      void find(at);
    });
    return at;
  }

  /** The mark of the folder: the color that was chosen for it, else the one its cards have. */
  function paint(at) {
    const { dataset, style } = at.title;
    const color = window.PinColors?.ofFolder(at.folder);
    if (color) dataset.pinColor = color; else delete dataset.pinColor;
    if (color) style.setProperty('--pin-color', window.PinColors.cssOf(color)); else style.removeProperty('--pin-color');
    delete dataset.hue;
    window.ActiveTop?.dye(at.title, at.folder);
  }

  // --- Where it stands ---

  function drawStanding(at, { mayWait = false } = {}) {
    const { isOn, text, words, isWriting } = at.said;
    const parts = Model.standingParts(isOn ? text : null);
    const known = new Map(sessionsNow(true).map((session) => [session.sessionId, session]));
    at.isText = parts.length > 0;
    const says = at.isText ? [] : words.filter(({ id }) => known.has(id));
    const note = Model.standingNote({ isOn, text: parts.length ? text : null, isWriting, hasWords: says.length > 0, nowMs: Date.now() });
    if (at.note.textContent !== note) at.note.textContent = note;
    const drawn = JSON.stringify([parts, says]);
    if (at.drawn.standing === drawn) { at.held = false; return; }
    // What stands under it would move away from the pointer.
    at.held = mayWait && !at.stands.hidden && at.sessions.matches(':hover');
    if (at.held) return;
    at.drawn.standing = drawn;
    at.stands.hidden = !parts.length && !says.length && !isWriting;
    at.lines.replaceChildren(...parts.map(({ part, label, lines }) => el('div', 'folder-line', { 'data-part': part },
      el('span', 'folder-label', { textContent: label }),
      el('div', 'folder-words', {}, ...lines.map((line) => el('p', '', { textContent: line, dir: 'auto' }))))),
    ...says.map(({ id, said }) => el('div', 'folder-said', {},
      button('folder-said-name', titleOf(known.get(id)), () => openFromRow(known.get(id)), { dir: 'auto' }),
      el('p', '', { textContent: said, dir: 'auto' }))));
  }

  /** The sessions whose last words say how the folder stands: not terminals, and what a schedule started only when there is nothing else. */
  function tellingIds() {
    const sessions = sessionsNow().filter((session) => session.type !== 'terminal');
    const own = sessions.filter((session) => !session.scheduleId && !session.scripted);
    return (own.length ? own : sessions).slice(0, 5).map((session) => session.sessionId);
  }

  const shownIds = (at) => [...at.list.children].map((row) => row.dataset.sessionId).filter(Boolean);

  /** What main has written of the folder and of the sessions in the list. */
  async function ask(at) {
    const answer = await quiet(window.api.folderText?.({ folder: at.folder, name: at.name, ids: shownIds(at) }));
    if (at !== page || !answer?.ok) return;
    Object.assign(at.said, { isOn: answer.isOn, text: answer.text, isWriting: answer.isWriting, cards: { ...at.said.cards, ...answer.cards } });
    drawStanding(at, { mayWait: true });
    drawRows(at);
  }

  async function look(at) {
    const ids = tellingIds();
    at.lookedMs = Date.now();
    if (!ids.length) return;
    const answer = await quiet(window.api.folderTextLook?.({ folder: at.folder, name: at.name, ids }));
    if (at !== page || !answer?.ok) return;
    Object.assign(at.said, { words: answer.words, isWriting: answer.isWriting });
    drawStanding(at, { mayWait: true });
    drawRows(at);
  }

  /** Something was used after the text was written. Main says whether it is worth a new one. */
  function lookAgain() {
    if (!isOpen() || document.visibilityState === 'hidden' || Date.now() - (page.lookedMs || 0) < LOOK_MS) return;
    const newest = sessionsNow()[0];
    if (newest && SidebarModel.usedMs(newest) > (page.said.text?.atMs || 0)) void look(page);
  }

  // --- Its sessions ---

  function stateLine(session, nowMs) {
    const state = stateForSession(session);
    const sinceMs = sessionSignals.get(session.sessionId)?.busySinceMs || null;
    const words = window.ActiveModel.stateWords(state, { sinceMs, usedMs: SidebarModel.usedMs(session), nowMs, ago: (ms, now) => SidebarModel.ageText(ms, now) });
    return { state: state.state || 'ended', words: words || 'Running', st: state };
  }

  function buildRow(at, session, isRunning, nowMs) {
    const id = session.sessionId;
    const usedMs = SidebarModel.usedMs(session);
    const held = window.CardTexts?.of(id) || at.said.cards[id] || null;
    const text = isRunning ? window.ActiveModel.textInTime(held, usedMs) : held;
    const title = titleOf(session);
    // Without a text these words stand under "Where it stands" already.
    const said = at.isText ? at.said.words.find((one) => one.id === id)?.said || '' : '';
    const tree = Model.treeOf(session);
    const row = el('div', 'folder-session', { role: 'listitem' }, button('folder-session-name', title, null, { dir: 'auto' }));
    row.dataset.sessionId = id;
    const facts = el('div', 'folder-session-line');
    if (isRunning) {
      const { state, words, st } = stateLine(session, nowMs);
      row.dataset.state = state;
      facts.append(el('span', 'folder-state', { textContent: words }));
      row.append(facts);
      const now = window.ActiveModel.nowOf(st, text);
      for (const [part, label, line] of [['now', 'Now', now], ['next', 'Next', text?.next]]) {
        if (line) row.append(el('div', 'folder-line', { 'data-part': part }, el('span', 'folder-label', { textContent: label }), el('p', 'folder-words', { textContent: line, dir: 'auto' })));
      }
    } else {
      facts.append(el('span', 'folder-age', { textContent: Model.agoText(usedMs, nowMs) || 'not used yet' }));
      row.append(facts);
    }
    if (tree) facts.append(el('span', 'folder-tree', { textContent: `worktree ${tree}` }));
    if (session.archived) facts.append(el('span', 'folder-tree', { textContent: 'archived' }));
    const about = Model.aboutOf(session, { title, where: text?.where, said });
    if (about) facts.append(el('span', 'folder-about', { textContent: about, dir: 'auto' }));
    return row;
  }

  function drawRows(at) {
    const nowMs = Date.now();
    const isSearch = !!at.query.trim();
    const all = sessionsNow(isSearch);
    const { running, recent } = Model.arrange(all, (session) => !session.archived && isSessionRunning(session.sessionId));
    const has = (list) => (isSearch ? Model.foundIn(list, at.query, { ids: at.found || undefined, titleOf }) : list);
    const [works, rest] = [has(running), has(recent)];
    const shown = rest.slice(0, at.rows);
    const rows = [...works.map((session) => buildRow(at, session, true, nowMs)), ...shown.map((session) => buildRow(at, session, false, nowMs))];
    if (works.length && shown.length) rows[works.length].classList.add('is-first-recent');

    const drawn = rows.map((row) => row.outerHTML).join('\n');
    if (at.drawn.rows !== drawn) {
      at.drawn.rows = drawn;
      // The keyboard stays at the session it was at.
      const heldId = document.activeElement?.closest?.('.folder-session')?.dataset.sessionId;
      at.list.replaceChildren(...rows);
      if (heldId) at.list.querySelector(`[data-session-id="${CSS.escape(heldId)}"] button`)?.focus({ preventScroll: true });
    }
    const left = rest.length - shown.length;
    at.more.hidden = !left;
    at.more.textContent = `Show more (${left})`;
    at.search.hidden = !isSearch && all.length < 2;
    const total = works.length + rest.length;
    at.count.textContent = isSearch ? (total ? `${total} found` : at.isSearching ? 'Searching\u2026' : 'None found')
      : all.length ? (works.length ? `${works.length} running, ${all.length} in all` : Model.countText(all.length)) : 'None yet. What you type above starts the first one.';
  }

  const sessionOfRow = (target) => {
    const id = target.closest?.('.folder-session')?.dataset.sessionId;
    return id ? sessionMap.get(id) || sessionsNow(true).find((session) => session.sessionId === id) || null : null;
  };
  // Heard here once: the rows are made anew.
  viewer.addEventListener('click', (e) => {
    const session = sessionOfRow(e.target);
    // Who marks a text to copy it does not want to go away.
    if (session && !String(window.getSelection?.() || '').trim()) openFromRow(session);
  });
  viewer.addEventListener('contextmenu', (e) => {
    const session = sessionOfRow(e.target);
    if (!session) return;
    e.preventDefault();
    openSessionMenu(session, { x: e.clientX, y: e.clientY });
  });

  async function find(at) {
    const mine = ++at.asks;
    const query = at.query.trim();
    window.api.leaveSearch?.(PANEL + at.folder);
    if (!query) { at.found = null; at.isSearching = false; drawRows(at); return; }
    at.isSearching = true;
    drawRows(at);
    const every = Model.sessionsOf(cachedAllProjects, at.folder).map((session) => session.sessionId); // an earlier part of a work stands in the row of the work
    const ids = every.length ? await quiet(window.api.searchSessionIds(query, every, PANEL + at.folder)) : [];
    if (mine !== at.asks || at !== page) return;
    at.found = new Set((ids || []).map((id) => SessionChains.rowOf(id)));
    at.isSearching = false;
    drawRows(at);
    void ask(at);
  }

  // --- Files and Git ---

  const panelId = (at) => PANEL + at.folder;
  const folderOfPanel = (id) => (page && id === panelId(page) ? page.folder : '');
  const hasPanel = () => !!page && filePanelEl.parentElement === page.split;

  /** The file panel of the terminals stands beside the page while it shows this folder. */
  function showFiles(at) {
    if (hasPanel() && filePanelEl.classList.contains('open')) { putPanelBack(); return; }
    at.split.append(filePanelResizeHandle, filePanelEl);
    switchPanel(panelId(at));
    openFileBrowser(panelId(at), '', { root: at.folder, focus: true });
  }

  function putPanelBack() {
    if (!hasPanel()) return;
    terminalSplitEl.append(filePanelResizeHandle, filePanelEl);
    switchPanel(activeSessionId);
  }

  /** The active session is another one, and the panel was given its files (setActiveSession in app.js). */
  function screenChanged() { if (isOpen() && hasPanel()) switchPanel(panelId(page)); }

  // Main takes the folder of a repository from one of its sessions.
  const sessionForGit = (at) => sessionsNow(true).find((session) => session.type !== 'terminal' && Model.pageOf(session.projectPath) === session.projectPath);
  async function lookForGit(at) {
    const session = sessionForGit(at);
    const branch = session && await quiet(window.api.sessionBranch(session.sessionId));
    if (at === page) at.git.hidden = !branch;
  }
  /** How many files are not committed, of the whole repository: the page Changes shows them all. */
  async function lookForChanges(at) {
    const found = await quiet(window.api.folderChanges(at.folder));
    if (at !== page) return;
    at.changed = found?.count ? { projectId: found.id, folderPath: found.path } : null;
    at.changes.textContent = found?.count ? `Changes (${window.ChangesPageModel.filesText(found.count)})` : '';
    at.changes.hidden = !at.changed;
  }
  function showGit(at) {
    const session = sessionForGit(at);
    if (session) openPanelOver({ sessionId: null, title: `Git history of ${at.name}`, view: () => createGitGraphView({ sessionId: session.sessionId }) });
  }

  // --- On screen, and away ---

  function draw(at) {
    paint(at);
    at.box.refresh();
    drawStanding(at, { mayWait: true });
    drawRows(at);
  }

  function leaveOld() {
    if (!page) return;
    putPanelBack();
    kept.set(page.key, { scrollTop: page.scrollTop || 0, rows: page.rows });
    window.api.leaveSearch?.(PANEL + page.folder);
    page.box.leave();
    page = null;
  }

  function show(path) {
    const folder = Model.pageOf(path || page?.folder || '');
    if (!folder) return;
    globalThis.takeViewTurn?.(); // a session that opens late stays behind this
    closeCoveringViews({ focus: false });
    closeNoteGraph({ focus: false });
    const wasOpen = isOpen();
    const isNew = page?.key !== Model.pageKey(folder);
    if (isNew) {
      leaveOld();
      page = build(folder);
      viewer.replaceChildren(page.root);
    }
    if (!wasOpen) {
      hideAllViewers();
      if (activeTab === 'projects') hideProjectChrome();
      placeholder.style.display = 'none';
      terminalArea.style.display = 'none';
      viewer.style.display = 'flex';
    } else if (isNew) viewHistory.changed(); // it is told of pages that come and go
    draw(page);
    page.body.scrollTop = page.scrollTop || 0;
    if (!viewer.contains(document.activeElement)) page.box.field.focus({ preventScroll: true });
    showWindowTitle();
    const at = page;
    void ask(at).then(() => at === page && look(at));
    void lookForGit(at);
    void lookForChanges(at);
    if (at.query) void find(at);
  }

  function hide() {
    if (viewer.style.display === 'none') return;
    putPanelBack();
    viewer.style.display = 'none';
    showWindowTitle();
  }

  const closePage = () => quiet(closeMessages(new Set(['folder'])));
  /** One step back; opened first of all in this window there is none. */
  const leave = () => { if (viewHistory.can(-1)) goInViewHistory(-1); else void closePage(); };
  const open = (path) => show(path);
  function toggle(path) { if (isOpen() && page.key === Model.pageKey(path)) leave(); else open(path); }

  /** For the quick switcher: the page of each folder of the list. */
  function ways() {
    const seen = new Map();
    for (const { projectPath } of cachedProjects || []) {
      const path = projectPath && Model.pageOf(projectPath);
      if (path && !seen.has(Model.pageKey(path))) seen.set(Model.pageKey(path), { path, name: Model.leafOf(path), where: path });
    }
    return [...seen.values()].filter(({ path }) => Model.pageKey(path) !== (isOpen() ? page.key : null));
  }

  let isDue = false;
  /** The list is drawn again some times a second while much goes on: once per picture is enough. */
  function refresh() {
    if (!isOpen() || isDue) return;
    isDue = true;
    requestAnimationFrame(() => {
      isDue = false;
      if (!isOpen()) return;
      draw(page);
      lookAgain();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (!isOpen() || !(viewer.contains(e.target) || e.target === document.body)) return;
    e.preventDefault();
    if (e.repeat) return;
    ignoreHeldKey(); // held, it would go on into the terminal and interrupt the session
    leave();
  });

  setInterval(() => { if (isOpen() && document.visibilityState !== 'hidden') { drawStanding(page, { mayWait: true }); drawRows(page); lookAgain(); } }, LOOK_MS);

  window.api.onFolderText?.(({ folder, text } = {}) => {
    if (!isOpen() || Model.pageKey(folder) !== page.key) return;
    Object.assign(page.said, { isWriting: false }, text && { text });
    drawStanding(page, { mayWait: true });
  });
  window.api.onCardText?.((text) => {
    if (!isOpen() || !text?.sessionId) return;
    page.said.cards[text.sessionId] = text;
    drawRows(page);
  });
  window.api.onSettingsChanged?.((patch) => { if (isOpen() && patch && 'cardTexts' in patch) { page.lookedMs = 0; const at = page; void ask(at).then(() => at === page && look(at)); } });

  // --- The ways to it from the list ---

  /** The name in the band of a card. Only the words are the button: beside them a click opens the session. */
  function dressCard(card, path) {
    const name = card.querySelector('.session-folder');
    const words = name?.firstChild;
    if (!words || words.nodeType !== 3) return;
    const goes = button('card-project', '', null, { title: 'Open the page of this project' });
    goes.dataset.project = path;
    words.replaceWith(goes);
    goes.append(words);
  }

  // Heard before the card, whose click would bring its session on screen. The cards are drawn again over what is there.
  document.getElementById('sidebar-content')?.addEventListener('click', (e) => {
    const goes = e.target.closest?.('.card-project');
    if (!goes) return;
    e.preventDefault();
    e.stopPropagation();
    toggle(goes.dataset.project);
  }, true);

  // --- The tab Projects ---

  // It is for projects that were made by hand. Who has none has nothing on it: every folder is a project here.
  const TAB_KEY = 'hasMadeProjects';    // so that the tab stands there at once in the next window
  const projectsTab = document.querySelector('.sidebar-tab[data-tab="projects"]');
  function showProjectsTab(hasProjects) {
    projectsTab.hidden = !hasProjects && activeTab !== 'projects';
    localStorage.setItem(TAB_KEY, hasProjects ? '1' : '');
  }
  if (localStorage.getItem(TAB_KEY)) projectsTab.hidden = false;

  window.FolderPage = { showProjectsTab, open, toggle, show, hide, isOpen, folderNow, refresh, screenChanged, folderOfPanel, dressCard, ways };
})();
