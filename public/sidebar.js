// --- Sidebar rendering ---
// Depends on globals: sidebarContent, openSessions, activeSessionId, activePtyIds,
// pendingSessions, sessionMap, sortedOrder, searchMatchIds,
// searchMatchProjectPaths, showStarredOnly, showRunningOnly, showTodayOnly,
// visibleSessionCount, sessionMaxAgeDays, attentionSessions, responseReadySessions,
// sessionBusyState, cachedProjects, cachedAllProjects, gridCards, gridViewActive (app.js)
// Depends on: cleanDisplayName, formatDate, escapeHtml (utils.js), ICONS (icons.js),
// SidebarModel (sidebar-model.js), the row's state and the count line (sidebar-row.js),
// roll-ups, edge chips, rows of unlisted alarms and the row height (sidebar-layout.js),
// SidebarMenu: the items of a row's menu (sidebar-menu.js); showContextMenu and
// sessionMoveItems (projects-view.js), openMoveMenu (session-drag.js),
// SidebarMotion: what waits under the pointer, and the slide (sidebar-motion.js),
// stateForSession (signals-client.js),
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
  return 'project-' + projectPath.replace(/[^a-zA-Z0-9_-]/g, '_');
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

let shownView = null;    // the filters and the search the list on screen was drawn for

function renderProjects(projects, resort) {
  const newSidebar = document.createElement('div');
  const edgeChipsAt = (edge) => {
    const el = document.createElement('div');
    el.className = 'edge-chips edge-chips-' + edge;
    el.id = 'edge-chips-' + edge;
    return el;
  };
  const topChips = edgeChipsAt('top');
  newSidebar.append(buildCountLine(), topChips);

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

  // Detect worktree projects and group them under their parent
  const worktreePattern = /^(.+?)\/\.claude\/worktrees\/([^/]+)\/?$/;
  const worktreeMap = new Map(); // parentPath → [worktreeProject, ...]
  const worktreeSet = new Set();
  for (const project of projects) {
    const match = project.projectPath.match(worktreePattern);
    if (match) {
      const parentPath = match[1];
      if (!worktreeMap.has(parentPath)) worktreeMap.set(parentPath, []);
      worktreeMap.get(parentPath).push(project);
      worktreeSet.add(project.projectPath);
    }
  }

  const newSortedOrder = [];

  // Process a project's sessions: filter, sort, order, truncate, and fold the
  // older ones by plan slug. A recent session is always a row of its own.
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

    // Sort
    filtered = [...filtered].sort((a, b) => {
      const aRunning = isSessionRunning(a.sessionId);
      const bRunning = isSessionRunning(b.sessionId);
      const aPri = (a.starred && aRunning ? 3 : aRunning ? 2 : a.starred ? 1 : 0);
      const bPri = (b.starred && bRunning ? 3 : bRunning ? 2 : b.starred ? 1 : 0);
      if (aPri !== bPri) return bPri - aPri;
      return new Date(b.modified) - new Date(a.modified);
    });

    // One item per session, in the order just made.
    const allItems = filtered.map((session) => ({
      session, id: 'si-' + session.sessionId, sortTime: new Date(session.modified).getTime(),
      pinned: !!session.starred, running: isSessionRunning(session.sessionId),
    }));

    // Between two re-sorts the rows stay where they are; a new one goes on top.
    const prevEntry = sortedOrder.find(e => e.projectPath === project.projectPath);
    if (!resort && prevEntry) {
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
      const ageCutoff = Date.now() - sessionMaxAgeDays * 86400000;
      for (const item of allItems) {
        const alarm = () => stateForSession(item.session).alarm;
        if (item.running || item.pinned || (visible.length < visibleSessionCount && item.sortTime >= ageCutoff) || alarm()) {
          visible.push(item);
        } else {
          older.push(item);
        }
      }
    }
    const asItems = (items, fold) => SidebarModel.groupBySlug(items.map((item) => item.session), { fold });
    visible = asItems(visible, false);
    older = asItems(older, true);
    // Nothing recent: the old ones are the list.
    if (visible.length === 0) { visible = older; older = []; }

    return {
      filtered, visible, older,
      sortOrderEntry: { projectPath: project.projectPath, itemIds: allItems.map(item => item.id) },
    };
  }

  const buildListItem = (item) => (item.kind === 'slug' ? buildSlugGroup(item.slug, item.sessions) : buildSessionItem(item.session));

  // Build the sessions list DOM (shared between projects and worktrees)
  function buildSessionsList(fId, visible, older) {
    const sessionsList = document.createElement('div');
    sessionsList.className = 'project-sessions';
    sessionsList.id = 'sessions-' + fId;
    for (const item of visible) sessionsList.appendChild(buildListItem(item));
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
      archiveOlderBtn.innerHTML = ICONS.archive(14);

      moreBtn.appendChild(moreLabel);
      moreBtn.appendChild(archiveOlderBtn);
      const olderList = document.createElement('div');
      olderList.className = 'sessions-older';
      olderList.id = 'older-list-' + fId;
      olderList.style.display = 'none';
      for (const item of older) olderList.appendChild(buildListItem(item));
      // An older render item can be a slug group containing several sessions.
      // Count the actual unarchived session rows so this label matches the
      // archive confirmation and the work the archive button will perform.
      const olderSessionCount = olderList.querySelectorAll('.session-item:not(.archived-item)').length;
      moreLabel.textContent = `+ ${olderSessionCount} older`;
      sessionsList.appendChild(moreBtn);
      sessionsList.appendChild(olderList);
    }
    return sessionsList;
  }

  for (const project of projects) {
    // Skip worktree projects — they'll be rendered nested under their parent
    if (worktreeSet.has(project.projectPath)) continue;

    const result = processProjectSessions(project, resort);
    if (!result) continue;
    const { filtered, visible, older, sortOrderEntry } = result;
    newSortedOrder.push(sortOrderEntry);
    const fId = folderId(project.projectPath);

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
    const { parent, leaf } = SidebarModel.splitFolderLabel(shortName);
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
    header.innerHTML = `<span class="arrow">&#9660;</span> ${branchMark}<span class="project-name">${parent ? `<span class="project-parent">${escapeHtml(parent)}</span>` : ''}<span class="project-leaf">${escapeHtml(leaf)}</span></span>`;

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
    scheduleBtn.innerHTML = ICONS.schedule(16);
    if (typeof decorateScheduleButton === 'function' && typeof schedulesForFolder === 'function') {
      decorateScheduleButton(scheduleBtn, schedulesForFolder(project.projectPath));
    }
    header.appendChild(scheduleBtn);

    const settingsBtn = document.createElement('button');
    settingsBtn.className = 'project-settings-btn';
    settingsBtn.title = 'Project settings';
    settingsBtn.innerHTML = ICONS.gear(16);
    header.appendChild(settingsBtn);

    const archiveGroupBtn = document.createElement('button');
    archiveGroupBtn.className = 'project-archive-btn';
    archiveGroupBtn.title = 'Archive all sessions';
    archiveGroupBtn.innerHTML = ICONS.archive(18);
    header.appendChild(archiveGroupBtn);

    const newBtn = document.createElement('button');
    newBtn.className = 'project-new-btn';
    newBtn.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="6" y1="2" x2="6" y2="10"/><line x1="2" y1="6" x2="10" y2="6"/></svg>';
    newBtn.title = 'New session';
    header.appendChild(newBtn);

    const sessionsList = buildSessionsList(fId, visible, older);

    // Auto-collapse if most recent session is older than threshold, or project matched with no sessions
    if (project._projectMatchedOnly) {
      header.classList.add('collapsed');
    } else if (searchMatchIds === null && !showStarredOnly && !showRunningOnly) {
      const mostRecent = filtered[0]?.modified;
      if (mostRecent && (Date.now() - new Date(mostRecent)) > sessionMaxAgeDays * 86400000) {
        header.classList.add('collapsed');
      }
    }

    group.appendChild(header);
    group.appendChild(sessionsList);

    const groupStates = filtered.map((s) => stateForSession(s).state);

    // Render nested worktree sub-groups
    const childWorktrees = worktreeMap.get(project.projectPath) || [];
    for (const wt of childWorktrees) {
      const wtResult = processProjectSessions(wt, resort);
      if (!wtResult) continue;
      newSortedOrder.push(wtResult.sortOrderEntry);

      const wtName = wt.projectPath.match(worktreePattern)?.[2] || wt.projectPath.split('/').pop();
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
      wtHideBtn.innerHTML = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
      wtHeader.appendChild(wtHideBtn);

      const wtNewBtn = document.createElement('button');
      wtNewBtn.className = 'project-new-btn worktree-new-btn';
      wtNewBtn.innerHTML = '<svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="6" y1="2" x2="6" y2="10"/><line x1="2" y1="6" x2="10" y2="6"/></svg>';
      wtNewBtn.title = 'New session in worktree';
      wtHeader.appendChild(wtNewBtn);

      const wtStates = wtResult.filtered.map((s) => stateForSession(s).state);
      groupStates.push(...wtStates);
      wtHeader.querySelector('.worktree-name').after(buildRollup(wtStates));

      const wtSessionsList = buildSessionsList(wtFId, wtResult.visible, wtResult.older);
      wtSessionsList.className = 'worktree-sessions';

      // Auto-collapse worktree if stale
      if (searchMatchIds === null && !showStarredOnly && !showRunningOnly) {
        const mostRecent = wtResult.filtered[0]?.modified;
        if (mostRecent && (Date.now() - new Date(mostRecent)) > sessionMaxAgeDays * 86400000) {
          wtHeader.classList.add('collapsed');
        }
      }

      wtGroup.appendChild(wtHeader);
      wtGroup.appendChild(wtSessionsList);
      sessionsList.appendChild(wtGroup);
    }

    header.querySelector('.project-name').after(buildRollup(groupStates));
    newSidebar.appendChild(group);
  }

  const listedIds = [...newSidebar.querySelectorAll('.session-item')].map((item) => item.dataset.sessionId);
  const rowless = buildRowlessGroup(new Set(listedIds));
  if (rowless) topChips.after(rowless);
  newSidebar.append(edgeChipsAt('bottom'));

  // Re-apply active state
  if (activeSessionId) {
    const activeItem = newSidebar.querySelector(`[data-session-id="${activeSessionId}"]`);
    if (activeItem) activeItem.classList.add('active');
  }

  // Another filter or search is another list, asked for just now: it is there at
  // once, and nothing slides. So is the first one.
  const view = [showArchived, showStarredOnly, showRunningOnly, showTodayOnly, ...(searchMatchIds ? [...searchMatchIds].sort() : ['all'])].join();
  const sameView = view === shownView && !!sidebarContent.firstElementChild;
  shownView = view;
  const hold = sameView && SidebarMotion.isHeld();
  const before = sameView ? SidebarMotion.places(sidebarContent) : new Map();
  if (hold) SidebarMotion.holdList(sidebarContent, newSidebar, SidebarMotion.renamedRows(sessionSignals));

  morphdom(sidebarContent, newSidebar, {
    childrenOnly: true,
    onBeforeElUpdated(fromEl, toEl) {
      // Skip updating session items that have an active rename input
      if (fromEl.classList.contains('session-item') && fromEl.querySelector('.session-rename-input')) {
        return false;
      }
      // Filled from where the rows are on the page, once they are there.
      if (fromEl.classList.contains('edge-chips')) return false;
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
      // Transient state (a drag, a jump) lives on live rows and is not rebuilt by
      // renderProjects, so morphdom would erase it. Renders are frequent (a
      // 300ms-debounced projects watcher, every poll, every filter toggle), so
      // without this a drag started in the sidebar loses its own highlight.
      if (fromEl.classList.contains('session-item')) {
        for (const cls of ['dragging', 'drop-before', 'drop-after', 'jumped']) {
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
  layoutSidebar({ hold, before });

  // Restore terminal focus after morphdom DOM updates, but not if the user is
  // interacting with an input/textarea (search box, rename input, dialogs, etc.)
  // .add-project-overlay is every dialog dialogs.js builds, the in-page
  // confirm included: its focus sits on a button, not a field, and a repaint
  // that took it away left "click Stop, press Enter" typing into the terminal.
  const ae = document.activeElement;
  const isUserTyping = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable || ae.closest('.modal-overlay, .add-project-overlay'));
  if (activeSessionId && openSessions.has(activeSessionId) && !isUserTyping) {
    openSessions.get(activeSessionId).terminal.focus();
  }
}

/**
 * What the two "archive all" buttons ask. Their loops stop a running session
 * before archiving it: the question says so, and is a red one, only when
 * there is one to stop.
 *   lead   the question itself ('Archive all 3 sessions in tools?')
 */
function archiveQuestion(sessions, lead) {
  const running = sessions.filter(s => activePtyIds.has(s.sessionId)).length;
  const stops = running ? `\n\n${running} running session${running > 1 ? 's' : ''} will be stopped first.` : '';
  return { message: lead + stops, danger: running > 0 };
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
        await archiveSessionList(sessions);
      };
    }
    header.onclick = (e) => {
      if (e.target.closest('.project-new-btn') || e.target.closest('.project-archive-btn') || e.target.closest('.project-settings-btn') || e.target.closest('.project-schedule-btn') || e.target.closest('.project-task-btn')) return;
      header.classList.toggle('collapsed');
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
        const name = wtProject.projectPath.split('/').pop();
        if (!await confirmDialog(`Hide worktree "${name}"?\n\nSession files are not deleted.`, { confirm: 'Hide' })) return;
        await window.api.removeProject(wtProject.projectPath);
        loadProjects();
      };
    }
    wtHeader.onclick = (e) => {
      if (e.target.closest('.worktree-new-btn') || e.target.closest('.worktree-hide-btn') || e.target.closest('.project-task-btn')) return;
      wtHeader.classList.toggle('collapsed');
    };
  });

  sidebarContent.querySelectorAll('.slug-group-header').forEach(header => {
    const archiveBtn = header.querySelector('.slug-group-archive-btn');
    if (archiveBtn) {
      archiveBtn.onclick = async (e) => {
        e.stopPropagation();
        const group = header.parentElement;
        const sessionItems = group.querySelectorAll('.session-item');
        await archiveSessionList([...sessionItems].map((item) => sessionMap.get(item.dataset.sessionId)));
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
    const count = olderList.querySelectorAll('.session-item:not(.archived-item)').length;
    const moreLabel = moreBtn.querySelector('.sessions-more-label');
    moreBtn.onclick = (e) => {
      if (e.target.closest('.sessions-older-archive-btn')) return;
      const showing = olderList.style.display !== 'none';
      olderList.style.display = showing ? 'none' : '';
      moreBtn.classList.toggle('expanded', !showing);
      if (moreLabel) moreLabel.textContent = showing ? `+ ${count} older` : '- hide older';
    };

    const archiveOlderBtn = moreBtn.querySelector('.sessions-older-archive-btn');
    if (archiveOlderBtn) {
      archiveOlderBtn.onclick = async (e) => {
        e.stopPropagation();
        const sessions = [...olderList.querySelectorAll('.session-item')]
          .map(item => sessionMap.get(item.dataset.sessionId))
          .filter(session => session && !session.archived);
        if (sessions.length === 0) return;
        const question = archiveQuestion(sessions, `Archive all ${sessions.length} older session${sessions.length > 1 ? 's' : ''}?`);
        if (!await confirmDialog(question.message, { confirm: 'Archive', danger: question.danger })) return;
        await archiveSessionList(sessions);
      };
    }
  });

  sidebarContent.querySelectorAll('.session-item').forEach(item => {
    const sessionId = item.dataset.sessionId;
    // Before the check: the session of an unlisted alarm may be unknown here.
    const dismissBtn = item.querySelector('.rowless-dismiss');
    if (dismissBtn) dismissBtn.onclick = (e) => { e.stopPropagation(); dismissAlarm(sessionId); };
    const session = sessionMap.get(sessionId);
    if (!session) return;

    item.onclick = () => openSession(session);

    // The drag handle has a right-click of its own ("move to another window",
    // session-drag.js), which runs first: without the checks the second menu
    // would replace it.
    item.oncontextmenu = (e) => {
      if (e.defaultPrevented) return;
      if (e.target.closest && e.target.closest('.session-drag-handle')) return;
      if (typeof showContextMenu !== 'function') return;
      e.preventDefault();
      openSessionMenu(session, { x: e.clientX, y: e.clientY });
    };

    const pin = item.querySelector('.session-pin');
    if (pin) pin.onclick = (e) => { e.stopPropagation(); togglePin(session); };

    const mute = item.querySelector('.session-mute');
    if (mute) mute.onclick = (e) => { e.stopPropagation(); toggleSpeechMute(session); };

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
    if (unreadBtn) unreadBtn.onclick = (e) => { e.stopPropagation(); toggleUnread(session); };

    const launchConfigBtn = item.querySelector('.session-launch-config-btn');
    if (launchConfigBtn) {
      launchConfigBtn.onclick = (e) => {
        e.stopPropagation();
        showResumeSessionDialog(session);
      };
    }

    const forkBtn = item.querySelector('.session-fork-btn');
    if (forkBtn) forkBtn.onclick = (e) => { e.stopPropagation(); forkRow(session); };

    const jsonlBtn = item.querySelector('.session-jsonl-btn');
    if (jsonlBtn) {
      jsonlBtn.onclick = (e) => {
        e.stopPropagation();
        showJsonlViewer(session);
      };
    }

    const archiveBtn = item.querySelector('.session-archive-btn');
    if (archiveBtn) archiveBtn.onclick = (e) => { e.stopPropagation(); return toggleArchived(session); };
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

async function togglePin(session) {
  const { starred } = await window.api.toggleStar(session.sessionId);
  session.starred = starred;
  refreshSidebar({ resort: true });
}

function toggleSpeechMute(session) {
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

async function toggleArchived(session) {
  const newVal = session.archived ? 0 : 1;
  if (newVal && activePtyIds.has(session.sessionId)) {
    const mayArchive = typeof stopSessionForArchive === 'function' && await stopSessionForArchive(session.sessionId);
    pollActiveSessions();
    if (!mayArchive) return;
  }
  await window.api.archiveSession(session.sessionId, newVal);
  session.archived = newVal;
  loadProjects();
}

/** Nothing of it runs, and something would otherwise keep the row there: a kept exit, a fault, a start that never was. */
function isRowDismissible(sessionId) {
  const signals = sessionSignals.get(sessionId);
  return !isSessionRunning(sessionId) && !!(signals?.exit || signals?.faultId || isDismissibleSession(sessionId));
}

function dismissRow(session) {
  dismissAlarm(session.sessionId);
  if (isDismissibleSession(session.sessionId)) dismissSession(session.sessionId);
}

/** The one menu of a row. position: { x, y } or { anchor }, as showContextMenu takes it. */
function openSessionMenu(session, position) {
  const id = session.sessionId;
  const facts = {
    alive: isSessionRunning(id),
    dismissible: isRowDismissible(id),
    unread: responseReadySessions.has(id),
    starred: !!session.starred,
    muted: !!(window.speech && window.speech.isMuted(id)),
    isTerminal: session.type === 'terminal',
    archived: !!session.archived,
  };
  const items = SidebarMenu.sessionItems(session, facts, {
    stop: () => confirmAndStopSession(session.sessionId),
    dismiss: () => dismissRow(session),
    fork: () => forkRow(session),
    viewMessages: () => showJsonlViewer(session),
    toggleUnread: () => toggleUnread(session),
    resumeWithConfig: () => showResumeSessionDialog(session),
    togglePin: () => togglePin(session),
    toggleMute: () => toggleSpeechMute(session),
    moveToWindow: () => {
      const box = position.anchor?.getBoundingClientRect();
      openMoveMenu(session.sessionId, box ? box.left : position.x, box ? box.bottom : position.y);
    },
    copyId: () => copyText(session.sessionId),
    toggleArchive: () => toggleArchived(session),
  });
  // Not for a terminal: filing one needs persistTerminalSession(), which
  // terminal-manager.js does not have.
  const moves = facts.isTerminal || typeof sessionMoveItems !== 'function' ? [] : sessionMoveItems(session);
  if (moves.length && !moves[0].sep) items.push({ sep: true });
  showContextMenu([...items, ...moves], position);
}

async function archiveSessionList(sessions) {
  for (const session of sessions) {
    if (!session || session.archived) continue;
    if (activePtyIds.has(session.sessionId)) {
      const mayArchive = typeof stopSessionForArchive === 'function' && await stopSessionForArchive(session.sessionId);
      if (!mayArchive) continue;
    }
    try {
      await window.api.archiveSession(session.sessionId, 1);
    } catch (err) {
      console.error('[archive] not archived:', session.sessionId, err);
      continue;
    }
    session.archived = 1;
  }
  pollActiveSessions();
  loadProjects();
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
  const speechMuted = !!(window.speech && window.speech.isMuted(session.sessionId));
  const mute = document.createElement('span');
  mute.className = 'session-mute' + (speechMuted ? ' muted' : '');
  mute.title = speechMuted ? 'Muted — click to let this session speak' : 'Mute this session';
  mute.innerHTML = speechMuted ? ICONS.speakerMuted(12) : ICONS.speakerOn(12);

  // What applies to the session, as small marks in front of its name.
  const marksEl = document.createElement('span');
  marksEl.className = 'session-marks';
  marksEl.append(pin, mute);

  const summaryEl = document.createElement('div');
  summaryEl.className = 'session-summary';
  summaryEl.textContent = displayName;

  // Context and last activity, at the right end. The 30s label ticker in app.js
  // updates .session-time only, so it must stay its own span.
  const dataEl = document.createElement('span');
  dataEl.className = 'session-data';
  const timeEl = document.createElement('span');
  timeEl.className = 'session-time';
  timeEl.textContent = SidebarModel.ageText(new Date(session.modified).getTime(), Date.now());
  dataEl.append(timeEl);

  // Context tokens of a running session, e.g. "412K", and a bar beside them
  // (ctx-handoff.js). Both spans are always created, and the number is left
  // empty when there is nothing to show (CSS hides both), so ctx-handoff.js can
  // fill them in place between renders. Derived here on every render because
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
    const ctxBar = document.createElement('span');
    ctxBar.className = 'ctx-bar';
    if (typeof handoffFillBar === 'function') handoffFillBar(ctxBar, session.sessionId);
    dataEl.insertBefore(ctxBar, timeEl);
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
    }
    marksEl.append(boltEl);
  } catch {}

  // Started by a scheduled task: a clock, with which one and when in its
  // tooltip. Compact, because this row already carries six controls.
  if (session.scheduleId && typeof scheduleChipHtml === 'function') {
    const chip = document.createElement('span');
    chip.className = 'session-schedule-chip';
    chip.innerHTML = scheduleChipHtml(session, { compact: true });
    marksEl.appendChild(chip);
  }

  if (session.type === 'terminal') {
    const badge = document.createElement('span');
    badge.className = 'terminal-badge';
    badge.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>';
    summaryEl.prepend(badge);
  }

  // Action buttons container
  const actions = document.createElement('div');
  actions.className = 'session-actions';

  const stopBtn = document.createElement('button');
  const dismissible = typeof isDismissibleSession === 'function' && isDismissibleSession(session.sessionId);
  stopBtn.className = 'session-stop-btn' + (dismissible ? ' session-dismiss-btn' : '');
  stopBtn.title = dismissible ? 'Dismiss session' : 'Stop session';
  stopBtn.innerHTML = dismissible ? SidebarMenu.DISMISS_ICON : SidebarMenu.STOP_ICON;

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
    marksEl.appendChild(elsewhere);
  }

  row.append(dragHandle, buildStateSymbol(), marksEl, summaryEl, buildSessionPill(), dataEl, actions);
  item.appendChild(row);
  showSessionState(item, stateForSession(session));

  return item;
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
  // row's would open its menu on top of the half-typed name.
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
    const newName = input.value.trim();
    const fallback = session.aiTitle || session.summary;
    const nameToSave = (newName && newName !== fallback) ? newName : null;
    await window.api.renameSession(session.sessionId, nameToSave);
    session.name = nameToSave;
    if (typeof syncTerminalHeaderName === 'function') syncTerminalHeaderName();

    const newSummary = document.createElement('div');
    newSummary.className = 'session-summary';
    newSummary.textContent = nameToSave || fallback;
    newSummary.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      startRename(newSummary, session);
    });
    input.replaceWith(newSummary);
  };

  input.addEventListener('blur', save);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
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
    }
  });
}
