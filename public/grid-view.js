// --- Session Grid Overview ---
// Cards live in #terminals and each one CONTAINS the session's single
// .terminal-container node (see wrapInGridCard / unwrapGridCards, which move it
// in and out). There is exactly one xterm per session per window — the card only
// borrows it — which is also why a session cannot be "moved" to another window
// as a DOM node: see session-drag.js.
//
// Depends on globals from app.js: openSessions, activeSessionId, sessionMap, activePtyIds,
// sortedOrder, sidebarContent, terminalsEl, gridViewActive, gridViewer, gridViewerCount,
// placeholder, terminalHeader, planViewer, statsViewer, memoryViewer, settingsViewer,
// jsonlViewer, terminalArea, cachedProjects, isMac
// Depends on: SessionChains (session-chains.js), formatDate (utils.js), fitAndScroll, showSession (terminal-manager.js),
// focusSessionView (open-failure.js), PICONS (projects-view.js), openSessionMenu (sidebar.js)

let gridCards = new Map(); // sessionId → card wrapper element
let gridFocusedSessionId = null;

const gridCardName = (session) => SessionChains.nameOf(session) || session.sessionId;

/** The list was read again: a card says the name its session has by now. One that came back after a restart had none yet. */
function nameGridCards() {
  for (const [sessionId, card] of gridCards) {
    const session = sessionMap.get(sessionId);
    const name = card.querySelector('.grid-card-name');
    if (!session || !name || name.textContent === gridCardName(session)) continue;
    name.textContent = gridCardName(session);
    card.setAttribute('aria-label', name.textContent);
    card.querySelector('.grid-card-menu-btn')?.setAttribute('aria-label', `Menu of ${name.textContent}`);
  }
}

/** together: one of all the cards of a grid that opens. What each would do for all of them, showGridView() does once. */
function wrapInGridCard(sessionId, { together = false } = {}) {
  const entry = openSessions.get(sessionId);
  const session = sessionMap.get(sessionId) || (entry && entry.session);
  if (!session || !entry) return;

  const displayName = gridCardName(session);
  const shortProject = shortProjectPath(session.projectPath);

  // Create card wrapper
  const card = document.createElement('div');
  card.className = 'grid-card';
  card.dataset.sessionId = sessionId;
  card.setAttribute('role', 'group');
  card.setAttribute('aria-label', displayName);
  // The card outlives the id: a new one is written on it (app.js rekeySessionMaps).
  const currentId = () => card.dataset.sessionId;

  // Header
  const header = document.createElement('div');
  header.className = 'grid-card-header';
  const dot = document.createElement('span');
  dot.className = 'grid-card-dot';
  header.appendChild(dot);
  const name = document.createElement('span');
  name.className = 'grid-card-name';
  name.textContent = displayName;
  header.appendChild(name);
  const project = document.createElement('span');
  project.className = 'grid-card-project';
  project.textContent = shortProject;
  header.appendChild(project);

  const stopBtn = document.createElement('button');
  stopBtn.className = 'grid-card-stop-btn';
  stopBtn.title = 'Stop session';
  stopBtn.innerHTML = '<svg width="10" height="10" viewBox="0 0 12 12" fill="currentColor"><rect x="2" y="2" width="8" height="8" rx="1"/></svg>';
  stopBtn.style.display = activePtyIds.has(sessionId) ? '' : 'none';
  stopBtn.onclick = (e) => {
    e.stopPropagation();
    confirmAndStopSession(currentId());
  };
  const menuBtn = document.createElement('button');
  menuBtn.className = 'grid-card-menu-btn';
  menuBtn.type = 'button';
  menuBtn.title = 'Menu of this session';
  menuBtn.setAttribute('aria-label', `Menu of ${displayName}`);
  menuBtn.setAttribute('aria-haspopup', 'menu');
  menuBtn.innerHTML = PICONS.dots(12);
  const openMenu = (position) => openSessionMenu(sessionMap.get(currentId()) || entry.session, position); // sidebar.js
  menuBtn.onclick = (e) => { e.stopPropagation(); openMenu({ anchor: menuBtn }); };
  header.oncontextmenu = (e) => { e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY }); };
  header.appendChild(menuBtn);
  header.appendChild(stopBtn);

  window.PinColors?.dressCard(header, session);

  // Footer
  const footer = document.createElement('div');
  footer.className = 'grid-card-footer';
  const statusSpan = document.createElement('span');
  const timeSpan = document.createElement('span');
  timeSpan.textContent = formatDate(new Date(session.modified));
  footer.appendChild(statusSpan);
  footer.appendChild(timeSpan);

  // Build the card DOM
  card.appendChild(header);
  entry.element.classList.add('visible', 'grid-mode');
  card.appendChild(entry.element);
  card.appendChild(footer);

  // Insert card into the correct project group in the grid
  if (gridViewActive) {
    const pp = session.projectPath || '';
    // Find or create the project heading for this session
    let targetHeading = null;
    for (const h of terminalsEl.querySelectorAll('.grid-project-heading')) {
      if (h.dataset.projectPath === pp) { targetHeading = h; break; }
    }
    if (!targetHeading) {
      targetHeading = document.createElement('div');
      targetHeading.className = 'grid-project-heading';
      targetHeading.dataset.projectPath = pp;
      targetHeading.textContent = pp ? shortProjectPath(pp) : 'Other';
      // Insert heading in sortedOrder position
      const orderIndex = new Map(sortedOrder.map((e, i) => [e.projectPath, i]));
      const myIdx = orderIndex.get(pp);
      let inserted = false;
      if (myIdx !== undefined) {
        for (const h of terminalsEl.querySelectorAll('.grid-project-heading')) {
          const hIdx = orderIndex.get(h.dataset.projectPath);
          if (hIdx !== undefined && hIdx > myIdx) {
            terminalsEl.insertBefore(targetHeading, h);
            inserted = true;
            break;
          }
        }
      }
      if (!inserted) terminalsEl.appendChild(targetHeading);
    }
    // Insert card after the heading and any existing cards in this group
    // (find next heading or end of container)
    // nextElementSibling, not nextSibling: a text node here would throw on
    // .classList. #terminals is built with createElement today, but a drop
    // indicator or ghost injected by session-drag.js must not be able to break
    // grid insertion.
    let insertBefore = targetHeading.nextElementSibling;
    while (insertBefore && !insertBefore.classList.contains('grid-project-heading')) {
      insertBefore = insertBefore.nextElementSibling;
    }
    terminalsEl.insertBefore(card, insertBefore);
  } else {
    // Not in grid view — just place where the terminal container was
    terminalsEl.appendChild(card);
  }

  // Click header or footer to focus
  header.addEventListener('mousedown', (e) => {
    e.stopPropagation();
    e.preventDefault(); // or the browser takes the keyboard from the terminal again: a header cannot have it
    focusGridCard(currentId());
  });
  // Double-click header to switch to full terminal view
  header.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    if (e.target.closest?.('button')) return; // two quick presses on one of its buttons
    gridFocusedSessionId = currentId();
    toggleGridView();
  });
  footer.addEventListener('mousedown', (e) => {
    e.stopPropagation();
    e.preventDefault();
    focusGridCard(currentId());
  });

  // Clicking/focusing the terminal area also selects the card.
  // entry.element outlives the card (it is moved back out on grid exit), so
  // registering this every time we wrap would stack one listener per toggle.
  // Bound once per element, reading sessionId from the live entry.
  if (!entry._gridFocusinBound) {
    entry._gridFocusinBound = true;
    entry.element.addEventListener('focusin', (e) => {
      const sid = entry.session.sessionId;
      if (gridViewActive && gridFocusedSessionId !== sid) {
        // The keyboard is in the card already. In its find field it stays there.
        focusGridCard(sid, { focus: e.target === entry.terminal.textarea });
      }
    });
  }

  gridCards.set(sessionId, card);
  if (!together) window.GridAnswers?.refresh();
  // On screen from here on, so what waited for the slow timer is written. Not
  // caught up at once: that would parse the output of every card in one go.
  if (typeof terminalWriteBuffers !== 'undefined' && !(terminalWriteBuffers.get(sessionId)?.syncDepth > 0)) flushTerminalBuffer(sessionId);
  // Set initial status from the single source of truth
  if (!together) updateRunningIndicators();
}

function unwrapGridCards() {
  for (const [sid, card] of gridCards) {
    const entry = openSessions.get(sid);
    if (entry) {
      entry.element.classList.remove('grid-mode', 'visible');
      // Move terminal container back out of the card, before the card.
      // teardownSessionView may already have detached the card, so this is
      // guarded rather than assumed.
      if (card.parentNode) card.parentNode.insertBefore(entry.element, card);
      else terminalsEl.appendChild(entry.element);
    }
    card.remove();
  }
  gridCards.clear();
  // Remove project headings inserted by showGridView
  terminalsEl.querySelectorAll('.grid-project-heading').forEach(el => el.remove());
}

/** Put away what lies over the grid: the viewers, and the page of a project, which shows through its gaps. */
function uncoverGrid() {
  hideAllViewers();
  if (activeTab === 'projects') hideProjectChrome();
}

function focusGridCard(sessionId, { focus = true } = {}) {
  // The user goes to this session now and its marks go: he has to see it.
  uncoverGrid();
  gridFocusedSessionId = sessionId;
  setActiveSession(sessionId);
  clearNotifications(sessionId);
  // Update sidebar active highlight
  document.querySelectorAll('.session-item.active').forEach(el => el.classList.remove('active'));
  const sidebarItem = document.querySelector(`.session-item[data-session-id="${sessionId}"]`);
  if (sidebarItem) sidebarItem.classList.add('active');
  if (typeof ListPlace !== 'undefined') ListPlace.follow(sessionId);
  // Update visual focus
  document.querySelectorAll('.grid-card').forEach(c => c.classList.remove('focused'));
  const card = gridCards.get(sessionId);
  if (card) {
    card.classList.add('focused');
    card.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
  }
  const entry = openSessions.get(sessionId);
  if (entry && focus) focusSessionView(entry);
}

/** Choosing a project lets go of the active session (selectProject). Back in the grid its card is the marked one again. */
function markGridCardAgain() {
  if (!activeSessionId && gridCards.has(gridFocusedSessionId)) focusGridCard(gridFocusedSessionId, { focus: false });
  // The page of a project took the mark off the row of the active one too.
  else if (activeSessionId) document.querySelector(`.session-item[data-session-id="${activeSessionId}"]`)?.classList.add('active');
}

function showGridView() {
  window.SidebarMotion?.catchUp();    // the cards go by the order of the rows
  gridViewActive = true;
  // sessionStorage, not localStorage: localStorage is shared by every window on
  // the same origin, so with more than one window they fought over a single
  // view-mode flag and every new window inherited whichever one wrote last.
  sessionStorage.setItem('gridViewActive', '1');
  placeholder.style.display = 'none';
  terminalHeader.style.display = 'none';

  // Hide other viewers but keep terminal-area visible
  uncoverGrid();

  // Switch #terminals to grid layout
  terminalsEl.classList.add('grid-layout');

  // Collect open (non-closed) session IDs
  const openSet = new Set();
  for (const [sid, entry] of openSessions) {
    if (!entry.closed) openSet.add(sid);
  }

  // Use cachedProjects sorted by sortedOrder — same grouping & order as sidebar
  let projects = [...cachedProjects];
  if (sortedOrder.length > 0) {
    const orderIndex = new Map(sortedOrder.map((e, i) => [e.projectPath, i]));
    projects.sort((a, b) => {
      const aPos = orderIndex.get(a.projectPath);
      const bPos = orderIndex.get(b.projectPath);
      if (aPos !== undefined && bPos !== undefined) return aPos - bPos;
      if (aPos === undefined && bPos !== undefined) return -1;
      if (aPos !== undefined && bPos === undefined) return 1;
      return 0;
    });
  }

  // Hide all terminals first, then wrap cards in sidebar order (grouped by project)
  document.querySelectorAll('.terminal-container').forEach(el => el.classList.remove('visible'));
  // Asked while nothing is in the grid: later it would lay out every terminal, in one column.
  const width = gridWidth();
  const sessionIds = [];
  // Walk sidebar items to get sessions in display order, grouped by project
  const sidebarItems = sidebarContent.querySelectorAll('.session-item[data-session-id]');
  let currentProjectPath = null;
  for (const item of sidebarItems) {
    const sid = item.dataset.sessionId;
    if (!openSet.has(sid)) continue;
    // Determine project path for this session
    const session = sessionMap.get(sid);
    const projectPath = session ? session.projectPath : null;
    // Add project heading when project changes
    if (projectPath && projectPath !== currentProjectPath) {
      currentProjectPath = projectPath;
      const heading = document.createElement('div');
      heading.className = 'grid-project-heading';
      heading.dataset.projectPath = projectPath;
      heading.textContent = shortProjectPath(projectPath);
      terminalsEl.appendChild(heading);
    }
    wrapInGridCard(sid, { together: true });
    sessionIds.push(sid);
  }
  // The list can leave some out: a search, a filter button, an archived one that
  // still runs. The session on screen could be among them.
  for (const sid of openSet) {
    if (gridCards.has(sid)) continue;
    wrapInGridCard(sid, { together: true });
    sessionIds.push(sid);
  }

  window.GridAnswers?.refresh();
  // Once: it goes through every row of the list.
  updateRunningIndicators();
  setGridColumns(width);

  // Show grid header bar with session count
  gridViewer.style.display = 'block';
  updateGridCount();

  // At the card that gets the keyboard, before the terminals are fitted. Sliding
  // there, as focusGridCard does, gave every card on the way a WebGL context for a
  // moment and took it from another.
  const toFocus = activeSessionId && sessionIds.includes(activeSessionId) ? activeSessionId : sessionIds[0];
  gridCards.get(toFocus)?.scrollIntoView({ behavior: 'instant', block: 'nearest' });

  // Fit all terminals after layout resolves
  for (const sid of sessionIds) {
    const entry = openSessions.get(sid);
    if (entry) fitAndScroll(entry);
  }
  // Deferred so fitAndScroll's rAF runs first. The active session can be another one by then.
  requestAnimationFrame(() => {
    const now = activeSessionId && sessionIds.includes(activeSessionId) ? activeSessionId : sessionIds[0];
    if (now) focusGridCard(now);
  });
}

/** With other columns every card has another place. The one with the keyboard stays in view, if it was. */
function updateGridColumns() {
  if (!gridViewActive || !terminalsEl.clientWidth) return; // behind another page it keeps what it has
  const card = gridCards.get(gridFocusedSessionId || activeSessionId);
  const wasSeen = !!card && isCardSeen(card);
  const columns = terminalsEl.style.gridTemplateColumns;
  setGridColumns(gridWidth());
  if (wasSeen && terminalsEl.style.gridTemplateColumns !== columns) card.scrollIntoView({ behavior: 'instant', block: 'nearest' });
}

function isCardSeen(card) {
  const [box, view] = [card.getBoundingClientRect(), terminalsEl.getBoundingClientRect()];
  return box.bottom > view.top && box.top < view.bottom;
}

/** The room for the cards beside each other. Lays out the page. */
function gridWidth() {
  const { paddingLeft, paddingRight } = getComputedStyle(terminalsEl);
  return terminalsEl.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
}

function setGridColumns(width) {
  const minCardWidth = 480; // about 60 characters
  const gap = 14;
  const fitCols = Math.max(1, Math.floor((width + gap) / (minCardWidth + gap)));
  const cardCount = terminalsEl.querySelectorAll('.grid-card').length;
  const cols = Math.max(1, Math.min(fitCols, cardCount || 1));
  terminalsEl.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  terminalsEl.classList.toggle('no-headings', !headingsFit(gridGroupSizes(), cols));
}

/** How many cards each project has, in the order of the grid. */
function gridGroupSizes() {
  const sizes = [];
  for (const el of terminalsEl.children) {
    if (el.classList.contains('grid-project-heading')) sizes.push(0);
    else if (el.classList.contains('grid-card')) sizes[Math.max(0, sizes.length - 1)] = (sizes.at(-1) || 0) + 1;
  }
  return sizes;
}

/**
 * Whether the headings of the projects cost no row of cards. Each begins a new
 * row, so ten projects with one session each filled one column of a wide window
 * and left the rest empty. Without them the name on every card says the project.
 */
function headingsFit(sizes, cols) {
  const rows = (cards) => Math.ceil(cards / cols);
  return sizes.reduce((sum, n) => sum + rows(n), 0) <= rows(sizes.reduce((sum, n) => sum + n, 0));
}

// initGridObservers is called from app.js after DOM refs are ready
function initGridObservers() {
  new ResizeObserver(updateGridColumns).observe(terminalsEl);
  new MutationObserver(updateGridColumns).observe(terminalsEl, { childList: true });
}

function hideGridView() {
  gridViewActive = false;
  sessionStorage.setItem('gridViewActive', '0');
  // Leaving grid mode invalidates the focus target; toggleGridView used to be
  // the only caller that cleared it, so any other caller leaked a stale id into
  // navigateGrid and the next toggle's restore.
  gridFocusedSessionId = null;
  unwrapGridCards();
  terminalsEl.classList.remove('grid-layout');
  terminalsEl.style.gridTemplateColumns = '';
  gridViewer.style.display = 'none';
}

function toggleGridView() {
  if (gridViewActive && viewOnScreen()?.kind !== 'grid') {
    // Another page lies over it: the grid was asked for, not its end.
    const id = gridCards.has(activeSessionId) ? activeSessionId : [...gridCards.keys()][0];
    if (id) focusGridCard(id); else uncoverGrid();
  } else if (gridViewActive) {
    const restoreId = gridFocusedSessionId || activeSessionId;
    hideGridView();   // clears gridFocusedSessionId
    if (restoreId && openSessions.has(restoreId)) {
      showSession(restoreId);
    } else {
      placeholder.style.display = '';
    }
  } else {
    terminalHeader.style.display = 'none';
    showGridView();
  }
}

// --- Session navigation (Cmd+Shift+[/], Cmd+Arrow) ---

// Returns ordered list of open (non-closed) session IDs matching sidebar order.
function getOrderedOpenSessionIds() {
  window.SidebarMotion?.catchUp();    // the row of one that just started may wait (sidebar-motion.js)
  const items = sidebarContent.querySelectorAll('.session-item[data-session-id]');
  const ids = [];
  for (const item of items) {
    const sid = item.dataset.sessionId;
    const entry = openSessions.get(sid);
    if (entry && !entry.closed) ids.push(sid);
  }
  // Under the pointer the row of one that was just opened waits. Last, as its card is in the grid.
  if (searchMatchIds === null && !sidebarFiltered()) {
    for (const [sid, entry] of openSessions) if (!entry.closed && !ids.includes(sid)) ids.push(sid);
  }
  return ids;
}

function navigateSession(direction) {
  const ids = getOrderedOpenSessionIds();
  const current = gridViewActive ? gridFocusedSessionId : activeSessionId;
  const idx = ids.indexOf(current);
  let next;
  if (idx === -1) {
    next = ids[0];
  } else {
    next = ids[(idx + direction + ids.length) % ids.length];
  }
  if (ids.length === 0 || !next) return;
  takeViewTurn();
  if (gridViewActive) {
    focusGridCard(next);
  } else {
    showSession(next);
  }
}

// Navigate the grid in 2D by visual position using bounding rects.
// Project headings break the simple index math, so we use actual screen positions.
function navigateGrid(direction) {
  if (!gridViewActive) return;
  const cards = [...terminalsEl.querySelectorAll('.grid-card')];
  if (cards.length === 0) return;
  const currentCard = gridCards.get(gridFocusedSessionId || activeSessionId);
  if (!currentCard || !cards.includes(currentCard)) {
    for (const [sid, card] of gridCards) {
      if (card === cards[0]) { focusGridCard(sid); return; }
    }
    return;
  }
  const cur = currentCard.getBoundingClientRect();
  const curCx = cur.left + cur.width / 2;
  const curCy = cur.top + cur.height / 2;
  let best = null;
  let bestDist = Infinity;
  for (const card of cards) {
    if (card === currentCard) continue;
    const r = card.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    // Filter by direction
    const dx = cx - curCx;
    const dy = cy - curCy;
    let valid = false;
    switch (direction) {
      case 'left':  valid = dx < -10; break;
      case 'right': valid = dx > 10; break;
      case 'up':    valid = dy < -10; break;
      case 'down':  valid = dy > 10; break;
    }
    if (!valid) continue;
    // For left/right prefer same row (small dy), for up/down prefer same column (small dx)
    let dist;
    if (direction === 'left' || direction === 'right') {
      dist = Math.abs(dy) * 3 + Math.abs(dx);
    } else {
      dist = Math.abs(dx) * 3 + Math.abs(dy);
    }
    if (dist < bestDist) {
      bestDist = dist;
      best = card;
    }
  }
  if (!best) return;
  takeViewTurn();
  for (const [sid, card] of gridCards) {
    if (card === best) { focusGridCard(sid); return; }
  }
}

function isTextEditingTarget(el) {
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable === true);
}

// --- Window shortcuts ---
// By the names of their actions (app-keys.js, where the keys are).
const WINDOW_SHORTCUTS = {
  answers: () => { ignoreHeldKey(); window.AnswerOutside.open(); },
  prompts: () => { ignoreHeldKey(); window.SavedPrompts.openForSession(); },
  grid: () => toggleGridView(),
  'recent-files': () => window.RecentFiles.toggle(),
  'new-window': () => window.api.newWindow(),
  'next-part': () => window.WindowParts.go(1),
  'part-before': () => window.WindowParts.go(-1),
  // Tear the active session off into its own window.
  'tear-off': () => {
    const id = sessionOnScreen(); // not one that Settings or another page covers
    if (!id) { showQuickSwitchNote('No session is on screen to move'); return; }
    moveSessionTo(id, null);
  },
  away: () => { ignoreHeldKey(); window.WhileAway.open(); },
  start: () => window.StartBox.open(),
  'new-session': () => { ignoreHeldKey(); startSessionHere(); },
  'message-all': () => { ignoreHeldKey(); openMessageAll(); },
  agents: () => { ignoreHeldKey(); window.AgentsPage.toggle(); },
};

/** Runs the shortcut on its first keydown. True for every event of the chord, so that nothing else acts on it. */
function handleWindowShortcut(e) {
  const action = AppKeys.actionOf(e);
  if (!action || !Object.hasOwn(WINDOW_SHORTCUTS, action)) return false;
  // An open dialog keeps the keyboard: grid view would hand it to a terminal.
  if (isDialogOpen()) return false;
  if (e.type === 'keydown') {
    e.preventDefault();
    if (!e.repeat) { closeOpenMenus(); WINDOW_SHORTCUTS[action](); }
  }
  return true;
}

// Returns true if the key combo is a session nav shortcut (used by xterm to block without acting)
function isSessionNavKey(e) {
  return AppKeys.isNav(AppKeys.actionOf(e));
}

// The last four: from card to card in the grid, outside of it through the open sessions.
const SESSION_NAV = {
  'session-prev': () => navigateSession(-1),
  'session-next': () => navigateSession(1),
  'nav-up': () => (gridViewActive ? navigateGrid('up') : navigateSession(-1)),
  'nav-down': () => (gridViewActive ? navigateGrid('down') : navigateSession(1)),
  'nav-left': () => (gridViewActive ? navigateGrid('left') : navigateSession(-1)),
  'nav-right': () => (gridViewActive ? navigateGrid('right') : navigateSession(1)),
};

function handleSessionNavKey(e) {
  const action = AppKeys.actionOf(e);
  if (!AppKeys.isNav(action)) return false;
  // An open dialog keeps the keyboard, as above.
  if (isDialogOpen()) return false;
  e.preventDefault();
  if (e.type === 'keydown') SESSION_NAV[action]();
  return true;
}
