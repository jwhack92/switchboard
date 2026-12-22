// The buttons beside the search in the Sessions list: the View menu (what the
// list shows), "+" for a Scratch session, and the menu of other things to start.
// The menus are plain data, so node can test them; the page part is at the end.
// Depends on: showContextMenu, PICONS (projects-view.js), ICONS (icons.js),
// startScratchSession, startScratchTerminal (scratch-session.js),
// showNewSessionPopover, showAddProjectDialog (dialogs.js), toggleGridView
// (grid-view.js), isDialogOpen (dialogs.js), closeOpenMenus (open-menus.js), isMac (terminal-manager.js),
// isListedAbove, listedFolderName (sidebar.js),
// and app.js: the show* flags, sortedOrder, cachedAllProjects, refreshSidebar, loadProjects, scriptedRuns
(function () {
  'use strict';

  const SidebarModel = typeof window !== 'undefined' ? window.SidebarModel : require('./sidebar-model.js');
  const { GROUPINGS, ORDERS } = typeof window !== 'undefined' ? window.ListViews : require('./list-views.js');

  const LABELS = { running: 'Running', pinned: 'Pinned', today: 'Today', archived: 'Archived' };
  const SCRIPTED = 'Scripted runs';
  const box = (inside) => `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="1.5" width="11" height="11" rx="2.5" stroke-width="1.2"/>${inside}</svg>`;
  const UNTICKED = box('');
  const TICKED = box('<path d="M4 7.2 6.2 9.4 10 4.9" stroke-width="1.8"/>');
  const round = (inside) => `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor"><circle cx="7" cy="7" r="5.5" stroke-width="1.2"/>${inside}</svg>`;
  const NOT_CHOSEN = round('');
  const CHOSEN = round('<circle cx="7" cy="7" r="2.6" fill="currentColor" stroke="none"/>');
  const GRID_ICON = '<svg width="14" height="14" stroke="currentColor" fill="none" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>';
  const WINDOW_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="13" height="12" rx="2"/><path d="M8 21h11a2 2 0 0 0 2-2V9"/></svg>';
  const RESORT_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>';

  const tick = (label, checked, onClick) => ({ label, icon: checked ? TICKED : UNTICKED, checked: !!checked, role: 'menuitemcheckbox', onClick });
  const shortcut = (letter, mac) => `${mac ? 'Cmd' : 'Ctrl'}+Shift+${letter}`;

  /**
   * flags: { running, pinned, today, archived }. The items are for showContextMenu (projects-view.js).
   * scripted: { count, shown } of the runs of claude -p; a line only when there are any (scripted-runs.js).
   * view: { group, order }, how the list is put together (list-views.js).
   */
  function items(flags, act, { mac = false, scripted = null, view = { group: 'folder', order: 'used' } } = {}) {
    const oneOf = (part, labels) => Object.entries(labels).map(([name, label]) => (
      { label, icon: view[part] === name ? CHOSEN : NOT_CHOSEN, checked: view[part] === name, role: 'menuitemradio', onClick: () => act.choose(part, name) }));
    return [
      ...Object.entries(LABELS).map(([name, label]) => tick(label, flags[name], () => act.toggle(name))),
      ...(scripted && (scripted.count || scripted.shown)
        ? [{ ...tick(SCRIPTED, scripted.shown, () => act.scripted()), hint: String(scripted.count), title: 'Runs of claude -p or the Agent SDK' }] : []),
      { head: 'Group by' },
      ...oneOf('group', GROUPINGS),
      { head: 'Order' },
      ...oneOf('order', ORDERS),
      { sep: true },
      { label: 'Session overview', icon: GRID_ICON, hint: shortcut('G', mac), onClick: () => act.overview() },
      { label: 'New window', icon: WINDOW_ICON, hint: shortcut('N', mac), onClick: () => act.newWindow() },
      { label: 'Re-sort now', icon: RESORT_ICON, onClick: () => act.resort() },
    ];
  }

  /** Running and Pinned replace each other; the others combine with anything. */
  function toggle(flags, name) {
    const next = { ...flags, [name]: !flags[name] };
    if (next[name] && name === 'running') next.pinned = false;
    if (next[name] && name === 'pinned') next.running = false;
    return next;
  }

  function plusItems(act) {
    return [
      { label: 'New session in a project…', onClick: () => act.pickFolder() },
      { label: 'New terminal', onClick: () => act.terminal() },
      { label: 'Add project…', onClick: () => act.addProject() },
    ];
  }

  /**
   * Which folder a new session goes to. folders: [{ name, open, lastUsedMs }],
   * in the order of the list; open: something of it stands above the fold.
   */
  function folderItems(folders, nowMs, pick) {
    const item = (folder) => ({ label: folder.name, onClick: () => pick(folder) });
    const isRecent = (folder) => nowMs - folder.lastUsedMs <= SidebarModel.RECENT_CLOSED_MS;
    const closed = folders.filter((folder) => !folder.open).sort((a, b) => b.lastUsedMs - a.lastUsedMs);
    const others = closed.filter((folder) => !isRecent(folder)).map(item);
    const parts = [
      folders.filter((folder) => folder.open).map(item),
      closed.filter(isRecent).map(item),
      others.length ? [{ label: 'Other folders', submenu: others }] : [],
    ].filter((part) => part.length);
    if (!parts.length) return [{ label: 'No folder yet', disabled: true }];
    return parts.flatMap((part, i) => (i ? [{ sep: true }, ...part] : part));
  }

  /** By code: the letter in e.key follows the keyboard layout and Caps Lock. */
  function isScratchKey(e, mac) {
    return e.code === 'KeyT' && !!(mac ? e.metaKey : e.ctrlKey) && e.shiftKey && !e.altKey;
  }

  const api = { items, toggle, plusItems, folderItems, isScratchKey };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  // --- The page ---

  window.ViewMenu = api;
  const viewBtn = document.getElementById('view-menu-btn');
  const plusBtn = document.getElementById('new-tmp-btn');
  const newBtn = document.getElementById('new-menu-btn');

  const flagsNow = () => ({ running: showRunningOnly, pinned: showStarredOnly, today: showTodayOnly, archived: showArchived });

  function setFlags(flags) {
    showRunningOnly = flags.running;
    showStarredOnly = flags.pinned;
    showTodayOnly = flags.today;
    showArchived = flags.archived;
    paint();
    refreshSidebar({ resort: true });
  }

  const scriptedNow = () => ({ count: scriptedRuns.count, shown: scriptedRuns.isShown() });

  /** What is left out of the list must be seen without opening the menu. */
  function paint() {
    const flags = flagsNow();
    const on = Object.keys(LABELS).filter((name) => flags[name]).map((name) => LABELS[name]);
    if (scriptedRuns.isShown()) on.push(SCRIPTED);
    viewBtn.classList.toggle('active', on.length > 0);
    const { group, order } = window.ListViews.now();
    const how = [group === 'folder' ? '' : group === 'state' ? 'grouped by state' : 'not grouped',
      order === 'used' ? '' : order === 'name' ? 'by name' : 'in the order made by hand'].filter(Boolean).join(', ');
    viewBtn.title = 'View' + (on.length ? ': ' + on.join(', ') : '') + (how ? `. The list is ${how}` : '');
  }
  api.paint = paint;

  /** ticked: the line that was just pressed. The keyboard stays on it. */
  function openViewMenu(ticked) {
    const menu = showContextMenu(items(flagsNow(), {
      // Open again: more than one can be ticked.
      toggle: (name) => { setFlags(toggle(flagsNow(), name)); openViewMenu(LABELS[name]); },
      scripted: () => { scriptedRuns.toggle(); openViewMenu(SCRIPTED); },
      choose: (part, name) => { window.ListViews.choose({ [part]: name }); openViewMenu((part === 'group' ? GROUPINGS : ORDERS)[name]); },
      overview: toggleGridView,
      newWindow: () => window.api.newWindow(),
      resort: () => {
        window.SidebarMotion?.letGo();    // the pointer is over the sidebar
        window.ListViews.forget();
        loadProjects({ resort: true });
      },
    }, { mac: isMac, scripted: scriptedNow(), view: window.ListViews.now() }), { anchor: viewBtn });
    if (ticked) [...menu.querySelectorAll('.ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === ticked)?.focus({ preventScroll: true });
  }

  function foldersInOrder() {
    const at = new Map(sortedOrder.map((entry, i) => [entry.projectPath, i]));
    const place = (project) => at.get(project.projectPath) ?? sortedOrder.length;
    return [...cachedAllProjects].sort((a, b) => place(a) - place(b)).map((project) => ({
      name: listedFolderName(project.projectPath),
      open: project.sessions.some((s) => !s.archived && isListedAbove(s)),
      lastUsedMs: Math.max(0, ...project.sessions.map((s) => new Date(s.modified).getTime() || 0)),
      project,
    }));
  }

  viewBtn.onclick = () => openViewMenu();
  plusBtn.title = `New Scratch session (${shortcut('T', isMac)})`;
  // Not for the second click of a double click: that would start two.
  plusBtn.onclick = (e) => { if (e.detail < 2) startScratchSession(); };
  newBtn.onclick = () => showContextMenu(plusItems({
    pickFolder: () => showContextMenu(folderItems(foldersInOrder(), Date.now(), ({ project }) => showNewSessionPopover(project, newBtn)), { anchor: newBtn }),
    terminal: startScratchTerminal,
    addProject: showAddProjectDialog,
  }), { anchor: newBtn });

  /** Answers whether the key was this one. From the page and from every terminal. */
  api.handleScratchKey = (e) => {
    if (!isScratchKey(e, isMac)) return false;
    if (e.type === 'keydown') {
      e._handled = true;
      e.preventDefault();
      // A key held down starts one. Not over a dialog: its keys are its own.
      if (!e.repeat && !isDialogOpen()) { closeOpenMenus(); startScratchSession(); }
    }
    return true;
  };
})();
