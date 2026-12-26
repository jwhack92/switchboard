// The buttons beside the search in the Sessions list: the View menu (what the
// list shows), "+" for a Scratch session, and the menu of other things to start.
// The menus are plain data, so node can test them; the page part is at the end.
// Depends on: showContextMenu, PICONS (projects-view.js), ICONS (icons.js),
// startScratchSession, startScratchTerminal (scratch-session.js), openMessageAll (message-all-view.js),
// showNewSessionPopover, showAddProjectDialog (dialogs.js), toggleGridView
// and WINDOW_SHORTCUTS (grid-view.js), openQuickSwitcher (quick-switcher.js), goInViewHistory (view-history.js),
// StartBox (start-box.js), StartSets (start-sets.js), CloudSessions (cloud-sessions.js), SchedulesPage (schedules-page.js), isDialogOpen (dialogs.js), closeOpenMenus (open-menus.js), AppKeys (app-keys.js), CardTextsSwitch (card-texts-switch.js),
// isListedAbove, listedFolderName (sidebar.js),
// and app.js: the show* flags, sortedOrder, cachedAllProjects, refreshSidebar, loadProjects, scriptedRuns
(function () {
  'use strict';

  const SidebarModel = typeof window !== 'undefined' ? window.SidebarModel : require('./sidebar-model.js');
  const { GROUPINGS, ORDERS } = typeof window !== 'undefined' ? window.ListViews : require('./list-views.js');

  const LABELS = { running: 'Running', pinned: 'Pinned', today: 'Today', archived: 'Archived' };
  const SCHEDULED = 'From a schedule';
  // A filter that is turned round leaves all but those. Archived ones are left out as it is.
  const NOT = { running: 'Not running', pinned: 'Not pinned', today: 'Not today', scheduled: 'Not from a schedule' };
  const labelOf = (name, flag) => (flag === 'not' ? NOT[name] : name === 'scheduled' ? SCHEDULED : LABELS[name]);
  const SCRIPTED = 'Scripted runs';
  const ONE_ROW = 'One row for work that goes on in a new session';
  const HOW = 'Group and order';
  const ON_TOP = 'Active sessions on top';
  const MORE = 'More';
  const box = (inside) => `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="1.5" width="11" height="11" rx="2.5" stroke-width="1.2"/>${inside}</svg>`;
  const UNTICKED = box('');
  const TICKED = box('<path d="M4 7.2 6.2 9.4 10 4.9" stroke-width="1.8"/>');
  const CROSSED = box('<path d="m4.6 4.6 4.8 4.8M9.4 4.6 4.6 9.4" stroke-width="1.6"/>');
  const round = (inside) => `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor"><circle cx="7" cy="7" r="5.5" stroke-width="1.2"/>${inside}</svg>`;
  const NOT_CHOSEN = round('');
  const CHOSEN = round('<circle cx="7" cy="7" r="2.6" fill="currentColor" stroke="none"/>');
  const GRID_ICON = '<svg width="14" height="14" stroke="currentColor" fill="none" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>';
  const WINDOW_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="13" height="12" rx="2"/><path d="M8 21h11a2 2 0 0 0 2-2V9"/></svg>';
  const SEARCH_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>';
  const QUESTION_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M12 8v4M12 15.5v.01"/></svg>';
  const AWAY_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  const HOW_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h10M4 18h5"/></svg>';
  const MORE_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg>';
  const RESORT_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>';
  const FOLD_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 4 5 5 5-5M7 20l5-5 5 5"/></svg>';
  const UNFOLD_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 9 5-5 5 5M7 15l5 5 5-5"/></svg>';
  /** A line that is on or off, and one of several of which one is chosen, with the sign for it. */
  const dot = (label, checked, onClick) => ({ label, icon: checked ? CHOSEN : NOT_CHOSEN, checked: !!checked, role: 'menuitemradio', onClick });
  const tick = (label, checked, onClick) => ({ label, icon: checked ? TICKED : UNTICKED, checked: !!checked, role: 'menuitemcheckbox', onClick });
  const filterLine = (name, flag, act) => ({
    ...tick(labelOf(name, flag), flag, () => act.toggle(name)),
    ...(flag === 'not' && { icon: CROSSED }),
    ...(NOT[name] && {
      onShift: () => act.turn(name),
      title: `Shift+click, or Shift+Enter: ${flag === 'not' ? 'only these' : 'all but these'}`,
      ...(flag === true && { hint: 'Shift+click: not' }),
    }),
  });
  const TIDY_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17M12 6h8M12 12h8M12 18h8"/></svg>';

  /**
   * Never more than eleven entries before "More", whatever there is: labels and scripted runs, which not everybody has, stand behind it.
   * flags: { running, pinned, today, archived, scheduled }, each true, false, or 'not' when it is turned round. The items are for showContextMenu (projects-view.js).
   * keys: { grid, window, switcher, answers, away, back, forward } as text. groups: { open, folded }, whether there is one to fold and one to unfold (fold-all.js).
   * hasScheduled: whether there is a session from a schedule: without one the filter has no line.
   * scripted: { count, shown } of the runs of claude -p; a line only when there are any (scripted-runs.js).
   * labels: { names, on } of the labels in use (session-labels.js), or null. They go into the search box.
   * oneRow: session-chains.js
   * voice: { on, available }, or null where there is none to switch.
   * view: { group, order }, how the list is put together (list-views.js).
   * onTop: whether the active sessions stand on top as cards (active-top.js).
   * texts: { label, isOn, hint, title, onRow } of what a model writes on those cards (card-texts-switch.js), or null. Without cards it has no line.
   */
  function items(flags, act, { keys = {}, hasScheduled = false, scripted = null, labels = null, oneRow = true, groups = {}, voice = null, view = { group: 'folder', order: 'used' }, onTop = true, texts = null } = {}) {
    const oneOf = (part, labels) => Object.entries(labels).map(([name, label]) => (
      { label, icon: view[part] === name ? CHOSEN : NOT_CHOSEN, checked: view[part] === name, role: 'menuitemradio', onClick: () => act.choose(part, name) }));
    const textsLine = ({ label, isOn, hint, title }) => ({ ...tick(label, isOn, () => act.texts(label)), hint, title });
    const some = [
      ...(hasScheduled || flags.scheduled ? [filterLine('scheduled', flags.scheduled, act)] : []),
      ...(scripted && (scripted.count || scripted.shown)
        ? [{ ...tick(SCRIPTED, scripted.shown, () => act.scripted()), hint: String(scripted.count), title: 'Runs of claude -p or the Agent SDK' }] : []),
      ...(labels ? [{ label: 'Labels', hint: labels.on.join(', '), submenu: labels.names.map((name) => tick(name, labels.on.includes(name), () => act.label(name))) }] : []),
    ];
    return [
      ...Object.keys(LABELS).map((name) => filterLine(name, flags[name], act)),
      { label: HOW, icon: HOW_ICON, hint: `${GROUPINGS[view.group]}, ${ORDERS[view.order].toLowerCase()}`, submenu: [
        { ...tick(ON_TOP, onTop, () => act.onTop()), title: 'What runs or needs you has a card on top. Everything else stands behind one line' },
        { head: 'Group by' },
        ...oneOf('group', GROUPINGS),
        { head: 'Order' },
        ...oneOf('order', ORDERS),
        { sep: true },
        { ...tick(ONE_ROW, oneRow, () => act.oneRow()), title: 'After /clear or Hand off, the list has one row: the newest session' },
        { sep: true },
        { label: 'Sort the list now', icon: RESORT_ICON, onClick: () => act.resort() },
        { label: 'Fold all groups', icon: FOLD_ICON, disabled: !groups.open, title: groups.open ? '' : 'All are folded', onClick: () => act.fold(true) },
        { label: 'Unfold all groups', icon: UNFOLD_ICON, disabled: !groups.folded, title: groups.folded ? '' : 'None is folded', onClick: () => act.fold(false) },
      ] },
      ...(texts && onTop ? [{ ...textsLine(texts), onRow: (write) => texts.onRow((now) => write(textsLine(now))) }] : []),
      { sep: true },
      { label: 'Session grid', icon: GRID_ICON, hint: keys.grid, onClick: () => act.overview() },
      { label: 'New window', icon: WINDOW_ICON, hint: keys.window, onClick: () => act.newWindow() },
      // What otherwise only a key opens.
      { label: 'Quick switcher', icon: SEARCH_ICON, hint: keys.switcher, onClick: () => act.switcher() },
      { label: 'Needs you', icon: QUESTION_ICON, hint: keys.answers, onClick: () => act.needsYou() },
      { label: 'Since you were away', icon: AWAY_ICON, hint: keys.away, onClick: () => act.away() },
      { label: MORE, icon: MORE_ICON, submenu: [
        ...(some.length ? [...some, { sep: true }] : []),
        { label: 'Back', hint: keys.back, onClick: () => act.back() },
        { label: 'Forward', hint: keys.forward, onClick: () => act.forward() },
        { sep: true },
        { label: 'Cloud sessions', onClick: () => act.cloud() },
        { label: 'Scheduled tasks', onClick: () => act.schedules() },
        { label: 'Tidy up sessions…', icon: TIDY_ICON, onClick: () => act.tidy() },
        ...(voice ? [{ sep: true }, { ...tick('Voice', voice.on, () => act.voice()), disabled: !voice.available,
          title: voice.available ? 'Replies and alerts are read aloud, as chosen in Settings' : 'No voice was found on this computer' }] : []),
      ] },
    ];
  }

  /** Running and Pinned replace each other; the others combine with anything. */
  function toggle(flags, name) {
    const next = { ...flags, [name]: !flags[name] };
    if (next[name] && name === 'running' && flags.pinned === true) next.pinned = false;
    if (next[name] && name === 'pinned' && flags.running === true) next.running = false;
    return next;
  }

  /** The filter the other way round: to all but those, and from there to those alone. */
  const turn = (flags, name) => (flags[name] === 'not' ? toggle({ ...flags, [name]: false }, name) : { ...flags, [name]: 'not' });

  /** sets: the menu behind "Start sets" (start-sets.js). */
  function plusItems(act, { keys = {}, sets = null } = {}) {
    return [
      { label: 'New session with a first message…', hint: keys.start, onClick: () => act.startField() },
      { label: 'New session in a folder…', onClick: () => act.pickFolder() },
      { label: 'Several attempts…', onClick: () => act.attempts() },
      { label: 'New cloud session…', onClick: () => act.cloudSession() },
      { label: 'New terminal', onClick: () => act.terminal() },
      ...(sets ? [{ label: 'Start sets', title: 'Sessions that start together', submenu: sets }] : []),
      { sep: true },
      { label: 'Add folder…', onClick: () => act.addFolder() },
      { label: 'Message all sessions…', hint: keys.messageAll, onClick: () => act.messageAll() },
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

  const api = { items, toggle, turn, plusItems, folderItems, tick, dot };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  // --- The page ---

  window.ViewMenu = api;
  const viewBtn = document.getElementById('view-menu-btn');
  const plusBtn = document.getElementById('new-tmp-btn');
  const newBtn = document.getElementById('new-menu-btn');

  const flagsNow = () => ({ running: showRunningOnly, pinned: showStarredOnly, today: showTodayOnly, archived: showArchived, scheduled: showScheduledOnly });

  function setFlags(flags) {
    const isFiltered = ({ running, pinned, today, scheduled }) => [running, pinned, today, scheduled].includes(true);
    ListPlace.filter(isFiltered(flagsNow()), isFiltered(flags), () => takeFlags(flags));
  }

  /** Takes back the filters that leave only some in the list. Those that leave some out stay: they are part of both views. */
  api.clearFilters = () => {
    const flags = flagsNow();
    const on = ['running', 'pinned', 'today', 'scheduled'].filter((name) => flags[name] === true);
    if (on.length) setFlags({ ...flags, ...Object.fromEntries(on.map((name) => [name, false])) });
  };

  function takeFlags(flags) {
    showRunningOnly = flags.running;
    showStarredOnly = flags.pinned;
    showTodayOnly = flags.today;
    showArchived = flags.archived;
    showScheduledOnly = flags.scheduled;
    paint();
    refreshSidebar({ resort: true });
  }

  const scriptedNow = () => ({ count: scriptedRuns.count, shown: scriptedRuns.isShown() });

  /** What is left out of the list must be seen without opening the menu. */
  function paint() {
    const flags = flagsNow();
    const on = [...Object.keys(LABELS), 'scheduled'].filter((name) => flags[name]).map((name) => labelOf(name, flags[name]));
    if (scriptedRuns.isShown()) on.push(SCRIPTED);
    viewBtn.classList.toggle('active', on.length > 0);
    const { group, order } = window.ListViews.now();
    const how = [group === 'folder' ? '' : group === 'state' ? 'grouped by state' : 'not grouped',
      order === 'used' ? '' : order === 'name' ? 'by name' : 'in the order made by hand'].filter(Boolean).join(', ');
    viewBtn.title = 'View' + (on.length ? ': ' + on.join(', ') : '') + (how ? `. The list is ${how}` : '');
  }
  api.paint = paint;

  /** ticked: the line that was just pressed, behind: the entry it stands behind, if any. The keyboard stays on it. */
  function openViewMenu(ticked, behind) {
    const changed = (name, flags) => { setFlags(flags); openViewMenu(labelOf(name, flags[name]), name === 'scheduled' ? MORE : undefined); };
    const menu = showContextMenu(items(flagsNow(), {
      // Open again: more than one can be ticked.
      toggle: (name) => changed(name, toggle(flagsNow(), name)),
      turn: (name) => changed(name, turn(flagsNow(), name)),
      scripted: () => { scriptedRuns.toggle(); openViewMenu(SCRIPTED, MORE); },
      label: (name) => window.SessionLabels.toggleFilter(name),
      onTop: () => { window.ActiveTop.toggle(); openViewMenu(ON_TOP, HOW); },
      texts: (label) => { void window.CardTextsSwitch.turn(); openViewMenu(label); },
      oneRow: () => { SessionChains.toggle(); refreshSidebar({ resort: true }); openViewMenu(ONE_ROW, HOW); },
      choose: (part, name) => { window.ListViews.choose({ [part]: name }); openViewMenu((part === 'group' ? GROUPINGS : ORDERS)[name], HOW); },
      overview: toggleGridView,
      newWindow: () => window.api.newWindow(),
      switcher: openQuickSwitcher,
      needsYou: WINDOW_SHORTCUTS.answers,
      away: WINDOW_SHORTCUTS.away,
      back: () => goInViewHistory(-1),
      forward: () => goInViewHistory(1),
      cloud: () => window.CloudSessions.open(),
      schedules: () => window.SchedulesPage.open(),
      resort: () => {
        window.SidebarMotion?.letGo();    // the pointer is over the sidebar
        window.ListViews.forget();
        window.ListStays.forget();
        loadProjects({ resort: true });
      },
      tidy: () => window.TidySessions.open(),
      voice: switchVoice,
      fold: (fold) => window.FoldAll.setGroups(fold),
    }, { keys: { grid: AppKeys.label('grid'), window: AppKeys.label('new-window'), switcher: AppKeys.label('switcher'), answers: AppKeys.label('answers'),
      away: AppKeys.label('away'), back: AppKeys.label('back'), forward: AppKeys.label('forward') }, onTop: window.ActiveTop.isOn(), texts: window.CardTextsSwitch.now(), scripted: scriptedNow(), hasScheduled: cachedAllProjects.some((project) => project.sessions.some((session) => session.scheduleId)), oneRow: SessionChains.isOn(), view: window.ListViews.now(), labels: window.SessionLabels?.filter(), groups: window.FoldAll.groups(),
      voice: window.speech && window.tts ? { on: window.speech.isEnabled(), available: window.tts.isAvailable() } : null }), { anchor: viewBtn });
    const lineOf = (root, label) => [...root.querySelectorAll('.ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === label);
    const parent = behind && lineOf(menu, behind);
    if (parent) menu._keys.enter(parent);
    if (ticked) lineOf(parent?._sub || menu, ticked)?.focus({ preventScroll: true });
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

  // Not before app.js, which has what they show: the page is on screen while it loads.
  document.addEventListener('DOMContentLoaded', () => {
    viewBtn.onclick = () => openViewMenu();
    // Not for the second click of a double click: that would start two.
    plusBtn.onclick = (e) => { if (e.detail < 2) startScratchSession(); };
    newBtn.onclick = () => showContextMenu(plusItems({
      startField: () => window.StartBox.open(),
      pickFolder: () => showContextMenu(folderItems(foldersInOrder(), Date.now(), ({ project }) => showNewSessionPopover(project, newBtn)), { anchor: newBtn }),
      attempts: () => window.AttemptsStart.open(),
      cloudSession: () => window.CloudSessions.startNew(),
      terminal: startScratchTerminal,
      addFolder: showAddProjectDialog,
      messageAll: openMessageAll,
    }, { keys: { start: AppKeys.label('start'), messageAll: AppKeys.label('message-all') }, sets: window.StartSets.menuItems() }), { anchor: newBtn });
  });

  /** Answers whether the key was this one. From the page and from every terminal. */
  api.handleScratchKey = (e) => {
    if (AppKeys.actionOf(e) !== 'scratch') return false;
    if (e.type === 'keydown') {
      e._handled = true;
      e.preventDefault();
      // A key held down starts one. Not over a dialog: its keys are its own.
      if (!e.repeat && !isDialogOpen()) { closeOpenMenus(); startScratchSession(); }
    }
    return true;
  };
})();
