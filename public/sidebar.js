// --- Sidebar rendering ---
// Depends on globals: sidebarContent, openSessions, activeSessionId, activePtyIds,
// pendingSessions, sessionMap, sortedOrder, searchMatchIds,
// searchMatchProjectPaths, showStarredOnly, showRunningOnly, showTodayOnly,
// visibleSessionCount, sessionMaxAgeDays, attentionSessions, responseReadySessions,
// sessionBusyState, cachedProjects, cachedAllProjects, gridCards, gridViewActive (app.js)
// Depends on: cleanDisplayName, formatDate, escapeHtml (utils.js), ICONS (icons.js),
// nestWorktrees, worktreeName (worktree-groups.js),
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

function slugId(slug) {
  return 'slug-' + slug.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function folderId(projectPath) {
  // Every other character by its number, not as one and the same "_": two
  // projects with one id would share their rows and buttons.
  return 'project-' + projectPath.replace(/[^a-zA-Z0-9-]/g, (c) => '_' + c.charCodeAt(0).toString(16) + '_');
}

function buildSlugGroup(slug, sessions) {
  const group = document.createElement('div');
  const id = slugId(slug);
  const expanded = getExpandedSlugs().has(id);
  group.className = expanded ? 'slug-group' : 'slug-group collapsed';
  group.id = id;

  const mostRecent = sessions.reduce((a, b) =>
    new Date(b.modified) > new Date(a.modified) ? b : a);
  const displayName = cleanDisplayName(mostRecent.name || mostRecent.aiTitle || mostRecent.summary || slug);
  const mostRecentTime = new Date(mostRecent.modified);
  const timeStr = formatDate(mostRecentTime);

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
  meta.innerHTML = `<span class="slug-group-dot${hasRunning ? ' running' : ''}"></span><span class="slug-group-count">${sessions.length} sessions</span> ${escapeHtml(timeStr)}`;

  const archiveSlugBtn = document.createElement('button');
  archiveSlugBtn.className = 'slug-group-archive-btn';
  archiveSlugBtn.title = 'Archive all sessions in group';
  archiveSlugBtn.innerHTML = ICONS.archive(14);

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

function renderProjects(projects, resort) {
  FoldedRows.begin();
  // A search or a filter leaves few rows, and all of them are wanted.
  const mayFold = searchMatchIds === null && !showStarredOnly && !showRunningOnly && !showTodayOnly;
  const newSidebar = document.createElement('div');

  // Sort project groups using sortedOrder as source of truth
  if (!resort && sortedOrder.length > 0) {
    const orderIndex = new Map(sortedOrder.map((e, i) => [e.projectPath, i]));
    projects = [...projects].sort((a, b) => {
      const aPos = orderIndex.get(a.projectPath);
      const bPos = orderIndex.get(b.projectPath);
      if (aPos !== undefined && bPos !== undefined) return aPos - bPos;
      if (aPos === undefined && bPos !== undefined) return -1;
      if (aPos !== undefined && bPos === undefined) return 1;
      return 0;
    });
  }
  // projects are now in the correct order (data order for resort, preserved order otherwise)

  const newSortedOrder = [];

  // Process a project's sessions: filter, sort, slug-group, order, and truncate.
  // Returns { filtered, visible, older, sortOrderEntry } or null if project should be skipped.
  function processProjectSessions(project, resort) {
    let filtered = project.sessions;
    if (showStarredOnly) filtered = filtered.filter(s => s.starred);
    if (showRunningOnly) filtered = filtered.filter(s => activePtyIds.has(s.sessionId));
    if (showTodayOnly) {
      const now = new Date();
      const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      filtered = filtered.filter(s => {
        if (!s.modified) return false;
        const d = new Date(s.modified);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` === todayStr;
      });
    }
    const anyFilterActive = showStarredOnly || showRunningOnly || showTodayOnly || searchMatchIds !== null;
    if (filtered.length === 0 && !project._projectMatchedOnly && (project.sessions.length > 0 || anyFilterActive)) return null;

    // Sort. What a session is sorted by is found once, not for every pair.
    filtered = filtered.map((session) => {
      const running = isSessionRunning(session.sessionId);
      return { session, time: new Date(session.modified).getTime(), pri: (running ? 2 : 0) + (session.starred ? 1 : 0) };
    }).sort((a, b) => (b.pri - a.pri) || (b.time - a.time)).map((entry) => entry.session);

    // Slug grouping
    const slugMap = new Map();
    const ungrouped = [];
    for (const session of filtered) {
      if (session.slug) {
        if (!slugMap.has(session.slug)) slugMap.set(session.slug, []);
        slugMap.get(session.slug).push(session);
      } else {
        ungrouped.push(session);
      }
    }
    const allItems = [];
    for (const session of ungrouped) {
      const isRunning = isSessionRunning(session.sessionId);
      allItems.push({ sortTime: new Date(session.modified).getTime(), pinned: !!session.starred, running: isRunning, id: 'si-' + session.sessionId, sessions: [session], build: () => buildSessionItem(session) });
    }
    for (const [slug, sessions] of slugMap) {
      const mostRecentTime = Math.max(...sessions.map(s => new Date(s.modified).getTime()));
      const hasRunning = sessions.some(s => isSessionRunning(s.sessionId));
      const hasPinned = sessions.some(s => s.starred);
      const alone = sessions.length === 1;
      allItems.push({
        sortTime: mostRecentTime, pinned: hasPinned, running: hasRunning, sessions,
        id: alone ? 'si-' + sessions[0].sessionId : slugId(slug),
        build: () => (alone ? buildSessionItem(sessions[0]) : buildSlugGroup(slug, sessions)),
      });
    }

    // Sort render items
    const prevEntry = sortedOrder.find(e => e.projectPath === project.projectPath);
    if (resort || !prevEntry) {
      allItems.sort((a, b) => {
        const aPri = (a.pinned && a.running ? 3 : a.running ? 2 : a.pinned ? 1 : 0);
        const bPri = (b.pinned && b.running ? 3 : b.running ? 2 : b.pinned ? 1 : 0);
        if (aPri !== bPri) return bPri - aPri;
        return b.sortTime - a.sortTime;
      });
    } else {
      const orderIndex = new Map(prevEntry.itemIds.map((id, i) => [id, i]));
      allItems.sort((a, b) => {
        const aPos = orderIndex.get(a.id);
        const bPos = orderIndex.get(b.id);
        if (aPos !== undefined && bPos !== undefined) return aPos - bPos;
        if (aPos === undefined && bPos !== undefined) return -1;
        if (aPos !== undefined && bPos === undefined) return 1;
        return b.sortTime - a.sortTime;
      });
    }

    // Truncate
    let visible = [];
    let older = [];
    if (searchMatchIds !== null || showStarredOnly || showRunningOnly || showTodayOnly) {
      visible = allItems;
    } else {
      let count = 0;
      const ageCutoff = Date.now() - sessionMaxAgeDays * 86400000;
      for (const item of allItems) {
        if (item.running || item.pinned || (count < visibleSessionCount && item.sortTime >= ageCutoff)) {
          visible.push(item);
          count++;
        } else {
          older.push(item);
        }
      }
      if (visible.length === 0 && older.length > 0) { visible = older; older = []; }
    }

    return {
      filtered, visible, older,
      sortOrderEntry: { projectPath: project.projectPath, itemIds: allItems.map(item => item.id) },
    };
  }

  // Build the sessions list DOM (shared between projects and worktrees)
  // closed: its header is folded, so nothing in it is on screen
  function buildSessionsList(fId, visible, older, closed) {
    const sessionsList = document.createElement('div');
    sessionsList.className = 'project-sessions';
    sessionsList.id = 'sessions-' + fId;
    FoldedRows.fill(sessionsList, visible, closed);
    if (older.length > 0) {
      const moreBtn = document.createElement('div');
      moreBtn.className = 'sessions-more-toggle';
      moreBtn.id = 'older-' + fId;

      const moreLabel = document.createElement('span');
      moreLabel.className = 'sessions-more-label';

      const archiveOlderBtn = document.createElement('button');
      archiveOlderBtn.className = 'sessions-older-archive-btn';
      archiveOlderBtn.title = 'Archive all older sessions';
      archiveOlderBtn.setAttribute('aria-label', 'Archive all older sessions');
      stampHtml(archiveOlderBtn, ICONS.archive(14));

      moreBtn.appendChild(moreLabel);
      moreBtn.appendChild(archiveOlderBtn);
      const olderList = document.createElement('div');
      olderList.className = 'sessions-older';
      olderList.id = 'older-list-' + fId;
      olderList.style.display = 'none';
      const drawnOlder = mayFold && document.getElementById(olderList.id);
      FoldedRows.fill(olderList, older, closed || (mayFold && (!drawnOlder || drawnOlder.style.display === 'none')));
      // An older render item can be a slug group containing several sessions.
      // Count the unarchived sessions so this label matches the archive
      // confirmation and the work the archive button will perform.
      FoldedRows.keepOlder(olderList.id, older);
      moreLabel.textContent = `+ ${FoldedRows.olderOf(olderList.id).length} older`;
      sessionsList.appendChild(moreBtn);
      sessionsList.appendChild(olderList);
    }
    return sessionsList;
  }

  // Whether a header will be folded: as it is on screen (onBeforeElUpdated below keeps that), else as it is built.
  const willBeFolded = (header) => {
    const drawn = mayFold && document.getElementById(header.id);
    return mayFold && (drawn || header).classList.contains('collapsed');
  };

  // Projects the filters leave something of. Only under one of these can a
  // worktree be nested; any other is drawn by itself (worktree-groups.js).
  const drawn = new Map();
  for (const project of projects) {
    const result = processProjectSessions(project, resort);
    if (result) drawn.set(project, result);
  }
  const worktreesOf = nestWorktrees([...drawn.keys()]);
  const nested = new Set([...worktreesOf.values()].flat());

  for (const [project, result] of drawn) {
    if (nested.has(project)) continue; // drawn with its parent
    const { filtered, visible, older, sortOrderEntry } = result;
    newSortedOrder.push(sortOrderEntry);
    const fId = folderId(project.projectPath);
    const worktrees = worktreesOf.get(project) || [];

    // Build DOM
    const group = document.createElement('div');
    group.className = 'project-group';
    group.id = fId;

    const header = document.createElement('div');
    header.className = 'project-header';
    header.id = 'ph-' + fId;
    // A folder that belongs to a project (its root, or one attached to it) is
    // labelled by the project — "<project> · repos/website" — instead of by its
    // last two path segments, so the Sessions tab and the Projects tab agree on
    // what a folder is called. Both helpers live in projects-view.js and return
    // null for a folder no project owns, which is the unchanged case.
    const rootLabel = typeof projectRootLabel === 'function' ? projectRootLabel(project.projectPath) : null;
    const shortName = rootLabel || shortProjectPath(project.projectPath);
    header.title = project.projectPath;
    if (rootLabel) header.classList.add('project-header--in-project');
    // A project worktree (checked out under <project>/repos/) gets the same
    // branch mark a Claude worktree has.
    const folderMode = typeof projectFolderMode === 'function' ? projectFolderMode(project.projectPath) : null;
    const branchMark = folderMode === 'worktree'
      ? '<span class="worktree-branch-icon project-worktree-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8c0-2.76-2.46-5-5.5-5S2 5.24 2 8h2l1-1 1 1h4"/><path d="M13 7.14A5.82 5.82 0 0 1 16.5 6c3.04 0 5.5 2.24 5.5 5h-3l-1-1-1 1h-3"/><path d="M5.89 9.71c-2.15 2.15-2.3 5.47-.35 7.43l4.24-4.25.7-.7.71-.71 2.12-2.12c-1.95-1.96-5.27-1.8-7.42.35"/><path d="M11 15.5c.5 2.5-.17 4.5-1 6.5h4c2-5.5-.5-12-1-14"/></svg></span> '
      : '';
    // escapeHtml: shortProjectPath was already trusted here, but a project NAME
    // is user-typed and reaches this line through projectRootLabel.
    header.innerHTML = `<span class="arrow">&#9660;</span> ${branchMark}<span class="project-name">${escapeHtml(shortName)}</span>`;

    // The .vscode/tasks.json menu. The button itself is built by task-runner.js
    // so the running badge, the error state and this row stay with the code that
    // repaints them between renders (updateProjectTaskButtons queries these very
    // nodes). It needs project.tasks, which loadProjects() hydrates before it
    // calls refreshSidebar; unhydrated it degrades to "Set up project tasks"
    // rather than throwing. The click is bound in rebindSidebarEvents, like
    // every other header button — morphdom reuses these nodes, so a listener
    // attached here would be attached to whichever render happened to build it.
    if (typeof createProjectTaskButton === 'function') header.appendChild(createProjectTaskButton(project));

    // The folder's scheduled tasks: a plain clock opens the dialog for a new
    // one; with schedules it is tinted, counts them, and lists them. The title
    // is set by decorateScheduleButton, so it is only spelled out here for the
    // case where schedules.js is not loaded.
    const scheduleBtn = document.createElement('button');
    scheduleBtn.className = 'project-schedule-btn';
    scheduleBtn.title = 'Create scheduled task';
    stampHtml(scheduleBtn, ICONS.schedule(16));
    if (typeof decorateScheduleButton === 'function' && typeof schedulesForFolder === 'function') {
      decorateScheduleButton(scheduleBtn, schedulesForFolder(project.projectPath));
    }
    header.appendChild(scheduleBtn);

    const settingsBtn = document.createElement('button');
    settingsBtn.className = 'project-settings-btn';
    settingsBtn.title = 'Project settings';
    stampHtml(settingsBtn, ICONS.gear(16));
    header.appendChild(settingsBtn);

    const archiveGroupBtn = document.createElement('button');
    archiveGroupBtn.className = 'project-archive-btn';
    archiveGroupBtn.title = 'Archive all sessions';
    stampHtml(archiveGroupBtn, ICONS.archive(18));
    header.appendChild(archiveGroupBtn);

    const newBtn = document.createElement('button');
    newBtn.className = 'project-new-btn';
    stampHtml(newBtn, '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="6" y1="2" x2="6" y2="10"/><line x1="2" y1="6" x2="10" y2="6"/></svg>');
    newBtn.title = 'New session';
    header.appendChild(newBtn);

    // Auto-collapse if most recent session is older than threshold, or project matched with no sessions
    if (project._projectMatchedOnly) {
      header.classList.add('collapsed');
    } else if (searchMatchIds === null && !showStarredOnly && !showRunningOnly) {
      // Its worktrees count: they are inside, and a closed header hides them.
      const mostRecent = [filtered, ...worktrees.map(wt => drawn.get(wt).filtered)]
        .map(sessions => sessions[0]?.modified || '').sort().pop();
      if (mostRecent && (Date.now() - new Date(mostRecent)) > sessionMaxAgeDays * 86400000) {
        header.classList.add('collapsed');
      }
    }

    const isFolded = willBeFolded(header);
    const sessionsList = buildSessionsList(fId, visible, older, isFolded);
    group.appendChild(header);
    group.appendChild(sessionsList);

    // Render nested worktree sub-groups
    for (const wt of worktrees) {
      const wtResult = drawn.get(wt);
      newSortedOrder.push(wtResult.sortOrderEntry);

      const wtName = worktreeName(wt.projectPath);
      const wtFId = folderId(wt.projectPath);

      const wtGroup = document.createElement('div');
      wtGroup.className = 'worktree-group';
      wtGroup.id = wtFId;

      const wtHeader = document.createElement('div');
      wtHeader.className = 'worktree-header';
      wtHeader.id = 'ph-' + wtFId;
      wtHeader.innerHTML = `<span class="worktree-branch-icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8c0-2.76-2.46-5-5.5-5S2 5.24 2 8h2l1-1 1 1h4"/><path d="M13 7.14A5.82 5.82 0 0 1 16.5 6c3.04 0 5.5 2.24 5.5 5h-3l-1-1-1 1h-3"/><path d="M5.89 9.71c-2.15 2.15-2.3 5.47-.35 7.43l4.24-4.25.7-.7.71-.71 2.12-2.12c-1.95-1.96-5.27-1.8-7.42.35"/><path d="M11 15.5c.5 2.5-.17 4.5-1 6.5h4c2-5.5-.5-12-1-14"/></svg></span> <span class="worktree-name">${escapeHtml(wtName)}</span>`;

      // A worktree is its own folder with its own .vscode/tasks.json, so it gets
      // its own menu. The `true` gives it .worktree-task-btn, which the stylesheet
      // hides until the row is hovered unless a task is actually running there.
      if (typeof createProjectTaskButton === 'function') wtHeader.appendChild(createProjectTaskButton(wt, true));

      const wtHideBtn = document.createElement('button');
      wtHideBtn.className = 'worktree-hide-btn';
      wtHideBtn.title = 'Hide worktree';
      stampHtml(wtHideBtn, '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>');
      wtHeader.appendChild(wtHideBtn);

      const wtNewBtn = document.createElement('button');
      wtNewBtn.className = 'project-new-btn worktree-new-btn';
      stampHtml(wtNewBtn, '<svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="6" y1="2" x2="6" y2="10"/><line x1="2" y1="6" x2="10" y2="6"/></svg>');
      wtNewBtn.title = 'New session in worktree';
      wtHeader.appendChild(wtNewBtn);

      // Auto-collapse worktree if stale
      if (searchMatchIds === null && !showStarredOnly && !showRunningOnly) {
        const mostRecent = wtResult.filtered[0]?.modified;
        if (mostRecent && (Date.now() - new Date(mostRecent)) > sessionMaxAgeDays * 86400000) {
          wtHeader.classList.add('collapsed');
        }
      }

      const wtSessionsList = buildSessionsList(wtFId, wtResult.visible, wtResult.older, isFolded || willBeFolded(wtHeader));
      wtSessionsList.className = 'worktree-sessions';

      wtGroup.appendChild(wtHeader);
      wtGroup.appendChild(wtSessionsList);
      sessionsList.appendChild(wtGroup);
    }

    newSidebar.appendChild(group);
  }

  // Re-apply active state
  if (activeSessionId) {
    const activeItem = newSidebar.querySelector(`[data-session-id="${activeSessionId}"]`);
    if (activeItem) activeItem.classList.add('active');
  }

  morphdom(sidebarContent, newSidebar, {
    childrenOnly: true,
    onBeforeElUpdated(fromEl, toEl) {
      // Skip updating session items that have an active rename input
      if (fromEl.classList.contains('session-item') && fromEl.querySelector('.session-rename-input')) {
        return false;
      }
      if (fromEl.classList.contains('project-header')) {
        if (fromEl.classList.contains('collapsed')) {
          toEl.classList.add('collapsed');
        } else {
          toEl.classList.remove('collapsed');
        }
      }
      if (fromEl.classList.contains('slug-group') || fromEl.classList.contains('worktree-header')) {
        if (fromEl.classList.contains('collapsed')) {
          toEl.classList.add('collapsed');
        } else {
          toEl.classList.remove('collapsed');
        }
      }
      if (fromEl.classList.contains('sessions-older') && fromEl.style.display !== 'none') {
        toEl.style.display = '';
      }
      if (fromEl.classList.contains('sessions-more-toggle') && fromEl.classList.contains('expanded')) {
        toEl.classList.add('expanded');
        const label = toEl.querySelector('.sessions-more-label');
        if (label) label.textContent = '- hide older';
      }
      if (fromEl.classList.contains('slug-group-older') && fromEl.style.display !== 'none') {
        toEl.style.display = '';
      }
      if (fromEl.classList.contains('slug-group-more') && fromEl.classList.contains('expanded')) {
        toEl.classList.add('expanded');
      }
      // Transient drag state lives on live rows and is not rebuilt by
      // renderProjects, so morphdom would erase it. Renders are frequent (a
      // 300ms-debounced projects watcher, every poll, every filter toggle), so
      // without this a drag started in the sidebar loses its own highlight.
      if (fromEl.classList.contains('session-item')) {
        for (const cls of ['dragging', 'drop-before', 'drop-after']) {
          if (fromEl.classList.contains(cls)) toEl.classList.add(cls);
        }
      }
      return true;
    },
    getNodeKey(node) {
      return node.id || undefined;
    }
  });

  // Save the full sorted order (project order + item order) as source of truth
  sortedOrder = newSortedOrder;

  rebindSidebarEvents(projects);

  // Restore terminal focus after morphdom DOM updates, but not if the user is
  // interacting with an input/textarea (search box, rename input, dialogs, etc.)
  // .add-project-overlay is every dialog dialogs.js builds, the in-page
  // confirm included: its focus sits on a button, not a field, and a repaint
  // that took it away left "click Stop, press Enter" typing into the terminal.
  // Nor while any dialog is open: right after it opens, or after a click on its
  // text, the focus is on the page, and Escape would stop the turn behind it.
  if (typeof isDialogOpen === 'function' && isDialogOpen()) return;
  const ae = document.activeElement;
  const isUserTyping = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable || ae.closest('.modal-overlay, .add-project-overlay, .gg-overlay, .process-view-overlay, .open-failure, #file-panel.open')
    // A button reached with the Tab key: its Enter would send what stands in the prompt.
    || ae.matches?.(':focus-visible')
    // Text selected to copy it would no longer be, and Ctrl+C would interrupt the session.
    || (ae === document.body && document.getSelection().isCollapsed === false));
  if (activeSessionId && openSessions.has(activeSessionId) && !isUserTyping) {
    focusSessionView(openSessions.get(activeSessionId));
  }
}

/**
 * What the two "archive all" buttons ask. Their loops stop a running session
 * before archiving it: the question says so, and is a red one, only when
 * there is one to stop.
 *   lead   the question itself ('Archive all 3 sessions in tools?')
 * asked: the sessions as they are now, for archiveSessionList. A record gets
 * another id when its terminal moves on while the box is open.
 */
function archiveQuestion(sessions, lead) {
  const running = sessions.filter(s => activePtyIds.has(s.sessionId)).length;
  const working = typeof sessionBusyState === 'undefined' ? 0
    : sessions.filter(s => activePtyIds.has(s.sessionId) && sessionBusyState.get(s.sessionId) === true).length;
  const stops = running ? `\n\n${running} running session${running > 1 ? 's' : ''} will be stopped first.`
    + (working ? ` ${working} of them ${working > 1 ? 'are' : 'is'} working right now, and what ${working > 1 ? 'they are' : 'it is'} doing ends unfinished.` : '') : '';
  return { message: lead + stops, danger: running > 0, asked: sessions.map((session) => ({ ...session })) };
}

function rebindSidebarEvents(projects) {
  for (const project of projects) {
    const fId = folderId(project.projectPath);
    const header = document.getElementById('ph-' + fId);
    if (!header) continue;
    const newBtn = header.querySelector('.project-new-btn');
    if (newBtn) {
      newBtn.onclick = (e) => { e.stopPropagation(); showNewSessionPopover(project, newBtn); };
    }
    const taskBtn = header.querySelector('.project-task-btn');
    if (taskBtn && typeof showTaskPopover === 'function') {
      taskBtn.onclick = (e) => { e.stopPropagation(); showTaskPopover(project, taskBtn); };
    }
    const scheduleBtn = header.querySelector('.project-schedule-btn');
    if (scheduleBtn) {
      // The clock now opens the folder's schedule list (schedules.js), which
      // is the DB-backed replacement for the old schedule-*.md creator. Main
      // imports the legacy files into the same store at startup, so nothing is
      // lost. The fallback keeps the old creator reachable if schedules.js
      // failed to load rather than leaving the button dead.
      scheduleBtn.onclick = (e) => {
        e.stopPropagation();
        if (typeof showFolderScheduleMenu === 'function') showFolderScheduleMenu(project.projectPath, scheduleBtn);
        else if (typeof launchScheduleCreator === 'function') launchScheduleCreator(project);
      };
    }
    const settingsBtn = header.querySelector('.project-settings-btn');
    if (settingsBtn) {
      settingsBtn.onclick = (e) => { e.stopPropagation(); openSettingsViewer('project', project.projectPath); };
    }
    const archiveGroupBtn = header.querySelector('.project-archive-btn');
    if (archiveGroupBtn) {
      archiveGroupBtn.onclick = async (e) => {
        e.stopPropagation();
        const sessions = project.sessions.filter(s => !s.archived);
        if (sessions.length === 0) return;
        const shortName = shortProjectPath(project.projectPath);
        const question = archiveQuestion(sessions, `Archive all ${sessions.length} session${sessions.length > 1 ? 's' : ''} in ${shortName}?`);
        if (!await confirmDialog(question.message, { confirm: 'Archive', danger: question.danger })) return;
        await archiveSessionList(question.asked);
      };
    }
    header.onclick = (e) => {
      if (e.target.closest('.project-new-btn') || e.target.closest('.project-archive-btn') || e.target.closest('.project-settings-btn') || e.target.closest('.project-schedule-btn') || e.target.closest('.project-task-btn')) return;
      header.classList.toggle('collapsed');
      FoldedRows.drawOpened();
    };
  }

  // Bind worktree header events
  sidebarContent.querySelectorAll('.worktree-header').forEach(wtHeader => {
    const wtFId = wtHeader.id.replace('ph-', '');
    const wtProject = projects.find(p => folderId(p.projectPath) === wtFId);
    if (!wtProject) return;

    const wtTaskBtn = wtHeader.querySelector('.project-task-btn');
    if (wtTaskBtn && typeof showTaskPopover === 'function') {
      wtTaskBtn.onclick = (e) => { e.stopPropagation(); showTaskPopover(wtProject, wtTaskBtn); };
    }
    const wtNewBtn = wtHeader.querySelector('.worktree-new-btn');
    if (wtNewBtn) {
      wtNewBtn.onclick = (e) => { e.stopPropagation(); showNewSessionPopover(wtProject, wtNewBtn); };
    }
    const wtHideBtn = wtHeader.querySelector('.worktree-hide-btn');
    if (wtHideBtn) {
      wtHideBtn.onclick = async (e) => {
        e.stopPropagation();
        const name = worktreeName(wtProject.projectPath);
        if (!await confirmDialog(`Hide worktree "${name}"?\n\nSession files are not deleted.`, { confirm: 'Hide' })) return;
        await window.api.removeProject(wtProject.projectPath);
        loadProjects();
      };
    }
    wtHeader.onclick = (e) => {
      if (e.target.closest('.worktree-new-btn') || e.target.closest('.worktree-hide-btn') || e.target.closest('.project-task-btn')) return;
      wtHeader.classList.toggle('collapsed');
      FoldedRows.drawOpened();
    };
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
        if (question.danger && !await confirmDialog(question.message, { confirm: 'Archive', danger: true })) return;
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
    const count = FoldedRows.olderOf(olderList.id).length;
    const moreLabel = moreBtn.querySelector('.sessions-more-label');
    moreBtn.onclick = (e) => {
      if (e.target.closest('.sessions-older-archive-btn')) return;
      const showing = olderList.style.display !== 'none';
      olderList.style.display = showing ? 'none' : '';
      moreBtn.classList.toggle('expanded', !showing);
      if (moreLabel) moreLabel.textContent = showing ? `+ ${count} older` : '- hide older';
      FoldedRows.drawOpened();
    };

    const archiveOlderBtn = moreBtn.querySelector('.sessions-older-archive-btn');
    if (archiveOlderBtn) {
      archiveOlderBtn.onclick = async (e) => {
        e.stopPropagation();
        const sessions = FoldedRows.olderOf(olderList.id);
        if (sessions.length === 0) return;
        const question = archiveQuestion(sessions, `Archive all ${sessions.length} older session${sessions.length > 1 ? 's' : ''}?`);
        if (!await confirmDialog(question.message, { confirm: 'Archive', danger: question.danger })) return;
        await archiveSessionList(question.asked);
      };
    }
  });

  sidebarContent.querySelectorAll('.session-item').forEach(item => {
    const sessionId = item.dataset.sessionId;
    const session = sessionMap.get(sessionId);
    if (!session) return;

    item.onclick = () => openSession(session);

    // Right-click a session row: "Move to project…", the same menu the
    // Projects tab puts on its own session rows (projects-view.js:627,
    // showMovePopover → sessionMoveItems). Upstream hangs this off a "…"
    // button; this fork has no "…" button — the six hover controls on the row
    // already cover the rest of that menu — so the right-click is the one
    // route to it, and it needs no button chrome the stylesheet has not got.
    //
    // Three guards, in order:
    //  - the drag handle has its OWN contextmenu ("move to another window",
    //    session-drag.js:273). That is a capture-phase document listener, so
    //    it has already run and preventDefault()ed by the time this bubble
    //    handler fires; without the check both menus would open and the
    //    second would replace the first.
    //  - a raw terminal is skipped, as upstream skips it.
    //  - no projects-view.js loaded → leave the native menu alone.
    item.oncontextmenu = (e) => {
      if (e.defaultPrevented) return;
      if (e.target.closest && e.target.closest('.session-drag-handle')) return;
      if (session.type === 'terminal') return;
      if (typeof showMovePopover !== 'function') return;
      e.preventDefault();
      showMovePopover(session, item);
    };

    const pin = item.querySelector('.session-pin');
    if (pin) {
      pin.onclick = (e) => {
        e.stopPropagation();
        return toggleSessionStar(session);
      };
    }

    const mute = item.querySelector('.session-mute');
    if (mute) {
      mute.onclick = (e) => {
        e.stopPropagation();
        if (!window.speech) return;
        window.speech.toggleMuted(session.sessionId);
        drawMute(mute, session.sessionId, cleanDisplayName(session.name || session.aiTitle || session.summary));
      };
    }

    const summaryEl = item.querySelector('.session-summary');
    if (summaryEl) {
      summaryEl.ondblclick = (e) => { e.stopPropagation(); startRename(summaryEl, session); };
    }

    const stopBtn = item.querySelector('.session-stop-btn');
    if (stopBtn) {
      stopBtn.onclick = (e) => {
        e.stopPropagation();
        // Nothing to stop on a session that never started: the same control
        // clears the row instead, which is otherwise unremovable.
        if (isDismissibleSession(session.sessionId)) dismissSession(session.sessionId);
        else confirmAndStopSession(session.sessionId);
      };
    }

    const unreadBtn = item.querySelector('.session-unread-btn');
    if (unreadBtn) {
      unreadBtn.onclick = (e) => {
        e.stopPropagation();
        if (responseReadySessions.has(session.sessionId)) {
          clearUnread(session.sessionId);
        } else {
          markUnread(session.sessionId);
        }
        refreshSidebar();
      };
    }

    const launchConfigBtn = item.querySelector('.session-launch-config-btn');
    if (launchConfigBtn) {
      launchConfigBtn.onclick = (e) => {
        e.stopPropagation();
        showResumeSessionDialog(session);
      };
    }

    const forkBtn = item.querySelector('.session-fork-btn');
    if (forkBtn) {
      forkBtn.onclick = async (e) => {
        e.stopPropagation();
        // Find the project for this session
        const project = [...cachedAllProjects, ...cachedProjects].find(p =>
          p.sessions.some(s => s.sessionId === session.sessionId)
        );
        if (project) {
          forkSession(session, project);
        }
      };
    }

    const jsonlBtn = item.querySelector('.session-jsonl-btn');
    if (jsonlBtn) {
      jsonlBtn.onclick = (e) => {
        e.stopPropagation();
        showJsonlViewer(session);
      };
    }
    if (typeof bindSearchPassage === 'function') bindSearchPassage(item, session);

    const archiveBtn = item.querySelector('.session-archive-btn');
    if (archiveBtn) {
      archiveBtn.onclick = (e) => {
        e.stopPropagation();
        return toggleArchiveSession(session);
      };
    }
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

async function toggleSessionStar(session) {
  const { starred } = await window.api.toggleStar(session.sessionId);
  session.starred = starred;
  refreshSidebar({ resort: true });
}

function toggleSessionMute(session) {
  if (!window.speech) return;
  window.speech.toggleMuted(session.sessionId);
  refreshSidebar();
}

async function archiveSessionList(sessions) {
  const done = [];
  const stopped = [];
  let shown = null;
  for (const session of sessions) {
    if (!session || session.archived) continue;
    if (activePtyIds.has(session.sessionId)) {
      const onScreen = activeSessionId === session.sessionId;
      const mayArchive = typeof stopSessionForArchive === 'function' && await stopSessionForArchive(session.sessionId);
      if (!mayArchive) continue;
      stopped.push(session);
      if (onScreen) shown = session;
    }
    try {
      await window.api.archiveSession(session.sessionId, 1);
    } catch (err) {
      console.error('[archive] not archived:', session.sessionId, err);
      continue;
    }
    const row = sessionMap.get(session.sessionId);
    if (row) row.archived = 1;
    done.push(session);
  }
  pollActiveSessions();
  loadProjects();
  noteArchived(done, { stopped: stopped.filter((s) => done.includes(s)), shown: done.includes(shown) ? shown : null });
}

/** The mute sign of a row, as it is now. In place: a redrawn list would give the keyboard to the terminal. */
function drawMute(el, sessionId, name) {
  const muted = !!(window.speech && window.speech.isMuted(sessionId));
  el.className = 'session-mute' + (muted ? ' muted' : '');
  el.title = muted ? 'Muted: no voice, no notifications. Click to undo' : 'Mute this session';
  el.innerHTML = muted ? ICONS.speakerMuted(12) : ICONS.speakerOn(12);
  if (typeof pressable === 'function') pressable(el, { label: `Mute ${name || 'this session'}` });
  el.setAttribute('aria-pressed', String(muted));
}

function buildSessionItem(session) {
  const item = document.createElement('div');
  item.className = 'session-item';
  item.id = 'si-' + session.sessionId;
  if (session.type === 'terminal') item.classList.add('is-terminal');
  if (session.archived) item.classList.add('archived-item');
  if (activePtyIds.has(session.sessionId)) item.classList.add('has-running-pty');
  if (attentionSessions.has(session.sessionId)) item.classList.add('needs-attention');
  if (responseReadySessions.has(session.sessionId)) item.classList.add('response-ready');
  if (sessionBusyState.get(session.sessionId)) item.classList.add('cli-busy');
  item.dataset.sessionId = session.sessionId;

  const modified = new Date(session.modified);
  const timeStr = formatDate(modified);
  const displayName = cleanDisplayName(session.name || session.aiTitle || session.summary);

  const row = document.createElement('div');
  row.className = 'session-row';

  // Pin
  const pin = document.createElement('span');
  pin.className = 'session-pin' + (session.starred ? ' pinned' : '');
  pin.innerHTML = session.starred
    ? '<svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><path d="M9.828.722a.5.5 0 0 1 .354.146l4.95 4.95a.5.5 0 0 1-.707.707c-.28-.28-.576-.49-.888-.656L10.073 9.333l-.07 3.181a.5.5 0 0 1-.853.354l-3.535-3.536-4.243 4.243a.5.5 0 1 1-.707-.707l4.243-4.243L1.372 5.11a.5.5 0 0 1 .354-.854l3.18-.07L8.37 .722A3.37 3.37 0 0 1 9.12.074a.5.5 0 0 1 .708.002l-.707.707z"/></svg>'
    : '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M9.828.722a.5.5 0 0 1 .354.146l4.95 4.95a.5.5 0 0 1-.707.707c-.28-.28-.576-.49-.888-.656L10.073 9.333l-.07 3.181a.5.5 0 0 1-.853.354l-3.535-3.536-4.243 4.243a.5.5 0 1 1-.707-.707l4.243-4.243L1.372 5.11a.5.5 0 0 1 .354-.854l3.18-.07L8.37 .722A3.37 3.37 0 0 1 9.12.074a.5.5 0 0 1 .708.002l-.707.707z"/></svg>';

  // Speech mute. Rendered only when muted so the row is unchanged in the normal
  // case, and re-derived here rather than toggled imperatively because morphdom
  // rebuilds this element on every sidebar render.
  const mute = document.createElement('span');
  drawMute(mute, session.sessionId, displayName);

  // Running status dot
  const dot = document.createElement('span');
  dot.className = 'session-status-dot' + (activePtyIds.has(session.sessionId) ? ' running' : '');

  // Info block
  const info = document.createElement('div');
  info.className = 'session-info';

  const summaryEl = document.createElement('div');
  summaryEl.className = 'session-summary';
  summaryEl.textContent = displayName;

  // Compact meta line: time + msgs on the left, first UUID segment on the right
  // (replaces the full-width session-id line). The 30s label ticker in app.js
  // updates .session-time only, so it must stay its own span.
  const metaEl = document.createElement('div');
  metaEl.className = 'session-meta';
  const timeEl = document.createElement('span');
  timeEl.className = 'session-time';
  timeEl.textContent = timeStr + (session.messageCount ? ' \u00b7 ' + session.messageCount + ' msgs' : '');
  const shortIdEl = document.createElement('span');
  shortIdEl.className = 'session-short-id';
  shortIdEl.title = session.sessionId;
  shortIdEl.textContent = session.sessionId.split('-')[0];
  metaEl.append(timeEl, buildWaitingChip(session.sessionId), buildElsewhereChip(session.sessionId), shortIdEl);

  // Context tokens of a running session, e.g. "412K" (ctx-handoff.js). The
  // span is always created and left empty when there is nothing to show (CSS
  // hides it), so ctx-handoff.js can fill it in place between renders. Derived
  // here on every render because morphdom rebuilds this element; guarded and
  // wrapped because a missing or broken meter must not cost the row.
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
    metaEl.insertBefore(handoffChip, shortIdEl);
  } catch {}

  // Ultracode on: a bolt beside the chip (ctx-handoff.js). Built, left empty
  // and filled in place the same way, and guarded for the same reason.
  try {
    const boltEl = document.createElement('span');
    boltEl.className = 'handoff-bolt';
    const bolt = typeof handoffBoltState === 'function' ? handoffBoltState(session.sessionId) : null;
    if (bolt) {
      boltEl.innerHTML = bolt.html;
      boltEl.title = bolt.title;
    }
    metaEl.insertBefore(boltEl, shortIdEl);
  } catch {}

  // Started by a scheduled task: a clock, with which one and when in its
  // tooltip. Compact, because this row already carries six controls.
  if (session.scheduleId && typeof scheduleChipHtml === 'function') {
    const chip = document.createElement('span');
    chip.className = 'session-schedule-chip';
    chip.innerHTML = scheduleChipHtml(session, { compact: true });
    metaEl.appendChild(chip);
  }

  if (session.type === 'terminal') {
    const badge = document.createElement('span');
    badge.className = 'terminal-badge';
    badge.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>';
    summaryEl.prepend(badge);
  }
  info.appendChild(summaryEl);
  info.appendChild(metaEl);
  const passage = typeof buildSearchPassage === 'function' ? buildSearchPassage(session.sessionId) : null;
  if (passage) info.appendChild(passage);

  // Action buttons container
  const actions = document.createElement('div');
  actions.className = 'session-actions';

  const stopBtn = document.createElement('button');
  const dismissible = typeof isDismissibleSession === 'function' && isDismissibleSession(session.sessionId);
  stopBtn.className = 'session-stop-btn' + (dismissible ? ' session-dismiss-btn' : '');
  stopBtn.title = dismissible ? 'Dismiss session' : 'Stop session';
  stopBtn.innerHTML = dismissible
    ? '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>'
    : '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><rect x="2" y="2" width="8" height="8" rx="1"/></svg>';

  const archiveBtn = document.createElement('button');
  archiveBtn.className = 'session-archive-btn';
  archiveBtn.title = session.archived ? 'Unarchive' : 'Archive';
  archiveBtn.innerHTML = ICONS.archive(16);

  const forkBtn = document.createElement('button');
  forkBtn.className = 'session-fork-btn';
  forkBtn.title = 'Fork session';
  forkBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5"/><path d="M8 3h-5v5"/><path d="M21 3l-7.536 7.536a5 5 0 0 0-1.464 3.534v6.93"/><path d="M3 3l7.536 7.536a5 5 0 0 1 1.464 3.534v.93"/></svg>';

  const jsonlBtn = document.createElement('button');
  jsonlBtn.className = 'session-jsonl-btn';
  jsonlBtn.title = 'View messages';
  jsonlBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/></svg>';

  const launchConfigBtn = document.createElement('button');
  launchConfigBtn.className = 'session-launch-config-btn';
  launchConfigBtn.title = 'Resume with config';
  launchConfigBtn.innerHTML = ICONS.launchConfig(14);

  const isUnread = responseReadySessions.has(session.sessionId);
  const unreadBtn = document.createElement('button');
  unreadBtn.className = 'session-unread-btn';
  unreadBtn.title = isUnread ? 'Mark as read' : 'Mark as unread';
  unreadBtn.innerHTML = isUnread ? ICONS.markRead(14) : ICONS.markUnread(14);

  actions.appendChild(stopBtn);
  actions.appendChild(unreadBtn);
  if (session.type !== 'terminal') {
    actions.appendChild(forkBtn);
    actions.appendChild(jsonlBtn);
    actions.appendChild(archiveBtn);
    actions.appendChild(launchConfigBtn);
  }

  // Drag handle for tearing the session into another window.
  //
  // On the LEFT: .session-actions is absolutely positioned over the right end of
  // the row on hover, so a right-side handle would sit under it. Width mirrors
  // the .slug-group-expand gutter so rows stay aligned.
  //
  // A handle rather than the whole row: the row's click-to-open is an
  // on-property (see rebindSidebarEvents), and making the entire row a drag
  // source makes ordinary clicking feel unreliable.
  const dragHandle = document.createElement('span');
  dragHandle.className = 'session-drag-handle';
  dragHandle.title = 'Drag to another window, or out to tear off';
  dragHandle.setAttribute('aria-label', 'Move session to another window');
  dragHandle.innerHTML = '<svg width="8" height="14" viewBox="0 0 8 14" fill="currentColor"><circle cx="2" cy="2" r="1.1"/><circle cx="6" cy="2" r="1.1"/><circle cx="2" cy="7" r="1.1"/><circle cx="6" cy="7" r="1.1"/><circle cx="2" cy="12" r="1.1"/><circle cx="6" cy="12" r="1.1"/></svg>';

  // Marks a session that is running and displayed in a DIFFERENT window, so
  // clicking it here is understood as "bring it to this window".
  if (typeof window._isOwnedElsewhere === 'function' && window._isOwnedElsewhere(session.sessionId)) {
    item.classList.add('owned-elsewhere');
    const elsewhere = document.createElement('span');
    elsewhere.className = 'session-elsewhere';
    elsewhere.title = 'Open in another window — click to bring it here';
    elsewhere.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="13" height="12" rx="2"></rect><path d="M8 21h11a2 2 0 0 0 2-2V9"></path></svg>';
    metaEl.appendChild(elsewhere);
  }

  row.appendChild(dragHandle);
  row.appendChild(pin);
  row.appendChild(mute);
  row.appendChild(dot);
  row.appendChild(info);
  row.appendChild(actions);
  item.appendChild(row);

  return item;
}

/** The automatic title typed as a name is no name. Resolves to the title that shows now. */
async function saveSessionName(session, typed) {
  const newName = typed.trim();
  const fallback = session.aiTitle || session.summary;
  const nameToSave = (newName && newName !== fallback) ? newName : null;
  await window.api.renameSession(session.sessionId, nameToSave);
  session.name = nameToSave;
  if (typeof syncTerminalHeaderName === 'function') syncTerminalHeaderName();
  return nameToSave || fallback;
}

function startRename(summaryEl, session) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'session-rename-input';
  input.value = session.name || session.aiTitle || session.summary || '';
  // Read back, not kept from above: a text input drops line breaks from what
  // it is given, and it is the box's own text that "unchanged" is judged by.
  const openedWith = input.value;
  // The box sits inside the session row, whose click opens the session and
  // moves the keyboard to its terminal: that blurs the box and closes it.
  input.addEventListener('click', (e) => e.stopPropagation());
  // A right-click in the box (to paste) is not one on the row either: the
  // row's would open "Move to project" on top of the half-typed name.
  input.addEventListener('contextmenu', (e) => e.stopPropagation());

  summaryEl.replaceWith(input);
  input.focus();
  input.select();

  const save = async () => {
    // Left as it was opened: nothing was typed, so nothing is saved and the
    // row goes back as it was. Without this an automatic title that changed
    // while the box was open, or one the box could not hold exactly, no longer
    // matched `fallback` below and was saved as a typed name.
    if (input.value === openedWith) {
      input.replaceWith(summaryEl);
      return;
    }
    const title = await saveSessionName(session, input.value);

    const newSummary = document.createElement('div');
    newSummary.className = 'session-summary';
    newSummary.textContent = title;
    newSummary.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      startRename(newSummary, session);
    });
    input.replaceWith(newSummary);
  };

  // The box goes, and the keyboard with it. Held, the key would go on into the session.
  const keyboardBack = () => {
    ignoreHeldKey();
    restoreFocusAfterAppDialog(null);
  };

  input.addEventListener('blur', save);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { input.blur(); keyboardBack(); }
    if (e.key === 'Escape') {
      input.removeEventListener('blur', save);
      const restored = document.createElement('div');
      restored.className = 'session-summary';
      restored.textContent = session.name || session.aiTitle || session.summary;
      restored.addEventListener('dblclick', (ev) => {
        ev.stopPropagation();
        startRename(restored, session);
      });
      input.replaceWith(restored);
      keyboardBack();
    }
  });
}
