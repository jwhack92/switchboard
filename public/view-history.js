// Back and forward through what this window showed: its sessions, the grid, and
// the pages (Settings, Stats, a plan, a note, the graph of the notes, a project, a
// task log, a message history).
//
// The side buttons of the mouse, Back and Forward above a note, and Alt+Left /
// Alt+Right outside a terminal and a text field (in the editor of a note they do
// work, note-view.js).
//
// Nobody tells this file where the user goes: it looks at what is on screen when
// a view is shown or hidden or another session gets active, once that has stood
// still for a moment. So the "previous, next session" keys, the quick switcher
// and a click in the sidebar are all in the one history, and a view that is only
// passed through is not. Settings remember what they cover (view-return.js):
// closing them is one step back here, not a new place. The graph likewise.
//
// A note says itself that it is opened (`during` with a view): a link is a step
// also when the next one is followed at once. And it is found again where the
// reader was in it: `place`, written down when it is left.
//
// Going back never starts a program. A session that has ended or that another
// window shows now is passed over.
//
// The first part is pure. The rest reads these when it is called:
//   app.js: activeSessionId, activeTab, activeTaskView, openSessions, sessionMap,
//     isOwnedElsewhere, the elements of the views
//   quick-switcher.js: showTerminalArea, closeCoveringViews, showQuickSwitchNote
//   note-view.js: openedNote, viewOfNote, placeInNote, updateNoteNav
//   note-graph-view.js: noteGraph
//   grid-view.js, projects-view.js, task-runner.js, jsonl-viewer.js, settings-panel.js, dialogs.js: the function that opens each view

const VIEW_HISTORY_MAX = 50;
/** A view on screen for less than this was only passed through. */
const VIEW_SETTLE_MS = 400;

/** Closing one of these is a step back to what it covered. */
const VIEWS_ON_TOP = new Set(['settings', 'graph']);

const sameView = (a, b) => !!a && !!b && a.kind === b.kind && a.id === b.id;

/**
 * A view is { kind, id, ... }.
 *   current()      the one on screen, or null
 *   exists(view)   can it still be shown?
 *   show(view)     shows it; may return a promise
 *   nothing(step)  there is none in that direction (-1 back, 1 forward)
 *   placeOf()      where the reader is in the view on screen; show() gets it back as view.place
 *   moved()        can(-1) and can(1) may answer something else now
 */
function createViewHistory({ current, exists, show, nothing, placeOf = () => undefined, moved = () => {}, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let views = [];
  let at = -1;
  let timer = 0;
  let held = 0; // while a view is being opened, what is on screen is not where the user is

  function add(view) {
    views = [...views.slice(0, at + 1), view].slice(-VIEW_HISTORY_MAX);
    at = views.length - 1;
  }

  function note() {
    clearTimer(timer);
    if (held) return;
    const now = current();
    if (now && !sameView(now, views[at])) {
      if (VIEWS_ON_TOP.has(views[at]?.kind) && sameView(now, views[at - 1])) at--; else add(now);
    }
    moved();
  }

  /** The view on screen is about to be left. */
  function leave() {
    note();
    if (held || !sameView(current(), views[at])) return;
    const place = placeOf();
    if (place !== undefined) views[at].place = place;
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

  /** Runs `open`; the views it passes through are not places the user was at. to: the view it opens, a step from now on. */
  function during(open, to = null) {
    leave();
    if (to && !held && !sameView(to, views[at])) add(to);
    return holding(open);
  }

  /** The place in `views` that a step leads to; there may be none. */
  function target(step) {
    // Pressed again while the last one is still opening: on from there.
    const now = held ? views[at] : current();
    // The place it stands at may be off the screen: its session has ended, say.
    let to = step < 0 && !sameView(now, views[at]) ? at : at + step;
    while (views[to] && (sameView(views[to], now) || !exists(views[to]))) to += step;
    return to;
  }

  async function go(step) {
    leave();
    const to = target(step);
    if (!views[to]) { nothing(step); return; }
    at = to;
    await holding(() => show(views[to]));
  }

  /** The session goes on under another id. */
  function rekey(oldId, newId) {
    for (const view of views) if (view.sessionId === oldId) Object.assign(view, { id: newId, sessionId: newId });
  }

  return { changed, during, go, rekey, can: (step) => !!views[target(step)] };
}

/** -1 for Alt+Left, 1 for Alt+Right, else 0. */
function viewHistoryStep(e) {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return 0;
  return e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
}

// --- This window ---

const isViewShown = (el) => el.style.display !== 'none';

function viewOnScreen() {
  if (noteGraph) return { kind: 'graph', id: '' };
  if (isViewShown(settingsViewer)) {
    const { scope, projectPath } = window._settingsOf || { scope: 'global' };
    return { kind: 'settings', id: scope === 'project' ? projectPath : '', scope, projectPath };
  }
  if (isViewShown(jsonlViewer)) return historySessionId && { kind: 'messages', id: historySessionId, sessionId: historySessionId };
  if (isViewShown(planViewer) || isViewShown(memoryViewer)) return openedNote && viewOfNote(openedNote);
  if (isViewShown(statsViewer)) return { kind: 'stats', id: '' };
  if (isViewShown(projectViewer)) return selectedProject() ? { kind: 'project', id: selectedProject().id } : null;
  if (!isViewShown(terminalArea)) return null;
  if (activeTaskView) return { kind: 'task', id: taskViewKey(activeTaskView.projectPath, activeTaskView.label), ...activeTaskView };
  if (!openSessions.has(activeSessionId)) return gridViewActive ? { kind: 'grid', id: null } : null;
  return { kind: gridViewActive ? 'grid' : 'session', id: activeSessionId, sessionId: activeSessionId };
}

/** A note or a plan that was deleted is no reason to pass it over: it says so in its place. */
function canShowView(view) {
  switch (view.kind) {
    case 'session': return openSessions.has(view.id) && !isOwnedElsewhere(view.id);
    case 'grid': return view.id === null || (openSessions.has(view.id) && !isOwnedElsewhere(view.id));
    case 'messages': return sessionMap.has(view.id);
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

async function showView(view) {
  closeCoveringViews({ focus: false });
  if (view.kind !== 'graph') closeNoteGraph({ focus: false });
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
    case 'messages':
      if (activeTab === 'projects') hideProjectChrome();
      else clickTab('sessions');
      return showJsonlViewer(sessionMap.get(view.id));
    case 'plan':
    case 'memory':
      clickTab(view.tab);
      return openNote(view.note, { step: { place: view.place }, focus: true });
    case 'graph':
      clickTab('memory');
      return openNoteGraph(view.place);
    case 'project':
      clickTab('projects');
      return selectProject(view.id, { tab: projectTab(view.id) });
    case 'stats': return showStats();
    case 'settings': return openSettingsViewer(view.scope, view.projectPath);
    default: return undefined;
  }
}

const viewHistory = createViewHistory({
  current: () => viewOnScreen(),
  exists: canShowView,
  show: showView,
  placeOf: () => (noteGraph ? noteGraph.place() : placeInNote()),
  moved: () => updateNoteNav(),
  nothing: (step) => showQuickSwitchNote(step < 0 ? 'Nothing to go back to' : 'Nothing to go forward to'),
});

/** step: -1 back, 1 forward. What lies over the page is what "back" leaves first. */
function goInViewHistory(step) {
  if (quickSwitcher) { quickSwitcher.close(); return; }
  if (isDialogOpen()) return;
  if (historyPanel || processView) { if (step < 0) closeCoveringViews(); return; }
  // The conversation of an agent has a way back of its own.
  const inner = document.getElementById('history-back-btn');
  if (step < 0 && isViewShown(jsonlViewer) && inner && !inner.hidden) { inner.click(); return; }
  viewHistory.go(step).catch((err) => console.error('[views] the view could not be shown', err));
}

/** True when the key is Alt+Left or Alt+Right and not the terminal's or a text field's. */
function handleViewHistoryKey(e) {
  const step = viewHistoryStep(e);
  if (!step || isTextEditingTarget(e.target)) return false;
  e.preventDefault();
  if (!e.repeat) goInViewHistory(step);
  return true;
}

/** Called by app.js once its elements are there. */
function startViewHistory() {
  const observer = new MutationObserver(viewHistory.changed);
  for (const el of document.querySelectorAll('#main > *')) observer.observe(el, { attributes: true, attributeFilter: ['style'] });
  observer.observe(terminalsEl, { attributes: true, attributeFilter: ['class'] });
  // Windows and Linux: the window gets them and main passes them on. The page
  // sees the buttons there too, and must not act a second time.
  window.api.onViewHistory(goInViewHistory);
  if (isMac) {
    window.addEventListener('mouseup', (e) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      goInViewHistory(e.button === 3 ? -1 : 1);
    }, true);
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = { createViewHistory, viewHistoryStep, VIEW_HISTORY_MAX, VIEW_SETTLE_MS };
