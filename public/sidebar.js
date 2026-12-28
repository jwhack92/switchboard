// --- Sidebar rendering ---
// Depends on globals: sidebarContent, openSessions, activeSessionId, activePtyIds,
// pendingSessions, sessionMap, sortedOrder, searchMatchIds,
// searchMatchProjectPaths, showStarredOnly, showRunningOnly, showTodayOnly, showScheduledOnly,
// visibleSessionCount, sessionMaxAgeDays, attentionSessions, responseReadySessions,
// sessionBusyState, cachedProjects, cachedAllProjects, gridCards, gridViewActive (app.js)
// Depends on: cleanDisplayName, escapeHtml (utils.js), ICONS (icons.js), stampHtml (stamp-html.js),
// folderDisplayName, isScratchFolder (scratch-session.js),
// SidebarModel (sidebar-model.js), the row's state and the count line (sidebar-row.js),
// roll-ups, edge chips, rows of unlisted alarms and the row height (sidebar-layout.js),
// SidebarMenu: the menus of rows and headers (sidebar-menu.js); showContextMenu,
// sessionMoveItems and PICONS (projects-view.js), openMoveMenu (session-drag.js),
// SessionChains: one row for work with several parts (session-chains.js),
// SidebarDetails: the details of a session (sidebar-details.js),
// SidebarMotion: what waits under the pointer, and the slide (sidebar-motion.js),
// SidebarKeys: the keyboard in the list (sidebar-keys.js),
// Attempts: sessions that try one task stand under its name (attempts.js),
// ListViews: other groupings and orders than by folder (list-views.js), SidebarStrip (sidebar-strip.js),
// ListPlace, ListStays: where the list and its rows stay (list-place.js, list-stays.js),
// FolderGroups, FolderGroupsView: folders under the name of their group (folder-groups-view.js),
// stateForSession, isSessionSetAside, projectOrder (signals-client.js), SetAside (set-aside.js), nestWorktrees, worktreeName,
// WORKTREE_PATH (worktree-groups.js), runsElsewhere, buildElsewhereMark (session-elsewhere.js),
// buildSearchPassage, bindSearchPassage (search-view.js), focusSessionView,
// dropUnopened (open-failure.js, app.js), noteArchived (archive-undo.js),
// toggleArchiveSession, moreOfSession (projects-view.js), askSessionName (switcher-actions.js),
// showSession (terminal-manager.js), confirmAndStopSession, pollActiveSessions,
// showNewSessionPopover, openSettingsViewer, showResumeSessionDialog,
// showJsonlViewer, forkSession, openSession, loadProjects, markUnread,
// clearUnread, refreshSidebar, stopSessionForArchive (app.js/dialogs.js)

// A session counts as running while its PTY is alive, or while it's pending —
// a just-launched session has no PTY in activePtyIds until the next poll. A
// pending session whose process died is marked exited and no longer counts.
function isSessionRunning(sessionId) {
  if (activePtyIds.has(sessionId)) return true;
  const pending = pendingSessions.get(sessionId);
  return !!pending && !pending.exited;
}

/** Its terminal could not be started, and the reason is on screen in its place (open-failure.js). */
const didNotOpen = (sessionId) => !!openSessions.get(sessionId)?.openFailure;

/** Whether a session has a row in its project's group, or is one of the older ones. */
function isListedAbove(session) {
  const id = session.sessionId;
  return SidebarModel.isAboveFold({
    // A signal can report a start before this window's list of running ids has it.
    // One in another program runs too, and nobody may have it in view.
    alive: isSessionRunning(id) || !!sessionSignals.get(id)?.live || runsElsewhere(id),
    // What did not open is for the user to settle, as an alarm is.
    // With no signals there is none, and thousands have none.
    alarm: (sessionSignals.has(id) && stateForSession(session).alarm) || didNotOpen(id),
    starred: !!session.starred,
    unread: responseReadySessions.has(id),
    aside: isSessionSetAside(id),
  });
}

/** What a folder is called where it does not stand under its parent. */
function listedFolderName(projectPath) {
  const worktree = WORKTREE_PATH.exec(projectPath);
  return worktree ? `${folderDisplayName(worktree[1])} · ${worktree[2]}` : folderDisplayName(projectPath);
}

/** With its folder: one plan can have old sessions in two of them, and an id is on the page once. */
function slugId(fId, slug) {
  return 'slug-' + fId + '-' + slug.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function folderId(projectPath) {
  // Every other character by its number, not as one and the same "_": two
  // projects with one id would share their rows and buttons.
  return 'project-' + projectPath.replace(/[^a-zA-Z0-9-]/g, (c) => '_' + c.charCodeAt(0).toString(16) + '_');
}

function buildSlugGroup(fId, slug, sessions) {
  const group = document.createElement('div');
  const id = slugId(fId, slug);
  const expanded = getExpandedSlugs().has(id);
  group.className = expanded ? 'slug-group' : 'slug-group collapsed';
  group.id = id;

  const mostRecent = sessions.reduce((a, b) =>
    new Date(b.modified) > new Date(a.modified) ? b : a);
  const displayName = SessionChains.nameOf(mostRecent) || slug;
  const age = SidebarModel.ageText(new Date(mostRecent.modified).getTime(), Date.now());

  const header = document.createElement('div');
  header.className = 'slug-group-header';

  const row = document.createElement('div');
  row.className = 'slug-group-row';

  const expand = document.createElement('span');
  expand.className = 'slug-group-expand';
  expand.innerHTML = '<span class="arrow">&#9654;</span>';

  const info = document.createElement('div');
  info.className = 'slug-group-info';

  const nameEl = document.createElement('div');
  nameEl.className = 'slug-group-name';
  nameEl.textContent = displayName;

  const hasRunning = sessions.some(s => activePtyIds.has(s.sessionId));

  const meta = document.createElement('div');
  meta.className = 'slug-group-meta';
  meta.innerHTML = `<span class="slug-group-dot${hasRunning ? ' running' : ''}"></span><span class="slug-group-count" title="${sessions.length} sessions of one plan">${sessions.length}</span><span class="slug-group-age">${age}</span>`;

  const archiveSlugBtn = document.createElement('button');
  archiveSlugBtn.className = 'slug-group-archive-btn';
  archiveSlugBtn.title = 'Archive all sessions in group';
  stampHtml(archiveSlugBtn, ICONS.archive(14));

  info.appendChild(nameEl);
  info.appendChild(meta);
  row.appendChild(expand);
  row.appendChild(info);
  row.appendChild(archiveSlugBtn);
  header.appendChild(row);

  const sessionsContainer = document.createElement('div');
  sessionsContainer.className = 'slug-group-sessions';

  const promoted = [];
  const rest = [];
  for (const session of sessions) {
    if (activePtyIds.has(session.sessionId)) {
      promoted.push(session);
    } else {
      rest.push(session);
    }
  }

  if (promoted.length > 0) {
    group.classList.add('has-promoted');
    for (const session of promoted) {
      sessionsContainer.appendChild(buildSessionItem(session));
    }
    if (rest.length > 0) {
      const moreBtn = document.createElement('div');
      moreBtn.className = 'slug-group-more';
      moreBtn.id = 'sgm-' + id;
      moreBtn.textContent = `+ ${rest.length} more`;

      const olderDiv = document.createElement('div');
      olderDiv.className = 'slug-group-older';
      olderDiv.id = 'sgo-' + id;
      for (const session of rest) {
        olderDiv.appendChild(buildSessionItem(session));
      }

      sessionsContainer.appendChild(moreBtn);
      sessionsContainer.appendChild(olderDiv);
    }
  } else {
    for (const session of sessions) {
      sessionsContainer.appendChild(buildSessionItem(session));
    }
  }

  group.appendChild(header);
  group.appendChild(sessionsContainer);
  return group;
}

/**
 * What the header of a project or a worktree, and a folder's line in the Older
 * fold, has at the right: badges, there only while they say something, and "+"
 * and the menu, there under the pointer.
 */
function addHeaderButtons(header, project, { worktree = false } = {}) {
  window.PinColors?.dressFolder(header, project.projectPath);
  // Built by task-runner.js, which also repaints it between renders: a task that
  // starts or fails shows at once. So it is always in the header, and the
  // stylesheet hides one with nothing to say.
  if (typeof createProjectTaskButton === 'function') header.appendChild(createProjectTaskButton(project, worktree));

  const schedules = typeof schedulesForFolder === 'function' ? schedulesForFolder(project.projectPath) : [];
  if (schedules.length) {
    const scheduleBtn = document.createElement('button');
    scheduleBtn.className = 'project-schedule-btn';
    scheduleBtn.innerHTML = ICONS.schedule(14);
    decorateScheduleButton(scheduleBtn, schedules);
    header.appendChild(scheduleBtn);
  }

  if (!worktree) addHeaderButton(header, 'project-page-btn', 'Open project page', ICONS.page(14));
  addNewAndMore(header, { worktree });
}

function addHeaderButton(header, className, title, html) {
  const btn = document.createElement('button');
  btn.className = className;
  btn.title = title;
  btn.setAttribute('aria-label', title);
  stampHtml(btn, html);
  header.appendChild(btn);
}

/** The two that every header has, that of a project on top too (active-top.js). bindHeaderButtons() makes them work. */
function addNewAndMore(header, { worktree = false } = {}) {
  addHeaderButton(header, 'project-new-btn', worktree ? 'New session in worktree' : 'New session', PICONS.plus(13));
  addHeaderButton(header, 'project-more-btn', 'More actions', PICONS.dots(14));
}

const OLDER_FOLD_KEY = 'olderFoldOpen';    // per window, as the groups are
const olderSessions = new Map();    // id of a folder's list in the Older fold -> its sessions, with or without a row
const shownAll = new Set();    // the lines of those folders that "show all" opened. A filter or a search takes them off the page
const isOlderFoldOpen = () => sessionStorage.getItem(OLDER_FOLD_KEY) === '1';

/** The one line for all sessions that have no row above, and under it, once opened, their folders. */
function buildOlderFold(folders) {
  olderSessions.clear();
  const open = isOlderFoldOpen();
  const older = SidebarModel.olderFold(folders, { visibleSessionCount, sessionMaxAgeDays, nowMs: Date.now(), closed: !open, usedAt: ListStays.usedAt, isKept: ListStays.isKept });
  if (!older.folders.length) return null;
  const fold = document.createElement('div');
  fold.id = 'older-fold';
  const head = document.createElement('div');
  head.className = 'older-fold-head' + (open ? '' : ' collapsed');
  head.innerHTML = `<span class="arrow">&#9660;</span> <span class="fold-label">${SidebarModel.foldLabel(older)}</span>`;
  fold.append(head);
  // Closed it holds no rows: there can be hundreds, and a render would build them all.
  if (open) {
    const list = document.createElement('div');
    list.className = 'older-folders';
    list.append(...older.folders.map(buildOlderFolder));
    fold.append(list);
  }
  return fold;
}

function buildOlderFolder({ path, name, project, sessions, preview, total }) {
  const fId = folderId(path);
  const folder = document.createElement('div');
  folder.className = 'older-folder';
  folder.id = 'older-folder-' + fId;

  const line = document.createElement('div');
  line.className = 'sessions-more-toggle';
  line.id = 'older-' + fId;
  line.title = path;
  const label = document.createElement('span');
  label.className = 'older-folder-name';
  label.textContent = name;
  line.append(label);

  const list = document.createElement('div');
  list.className = 'sessions-older';
  list.id = 'older-list-' + fId;
  olderSessions.set(list.id, sessions);
  // Behind "show all" there can be hundreds: they get their rows when it is clicked.
  const isExpanded = shownAll.has(line.id);
  line.classList.toggle('expanded', isExpanded);
  // One that others just pushed there can be under the pointer, and stays until it leaves.
  const isShownNow = (item) => {
    const el = document.getElementById(item.kind === 'slug' ? slugId(fId, item.slug) : 'si-' + item.session.sessionId);
    return el?.parentElement.id === list.id && !el.classList.contains('older-rest');
  };
  const shown = new Set(preview);
  let hasRest = false;
  for (const item of SidebarModel.groupBySlug(sessions, { fold: true })) {
    const isShown = item.kind === 'slug' ? item.sessions.some((s) => shown.has(s)) : shown.has(item.session);
    if (!isShown) {
      hasRest = true;
      if (!isExpanded && !isShownNow(item)) { list.dataset.unfilled = '1'; continue; }
    }
    const el = item.kind === 'slug' ? buildSlugGroup(fId, item.slug, item.sessions) : buildSessionItem(item.session);
    if (!isShown) el.classList.add('older-rest');
    list.append(el);
  }

  const addLabel = (className, text) => {
    const el = document.createElement('span');
    el.className = className;
    el.textContent = text;
    line.append(el);
  };
  // The stylesheet shows the one that applies.
  if (hasRest) {
    addLabel('sessions-more-label', `show all ${total}`);
    addLabel('sessions-fewer-label', 'show fewer');
  }
  if (!total) addLabel('older-folder-empty', 'no sessions');
  addHeaderButtons(line, project);
  // Last, so that it does not move when the others come under the pointer.
  if (sessions.some((s) => !s.archived)) {
    const archiveBtn = document.createElement('button');
    archiveBtn.className = 'sessions-older-archive-btn';
    archiveBtn.title = 'Archive older sessions of this folder';
    archiveBtn.setAttribute('aria-label', archiveBtn.title);
    stampHtml(archiveBtn, ICONS.archive(14));
    line.append(archiveBtn);
  }
  folder.append(line, list);
  return folder;
}

const OPEN_HERE_KEY = 'openHere';    // per window, as the fold is
const A_ROW_PX = 32;

/** The projects and worktrees whose older sessions stand under their own name: path -> 'newest' or 'all' of them. */
function openedHere() {
  try { return new Map(JSON.parse(sessionStorage.getItem(OPEN_HERE_KEY) || '[]')); } catch { return new Map(); }
}

let askedId = null;    // the group that was just clicked: what it shows does not wait for the pointer to leave the list

/** how: 'newest', 'all', or null: they are in the Older fold. */
function openHere(project, how) {
  const opened = openedHere();
  if (how) opened.set(project.projectPath, how);
  else opened.delete(project.projectPath);
  sessionStorage.setItem(OPEN_HERE_KEY, JSON.stringify([...opened]));
  askedId = folderId(project.projectPath);
  try { SidebarMotion.drawStill(); } finally { askedId = null; }
}

/** The last line of a folder opened in place. more: how many sessions it still leaves out. With neither it has none at all. */
function buildHereLine(fId, { more, fewer, isAllOnTop = false }) {
  const line = document.createElement('div');
  line.className = 'sessions-more-toggle here-line';
  if (more || fewer) {
    line.className += ' here-more';
    line.id = 'here-more-' + fId;
    line.dataset.shows = more ? 'all' : 'newest'; // what a click on it opens
  }
  const label = document.createElement('span');
  label.className = 'here-label';
  label.textContent = more ? `${more} more` : fewer ? 'Show fewer' : isAllOnTop ? 'all are on top' : 'no sessions';
  line.append(label);
  return line;
}

const boundRows = new WeakMap();    // row -> the session its clicks are for

let shownView = null;    // the filters and the search the list on screen was drawn for
let listBegun = false;   // a list with a folder was drawn. The count line and an alarm without a row can come before it

/** all: the list before a search left something out. */
function renderProjects(projects, resort, all = projects) {
  SidebarMotion.drawn();
  const newSidebar = document.createElement('div');
  const edgeChipsAt = (edge) => {
    const el = document.createElement('div');
    el.className = 'edge-chips edge-chips-' + edge;
    el.id = 'edge-chips-' + edge;
    return el;
  };
  const topChips = edgeChipsAt('top');
  const countLine = buildCountLine();
  newSidebar.append(countLine, topChips);

  const byPath = new Map(projects.map((project) => [project.projectPath, project]));
  const paths = [...byPath.keys()];
  const { group: groupBy, order: orderBy } = ListViews.now();
  const byFolder = groupBy === 'folder';
  const ordered = orderBy === 'name' ? ListViews.foldersByName(paths, byFolder ? FolderGroups.nameOf : undefined)
    : SidebarModel.arrangeGroups(projectOrder, paths, { lastPaths: paths.filter(isScratchFolder) });
  projects = (window.SearchOrder?.isOn() ? window.SearchOrder.folders(ordered, (path) => byPath.get(path).sessions) : ProjectStars.first(ordered, (path) => path))
    .map((path) => byPath.get(path));

  // One that is turned round only takes some out: nearly all are left, and stay in the Older fold.
  const filters = [showStarredOnly, showRunningOnly, showTodayOnly, showScheduledOnly];
  const anyFilterActive = filters.includes(true) || searchMatchIds !== null;
  // The active sessions as cards on top, and the pinned ones under them. The rest stands behind one line.
  const top = window.ActiveTop?.isOn() ? window.ActiveTop.take(all, { filtered: anyFilterActive, resort }) : null;
  if (top) window.ActiveTop.addSwitch(countLine);
  sidebarContent.classList.toggle('has-switch', !!top);    // the line is higher then
  const isShut = !!top && !anyFilterActive && !window.ActiveTop.isOthersOpen();
  const newSortedOrder = [];
  const olderFolders = [];    // what stays below the fold, by folder
  const opened = anyFilterActive ? new Map() : openedHere();
  const takenHere = new Set();    // the folders whose older sessions stand under their own name instead

  // Process a project's sessions: filter, take out the ones that go below the
  // fold, and sort the others. A session above it is always a row of its own.
  // Returns { project, visible, older, lastUsedMs, hasTaskBadge }, or null for one that a filter leaves out.
  function processProjectSessions(project, resort) {
    let filtered = top ? project.sessions.filter((s) => !top.holds(s)) : project.sessions;
    const isAllOnTop = !filtered.length && project.sessions.length > 0;
    if (showStarredOnly) filtered = filtered.filter(s => SidebarModel.passes(showStarredOnly, s.starred));
    if (showRunningOnly) filtered = filtered.filter(s => SidebarModel.passes(showRunningOnly, activePtyIds.has(s.sessionId)));
    if (showScheduledOnly) filtered = filtered.filter(s => SidebarModel.passes(showScheduledOnly, s.scheduleId));
    if (showTodayOnly) {
      const now = new Date();
      const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      filtered = filtered.filter(s => {
        const d = new Date(s.modified || NaN);
        return SidebarModel.passes(showTodayOnly, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` === todayStr);
      });
    }
    if (filtered.length === 0 && !project._projectMatchedOnly && (anyFilterActive || (project.sessions.length > 0 && !(top && isAllOnTop)))) return null;

    // With a search or a filter on, everything it finds is in its group.
    const listed = [];
    const older = [];
    let lastUsedMs = 0;
    const olderShown = isOlderFoldOpen() || (byFolder && (opened.has(project.projectPath) || opened.has(repositoryOf(project.projectPath))));
    for (const session of filtered) {
      const isListed = anyFilterActive || !ListStays.isOlder(session, !isListedAbove(session), olderShown) || window.Attempts?.holds(session);
      (isListed ? listed : older).push(session);
      lastUsedMs = Math.max(lastUsedMs, SidebarModel.usedMs(session));
    }
    // Its folder was used too, though the session has its card on top.
    if (top) for (const session of project.sessions) if (top.holds(session)) lastUsedMs = Math.max(lastUsedMs, SidebarModel.usedMs(session));
    // One with no session at all goes there too: it stands nowhere else.
    if (older.length || (!filtered.length && !isAllOnTop && !anyFilterActive && !(byFolder && ProjectStars.has(project.projectPath)))) olderFolders.push({ path: project.projectPath, name: listedFolderName(project.projectPath), project, sessions: older });
    const visible = byFolder ? ListViews.sorted(project.projectPath, listed, { resort, older }) : listed;

    newSortedOrder.push({ projectPath: project.projectPath, itemIds: visible.map((session) => 'si-' + session.sessionId) });
    const hasTaskBadge = (project.tasks || []).some(({ run }) => run?.running || run?.state === 'failed');
    return { project, visible, older, lastUsedMs, hasTaskBadge, isAllOnTop };
  }

  // Build the sessions list DOM (shared between projects and worktrees)
  function buildSessionsList(fId, visible, older = []) {
    const sessionsList = document.createElement('div');
    sessionsList.className = 'project-sessions';
    sessionsList.id = 'sessions-' + fId;
    sessionsList.append(...visible.map(buildSessionItem));
    if (older.length) {
      // Apart from the others: they lower no row (fitRows), and none is moved by hand.
      const list = document.createElement('div');
      list.className = 'older-here';
      list.id = 'older-here-' + fId;
      list.append(...older.map(buildSessionItem));
      sessionsList.append(list);
    }
    return sessionsList;
  }

  /** The older sessions of a folder opened in place and of its worktrees (SidebarModel.openHere), or null. */
  function takeHere(group, worktrees = []) {
    const how = opened.get(group.project.projectPath);
    if (!how) return null;
    const folders = [group, ...worktrees].map(({ project, older }) => ({ path: project.projectPath, sessions: older }))
      .filter(({ path, sessions }) => sessions.length || path === group.project.projectPath);
    for (const { path } of folders) takenHere.add(path);
    return SidebarModel.openHere(folders, { visibleSessionCount, all: how === 'all', usedAt: ListStays.usedAt, isKept: ListStays.isKept });
  }

  /** The groups to draw, each with whether it is closed: a closed one is its header alone, until it is opened in place. here: what the project around them has opened. */
  function placeGroups(groups, here = null) {
    const byPath = new Map(groups.map((group) => [group.project.projectPath, group]));
    // All that a filter or a search finds is shown in its group.
    const isOpen = (group) => anyFilterActive || group.visible.length > 0 || (group.worktrees || []).some((wt) => wt.visible.length) || !!here?.rows.has(group.project.projectPath);
    const { open, recent } = SidebarModel.classifyGroups(groups.map((group) => ({
      path: group.project.projectPath, lastUsedMs: group.lastUsedMs, hasTaskBadge: group.hasTaskBadge,
      starred: [group, ...(group.worktrees || [])].some((one) => ProjectStars.has(one.project.projectPath)),
      hasAboveFold: isOpen(group),
      isTemporary: SidebarModel.isTemporaryFolder(group.project.projectPath, window.api?.tempFolder),
      stays: !anyFilterActive && ListStays.isLow(group.project.projectPath, isOpen(group), opened.has(group.project.projectPath)),
    })), Date.now());
    const placed = new Map([...open, ...recent].map((path) => [path, { ...byPath.get(path), closed: !isOpen(byPath.get(path)), low: !open.includes(path) }]));
    // One with a star keeps its place when its last session is closed.
    const starred = groups.map((group) => group.project.projectPath).filter((path) => ProjectStars.has(path));
    return [...new Set([...starred, ...placed.keys()])].map((path) => placed.get(path));
  }

  function buildProjectGroup({ project, visible, older, worktrees, closed, isAllOnTop, low = closed }) {
    const fId = folderId(project.projectPath);
    const here = takeHere({ project, older }, worktrees);
    const group = document.createElement('div');
    group.className = `project-group${closed ? ' closed' : ''}${low ? ' low' : ''}${here ? ' in-place' : ''}`;
    group.id = fId;
    group.dataset.projectPath = project.projectPath;

    const header = document.createElement('div');
    header.className = 'project-header';
    header.id = 'ph-' + fId;
    header.draggable = true;    // project-drag.js
    window.ActiveTop?.dye(header, project.projectPath);    // of one that has or had a card, or was given one
    // A folder that belongs to a project (its root, or one attached to it) is
    // labelled by the project — "<project> · repos/website" — instead of by its
    // last two path segments, so the Sessions tab and the Projects tab agree on
    // what a folder is called.
    // A worktree is here when its project is not in the list.
    const label = listedFolderName(project.projectPath);
    const { parent, leaf } = SidebarModel.splitFolderLabel(label);
    header.title = project.projectPath;
    if (folderDisplayName(project.projectPath) !== shortProjectPath(project.projectPath)) header.classList.add('project-header--in-project');
    // A project worktree (checked out under <project>/repos/) gets the same
    // branch mark a Claude worktree has.
    const folderMode = typeof projectFolderMode === 'function' ? projectFolderMode(project.projectPath) : null;
    const branchMark = folderMode === 'worktree'
      ? '<span class="worktree-branch-icon project-worktree-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8c0-2.76-2.46-5-5.5-5S2 5.24 2 8h2l1-1 1 1h4"/><path d="M13 7.14A5.82 5.82 0 0 1 16.5 6c3.04 0 5.5 2.24 5.5 5h-3l-1-1-1 1h-3"/><path d="M5.89 9.71c-2.15 2.15-2.3 5.47-.35 7.43l4.24-4.25.7-.7.71-.71 2.12-2.12c-1.95-1.96-5.27-1.8-7.42.35"/><path d="M11 15.5c.5 2.5-.17 4.5-1 6.5h4c2-5.5-.5-12-1-14"/></svg></span> '
      : '';
    // The names go in as text: that of a project is typed by the user. And so the html is one of four, parsed once.
    stampHtml(header, `<span class="arrow">&#9660;</span> ${branchMark}<span class="project-name">${parent ? '<span class="project-parent"></span>' : ''}<span class="project-leaf"></span></span>`);
    const nameEl = header.lastElementChild;
    if (parent) nameEl.firstElementChild.textContent = parent;
    nameEl.lastElementChild.textContent = leaf;

    addHeaderButtons(header, project);

    group.appendChild(header);
    if (closed && !here) return group;

    const sessionsList = buildSessionsList(fId, visible, here?.rows.get(project.projectPath));
    group.appendChild(sessionsList);
    const groupStates = visible.map((s) => stateForSession(s).state);    // an alarm never goes below the fold

    // Render nested worktree sub-groups
    for (const { project: wt, visible: wtVisible, older: wtOlder, closed: wtClosed, hasTaskBadge } of placeGroups(worktrees, here)) {
      // Its sessions are behind the line at the end.
      if (here && wtClosed && !hasTaskBadge && !ProjectStars.has(wt.projectPath)) continue;
      const wtHere = here ? null : takeHere({ project: wt, older: wtOlder });    // opened by itself
      const wtName = worktreeName(wt.projectPath);
      const wtFId = folderId(wt.projectPath);

      const wtGroup = document.createElement('div');
      wtGroup.className = `worktree-group${wtClosed ? ' closed' : ''}${wtHere ? ' in-place' : ''}`;
      wtGroup.id = wtFId;

      const wtHeader = document.createElement('div');
      wtHeader.className = 'worktree-header';
      wtHeader.id = 'ph-' + wtFId;
      wtHeader.innerHTML = `<span class="arrow">&#9660;</span> <span class="worktree-branch-icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8c0-2.76-2.46-5-5.5-5S2 5.24 2 8h2l1-1 1 1h4"/><path d="M13 7.14A5.82 5.82 0 0 1 16.5 6c3.04 0 5.5 2.24 5.5 5h-3l-1-1-1 1h-3"/><path d="M5.89 9.71c-2.15 2.15-2.3 5.47-.35 7.43l4.24-4.25.7-.7.71-.71 2.12-2.12c-1.95-1.96-5.27-1.8-7.42.35"/><path d="M11 15.5c.5 2.5-.17 4.5-1 6.5h4c2-5.5-.5-12-1-14"/></svg></span> <span class="worktree-name">${escapeHtml(wtName)}</span>`;

      // A worktree is a folder of its own, with its own tasks and schedules.
      addHeaderButtons(wtHeader, wt, { worktree: true });

      const wtHideBtn = document.createElement('button');
      wtHideBtn.className = 'worktree-hide-btn';
      wtHideBtn.title = 'Hide worktree';
      wtHideBtn.innerHTML = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
      wtHeader.querySelector('.project-new-btn').before(wtHideBtn);

      const wtStates = wtVisible.map((s) => stateForSession(s).state);
      groupStates.push(...wtStates);
      wtHeader.querySelector('.worktree-name').after(buildRollup(wtStates));

      wtGroup.appendChild(wtHeader);
      if (!wtClosed || wtHere) {
        const wtSessionsList = buildSessionsList(wtFId, wtVisible, (here || wtHere)?.rows.get(wt.projectPath));
        wtSessionsList.className = 'worktree-sessions';
        if (wtHere?.more || wtHere?.fewer) wtSessionsList.append(buildHereLine(wtFId, wtHere));
        wtGroup.appendChild(wtSessionsList);
      }
      sessionsList.appendChild(wtGroup);
    }
    if (here?.more || here?.fewer || (closed && !here.rows.size)) sessionsList.append(buildHereLine(fId, { ...here, isAllOnTop }));

    header.querySelector('.project-name').after(buildRollup(groupStates));
    return group;
  }

  // Projects the filters leave something of. Only under one of these can a
  // worktree be nested; any other is drawn by itself (worktree-groups.js).
  const drawn = new Map();
  for (const project of projects) {
    const group = processProjectSessions(project, resort);
    if (group) drawn.set(project, group);
  }
  if (top) newSidebar.append(...top.build());
  newSidebar.append(...window.Attempts?.takeOut(drawn, { filtered: anyFilterActive || filters.includes('not') }) || []);
  const worktreesOf = nestWorktrees([...drawn.keys()]);
  const nested = new Set([...worktreesOf.values()].flat());
  const groups = [];
  for (const [project, group] of drawn) {
    if (nested.has(project)) continue; // drawn with its parent
    group.worktrees = (worktreesOf.get(project) || []).map((wt) => drawn.get(wt));
    group.lastUsedMs = Math.max(group.lastUsedMs, ...group.worktrees.map((wt) => wt.lastUsedMs));
    group.hasTaskBadge ||= group.worktrees.some((wt) => wt.hasTaskBadge);
    groups.push(group);
  }
  const rest = [];    // what the line of all others opens, when there is one
  if (isShut) { /* nobody sees them: they are not built */ }
  else if (byFolder) rest.push(...FolderGroupsView.folderBlocks(placeGroups(groups), buildProjectGroup, { filtered: anyFilterActive }));
  else {
    rest.push(...ListViews.build([...drawn.values()], { resort, filtered: anyFilterActive }));
    // No row speaks for these: a folder found by its name alone, and one whose task runs or failed.
    rest.push(...[...drawn.values()].filter(({ project, hasTaskBadge }) => project._projectMatchedOnly || hasTaskBadge)
      .map((group) => buildProjectGroup({ ...group, visible: [], closed: !group.project._projectMatchedOnly,
        // Opened in place it has the older sessions of those too that have no header of their own here.
        worktrees: anyFilterActive ? [] : (group.worktrees || []).filter((wt) => !wt.hasTaskBadge).map((wt) => ({ ...wt, visible: [] })) })));
  }
  const fold = isShut ? null : buildOlderFold(olderFolders.filter(({ path }) => !takenHere.has(path)));
  if (top) {
    const groupsLeft = [...drawn.values()].map(({ project, visible, older }) => ({ project, n: visible.length + older.length }));
    newSidebar.append(window.ActiveTop.buildOthers(isShut ? null : [...rest, ...(fold ? [fold] : [])], {
      sessions: groupsLeft.reduce((sum, { n }) => sum + n, 0), folders: groupsLeft.filter(({ n }) => n).length,
      found: searchMatchIds !== null ? 'search' : anyFilterActive ? 'filter' : null,
      isAll: top.isEmpty,
      tasks: groupsLeft.flatMap(({ project }) => (project.tasks || []).map(({ run }) => run)),
    }));
  } else newSidebar.append(...rest);
  if (!anyFilterActive) ListViews.refold(newSidebar);    // else it would hide what was found: it is done once the search or the filter is over
  ListStays.fold(anyFilterActive, newSidebar);

  if (fold && !top) newSidebar.append(fold);

  const listedIds = [...newSidebar.querySelectorAll('.session-item')].map((item) => item.dataset.sessionId);
  const rowless = buildRowlessGroup(new Set(listedIds), { found: searchMatchIds !== null ? 'search' : anyFilterActive ? 'filter' : null });
  // What was asked for comes first.
  if (rowless && anyFilterActive) newSidebar.append(rowless);
  else if (rowless) topChips.after(rowless);
  newSidebar.append(edgeChipsAt('bottom'));

  // Re-apply active state
  if (activeSessionId) {
    const activeItem = newSidebar.querySelector(`[data-session-id="${activeSessionId}"]`);
    if (activeItem) activeItem.classList.add('active');
  }

  // Another filter or search is another list, asked for just now: it is there at
  // once, and nothing slides. So is the first one.
  const view = [!!top, isShut, groupBy, orderBy, showArchived, showStarredOnly, showRunningOnly, showTodayOnly, showScheduledOnly, ...(searchMatchIds ? [...searchMatchIds].sort() : ['all'])].join();
  // A row that moves takes the keyboard from the name being typed in it, and what
  // is there so far would be saved, and the rest typed into the session on screen.
  // startRename() draws what waited for it, also the answer of a search.
  const isRenaming = !!document.activeElement?.matches('.session-rename-input');
  const sameView = (isRenaming || view === shownView) && listBegun;
  listBegun ||= projects.length > 0;
  if (!isRenaming) shownView = view;
  const hold = sameView && (SidebarMotion.isHeld() || isRenaming);
  if (hold) {
    // A session has one row, so the fold does not hold the ones that were just opened in place.
    for (const path of takenHere) document.getElementById('older-folder-' + folderId(path))?.remove();
    // Nor does the fold itself stay without any, or stay away: it is the last thing in the list, so it moves nothing.
    const oldFold = document.getElementById('older-fold');
    if (askedId && !fold && !oldFold?.querySelector('.session-item')) oldFold?.remove();
    SidebarMotion.holdList(sidebarContent, newSidebar, SidebarMotion.renamedRows(sessionSignals), askedId);
    if (askedId && fold && !fold.parentElement) {
      const others = newSidebar.querySelector('#others-list');
      if (others) others.append(fold);
      else newSidebar.lastElementChild.before(fold);
    }
  }
  // Most redraws move nothing, and to ask 200 rows where they are takes long.
  const before = sameView && !SidebarMotion.sameBlocks(sidebarContent, newSidebar) ? SidebarMotion.places(sidebarContent) : new Map();

  // What was asked for in the list itself may move it (keepAt, showUnder).
  const lines = before.size && !askedId ? ListPlace.linesInView() : [];

  const keepTransient = (fromEl, toEl) => {
    for (const cls of ['dragging', 'drop-before', 'drop-after', 'drop-into', 'jumped']) {
      if (fromEl.classList.contains(cls)) toEl.classList.add(cls);
    }
  };
  const keepKeyboard = SidebarKeys.remember();
  SidebarKeys.dress(newSidebar);
  sidebarContent.dataset.order = orderBy;    // where a row can be dragged, its handle shows
  // Where the groups of folders stand.
  const [groupsNow, groupsNext] = top ? [document.getElementById('others-list'), newSidebar.querySelector('#others-list')] : [sidebarContent, newSidebar];
  if (groupsNow && groupsNext) FolderGroupsView.seat('list', groupsNow, groupsNext, '.project-group');
  morphdom(sidebarContent, newSidebar, {
    childrenOnly: true,
    onBeforeElUpdated(fromEl, toEl) {
      if (fromEl.localName === 'svg') return true;    // the browser compares it (morph-same.js)
      if (fromEl.classList.contains('session-item')) {
        // Skip updating session items that have an active rename input
        if (fromEl.querySelector('.session-rename-input')) return false;
        keepTransient(fromEl, toEl);
        if (fromEl.isEqualNode(toEl)) return false;
        boundRows.delete(fromEl);
        return true;
      }
      // Filled from where the rows are on the page, once they are there.
      if (fromEl.classList.contains('edge-chips')) return false;
      if (fromEl.classList.contains('project-group') && fromEl.isEqualNode(toEl)) return false;
      if (fromEl.matches('.project-header, .worktree-header, .slug-group')) {
        // A closed group has no rows to hide, and shows them when it opens again.
        toEl.classList.toggle('collapsed', fromEl.classList.contains('collapsed') && !toEl.parentElement.matches('.closed'));
      }
      if (fromEl.classList.contains('slug-group-older') && fromEl.style.display !== 'none') {
        toEl.style.display = '';
      }
      if (fromEl.classList.contains('slug-group-more') && fromEl.classList.contains('expanded')) {
        toEl.classList.add('expanded');
      }
      // Transient state (a drag, a jump) lives on live elements and is not rebuilt by
      // renderProjects, so morphdom would erase it. Renders are frequent (a
      // 300ms-debounced projects watcher, every poll, every filter toggle), so
      // without this a drag started in the sidebar loses its own highlight.
      if (fromEl.matches('.project-group, .folder-group, .card-group')) keepTransient(fromEl, toEl);
      return true;
    },
    getNodeKey(node) {
      return node.id || undefined;
    }
  });

  sortedOrder = newSortedOrder;

  rebindSidebarEvents(projects);
  if (top) window.ActiveTop.drawn();
  if (lines.length) {
    fitRows({ hold });    // the height of the rows moves them too
    ListPlace.keepStill(lines, before);
  }
  layoutSidebar({ hold, before });
  SidebarDetails.refresh();
  window.PullChecks?.shown();
  if (typeof SessionLabels !== 'undefined') SessionLabels.refresh();
  window.PinColors?.refresh();
  SidebarKeys.sync();
  window.SidebarStrip?.draw();

  // The user walks through the list: a redraw is no reason to take the keyboard from there.
  if (keepKeyboard()) return;

  // Restore terminal focus after morphdom DOM updates, but not if the user is
  // interacting with an input/textarea (search box, rename input, dialogs, etc.)
  // .add-project-overlay is every dialog dialogs.js builds, the in-page
  // confirm included: its focus sits on a button, not a field, and a repaint
  // that took it away left "click Stop, press Enter" typing into the terminal.
  // Nor while any dialog is open: right after it opens, or after a click on its
  // text, the focus is on the page, and Escape would stop the turn behind it.
  // Asked last: for it the whole page is looked through, and nearly always the terminal has the keyboard already.
  const ae = document.activeElement;
  const isUserTyping = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable || ae.closest('.modal-overlay, .add-project-overlay, .gg-overlay, .process-view-overlay, .open-failure, #file-panel.open, #task-list-panel, #sidebar-details-card')
    // A button reached with the Tab key: its Enter would send what stands in the prompt.
    || ae.matches?.(':focus-visible')
    // Text selected to copy it would no longer be, and Ctrl+C would interrupt the session.
    || (ae === document.body && document.getSelection().isCollapsed === false));
  if (activeSessionId && openSessions.has(activeSessionId) && !isUserTyping && !(typeof isDialogOpen === 'function' && isDialogOpen())) {
    focusSessionView(openSessions.get(activeSessionId));
  }
}

/**
 * What the two "archive all" buttons ask. Their loops stop the running ones first, and
 * they ask only when there is one (asks): the rest has Undo, and nothing is lost by it.
 *   lead   the question itself ('Archive all 3 sessions in tools?')
 * asked: the sessions as they are now, for archiveSessionList, each with what was known of it (agreed). A record gets
 * another id when its terminal moves on while the box is open.
 */
function archiveQuestion(sessions, lead) {
  const stopped = sessions.filter(s => activePtyIds.has(s.sessionId));
  const running = stopped.length;
  const ended = stopped.filter(s => !StopWords.isOnlyView(s.sessionId)).length;
  const first = ended && (sessions.length === 1 ? 'It is stopped first.' : ended === sessions.length ? 'All of them are stopped first.' : `${ended} of them ${ended === 1 ? 'is' : 'are'} stopped first.`);
  const message = [first, StopWords.unfinishedOf(stopped), StopWords.lost(stopped)].filter(Boolean).join(' ');
  return { message, title: lead, confirm: running ? 'Stop and archive' : 'Archive', danger: stopped.some(s => StopWords.loses(s, s.sessionId)), asks: running > 0, asked: sessions.map((session) => ({ ...session, agreed: !activePtyIds.has(session.sessionId) ? 'ended' : StopWords.loses(session, session.sessionId) ? 'loses' : 'rests' })) };
}

async function archiveProjectSessions(project) {
  const sessions = project.sessions.filter(s => !s.archived);
  if (sessions.length === 0) return;
  const shortName = shortProjectPath(project.projectPath);
  const question = archiveQuestion(sessions, `Archive all ${sessions.length} session${sessions.length > 1 ? 's' : ''} in ${shortName}?`);
  if (question.asks && !await confirmDialog(question.message, question)) return;
  await archiveSessionList(question.asked);
}

/** The buttons and the menu of a header or a folder's line. Bound at each render: a button is reused where another stood. */
function bindHeaderButtons(header, project, { onTop } = {}) {
  const bind = (selector, run) => {
    const btn = header.querySelector(selector);
    if (btn) btn.onclick = (e) => { e.stopPropagation(); run(btn); };
  };
  bind('.project-page-btn', () => window.FolderPage.toggle(project.projectPath)); // folder-page.js
  bind('.project-new-btn', (btn) => showNewSessionPopover(project, btn));
  bind('.project-more-btn', (btn) => openHeaderMenu(project, { anchor: btn, onTop }));
  bind('.project-task-btn', (btn) => showTaskPopover(project, btn));
  bind('.project-schedule-btn', (btn) => showFolderScheduleMenu(project.projectPath, btn));
  header.oncontextmenu = (e) => {
    e.preventDefault();
    openHeaderMenu(project, { x: e.clientX, y: e.clientY, onTop });
  };
}

function bindHeader(header, project) {
  bindHeaderButtons(header, project);
  header.onclick = (e) => {
    if (e.target.closest('button')) return;
    const group = header.parentElement;
    if (group.matches('.closed')) {
      const around = group.parentElement.closest('.in-place');
      // A worktree in a project opened in place: its sessions are behind the line at the end of the project.
      if (around) { around.querySelector('.here-more[data-shows="all"]')?.click(); return; }
      const wasOpen = group.matches('.in-place');
      openHere(project, wasOpen ? null : 'newest');
      // One of its sessions was started while the pointer held the list: it is an open project now, to be folded.
      const now = document.getElementById(header.id);
      if (wasOpen && now && !now.parentElement.matches('.closed')) now.classList.add('collapsed');
      // At the lower edge, where not one row of it would be in view. Else nothing moves.
      if (!wasOpen && now) ListPlace.showUnder(now, A_ROW_PX);
      return;
    }
    // With no rows under it nothing would be seen of it until they are back.
    if (!header.nextElementSibling?.childElementCount) return;
    header.classList.toggle('collapsed');
    // Folded, it is closed when its last session ends, and not opened in place again.
    if (header.matches('.collapsed') && openedHere().has(project.projectPath)) openHere(project, null);
  };
}

function rebindSidebarEvents(projects) {
  for (const project of projects) {
    const fId = folderId(project.projectPath);
    const header = document.getElementById('ph-' + fId);
    if (header) bindHeader(header, project);
    const olderLine = document.getElementById('older-' + fId);
    if (olderLine) bindHeaderButtons(olderLine, project);
    const moreHere = document.getElementById('here-more-' + fId);
    if (moreHere) moreHere.onclick = () => ListPlace.keepAt(moreHere.id, () => openHere(project, moreHere.dataset.shows));
  }

  const foldHead = sidebarContent.querySelector('.older-fold-head');
  if (foldHead) {
    foldHead.onclick = () => {
      sessionStorage.setItem(OLDER_FOLD_KEY, isOlderFoldOpen() ? '0' : '1');
      refreshSidebar({ reason: 'sessions' });
      if (isOlderFoldOpen()) ListPlace.showUnder(document.querySelector('.older-fold-head'));
    };
  }

  // Bind worktree header events
  sidebarContent.querySelectorAll('.worktree-header').forEach(wtHeader => {
    const wtFId = wtHeader.id.replace('ph-', '');
    const wtProject = projects.find(p => folderId(p.projectPath) === wtFId);
    if (!wtProject) return;

    bindHeader(wtHeader, wtProject);
    const wtHideBtn = wtHeader.querySelector('.worktree-hide-btn');
    if (wtHideBtn) {
      wtHideBtn.onclick = async (e) => {
        e.stopPropagation();
        await hideFolder(wtProject.projectPath, worktreeName(wtProject.projectPath), 'worktree'); // hide-undo.js
      };
    }
  });

  sidebarContent.querySelectorAll('.slug-group-header').forEach(header => {
    const archiveBtn = header.querySelector('.slug-group-archive-btn');
    if (archiveBtn) {
      archiveBtn.onclick = async (e) => {
        e.stopPropagation();
        const group = header.parentElement;
        const sessions = [...group.querySelectorAll('.session-item')]
          .map((item) => sessionMap.get(item.dataset.sessionId))
          .filter((session) => session && !session.archived);
        // Asked only when something would be stopped; the rest has Undo.
        const question = archiveQuestion(sessions, `Archive the ${sessions.length} session${sessions.length > 1 ? 's' : ''} of this group?`);
        if (question.asks && !await confirmDialog(question.message, question)) return;
        await archiveSessionList(question.asked);
      };
    }
    header.onclick = (e) => {
      if (e.target.closest('.slug-group-archive-btn')) return;
      header.parentElement.classList.toggle('collapsed');
      saveExpandedSlugs();
    };
  });

  sidebarContent.querySelectorAll('.slug-group-more').forEach(moreBtn => {
    moreBtn.onclick = () => {
      const group = moreBtn.closest('.slug-group');
      if (group) {
        group.classList.remove('collapsed');
        saveExpandedSlugs();
      }
    };
  });

  sidebarContent.querySelectorAll('.sessions-more-toggle').forEach(moreBtn => {
    const olderList = moreBtn.nextElementSibling;
    if (!olderList || !olderList.classList.contains('sessions-older')) return;
    moreBtn.onclick = (e) => {
      if (e.target.closest('button')) return;
      moreBtn.classList.toggle('expanded');
      const all = moreBtn.classList.contains('expanded');
      shownAll[all ? 'add' : 'delete'](moreBtn.id);
      if (all && olderList.dataset.unfilled) SidebarMotion.drawStill();
    };

    const archiveOlderBtn = moreBtn.querySelector('.sessions-older-archive-btn');
    if (archiveOlderBtn) {
      archiveOlderBtn.onclick = async (e) => {
        e.stopPropagation();
        const sessions = (olderSessions.get(olderList.id) || []).filter((session) => !session.archived);
        if (sessions.length === 0) return;
        const question = archiveQuestion(sessions, `Archive all ${sessions.length} older session${sessions.length > 1 ? 's' : ''}?`);
        if (question.asks && !await confirmDialog(question.message, question)) return;
        await archiveSessionList(question.asked);
      };
    }
  });

  sidebarContent.querySelectorAll('.session-item').forEach(item => {
    const sessionId = item.dataset.sessionId;
    // Before the check: the session of an unlisted alarm may be unknown here.
    const dismissBtn = item.querySelector('.rowless-dismiss');
    if (dismissBtn) dismissBtn.onclick = (e) => { e.stopPropagation(); dismissAlarm(sessionId); };
    const session = sessionMap.get(sessionId);
    if (!session || boundRows.get(item) === session) return;
    boundRows.set(item, session);

    item.onclick = () => openFromRow(session); // read-first.js

    // The drag handle of a running one has a right-click of its own ("move to another
    // window", session-drag.js), which runs first: without the check the second menu
    // would replace it.
    item.oncontextmenu = (e) => {
      if (e.defaultPrevented) return;
      if (typeof showContextMenu !== 'function') return;
      e.preventDefault();
      openSessionMenu(session, { x: e.clientX, y: e.clientY });
    };

    // A render reuses the elements of the marks by their place, clicks included:
    // the mark that stands where the pin was would still unpin.
    item.querySelectorAll('.session-marks > *').forEach((mark) => { mark.onclick = null; });
    const pin = item.querySelector('.session-pin');
    if (pin) pin.onclick = (e) => { e.stopPropagation(); toggleSessionStar(session); };

    const parts = item.querySelector('.session-parts');
    if (parts) parts.onclick = (e) => { e.stopPropagation(); SessionChains.openMenu(session, parts); };

    const pull = item.querySelector('.session-pull');
    if (pull) pull.onclick = (e) => { e.stopPropagation(); window.PullRequests.openMenu(session.sessionId, pull); };

    const mute = item.querySelector('.session-mute');
    if (mute) mute.onclick = (e) => { e.stopPropagation(); toggleSessionMute(session); };

    const summaryEl = item.querySelector('.session-summary');
    if (summaryEl) {
      summaryEl.ondblclick = (e) => { e.stopPropagation(); startRename(summaryEl, session); };
    }

    const stopBtn = item.querySelector('.session-stop-btn, .session-dismiss-btn');
    if (stopBtn) {
      stopBtn.onclick = (e) => {
        e.stopPropagation();
        // Asked at the click: it may have ended since the row was drawn.
        if (isRowDismissible(sessionId)) dismissRow(session);
        else confirmAndStopSession(sessionId);
      };
    }

    const backBtn = item.querySelector('.session-back-btn');
    if (backBtn) backBtn.onclick = (e) => { e.stopPropagation(); window.SetAside.takeBack(session.sessionId); };

    const moreBtn = item.querySelector('.session-more-btn');
    if (moreBtn) moreBtn.onclick = (e) => { e.stopPropagation(); openSessionMenu(session, { anchor: moreBtn }); };

    const archiveBtn = item.querySelector('.session-archive-btn');
    if (archiveBtn) archiveBtn.onclick = (e) => { e.stopPropagation(); return toggleArchiveSession(session); };
    if (typeof bindSearchPassage === 'function') bindSearchPassage(item, session);
  });

  // Auto-expand slug group if it contains the active session
  if (activeSessionId) {
    const activeItem = sidebarContent.querySelector(`[data-session-id="${activeSessionId}"]`);
    const collapsedGroup = activeItem?.closest('.slug-group.collapsed');
    if (collapsedGroup) {
      collapsedGroup.classList.remove('collapsed');
      saveExpandedSlugs();
    }
  }
}

// --- What the row's buttons and its menu do ---

async function toggleSessionStar(session) {
  let starred;
  try { ({ starred } = await window.api.toggleStar(session.sessionId)); } catch (err) {
    globalThis.sayFailure?.(`“${archivedName(session)}” is ${session.starred ? 'still pinned' : 'not pinned'}`, err, '');
    return;
  }
  session.starred = starred;
  refreshSidebar({ resort: true });
}

function toggleSessionMute(session) {
  if (!window.speech) return;
  window.speech.toggleMuted(session.sessionId);
  refreshSidebar();
}

function toggleUnread(session) {
  if (responseReadySessions.has(session.sessionId)) clearUnread(session.sessionId);
  else markUnread(session.sessionId);
  refreshSidebar();
}

function forkRow(session) {
  const project = [...cachedAllProjects, ...cachedProjects].find((p) => p.sessions.some((s) => s.sessionId === session.sessionId));
  if (project) forkSession(session, project);
}

/** Nothing of it runs, and something would otherwise keep the row there: a kept exit, a fault, a start that never was. */
function isRowDismissible(sessionId) {
  const signals = sessionSignals.get(sessionId);
  return !isSessionRunning(sessionId) && !!(signals?.exit || signals?.faultId || isDismissibleSession(sessionId) || didNotOpen(sessionId));
}

function dismissRow(session) {
  dismissAlarm(session.sessionId);
  if (isDismissibleSession(session.sessionId)) dismissSession(session.sessionId);
  else if (didNotOpen(session.sessionId)) { dropUnopened(session.sessionId); refreshSidebar(); }
}

/** The entries of the one menu of a session. position: where it opens, for the list of the windows. fork: where a fork goes, if not beside it. */
function sessionMenuEntries(session, position, { fork = () => forkRow(session) } = {}) {
  const id = session.sessionId;
  // Taken now: the button is off the page again once the pointer has left the row.
  const box = position.anchor?.getBoundingClientRect();
  // And before the menu has the keyboard: what the menu key was pressed on. A terminal gets it back anyway.
  const had = document.activeElement;
  const from = had?.matches(':focus-visible') && !had.matches('input, textarea') ? had : null;
  const details = () => SidebarDetails.open(session.sessionId, box ? { x: box.left, y: box.top } : position, from);
  if (session.onlyCopy) return window.SessionKeep.items(session, details);
  const facts = {
    alive: isSessionRunning(id),
    ...window.SetAside.factsOf(session),
    afterLimit: window.AfterLimit?.menuItem(id),
    dismissible: isRowDismissible(id),
    unread: responseReadySessions.has(id),
    starred: !!session.starred,
    muted: !!(window.speech && window.speech.isMuted(id)),
    isTerminal: session.type === 'terminal',
    archived: !!session.archived,
    keepCopy: !!session.keepCopy,
    nextMessages: window.NextMessages?.menuItems(session),
    color: window.PinColors?.sessionItem(sessionMap.get(id) || session),
    projectColor: window.PinColors?.projectItem(sessionMap.get(id) || session),
  };
  // Not for a terminal: filing one needs persistTerminalSession(), which
  // terminal-manager.js does not have.
  const moves = facts.isTerminal || typeof sessionMoveItems !== 'function' ? [] : sessionMoveItems(session);
  // As it is now: a row waits with its new content while the pointer is on the list.
  const items = SidebarMenu.sessionItems(sessionMap.get(id) || session, facts, {
    stop: () => confirmAndStopSession(session.sessionId),
    dismiss: () => dismissRow(session),
    rename: () => askSessionName(sessionMap.get(session.sessionId) || session),    // switcher-actions.js
    fork,
    startAgain: () => window.StartAgain.open(session),
    model: () => window.ModelChoice.open(session.sessionId, box ? { x: box.left, y: box.bottom } : position),
    messageHistory: () => showJsonlViewer(session),
    agents: () => window.AgentsPage.open(session.sessionId),
    changedFiles: () => openSessionFiles(session.sessionId),
    details,
    work: () => openSessionWork(session.sessionId),    // work-page.js
    toggleUnread: () => toggleUnread(session),
    ...window.SetAside.actionsOf(session),
    labels: () => window.SessionLabels.open(session),
    keepCopy: () => window.SessionKeep.toggle(session),
    resumeWithOptions: () => showResumeSessionDialog(session),
    togglePin: () => toggleSessionStar(session),
    toggleMute: () => toggleSessionMute(session),
    moveToWindow: () => openMoveMenu(session.sessionId, box ? box.left : position.x, box ? box.bottom : position.y),
    toggleArchive: () => toggleArchiveSession(session),
    deleteForGood: () => deleteSessionForGood(session),    // session-delete.js
  }, {
    more: moreOfSession(session),
    parts: SessionChains.menuItems(session),
    moves: { label: projectForSession(session) ? 'Move to track or project' : 'Move to project', items: moves },
  });
  window.BranchBehind?.addTo(items, session);    // "Bring in main…"
  return window.PullMake?.addTo(items, session) || items;    // "Make a pull request…"
}

/** The menu of a row. position: { x, y } or { anchor }, as showContextMenu takes it. */
function openSessionMenu(session, position) {
  showContextMenu(sessionMenuEntries(session, position), position);
}

/** The menu of a header; position as for a row's. */
/** onTop: the sessions under a header of the active ones. "Stop all" there is for them too, also for those in worktrees. */
function openHeaderMenu(project, { anchor, x, y, onTop }) {
  // Taken now, as for a row: by the time an item is picked the button is off the page.
  const box = anchor ? anchor.getBoundingClientRect() : new DOMRect(x, y, 0, 0);
  // Whether the menu was opened with a key: the list of tasks then takes the keyboard.
  const byKey = !!document.activeElement?.matches?.('#sidebar-content :focus-visible');
  const act = {
    page: () => window.FolderPage.open(project.projectPath),
    start: {
      claude: async () => launchNewSession(project, await resolveDefaultSessionOptions(project)),
      options: () => showNewSessionDialog(project),
      prompt: () => window.SavedPrompts.startSession(project),
      attempts: () => window.AttemptsStart.open(project),
      terminal: () => launchTerminalSession(project),
    },
    tasks: () => showTaskPopover(project, { getBoundingClientRect: () => box, contains: () => false, matches: () => byKey }),
    schedule: () => (typeof showScheduleDialog === 'function' ? showScheduleDialog({ cwd: project.projectPath }) : launchScheduleCreator(project)),
    search: () => window.SearchIn.folder(project.projectPath),
    settings: () => openSettingsViewer('project', project.projectPath),
    group: () => FolderGroupsView.choose(project.projectPath),
    stopAll: window.FolderStop?.item(project.projectPath, onTop),
    // Where they are in the list: with the filter Archived.
    unarchiveAll: showArchived && project.sessions.some((s) => s.archived) ? () => unarchiveAll(project.sessions) : null, // of a search, only what it found
    archiveAll: () => archiveProjectSessions(project),
    star: ProjectStars.item(project.projectPath),
    color: window.PinColors?.folderItem(project.projectPath),
    // The branch that is checked out there: git-land.js.
    merge: WORKTREE_PATH.test(project.projectPath) ? () => WorktreeRemove.merge(project.projectPath) : null,
    removeTree: WORKTREE_PATH.test(project.projectPath) ? () => WorktreeRemove.remove(project.projectPath) : null, // worktree-remove.js
  };
  showFolderMenu(project.projectPath, (place) => SidebarMenu.headerItems(project, act, place), anchor ? { anchor } : { x, y }); // repo-link.js
}

async function archiveSessionList(sessions) {
  const done = [];
  const stopped = [];
  const kept = []; // did not stop
  const begun = []; // began something after the click or the question, which nobody agreed to lose
  const failed = []; // main could not archive them
  let why = null;
  let shown = null;
  for (const session of sessions) {
    if (!session || session.archived) continue;
    if (activePtyIds.has(session.sessionId)) {
      const { agreed } = session;
      if (agreed === 'ended' || (agreed === 'rests' && StopWords.loses(session, session.sessionId))) { begun.push(session); continue; }
      const onScreen = activeSessionId === session.sessionId;
      let refused = false; // by main, which knew of something to lose
      const mayArchive = typeof stopSessionForArchive === 'function' && await stopSessionForArchive(session.sessionId, { atRest: agreed === 'rests', onRefused: () => { refused = true; } });
      if (!mayArchive) { (refused ? begun : kept).push(session); continue; }
      stopped.push(session);
      if (onScreen) shown = session;
    }
    try {
      await window.api.archiveSession(session.sessionId, 1, window.SessionChains?.ownRows(session.sessionId));
    } catch (err) {
      console.error('[archive] not archived:', session.sessionId, err);
      failed.push(session);
      why = err;
      continue;
    }
    // Else its error would come back at once under "Not listed here".
    if (typeof dismissAlarm === 'function') dismissAlarm(session.sessionId);
    const row = sessionMap.get(session.sessionId);
    if (row) row.archived = 1;
    done.push(session);
  }
  pollActiveSessions();
  loadProjects();
  noteArchived(done, { stopped: stopped.filter((s) => done.includes(s)), shown: done.includes(shown) ? shown : null });
  if (failed.length) globalThis.sayFailure?.(`${failed.length === 1 ? `“${archivedName(failed[0])}” was` : `${failed.length} sessions were`} not archived`, why, failed.some((s) => stopped.includes(s)) ? 'What ran in there was stopped. Nothing of the conversation is lost. Archive it again.' : 'Archive it again.');
  if (begun.length) globalThis.sayFailure?.(`${begun.length === 1 ? `“${archivedName(begun[0])}” was` : `${begun.length} sessions were`} not archived, because ${begun.length === 1 ? 'it' : 'they'} began something meanwhile`, '', 'Archive again to stop what runs.');
  if (kept.length) globalThis.sayFailure?.(`${kept.length === 1 ? `“${archivedName(kept[0])}” was` : `${kept.length} sessions were`} not archived, because ${kept.length === 1 ? 'it' : 'they'} did not stop`, '', ARCHIVE_NEXT);
}

/** isFixed: the html is one out of the source, and the same for every row. */
function buildMark(className, title, html, { isFixed = false } = {}) {
  const mark = document.createElement('span');
  mark.className = className;
  mark.title = title;
  if (title) { mark.setAttribute('role', 'img'); mark.setAttribute('aria-label', title); }
  if (isFixed) stampHtml(mark, html); else mark.innerHTML = html;
  return mark;
}

/** The buttons at the right end of the row. The stylesheet shows them under the pointer, in place of context and age. */
function buildRowActions(shown, archived) {
  const looks = {
    back: ['session-back-btn', 'Bring back', SidebarMenu.BACK_ICON],
    stop: ['session-stop-btn', 'Stop session', SidebarMenu.STOP_ICON],
    dismiss: ['session-dismiss-btn', 'Dismiss', SidebarMenu.DISMISS_ICON],
    archive: ['session-archive-btn', archived ? 'Unarchive' : 'Archive', ICONS.archive(15)],
    more: ['session-more-btn', 'More', PICONS.dots(14)],
  };
  const actions = document.createElement('div');
  actions.className = 'session-actions';
  for (const action of shown) {
    const button = document.createElement('button');
    const [className, title, html] = looks[action];
    button.className = className;
    button.title = title;
    stampHtml(button, html);
    actions.append(button);
  }
  return actions;
}

const UNREAD_MARK = '<svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="6" cy="6" r="1.5" fill="currentColor"/></svg>';
const UNOPENED_MARK = '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="6" cy="6" r="5"/><path d="M6 3.2v3.4M6 8.8v0"/></svg>';

const rowShells = new Map();    // which buttons and state -> an empty row with them. A render needs one for every session, and a copy is quick

/** A row with all its parts, and nothing in them but the handle, the sign of its state and the buttons. */
function buildRowShell(session, st) {
  const id = session.sessionId;
  const shown = SidebarMenu.rowActions({
    alive: isSessionRunning(id) || !!sessionSignals.get(id)?.live,    // as in isListedAbove
    dismissible: isRowDismissible(id),
    isTerminal: session.type === 'terminal',
    aside: isSessionSetAside(id),
  });
  const key = [shown, !!session.archived, st.state, SessionState.stateText(st)].join('|');
  if (rowShells.has(key)) return rowShells.get(key).cloneNode(true);

  const make = (tag, className, ...children) => {
    const el = document.createElement(tag);
    el.className = className;
    el.append(...children);
    return el;
  };
  // Drag handle for tearing the session into another window.
  //
  // On the LEFT: under the pointer the right end of the row is for its buttons.
  //
  // A handle rather than the whole row: the row's click-to-open is an
  // on-property (see rebindSidebarEvents), and making the entire row a drag
  // source makes ordinary clicking feel unreliable.
  const dragHandle = document.createElement('span');
  dragHandle.className = 'session-drag-handle';
  dragHandle.title = 'Drag to another window, or outside all of them for a new one. In the order By hand: to another place in its group. A right-click lists the windows';
  dragHandle.setAttribute('aria-hidden', 'true');    // for the pointer; the menu moves a session too
  // One path: a render copies and compares it for every row.
  stampHtml(dragHandle, '<svg width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M2 2h0M6 2h0M2 7h0M6 7h0M2 12h0M6 12h0"/></svg>');

  const shell = make('div', 'session-item', make('div', 'session-row', dragHandle, buildStateSymbol(),
    make('div', 'session-summary'), make('span', 'session-marks'), buildSessionPill(),
    make('span', 'session-data', make('span', 'session-time')), buildRowActions(shown, session.archived)));
  showSessionState(shell, st);
  // The pill is for what this one session says.
  shell.querySelector('.session-pill').replaceWith(buildSessionPill());
  if (rowShells.size > 200) rowShells.clear();    // the times of those set aside add up
  rowShells.set(key, shell);
  return shell.cloneNode(true);
}

function buildSessionItem(session) {
  const st = stateForSession(session);
  const item = buildRowShell(session, st);
  const [, , summaryEl, marksEl, , dataEl] = item.firstChild.children;
  item.id = 'si-' + session.sessionId;
  if (session.type === 'terminal') item.classList.add('is-terminal');
  if (session.archived) item.classList.add('archived-item');
  if (activePtyIds.has(session.sessionId)) item.classList.add('has-running-pty');
  if (attentionSessions.has(session.sessionId)) item.classList.add('needs-attention');
  if (responseReadySessions.has(session.sessionId)) item.classList.add('response-ready');
  if (sessionBusyState.get(session.sessionId)) item.classList.add('cli-busy');
  item.dataset.sessionId = session.sessionId;

  const displayName = cleanDisplayName(SessionChains.titleOf(session));

  // What applies to the session, as small marks behind its name. Asked of
  // speech here and not kept, because every render builds the row again.
  if (session.starred) marksEl.append(buildMark('session-pin', `${window.PinColors?.pinText(session) || 'Pinned'}: click to unpin`, ICONS.pin(12), { isFixed: true }));
  window.PinColors?.dressRow(item, session);
  if (window.speech && window.speech.isMuted(session.sessionId)) {
    marksEl.append(buildMark('session-mute', 'Muted: no voice, no notifications. Click to undo', ICONS.speakerMuted(12), { isFixed: true }));
  }

  // A reminder set by hand. The ring of the state says it as well, but not while the session works or asks.
  if (unreadByHand.has(session.sessionId)) marksEl.append(buildMark('session-unread', 'Marked as unread', UNREAD_MARK, { isFixed: true }));
  if (didNotOpen(session.sessionId)) {
    marksEl.append(buildMark('session-unopened', 'It did not open: click to see why', `${UNOPENED_MARK}<span class="mark-label">failed to start</span>`));
  }
  const elsewhereMark = buildElsewhereMark(session.sessionId);
  if (elsewhereMark) marksEl.append(elsewhereMark);
  const remoteMark = window.RemoteLink?.buildMark(session.sessionId);
  if (remoteMark) marksEl.append(remoteMark);
  const pullMark = window.PullChecks?.buildMark(session.sessionId);
  if (pullMark) marksEl.append(pullMark);
  if (session.onlyCopy) marksEl.append(window.SessionKeep.mark(session));
  const partsMark = SessionChains.buildMark(session);
  if (partsMark) marksEl.append(partsMark);

  summaryEl.textContent = displayName;
  const sharedMark = window.SharedFiles?.buildMark(session.sessionId);
  if (sharedMark) dataEl.before(sharedMark);

  // Context and last activity, at the right end. The 30s label ticker in app.js
  // updates .session-time only, so it must stay its own span.
  const timeEl = dataEl.firstChild;
  timeEl.textContent = SidebarModel.ageText(new Date(session.modified).getTime(), Date.now());

  // Context tokens of a running session, e.g. "412K" (ctx-handoff.js). The span
  // is always created, and left empty when there is nothing to show, so
  // ctx-handoff.js can fill it in place between renders. The stylesheet shows it
  // once a handoff is near. Derived here on every render because
  // morphdom rebuilds this element; guarded and wrapped because a missing or
  // broken meter must not cost the row.
  try {
    const handoffChip = document.createElement('span');
    handoffChip.className = 'handoff-chip';
    const chip = typeof handoffChipState === 'function' ? handoffChipState(session.sessionId) : null;
    if (chip) {
      handoffChip.textContent = chip.text;
      if (chip.level) handoffChip.className += ' handoff-' + chip.level;
      if (chip.stale) handoffChip.className += ' handoff-stale';
      handoffChip.title = chip.title;
    }
    dataEl.insertBefore(handoffChip, timeEl);
  } catch {}

  // Ultracode on: a bolt among the marks (ctx-handoff.js). Built, left empty
  // and filled in place the same way, and guarded for the same reason.
  try {
    const boltEl = document.createElement('span');
    boltEl.className = 'handoff-bolt';
    const bolt = typeof handoffBoltState === 'function' ? handoffBoltState(session.sessionId) : null;
    if (bolt) {
      boltEl.innerHTML = bolt.html;
      boltEl.title = bolt.title;
      boltEl.setAttribute('role', 'img');
      boltEl.setAttribute('aria-label', bolt.title);
    }
    marksEl.append(boltEl);
  } catch {}

  // Started by a scheduled task: a clock with its name.
  if (session.scheduleId && typeof scheduleChipHtml === 'function') {
    marksEl.append(buildMark('session-schedule-chip', '', scheduleChipHtml(session, { compact: true })));
  }

  if (session.type === 'terminal') {
    const badge = document.createElement('span');
    badge.className = 'terminal-badge';
    badge.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>';
    summaryEl.prepend(badge);
  }

  // Marks a session that is running and displayed in a DIFFERENT window, so
  // clicking it here is understood as "bring it to this window".
  if (typeof window._isOwnedElsewhere === 'function' && window._isOwnedElsewhere(session.sessionId)) {
    item.classList.add('owned-elsewhere');
    marksEl.append(buildMark('session-elsewhere', 'Open in another window — click to bring it here',
      '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="13" height="12" rx="2"></rect><path d="M8 21h11a2 2 0 0 0 2-2V9"></path></svg>', { isFixed: true }));
  }

  // While a search is on: a second line with the place where it matches, and one for an earlier part.
  const passages = SessionChains.passages(session);
  if (passages.length) { item.classList.add('has-passage'); item.append(...passages); }
  showSessionState(item, st);

  return item;
}

/** The automatic title typed as a name is no name. Resolves to the title that shows now. */
async function saveSessionName(session, typed) {
  const newName = typed.trim();
  const fallback = session.aiTitle || session.summary;
  const nameToSave = (newName && newName !== fallback) ? newName : null;
  try { await window.api.renameSession(session.sessionId, nameToSave); } catch (err) {
    globalThis.sayFailure?.('The new name was not saved. The session keeps the old one', err, `What you typed: ${newName || '(nothing)'}`);
    return session.name || fallback;
  }
  const had = session.name || null;
  session.name = nameToSave;
  if (typeof syncTerminalHeaderName === 'function') syncTerminalHeaderName();
  if (had !== nameToSave) globalThis.noteRenamed?.(session, had); // change-undo.js
  return nameToSave || fallback;
}

function startRename(summaryEl, session) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'session-rename-input';
  input.ariaLabel = 'Name of the session';
  input.value = SessionChains.titleOf(session) || '';
  // Read back, not kept from above: a text input drops line breaks from what
  // it is given, and it is the box's own text that "unchanged" is judged by.
  const openedWith = input.value;
  // The box sits inside the session row, whose click opens the session and
  // moves the keyboard to its terminal: that blurs the box and closes it.
  input.addEventListener('click', (e) => e.stopPropagation());
  // A right-click in the box (to paste) is not one on the row either: the
  // row's would open its menu on top of the half-typed name.
  input.addEventListener('contextmenu', (e) => e.stopPropagation());

  summaryEl.replaceWith(input);
  input.focus();
  input.select();

  // The list waits while a name is typed (renderProjects). Not from inside the
  // blur: a render gives the keyboard to the terminal, and what was clicked to
  // leave the box would not get it.
  const drawList = () => {
    if (typeof refreshSidebar === 'function') setTimeout(() => refreshSidebar({ reason: 'sessions' }));
  };

  const save = async () => {
    // Left as it was opened: nothing was typed, so nothing is saved and the
    // row goes back as it was. Without this an automatic title that changed
    // while the box was open, or one the box could not hold exactly, no longer
    // matched `fallback` below and was saved as a typed name.
    if (input.value === openedWith) {
      input.replaceWith(summaryEl);
      drawList();
      return;
    }
    const title = await saveSessionName(session, input.value); // the old one when that failed

    const newSummary = document.createElement('div');
    newSummary.className = 'session-summary';
    newSummary.textContent = title;
    newSummary.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      startRename(newSummary, session);
    });
    input.replaceWith(newSummary);
    drawList();
  };

  // The box goes, and the keyboard with it. Held, the key would go on into the session.
  const keyboardBack = () => {
    ignoreHeldKey();
    restoreFocusAfterAppDialog(null);
  };

  input.addEventListener('blur', save);
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    // The terminal has the keyboard before the key is over: its Enter would send what stands at the prompt.
    e.preventDefault();
    if (e.key === 'Enter') { input.blur(); keyboardBack(); }
    if (e.key === 'Escape') {
      input.removeEventListener('blur', save);
      const restored = document.createElement('div');
      restored.className = 'session-summary';
      restored.textContent = SessionChains.titleOf(session);
      restored.addEventListener('dblclick', (ev) => {
        ev.stopPropagation();
        startRename(restored, session);
      });
      input.replaceWith(restored);
      drawList();
      keyboardBack();
    }
  });
}
