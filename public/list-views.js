// How the Sessions list is put together: grouped by folder, by state or not at
// all, and in which order. Each window has its own choice (View menu), which is
// there again after a reload and after a start of the app.
//
// The groups by folder are drawn by sidebar.js, the others here. Both have the
// same elements, so folding, the keys, the chips and the hold (sidebar-motion.js)
// know them all. The order by hand is list-hand.js's.
//
// The first part takes what it needs, so node can test it. The rest looks up when
// it is called: sidebarContent, projectsLoadedOnce, refreshSidebar (app.js),
// buildSessionItem, isSessionRunning, didNotOpen, listedFolderName (sidebar.js),
// stateForSession (signals-client.js), runsElsewhere, elsewhereState
// (session-elsewhere.js), buildRollup (sidebar-layout.js), sessionOnScreen
// (quick-switcher.js), SessionChains (session-chains.js), ListHand (list-hand.js), ListStays (list-stays.js).
(function () {
  'use strict';

  const SidebarModel = typeof window !== 'undefined' ? window.SidebarModel : require('./sidebar-model.js');

  const GROUPINGS = { folder: 'Folder', state: 'State', none: 'Nothing' };
  const ORDERS = { used: 'Last used', name: 'Name', hand: 'By hand' };
  const AS_EVER = { group: 'folder', order: 'used' };

  /** The groups by state, as they stand in the list. */
  const STATE_GROUPS = [
    { key: 'calls', title: 'Needs you', about: 'Sessions that ask you something, or that broke' },
    { key: 'works', title: 'Working', about: 'Sessions that work, or whose agents do' },
    { key: 'unread', title: 'Finished, not read yet', about: 'Sessions that finished something you have not looked at' },
    { key: 'quiet', title: 'Idle', about: 'Sessions that run and wait for what you type' },
    { key: 'aside', title: 'Set aside', about: 'Sessions you set aside until later' },
    { key: 'closed', title: 'Not running', about: 'Pinned sessions, and what a search or a filter found' },
  ];

  /**
   * Which of them a session is in. state: session-state.js's word for it. elsewhere: what it
   * does in another program ('busy', 'waiting', 'idle'), or null; unopened: its terminal did not start.
   */
  function stateGroupOf({ state, unopened = false, elsewhere = null }) {
    if (state === 'error' || state === 'attention' || unopened) return 'calls';
    if (state === 'long' || state === 'running') return 'works';
    if (state === 'ready') return 'unread';
    if (state === 'aside') return 'aside';
    if (state === 'idle') return 'quiet';
    if (elsewhere === null) return 'closed';
    return elsewhere === 'waiting' ? 'calls' : elsewhere === 'busy' ? 'works' : 'quiet';
  }

  const choiceFrom = (stored) => {
    let found = null;
    try { found = JSON.parse(stored); } catch { /* as ever */ }
    return {
      group: Object.hasOwn(GROUPINGS, found?.group) ? found.group : AS_EVER.group,
      order: Object.hasOwn(ORDERS, found?.order) ? found.order : AS_EVER.order,
    };
  };

  const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

  /**
   * The rows of one group in their order. rows: [{ id, name, usedMs, pri }]; pri: running and pinned ones go first.
   *   used  between two re-sorts the rows stay where they are, and a new one goes on top, but one that
   *         comes out of the Older fold at the end. prevIds: as last drawn, null: sort anew; wasOlder(id)
   *   hand  placeOf(id): where the user put it, undefined for one never moved, which goes on top
   * Rows that this leaves in one place (the same name, never moved) stay as they were drawn, or each use would swap them.
   */
  function orderRows(rows, { order, prevIds = null, wasOlder = () => false, placeOf = () => undefined }) {
    const used = (a, b) => b.pri - a.pri || b.usedMs - a.usedMs;
    const at = new Map((prevIds || []).map((id, i) => [id, i]));
    const by = (placeIn) => {
      const places = new Map(rows.map((row) => [row, placeIn(row.id)]));
      return (a, b) => (places.get(a) === places.get(b) ? 0 : places.get(a) - places.get(b));
    };
    const asDrawn = by((id) => at.get(id) ?? (prevIds && wasOlder(id) ? Infinity : -1));
    const first = order === 'name' ? (a, b) => byName.compare(a.name, b.name) : order === 'hand' ? by((id) => placeOf(id) ?? -1) : () => 0;
    return [...rows].sort((a, b) => first(a, b) || asDrawn(a, b) || used(a, b));
  }

  /** Folders by name. groupName(path): of the group of folders it stands under, if any; the group stands at its own name. */
  function orderFolders(paths, nameOf, groupName = () => '') {
    const names = new Map(paths.map((path) => [path, nameOf(path)]));
    const heads = new Map(paths.map((path) => [path, groupName(path) || names.get(path)]));
    return [...paths].sort((a, b) => byName.compare(heads.get(a), heads.get(b)) || byName.compare(names.get(a), names.get(b)));
  }

  /** What a row calls its folder: the last part, or all of it where two folders end in the same one. labels: Map path -> label. */
  function shortLabels(labels) {
    const count = new Map();
    const leaves = new Map([...labels].map(([path, label]) => [path, SidebarModel.splitFolderLabel(label).leaf]));
    for (const leaf of leaves.values()) count.set(leaf, (count.get(leaf) || 0) + 1);
    return new Map([...labels].map(([path, label]) => [path, count.get(leaves.get(path)) > 1 ? label : leaves.get(path)]));
  }

  const api = { GROUPINGS, ORDERS, STATE_GROUPS, stateGroupOf, choiceFrom, orderRows, orderFolders, shortLabels, byName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  // --- The page ---

  window.ListViews = api;
  const KEY = 'listView';
  // Every window writes the last choice, for a window that has none yet, and its own
  // under its number: after a start the windows are made in the same order.
  const LAST = 'listView.last';
  const ofWindow = (n) => `listView.${n}`;
  let windowId = null;
  let windowNumber = null;
  const numberIn = (windows) => windows.filter((w) => w.id < windowId).length;
  let choice = choiceFrom(sessionStorage.getItem(KEY) || localStorage.getItem(LAST));

  let drawnIds = new Map();    // group -> the ids of its rows as last drawn, for the order "last used"
  let olderOf = new Map();     // folder -> its sessions below the fold then
  let groupOf = new Map();     // session id -> the group by state it was last drawn in
  const folded = new Set();    // the heads that were folded when they left the list
  let isOtherGrouping = false;    // since the last draw

  const now = () => choice;

  function keep() {
    const text = JSON.stringify(choice);
    sessionStorage.setItem(KEY, text);
    localStorage.setItem(LAST, text);
    if (windowNumber !== null) localStorage.setItem(ofWindow(windowNumber), text);
  }

  /** From here on a session goes where it belongs, also the one on screen. */
  const forget = () => { drawnIds = new Map(); olderOf = new Map(); groupOf = new Map(); };

  function choose(change) {
    const next = { ...choice, ...change };
    if (next.group === choice.group && next.order === choice.order) return;
    if (next.order === 'hand' && choice.order !== 'hand') ListHand.begin();
    if (next.group !== choice.group) {
      noteFolded();
      isOtherGrouping = true;
    }
    choice = next;
    keep();
    forget();
    window.ViewMenu?.paint();
    if (projectsLoadedOnce) refreshSidebar({ resort: true });    // else the first draw takes it
  }

  /** app.js knows by now which window this is. windows: as get-window-info answers. */
  function knowWindow(id, windows) {
    windowId = id;
    windowNumber = numberIn(windows);
    if (sessionStorage.getItem(KEY)) return;
    const own = localStorage.getItem(ofWindow(windowNumber));
    if (own) choose(choiceFrom(own));
    sessionStorage.setItem(KEY, JSON.stringify(choice));
  }

  /**
   * One was closed, and those after it have another number now, also after the next start.
   * When all are closing this comes as well: then there is no window any more when it is due.
   */
  let renumber = null;
  function windowsChanged(windows) {
    clearTimeout(renumber);
    if (windowId === null || numberIn(windows) === windowNumber) return;
    renumber = setTimeout(() => {
      windowNumber = numberIn(windows);
      localStorage.setItem(ofWindow(windowNumber), JSON.stringify(choice));
    }, 2000);
  }

  /** The visible sessions of a group in their order. group: any name that stays the same; older: those of a folder below the fold. */
  function sorted(group, sessions, { resort, older = [] }) {
    if (window.SearchOrder?.isOn()) return window.SearchOrder.sessions(sessions);
    const rows = sessions.map((session) => ({
      session, id: session.sessionId, usedMs: SidebarModel.usedMs(session),
      pri: (isSessionRunning(session.sessionId) ? 2 : 0) + (session.starred ? 1 : 0),
      name: choice.order === 'name' ? SessionChains.nameOf(session) || '' : '',
    }));
    const before = olderOf.get(group) || [];
    const wasOlder = (id) => before.some((session) => session.sessionId === id);
    const done = orderRows(rows, { order: choice.order, prevIds: resort ? null : drawnIds.get(group) || null, wasOlder, placeOf: ListHand.places() });
    olderOf.set(group, older);
    drawnIds.set(group, done.map((row) => row.id));
    return done.map((row) => row.session);
  }

  const groupNow = (session) => stateGroupOf({
    state: SessionState.shownState(stateForSession(session)),
    unopened: didNotOpen(session.sessionId),
    elsewhere: runsElsewhere(session.sessionId) ? elsewhereState(session.sessionId) : null,
  });

  /** While a search or a filter is on nothing is folded: then as it was before. */
  const noteFolded = () => { for (const [id, isFolded] of window.ListStays.folded()) folded[isFolded ? 'add' : 'delete'](id); };

  function rowWithFolder(session, label, path) {
    const item = buildSessionItem(session);
    const folder = document.createElement('span');
    folder.className = 'session-folder';
    folder.textContent = label;
    folder.title = path;
    item.classList.add('names-folder');
    const hue = window.ActiveTop?.hueOf(path);    // the color of its project (active-top.js)
    if (hue) item.dataset.hue = String(hue);
    item.querySelector('.session-summary').after(folder);
    return item;
  }

  function buildStateGroup({ key, title, about }, rows, states, filtered) {
    const group = document.createElement('div');
    group.className = 'project-group state-group';
    group.id = 'list-' + key;
    const head = document.createElement('div');
    head.className = 'project-header state-header';
    head.id = 'ph-list-' + key;
    head.title = about;
    // Kept by the head on the page over every render: it needs nothing of this one.
    head.onclick = () => head.classList.toggle('collapsed');
    // While a search or a filter is on, a group that comes into the list is open: it may hold what was found.
    head.classList.toggle('collapsed', !filtered && folded.has(head.id));
    stampHtml(head, '<span class="arrow">&#9660;</span> <span class="project-name"></span> <span class="state-count"></span>');
    head.querySelector('.project-name').textContent = title;
    head.querySelector('.state-count').textContent = rows.length;
    head.append(buildRollup(states));
    const list = document.createElement('div');
    list.className = 'project-sessions';
    list.id = 'sessions-list-' + key;
    list.append(...rows);
    group.append(head, list);
    return group;
  }

  /**
   * The list when it is not grouped by folder. folders: [{ project, visible }], what the filters left of each.
   * A session whose state changes while it is on screen stays in its group until another one is,
   * but not under "Not running": opened there, it runs.
   */
  function build(folders, { resort, filtered = false }) {
    // All of them: one that goes now comes back as it was.
    noteFolded();
    const labels = new Map(folders.filter(({ visible }) => visible.length).map(({ project }) => [project.projectPath, listedFolderName(project.projectPath)]));
    const short = shortLabels(labels);
    const pathOf = new Map();
    for (const { project, visible } of folders) for (const session of visible) pathOf.set(session, project.projectPath);
    const row = (session) => rowWithFolder(session, short.get(pathOf.get(session)), pathOf.get(session));
    const all = [...pathOf.keys()];
    if (!all.length) return [];

    if (choice.group === 'none') {
      const list = document.createElement('div');
      list.className = 'project-sessions list-all';
      list.id = 'list-all';
      list.append(...sorted('all', all, { resort }).map(row));
      return [list];
    }

    const onScreen = sessionOnScreen();
    const members = new Map(STATE_GROUPS.map(({ key }) => [key, []]));
    const next = new Map();
    for (const session of all) {
      const id = session.sessionId;
      const was = id === onScreen ? groupOf.get(id) : null;
      const key = was && was !== 'closed' ? was : groupNow(session);
      next.set(id, key);
      members.get(key).push(session);
    }
    groupOf = next;
    return STATE_GROUPS.filter(({ key }) => members.get(key).length).map((group) => {
      const sessions = sorted('state ' + group.key, members.get(group.key), { resort });
      return buildStateGroup(group, sessions.map(row), sessions.map((session) => stateForSession(session).state), filtered);
    });
  }

  /** After a change of the grouping: what was folded in it before is folded again. root: the list about to be drawn. */
  function refold(root) {
    // A search or a filter that just ended did not see the heads that were not on the page: ListStays has to hear of them.
    if (isOtherGrouping || choice.group === 'state') window.ListStays.remember(folded);
    if (!isOtherGrouping) return;
    isOtherGrouping = false;
    for (const head of root.querySelectorAll('.project-header, .worktree-header')) if (!document.getElementById(head.id) && folded.has(head.id) && !head.closest('.closed')) head.classList.add('collapsed');
  }

  /** The folders in the order of the names the list shows. */
  const foldersByName = (paths, groupName) => orderFolders(paths, listedFolderName, groupName);

  /** Another session came on screen: the one before may go to its group now. */
  let owed = false;
  function screenChanged() {
    if (choice.group !== 'state' || owed) return;
    owed = true;
    // Not in the middle of the switch.
    setTimeout(() => { owed = false; if (projectsLoadedOnce) refreshSidebar({ reason: 'sessions' }); });
  }

  Object.assign(api, { now, choose, forget, knowWindow, windowsChanged, sorted, rowWithFolder, build, refold, foldersByName, screenChanged });
})();
