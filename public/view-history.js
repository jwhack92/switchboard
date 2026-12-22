// Back and forward through what this window showed: its sessions, the grid, and
// the pages (Settings, Stats, a plan, a memory file, a project, a task log, a
// message history).
//
// The side buttons of the mouse, and Alt+Left / Alt+Right outside a terminal and
// a text field. Escape goes back from a message history.
//
// Nobody tells this file where the user goes: it looks at what is on screen when
// a view is shown or hidden or another session gets active, once that has stood
// still for a moment. So the "previous, next session" keys, the quick switcher
// and a click in the sidebar are all in the one history, and a view that is only
// passed through is not. Settings remember what they cover (view-return.js):
// closing them is one step back here, not a new place.
//
// Going back never starts a program. A session that has ended or that another
// window shows now is passed over.
//
// The first part is pure. The rest reads these when it is called:
//   app.js: activeSessionId, activeTab, activeTaskView, openSessions, sessionMap,
//     isOwnedElsewhere, the elements of the views
//   quick-switcher.js: showTerminalArea, closeCoveringViews, showQuickSwitchNote, ignoreHeldKey
//   history-page.js: historyKeyPlace, historyIsCovered
//   grid-view.js, plans-memory-view.js, projects-view.js, task-runner.js,
//   jsonl-viewer.js, agents-page.js, settings-panel.js, dialogs.js: the function that opens each view

const VIEW_HISTORY_MAX = 50;
/** A view on screen for less than this was only passed through. */
const VIEW_SETTLE_MS = 400;

const TRANSCRIPTS = new Set(['messages', 'agents']);
const sameView = (a, b) => !!a && !!b && a.kind === b.kind && a.id === b.id;

/**
 * A view is { kind, id, ... }.
 *   current()      the one on screen, or null
 *   exists(view)   can it still be shown?
 *   show(view)     shows it; may return a promise
 *   nothing(step)  there is none in that direction (-1 back, 1 forward)
 */
function createViewHistory({ current, exists, show, nothing, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let views = [];
  let at = -1;
  let timer = 0;
  let held = 0; // while a view is being opened, what is on screen is not where the user is

  function note() {
    clearTimer(timer);
    if (held) return;
    const now = current();
    if (!now || sameView(now, views[at])) return;
    if (views[at]?.kind === 'settings' && sameView(now, views[at - 1])) { at--; return; }
    views = [...views.slice(0, at + 1), now].slice(-VIEW_HISTORY_MAX);
    at = views.length - 1;
  }

  /** Something on screen has changed. */
  function changed() {
    clearTimer(timer);
    timer = setTimer(note, VIEW_SETTLE_MS);
  }

  async function holding(open) {
    held++;
    try { return await open(); } finally {
      held--;
      note();
    }
  }

  /** Runs `open`; the views it passes through are not places the user was at. */
  function during(open) {
    note();
    return holding(open);
  }

  async function go(step) {
    note();
    // Pressed again while the last one is still opening: on from there.
    const now = held ? views[at] : current();
    // The place it stands at may be off the screen: its session has ended, say.
    let to = step < 0 && !sameView(now, views[at]) ? at : at + step;
    while (views[to] && (sameView(views[to], now) || !exists(views[to]))) to += step;
    if (!views[to]) { nothing(step); return; }
    at = to;
    await holding(() => show(views[to]));
  }

  /** The session goes on under another id. */
  function rekey(oldId, newId) {
    // Its conversation so far can still be on screen, and is left with one step back.
    const now = current();
    for (const view of views) if (view.sessionId === oldId && !(TRANSCRIPTS.has(view.kind) && sameView(view, now))) Object.assign(view, { id: newId, sessionId: newId });
  }

  return { changed, during, go, rekey };
}

/** One press of a side button can come both ways within this time. */
const SAME_PRESS_MS = 300;

/**
 * The side buttons of the mouse. The page gets them as buttons 3 and 4, on
 * Windows with Electron 41 and 44 it alone. The window can get them too, or
 * instead, as a command: from the system, a mouse driver or a keyboard. Main
 * passes that on. One press counts once.
 */
function createSideButtons(go, now = Date.now) {
  let last = null;
  return (from, step) => {
    const at = now();
    const same = last && last.from !== from && last.step === step && at - last.at < SAME_PRESS_MS;
    last = same ? null : { from, step, at };
    if (!same) go(step);
  };
}

/** -1 for Alt+Left, 1 for Alt+Right, else 0. */
function viewHistoryStep(e) {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return 0;
  return e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
}

// --- This window ---

const isViewShown = (el) => el.style.display !== 'none';

function viewOnScreen() {
  if (isViewShown(settingsViewer)) {
    const { scope, projectPath } = window._settingsOf || { scope: 'global' };
    return { kind: 'settings', id: scope === 'project' ? projectPath : '', scope, projectPath };
  }
  if (isViewShown(jsonlViewer) && window.AgentsPage?.isOpen()) return { kind: 'agents', id: historySessionId, sessionId: historySessionId };
  if (isViewShown(jsonlViewer)) return historySessionId && { kind: 'messages', id: historySessionId, sessionId: historySessionId };
  if (isViewShown(planViewer)) return { kind: 'plan', id: currentPlanFilename };
  if (isViewShown(memoryViewer)) return { kind: 'memory', id: currentMemoryFilePath };
  if (isViewShown(statsViewer)) return { kind: 'stats', id: '' };
  if (isViewShown(projectViewer)) return selectedProject() ? { kind: 'project', id: selectedProject().id } : null;
  if (!isViewShown(terminalArea)) return null;
  if (activeTaskView) return { kind: 'task', id: taskViewKey(activeTaskView.projectPath, activeTaskView.label), ...activeTaskView };
  if (!openSessions.has(activeSessionId)) return gridViewActive ? { kind: 'grid', id: null } : null;
  return { kind: gridViewActive ? 'grid' : 'session', id: activeSessionId, sessionId: activeSessionId };
}

const planOf = (view) => cachedPlans.find((plan) => plan.filename === view.id);
const memoryOf = (view) => [...cachedMemoryData.global.files, ...cachedMemoryData.projects.flatMap((p) => p.files)]
  .find((file) => file.filePath === view.id);

function canShowView(view) {
  switch (view.kind) {
    case 'session': return openSessions.has(view.id) && !isOwnedElsewhere(view.id);
    case 'grid': return view.id === null || (openSessions.has(view.id) && !isOwnedElsewhere(view.id));
    case 'agents':
    case 'messages': return sessionMap.has(view.id);
    case 'plan': return !!planOf(view);
    case 'memory': return !!memoryOf(view);
    case 'project': return !!findTreeProject(view.id);
    case 'task': return taskLogViews.has(view.id);
    default: return true;
  }
}

function clickTab(name) {
  if (activeTab !== name) document.querySelector(`.sidebar-tab[data-tab="${name}"]`).click();
}

/** A page that still holds what it held: nothing is read or written again, and typed text stays. */
function uncoverPage(viewer) {
  hideAllViewers();
  placeholder.style.display = 'none';
  terminalArea.style.display = 'none';
  viewer.style.display = 'flex';
}

function showStats() {
  if (activeTab === 'stats') uncoverPage(statsViewer);
  else clickTab('stats');
}

async function showGrid(sessionId) {
  showTerminalArea(sessionId);
  if (!gridViewActive) showGridView();
  if (sessionId) showSession(sessionId);
  if (activeTab === 'projects') onSessionShown(sessionId);
}

async function showPastView(view) {
  closeCoveringViews({ focus: false });
  switch (view.kind) {
    case 'session':
      showTerminalArea(view.id);
      if (gridViewActive) hideGridView();
      // Not openSession: it starts one that has ended behind its last output.
      showSession(view.id);
      if (activeTab === 'projects') onSessionShown(view.id);
      return undefined;
    case 'grid': return showGrid(view.id);
    case 'task':
      showTerminalArea(null);
      return showTaskLog(view.projectPath, view.label);
    case 'agents':
    case 'messages':
      if (activeTab === 'projects') hideProjectChrome();
      else clickTab('sessions');
      return view.kind === 'agents' ? window.AgentsPage.open(view.id) : showJsonlViewer(sessionMap.get(view.id));
    case 'plan':
      clickTab('plans');
      return currentPlanFilename === view.id ? uncoverPage(planViewer) : openPlan(planOf(view));
    case 'memory':
      clickTab('memory');
      return currentMemoryFilePath === view.id ? uncoverPage(memoryViewer) : openMemory(memoryOf(view));
    case 'project':
      clickTab('projects');
      return selectProject(view.id, { tab: projectTab(view.id) });
    case 'stats': return showStats();
    case 'settings': return returnToSettings(view.scope, view.projectPath) ? undefined : openSettingsViewer(view.scope, view.projectPath);
    default: return undefined;
  }
}

const viewHistory = createViewHistory({
  current: () => viewOnScreen(),
  exists: canShowView,
  show: showPastView,
  nothing: (step) => showQuickSwitchNote(step < 0 ? 'Nothing to go back to' : 'Nothing to go forward to'),
});

/** step: -1 back, 1 forward. What lies over the page is what "back" leaves first. */
function goInViewHistory(step) {
  if (isDialogOpen()) return;
  closeOpenMenus(); // open-menus.js
  if (quickSwitcher) { quickSwitcher.close(); return; }
  if (window.RecentFiles?.close()) return;
  if (historyPanel || processView) { if (step < 0) closeCoveringViews(); return; }
  // The conversation of an agent has a way back of its own.
  const inner = document.getElementById('history-back-btn');
  if (step < 0 && isViewShown(jsonlViewer) && inner && !inner.hidden) { inner.click(); return; }
  viewHistory.go(step).catch((err) => console.error('[views] the view could not be shown', err));
}

/** A checkbox is an INPUT too, and has no use for these keys. */
const hasNoText = (el) => el?.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio');

/** True when the key is Alt+Left or Alt+Right and not the terminal's or a text field's. */
function handleViewHistoryKey(e) {
  const step = viewHistoryStep(e);
  if (!step || (isTextEditingTarget(e.target) && !hasNoText(e.target))) return false;
  e.preventDefault();
  if (!e.repeat) goInViewHistory(step);
  return true;
}

/**
 * Escape leaves a message history for what was on screen before it. Not while something
 * in it takes the key: the find bar, a list of its header, a file beside it.
 */
function leaveMessages(e) {
  if (e.key !== 'Escape' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  if (!isViewShown(jsonlViewer) || historyKeyPlace(e) !== 'inside' || historyIsCovered()) return;
  e.preventDefault();
  if (e.repeat) return;
  ignoreHeldKey(); // held, it would go on into the terminal and interrupt the session
  goInViewHistory(-1);
}
// After history-find.js and history-jump.js, which take their own Escape first.
if (typeof document !== 'undefined') document.addEventListener('keydown', leaveMessages);

/** Called by app.js once its elements are there. */
function startViewHistory() {
  const observer = new MutationObserver(viewHistory.changed);
  for (const el of document.querySelectorAll('#main > *')) observer.observe(el, { attributes: true, attributeFilter: ['style'] });
  observer.observe(terminalsEl, { attributes: true, attributeFilter: ['class'] });
  const pressed = createSideButtons(goInViewHistory);
  window.api.onViewHistory((step) => pressed('window', step));
  // Going down it is no click: a backdrop would close its layer, and the button that
  // comes up then go one step more. It would also take the keyboard from a dialog.
  window.addEventListener('mousedown', (e) => {
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  window.addEventListener('mouseup', (e) => {
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    pressed('page', e.button === 3 ? -1 : 1);
  }, true);
}

if (typeof module !== 'undefined' && module.exports) module.exports = { createViewHistory, createSideButtons, viewHistoryStep, VIEW_HISTORY_MAX };
