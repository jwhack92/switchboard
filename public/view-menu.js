// The buttons beside the search in the Sessions list: the View menu (what the
// list shows), "+" for a Scratch session, and the menu of other things to start.
// The menus are plain data, so node can test them; the page part is at the end.
// Depends on: showContextMenu, PICONS (projects-view.js), ICONS (icons.js),
// startScratchSession, startScratchTerminal (scratch-session.js),
// showNewSessionPopover, showAddProjectDialog (dialogs.js), toggleGridView
// and WINDOW_SHORTCUTS (grid-view.js), openQuickSwitcher (quick-switcher.js), goInViewHistory
// (view-history.js), StartBox (start-box.js), SchedulesPage (schedules-page.js), isDialogOpen (dialogs.js), closeOpenMenus (open-menus.js), isMac (terminal-manager.js),
// isListedAbove, listedFolderName (sidebar.js),
// and app.js: the show* flags, sortedOrder, cachedAllProjects, refreshSidebar, loadProjects, scriptedRuns
(function () {
  'use strict';

  const SidebarModel = typeof window !== 'undefined' ? window.SidebarModel : require('./sidebar-model.js');

  const LABELS = { running: 'Running', pinned: 'Pinned', today: 'Today', archived: 'Archived' };
  const SCRIPTED = 'Scripted runs';
  const box = (inside) => `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="1.5" width="11" height="11" rx="2.5" stroke-width="1.2"/>${inside}</svg>`;
  const UNTICKED = box('');
  const TICKED = box('<path d="M4 7.2 6.2 9.4 10 4.9" stroke-width="1.8"/>');
  const GRID_ICON = '<svg width="14" height="14" stroke="currentColor" fill="none" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>';
  const WINDOW_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="13" height="12" rx="2"/><path d="M8 21h11a2 2 0 0 0 2-2V9"/></svg>';
  const SEARCH_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>';
  const QUESTION_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M12 8v4M12 15.5v.01"/></svg>';
  const AWAY_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  const MORE_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg>';

  const shortcut = (letter, mac) => `${mac ? 'Cmd' : 'Ctrl'}+Shift+${letter}`;

  /**
   * flags: { running, pinned, today, archived }. The items are for showContextMenu (projects-view.js).
   * scripted: { count, shown } of the runs of claude -p; a line only when there are any (scripted-runs.js).
   */
  function items(flags, act, { mac = false, scripted = null } = {}) {
    return [
      ...Object.entries(LABELS).map(([name, label]) => ({ label, checked: !!flags[name], icon: flags[name] ? TICKED : UNTICKED, onClick: () => act.toggle(name) })),
      ...(scripted && (scripted.count || scripted.shown)
        ? [{ label: SCRIPTED, checked: !!scripted.shown, icon: scripted.shown ? TICKED : UNTICKED, hint: String(scripted.count), title: 'Runs of claude -p or the Agent SDK', onClick: () => act.scripted() }] : []),
      { sep: true },
      { label: 'Session grid', icon: GRID_ICON, hint: shortcut('G', mac), onClick: () => act.overview() },
      { label: 'New window', icon: WINDOW_ICON, hint: shortcut('N', mac), onClick: () => act.newWindow() },
      { sep: true },
      // What otherwise only a key opens.
      { label: 'Quick switcher', icon: SEARCH_ICON, hint: shortcut('P', mac), onClick: () => act.switcher() },
      { label: 'Needs you', icon: QUESTION_ICON, hint: shortcut('A', mac), onClick: () => act.needsYou() },
      { label: 'Since you were away', icon: AWAY_ICON, hint: shortcut('S', mac), onClick: () => act.away() },
      { label: 'More', icon: MORE_ICON, submenu: [
        { label: 'Back', hint: `${mac ? 'Option' : 'Alt'}+Left`, onClick: () => act.back() },
        { label: 'Forward', hint: `${mac ? 'Option' : 'Alt'}+Right`, onClick: () => act.forward() },
        { sep: true },
        { label: 'Scheduled tasks', onClick: () => act.schedules() },
        { label: 'Sort the list now', onClick: () => act.resort() },
      ] },
    ];
  }

  /** Running and Pinned replace each other; the others combine with anything. */
  function toggle(flags, name) {
    const next = { ...flags, [name]: !flags[name] };
    if (next[name] && name === 'running') next.pinned = false;
    if (next[name] && name === 'pinned') next.running = false;
    return next;
  }

  function plusItems(act, { mac = false } = {}) {
    return [
      { label: 'New session with a first message…', hint: shortcut('B', mac), onClick: () => act.startField() },
      { label: 'New session in a folder…', onClick: () => act.pickFolder() },
      { label: 'New terminal', onClick: () => act.terminal() },
      { sep: true },
      { label: 'Add folder…', onClick: () => act.addFolder() },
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
    viewBtn.title = 'View' + (on.length ? ': ' + on.join(', ') : '');
  }
  api.paint = paint;

  /** ticked: the line that was just pressed. The keyboard stays on it. */
  function openViewMenu(ticked) {
    const menu = showContextMenu(items(flagsNow(), {
      // Open again: more than one can be ticked.
      toggle: (name) => { setFlags(toggle(flagsNow(), name)); openViewMenu(LABELS[name]); },
      scripted: () => { scriptedRuns.toggle(); openViewMenu(SCRIPTED); },
      overview: toggleGridView,
      newWindow: () => window.api.newWindow(),
      switcher: openQuickSwitcher,
      needsYou: WINDOW_SHORTCUTS.KeyA,
      away: WINDOW_SHORTCUTS.KeyS,
      back: () => goInViewHistory(-1),
      forward: () => goInViewHistory(1),
      schedules: () => window.SchedulesPage.open(),
      resort: () => {
        window.SidebarMotion?.letGo();    // the pointer is over the sidebar
        loadProjects({ resort: true });
      },
    }, { mac: isMac, scripted: scriptedNow() }), { anchor: viewBtn });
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
    addFolder: showAddProjectDialog,
    startField: () => window.StartBox.open(),
  }, { mac: isMac }), { anchor: newBtn });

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
