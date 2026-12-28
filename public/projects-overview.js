// projects-overview.js: all projects on one page, in the place of the terminal. The tab "Projects" opens it, and the
// Sessions list stays on the left. Each project is one row: what waits for the user, what runs, one line that says
// where it stands, and when something happened there last. A click opens its page (folder-page.js), + starts a session.
//
//   ProjectsOverview.open()      by the user, with the keyboard on it
//   ProjectsOverview.show()      as it was left: Back (view-history.js)
//   ProjectsOverview.showAgain() the same when the settings over it close: what the user asked for meanwhile still comes
//   ProjectsOverview.hide(), isOpen()
//   ProjectsOverview.refresh()   the lists were read or drawn again, or some time has passed
//   ProjectsOverview.paintTabs()     lights the tab of what is on screen
//
// Projects that were made by hand are rows too. Their row opens their own page, with the list of them on the left
// (projects-view.js), where everything is as it was.
//
// It draws what the Sessions list was drawn from and asks nobody how things are. A row is made anew when something in it
// is new. While the pointer moves over the rows none of them moves away from under it, and none is made anew between
// press and release.
//
// The line of a row is the text of its page (folder-texts.js), else what a model wrote for the card of the session used
// last, else the last words of that session. Those are read one after another, only for rows that can be seen. A new
// text costs something, so main begins only few for all windows, one after another (fullTill there). The switch and the
// limit of the cards count too.
//
// The rules are in projects-overview-model.js. Names and texts go in as text and never as HTML.
//
// Reads when called: makeWith, cleanDisplayName (utils.js), cachedProjects, cachedProjectTree, activeTab, openSessions,
// placeholder, terminalArea, sessionMap, showTab, projectsLoadedOnce (app.js), viewHistory, goInViewHistory, closeMessages,
// clickTab (view-history.js), hideAllViewers (plans-memory-view.js), closeCoveringViews, ignoreHeldKey (quick-switcher.js),
// closeNoteGraph, showWindowTitle (window-title.js), stateForSession, isSessionRunning, openSessionMenu, openHeaderMenu
// (sidebar.js), sessionSignals (signals-client.js), openFromRow (read-first.js), projectSessionsAll, isProjectSnoozed,
// showProjectMenu, selectProject, findTreeProject, showContextMenu, showNewProjectDialog, PICONS (projects-view.js),
// showAddProjectDialog, openFirstSession (dialogs.js), switcherProjects, launchInView (switcher-actions.js), samePathKey,
// snoozeWakeDescription, FolderPage, SessionChains, ActiveModel, CardTexts, SidebarModel, ProjectStars.
(function () {
  'use strict';

  const Model = window.ProjectsOverviewModel;
  const Pages = window.FolderPageModel;
  const viewer = document.getElementById('overview-viewer');
  if (!viewer) return;
  const el = (...args) => makeWith(...args); // utils.js

  const LOOK_MS = 60_000;           // between two looks at the last words of one project
  const TEXT_AGAIN_MS = 30 * 60_000; // before a text is asked for once more
  const STAYS_MS = 3000;            // who only passes through has none written
  const RESTS_MS = 8000;            // a pointer that has not moved for so long was left there
  const SCROLLED_MS = 150;
  const FULL_MOST_MS = 10 * 60_000; // main never says more: then the clock was set back

  const texts = new Map();     // key of a row → the text of its folder, or null
  const cards = new Map();     // id of a session → what was written for its card
  const said = new Map();      // id of a session → its last words
  const looks = new Map();     // key of a row → { usedMs, atMs, textMs }: up to when it was read, when, and when a text was asked for
  const drawn = new Map();     // key of a row → { el, row, sign, facts }
  let fullTillMs = 0;          // until then main begins no more texts
  let isTextOn = true;
  let isOlderOpen = false;
  let hadKey = null;           // the row that was opened last
  let scrollTop = 0;
  let openedMs = 0;
  let movedMs = 0;
  let isPressed = false;
  let isWaiting = false;       // something new is not drawn while the pointer is there

  const isOpen = () => viewer.style.display !== 'none';
  const quiet = (promise) => Promise.resolve(promise).catch((err) => { console.error('[projects-overview]', err); return null; });
  const titleOf = (session) => SessionChains.nameOf(session) || 'New session';
  const button = (className, text, onclick, more = {}) => el('button', className, { type: 'button', textContent: text, onclick, ...more });

  const list = el('div', 'overview-rows', { role: 'list', 'aria-label': 'Projects' });
  const olderList = el('div', 'overview-rows', { role: 'list', 'aria-label': 'Older projects', hidden: true });
  const fold = button('overview-fold', '', () => { isOlderOpen = !isOlderOpen; draw(); void ask(); });
  const empty = el('div', 'overview-empty', { hidden: true });
  const body = el('div', 'overview-body', { tabIndex: -1, role: 'region', 'aria-label': 'All projects' }, el('div', 'overview-column', {}, empty, list, fold, olderList));
  const menuBtn = button('overview-menu', '\u2026', () => showContextMenu([
    { label: 'Add folder\u2026', onClick: () => showAddProjectDialog() },
    { label: 'New project\u2026', onClick: () => showNewProjectDialog() },
  ], { anchor: menuBtn }), { 'aria-label': 'More', 'aria-haspopup': 'menu' });
  viewer.replaceChildren(el('div', 'folder-page', {},
    el('div', 'folder-head', {}, el('div', 'overview-title', {}, el('span', 'folder-kind', { textContent: 'Projects' }), menuBtn), button('ask-btn', 'Close', () => closePage())),
    body));

  // --- The rows ---

  /** The projects that were made by hand, as the model takes them. */
  const madeProjects = () => (cachedProjectTree?.projects || []).map((project) => ({
    id: project.id, name: project.name, root: project.root, folders: (project.folders || []).map(({ path }) => path), sessions: projectSessionsAll(project),
    away: project.status === 'done' ? 'Done' : isProjectSnoozed(project) ? `Set aside until ${snoozeWakeDescription(project.snoozedUntil)}` : '',
  }));

  const rowsNow = () => Model.rowsOf({
    folders: cachedProjects, made: madeProjects(), nowMs: Date.now(), tempFolder: window.api?.tempFolder, rowOf: SessionChains.rowOf,
    stateOf: (session) => stateForSession(session), isRunning: (id) => isSessionRunning(id), isStarred: (path) => ProjectStars.has(path),
  });

  const cardOf = (id) => window.CardTexts?.of(id) || cards.get(id) || null;
  const lineNow = (row) => Model.lineOf(row, {
    text: isTextOn ? texts.get(row.key) : null, card: row.newest && cardOf(row.newest.sessionId), said: row.newest ? said.get(row.newest.sessionId) : '', title: row.newest ? titleOf(row.newest) : '',
  });

  const liveOf = ({ session, state }, nowMs) => ({
    id: session.sessionId, state: state.state || 'ended', title: titleOf(session),
    words: window.ActiveModel.stateWords(state, { sinceMs: sessionSignals.get(session.sessionId)?.busySinceMs || null, usedMs: SidebarModel.usedMs(session), nowMs, ago: (ms, now) => SidebarModel.ageText(ms, now) }) || 'Running',
  });

  /** All that a row shows, so that it is made anew only when something of it is another. */
  function factsOf(row, nowMs) {
    const { shown, more } = Model.shownLive(row.live);
    const live = shown.map((one) => liveOf(one, nowMs));
    const line = lineNow(row);
    // The name of the session stands over its words already when it runs.
    const from = line?.session && !live.some(({ id }) => id === line.session.sessionId) ? { id: line.session.sessionId, title: titleOf(line.session) } : null;
    const when = [Pages.agoText(row.usedMs, nowMs) || 'not used yet', row.works > 1 && `${row.works} running`, row.away, row.isMissing && 'the folder is gone'].filter(Boolean).join(' \u00b7 ');
    return { name: row.name, parent: row.parent, when, canStart: !row.isMissing, live, more, line: line && { part: line.part || '', label: line.label || '', text: line.text, from } };
  }

  function buildRow(row, facts) {
    const { name, parent, when, canStart, live, more, line } = facts;
    const says = el('div', 'overview-says');
    for (const { id, state, title, words } of live) {
      const one = el('div', 'overview-live', {}, el('span', 'folder-state', { textContent: words }), button('overview-session', title, null, { dir: 'auto' }));
      one.dataset.sessionId = id;
      one.dataset.state = state;
      says.append(one);
    }
    if (more) says.append(el('div', 'overview-more', { textContent: `and ${more} more` }));
    if (line && (line.text || line.from)) {
      const from = line.from && button('overview-session', line.from.title, null, { dir: 'auto' });
      const one = el('div', 'folder-line', {}, el('span', 'folder-label', { textContent: line.label || 'Last' }),
        el('p', 'overview-line', {}, from, line.text ? el('span', 'overview-words', { textContent: line.text, dir: 'auto' }) : null));
      one.dataset.part = line.part || 'last';
      if (line.from) one.dataset.sessionId = line.from.id;
      says.append(one);
    }
    const start = canStart && button('overview-start', '', null, { title: `New session in ${name}`, innerHTML: PICONS.plus(14) });
    const place = parent ? el('span', 'overview-parent', { textContent: `${parent}/` }) : null;
    const it = el('div', 'overview-row', { role: 'listitem' },
      el('div', 'overview-what', {},
        el('div', 'overview-names', {}, el('span', 'overview-mark', { 'aria-hidden': 'true' }), el('button', 'overview-name', { type: 'button', dir: 'auto' }, place, el('span', '', { textContent: name })), start || null),
        el('div', 'overview-when', { textContent: when })),
      says);
    it.dataset.key = row.key;
    return it;
  }

  /** Not so long ago. A clock that was set back does not make it last. */
  const isWithin = (ms, span) => Math.abs(Date.now() - ms) < span;
  const isHeld = () => isWithin(movedMs, RESTS_MS) && (list.matches(':hover') || olderList.matches(':hover'));

  /** The facts of a row under the pointer: its height stays, and so all under it, and each session stays on its line, also one that ended. */
  function heldFacts(row, facts, was, nowMs) {
    const live = was.live.map((had) => {
      const one = row.live.find(({ session }) => session.sessionId === had.id);
      return one ? liveOf(one, nowMs) : { ...had, state: 'ended', words: 'Ended' };
    });
    const looks = ({ live: lines, more, line }) => JSON.stringify([lines.map(({ id }) => id), !!more, line]);
    if (looks(facts) !== looks(was)) isWaiting = true;
    return { ...facts, live, more: was.more && (facts.more || was.more), line: was.line };
  }

  const shownKeys = (at) => [...at.children].map((one) => one.dataset.key);

  /** gone: keys of rows that stay for as long as the pointer is there. */
  function fill(at, rows, held, nowMs, gone) {
    const elements = rows.map((row) => {
      const was = drawn.get(row.key);
      if (gone.has(row.key)) return was.el;
      let facts = factsOf(row, nowMs);
      if (held && was) facts = heldFacts(row, facts, was.facts, nowMs);
      const sign = JSON.stringify(facts);
      if (was?.sign === sign) { was.row = row; return was.el; }
      const it = buildRow(row, facts);
      if (was?.el.parentElement === at) at.replaceChild(it, was.el);
      drawn.set(row.key, { el: it, row, sign, facts });
      return it;
    });
    if (elements.length !== at.children.length || elements.some((one, i) => at.children[i] !== one)) at.replaceChildren(...elements);
    rows.forEach((row, i) => window.FolderPage.paint(elements[i].querySelector('.overview-mark'), row.path));
  }

  /** Where the keyboard is in the rows, or null. A row that is made anew or goes to the other list loses it. */
  function keyboardNow() {
    const at = document.activeElement;
    const key = body.contains(at) && at.closest('.overview-row')?.dataset.key;
    return key ? { at, key, sessionId: at.closest('.overview-live, .folder-line')?.dataset.sessionId, isStart: at.classList.contains('overview-start') } : null;
  }
  function keepKeyboard(had) {
    if (!had || (document.activeElement === had.at && had.at.isConnected)) return;
    const row = drawn.get(had.key)?.el;
    const line = had.sessionId && [...(row?.querySelectorAll('.overview-live, .folder-line') || [])].find((one) => one.dataset.sessionId === had.sessionId);
    const to = row?.contains(had.at) ? had.at : line?.querySelector('.overview-session') || (had.isStart && row?.querySelector('.overview-start')) || row?.querySelector('.overview-name');
    (to || body).focus({ preventScroll: true });
  }

  function draw() {
    if (isPressed) { isWaiting = true; return; }
    const nowMs = Date.now();
    const held = isHeld();
    const had = keyboardNow();
    const gone = new Set();
    isWaiting = false;
    let { rows, older } = rowsNow();
    if (held) {
      // One that is gone, or that would go below the fold or come out of it, does so when the pointer has left. What is new comes last.
      const [upper, lower] = [shownKeys(list), shownKeys(olderList)];
      const shown = new Set([...upper, ...lower]);
      const byKey = new Map([...rows, ...older].map((row) => [row.key, row]));
      const stay = (key) => { if (!byKey.has(key)) gone.add(key); return byKey.get(key) || drawn.get(key).row; };
      const isNew = ({ key }) => !shown.has(key);
      const now = [...upper.map(stay), ...(olderList.matches(':hover') ? [] : rows.filter(isNew))]; // over the older ones it would push them down
      const nowOlder = [...lower.map(stay), ...older.filter(isNew)];
      const order = (some) => some.map(({ key }) => key).join('\n');
      if (order(now) !== order(rows) || order(nowOlder) !== order(older)) isWaiting = true;
      [rows, older] = [now, nowOlder];
    }
    fill(list, rows, held, nowMs, gone);
    fold.hidden = !older.length;
    fold.textContent = `Older \u00b7 ${older.length} project${older.length === 1 ? '' : 's'}`;
    fold.setAttribute('aria-expanded', String(isOlderOpen));
    olderList.hidden = !isOlderOpen || !older.length;
    fill(olderList, isOlderOpen ? older : [], held, nowMs, gone);
    const stays = new Set([...shownKeys(list), ...shownKeys(olderList)]);
    for (const key of [...drawn.keys()]) if (!stays.has(key)) drawn.delete(key);
    keepKeyboard(had);
    empty.hidden = !!(rows.length || older.length);
    if (!empty.hidden) {
      const isRead = typeof projectsLoadedOnce === 'undefined' || projectsLoadedOnce;
      const text = isRead ? 'No projects yet' : 'Reading the sessions on this computer\u2026';
      if (empty.dataset.says !== text) {
        empty.dataset.says = text;
        empty.replaceChildren(el('p', '', { textContent: text }), ...(isRead ? [button('ask-btn', 'Add folder\u2026', () => showAddProjectDialog())] : []));
      }
    }
  }

  // --- Where each stands ---

  /** What main has already, of all rows at once: nothing is read or written for that. */
  async function ask() {
    const rows = [...drawn.values()].map(({ row }) => row);
    if (!rows.length) return;
    const answer = await quiet(window.api.folderTexts?.({ folders: rows.map((row) => ({ folder: row.path, ids: row.newest ? [row.newest.sessionId] : [] })) }));
    if (!answer?.ok) return;
    isTextOn = answer.isOn;
    rows.forEach(({ key }, i) => {
      const one = answer.folders[i];
      texts.set(key, one?.text || null); // main answers for so many at most: the others are not asked for again and again
      for (const [id, text] of Object.entries(one?.cards || {})) cards.set(id, text);
    });
    if (!isOpen()) return;
    draw();
    void read();
  }

  function isSeen(one) {
    const [at, view] = [one.getBoundingClientRect(), body.getBoundingClientRect()];
    return at.bottom > view.top && at.top < view.bottom;
  }

  /** The next row on screen with something to read, or null: { row, mayWrite }. First all last words, then the texts. */
  function nextToRead() {
    const nowMs = Date.now();
    const mayWrite = isTextOn && !isWithin(openedMs, STAYS_MS) && (nowMs >= fullTillMs || fullTillMs - nowMs > FULL_MOST_MS);
    const inView = [...list.children, ...(isOlderOpen ? olderList.children : [])].filter(isSeen).map((one) => drawn.get(one.dataset.key)?.row).filter((row) => row?.newest);
    const isBehind = (row) => Model.isBehind(row, isTextOn ? texts.get(row.key) : null);
    const wantsWords = (row) => {
      const look = looks.get(row.key);
      const lastMs = SidebarModel.usedMs(row.newest);
      if (look && (look.usedMs >= lastMs || isWithin(look.atMs, LOOK_MS))) return false;
      return isBehind(row) && Model.isBehind(row, cardOf(row.newest.sessionId));
    };
    const words = inView.find(wantsWords);
    if (words) return { row: words, mayWrite: false };
    const text = mayWrite && inView.find((row) => !olderList.contains(drawn.get(row.key).el) && isBehind(row) && !isWithin(looks.get(row.key)?.textMs, TEXT_AGAIN_MS));
    return text ? { row: text, mayWrite: 'few' } : null;
  }

  let isReading = false;
  async function read() {
    if (isReading) return;
    isReading = true;
    try {
      for (let next; isOpen() && document.visibilityState !== 'hidden' && (next = nextToRead());) {
        const { row, mayWrite } = next;
        const ids = (mayWrite ? Pages.tellingOf(row.sessions).slice(0, 5) : [row.newest]).map(({ sessionId }) => sessionId);
        const nowMs = Date.now();
        const { textMs } = looks.get(row.key) || {};
        looks.set(row.key, { usedMs: SidebarModel.usedMs(row.newest), atMs: nowMs, textMs: mayWrite ? nowMs : textMs });
        const answer = await quiet(window.api.folderTextLook?.({ folder: row.path, name: row.name, ids, mayWrite }));
        if (!answer?.ok) continue;
        for (const one of answer.words) said.set(one.id, one.said);
        if (mayWrite) {
          fullTillMs = answer.fullTillMs || 0;
          if (fullTillMs && !answer.isWriting) looks.get(row.key).textMs = textMs; // not begun: its turn comes
        }
        if (isOpen() && answer.words.length) draw();
      }
    } finally {
      isReading = false;
    }
  }

  // --- What a click does ---

  const rowAt = (target) => drawn.get(target.closest?.('.overview-row')?.dataset.key)?.row || null;
  const sessionAt = (target) => sessionMap.get(target.closest?.('.overview-live, .folder-line')?.dataset.sessionId) || null;

  /** A project made by hand that was deleted. Under the pointer its row stays for a moment, and does nothing any more. */
  const isDeleted = (row) => row.kind === 'made' && !findTreeProject(row.id);

  /** Its page. The overview is a place of its own, also when it was on screen for a moment only. */
  function openRow(row) {
    hadKey = row.key;
    void quiet(viewHistory.during(() => {
      if (row.kind === 'folder') return window.FolderPage.open(row.path);
      clickTab('projects');
      return selectProject(row.id, { tab: 'overview' });
    }));
  }

  /** The folder of a row as the Sessions list has it. */
  const folderOf = (row) => cachedProjects.find(({ projectPath }) => projectPath && samePathKey(projectPath) === samePathKey(row.path)) || { projectPath: row.path, sessions: row.sessions };

  /** As the + of that folder in the Sessions list: with its settings, and without a question. */
  let isStarting = false;
  async function start(row) {
    if (isStarting) return;
    isStarting = true;
    try {
      // A project made by hand can start in this folder too, and stands in the switcher in its place.
      const entry = switcherProjects().find(({ key, target }) => (row.kind === 'made' ? key === `project:${row.id}` : key.startsWith('folder:') && samePathKey(target.projectPath) === samePathKey(row.path)));
      await quiet(entry ? entry.run() : launchInView(() => openFirstSession(folderOf(row))));
    } finally {
      isStarting = false;
    }
  }

  // Heard here once: the rows are made anew.
  body.addEventListener('click', (e) => {
    const row = rowAt(e.target);
    if (!row) return;
    const session = e.target.closest('.overview-session') && sessionAt(e.target);
    if (session) { hadKey = row.key; void quiet(openFromRow(session)); return; }
    if (isDeleted(row)) return;
    if (e.target.closest('.overview-start')) { void start(row); return; }
    // Who marks a text to copy it does not want to go away.
    if (!String(window.getSelection?.() || '').trim()) openRow(row);
  });
  body.addEventListener('contextmenu', (e) => {
    const row = rowAt(e.target);
    if (!row) return;
    e.preventDefault();
    const at = { x: e.clientX, y: e.clientY };
    const session = sessionAt(e.target);
    if (session) { openSessionMenu(session, at); return; }
    if (isDeleted(row)) return;
    if (row.kind === 'made') { showProjectMenu(findTreeProject(row.id), at); return; }
    openHeaderMenu(folderOf(row), at);
  });
  body.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const names = body.querySelectorAll('.overview-name');
    const at = [...names].indexOf(e.target.closest('.overview-row')?.querySelector('.overview-name'));
    const to = names[at < 0 ? (step > 0 ? 0 : -1) : at + step];
    if (!to) return;
    e.preventDefault();
    to.focus();
  });
  body.addEventListener('pointermove', () => { movedMs = Date.now(); }, { passive: true });
  body.addEventListener('pointerdown', () => { isPressed = true; });
  // The click comes right after the release, on the element that was pressed. What it does can draw at once.
  body.addEventListener('click', () => { isPressed = false; }, true);
  const release = () => { if (isPressed) setTimeout(() => { isPressed = false; if (isWaiting && isOpen()) draw(); }, 0); };
  for (const end of ['pointerup', 'pointercancel']) document.addEventListener(end, release, true);
  body.addEventListener('pointerleave', () => { movedMs = 0; if (isWaiting && isOpen()) draw(); });
  let scrollTimer = 0;
  body.addEventListener('scroll', () => {
    if (!isOpen()) return;
    scrollTop = body.scrollTop;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => void read(), SCROLLED_MS);
  }, { passive: true });

  // --- On screen, and away ---

  let stayTimer = 0;
  function show({ isAgain = false } = {}) {
    if (!isAgain) globalThis.takeViewTurn?.(); // a session that opens late stays behind this
    closeCoveringViews({ focus: false });
    closeNoteGraph({ focus: false });
    if (activeTab !== 'sessions') showTab('sessions', { isUnder: true }); // app.js
    if (!isOpen()) {
      hideAllViewers();
      placeholder.style.display = 'none';
      terminalArea.style.display = 'none';
      viewer.style.display = 'flex';
      openedMs = Date.now();
    }
    draw();
    body.scrollTop = scrollTop;
    if (!viewer.contains(document.activeElement)) (drawn.get(hadKey)?.el.querySelector('.overview-name') || body).focus({ preventScroll: true });
    showWindowTitle();
    paintTabs();
    void ask();
    clearTimeout(stayTimer);
    stayTimer = setTimeout(() => void read(), STAYS_MS);
  }

  /** By the user: from its top. */
  function open() {
    if (!isOpen()) { scrollTop = 0; hadKey = null; }
    show();
  }

  function hide() {
    if (!isOpen()) return;
    viewer.style.display = 'none';
    clearTimeout(stayTimer);
    isPressed = false;
    movedMs = 0; // opened again it is in the order of then
    showWindowTitle();
  }

  const closePage = () => quiet(closeMessages(new Set(['projects', 'folder', 'project'])));

  let isDue = false;
  /** The list is drawn again some times a second while much goes on: once per picture is enough. */
  function refresh() {
    if (!isOpen() || isDue) return;
    isDue = true;
    requestAnimationFrame(() => {
      isDue = false;
      if (!isOpen()) return;
      draw();
      if ([...drawn.keys()].some((key) => !texts.has(key))) void ask(); else void read();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (!isOpen() || !(viewer.contains(e.target) || e.target === document.body)) return;
    e.preventDefault();
    if (e.repeat) return;
    ignoreHeldKey(); // held, it would go on into the terminal and interrupt the session
    if (viewHistory.can(-1)) goInViewHistory(-1); else void closePage();
  });

  // Its end also says whether there is room for the next one: the pages go on from here.
  window.api.onFolderText?.(({ folder, how, text, fullTillMs: tillMs = 0 } = {}) => {
    if (!folder) return;
    const key = Pages.pageKey(folder);
    for (const [rowKey, { row }] of drawn) {
      if (Pages.pageKey(row.path) !== key) continue;
      if (text) texts.set(rowKey, text);
      if (how === 'held' && looks.has(rowKey)) looks.get(rowKey).textMs = undefined; // nothing was sent: its turn comes again
    }
    fullTillMs = tillMs;
    if (how !== 'held') refresh();
  });
  window.api.onCardText?.((text) => { if (text?.sessionId && isOpen()) { cards.set(text.sessionId, text); refresh(); } });
  window.api.onSettingsChanged?.((patch) => { if (isOpen() && patch && 'cardTexts' in patch) void ask(); });

  // --- The tab ---

  /** The page of a project is a part of the projects, but not beside the list of the notes or the plans. */
  function paintTabs() {
    const isHere = isOpen() || !!window.FolderPage?.isOpen();
    const lit = isHere && activeTab === 'sessions' ? 'projects' : activeTab;
    for (const tab of document.querySelectorAll('.sidebar-tab')) {
      const isLit = tab.dataset.tab === lit;
      if (tab.classList.contains('active') === isLit) continue;
      tab.classList.toggle('active', isLit);
      tab.ariaCurrent = isLit ? 'page' : null;
    }
  }
  // Both pages come and go by their own ways, and settings cover them and give them back.
  const observer = new MutationObserver(paintTabs);
  for (const one of [viewer, document.getElementById('folder-viewer')]) if (one) observer.observe(one, { attributes: true, attributeFilter: ['style'] });

  window.ProjectsOverview = { open, show, showAgain: () => show({ isAgain: true }), hide, isOpen, refresh, paintTabs };
})();
