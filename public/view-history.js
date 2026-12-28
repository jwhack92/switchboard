// Back and forward through what this window showed: its sessions, the grid, and
// the pages (Settings, Stats, a plan, a note, the graph of the notes, a project, a
// task log, a message history).
//
// The side buttons of the mouse, Back and Forward above a note, and Alt+Left /
// Alt+Right outside a terminal and a text field (in the editor of a note they do
// work, note-view.js). Escape goes back from a message history.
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
//   app.js: showTab, activeSessionId, activeTab, activeTaskView, openSessions, sessionMap,
//     isOwnedElsewhere, the elements of the views
//   quick-switcher.js: showTerminalArea, closeCoveringViews, showQuickSwitchNote, ignoreHeldKey
//   history-page.js: historyKeyPlace, historyIsCovered
//   note-view.js: openedNote, viewOfNote, placeInNote, updateNoteNav
//   note-graph-view.js: noteGraph
//   grid-view.js, projects-view.js, task-runner.js, jsonl-viewer.js, agents-page.js, ask-page.js,
//   folder-page.js, projects-overview.js, settings-panel.js, dialogs.js: the function that opens each view

const VIEW_HISTORY_MAX = 50;
/** A view on screen for less than this was only passed through. */
const VIEW_SETTLE_MS = 400;

const TRANSCRIPTS = new Set(['messages', 'agents']);
/** Closing one of these is a step back to what it covered. */
const VIEWS_ON_TOP = new Set(['settings', 'graph']);

/** Whether `to`, the view before `from`, is where one comes by closing it. The Agents page of one workflow is that of its session, narrowed; that of another workflow is another place. */
const isClosedTo = (from, to) => VIEWS_ON_TOP.has(from?.kind) || (!!from?.run && to?.kind === 'agents' && !to.run && to.sessionId === from.sessionId);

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
      if (isClosedTo(views[at], now) && sameView(now, views[at - 1])) at--; else add(now);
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

  /**
   * Runs `open`; the views it passes through are not places the user was at.
   * to: the view it opens, a step from now on, unless `open` answers false: it did not come.
   */
  function during(open, to = null) {
    leave();
    if (!to || held || sameView(to, views[at])) return holding(open);
    add(to);
    return holding(async () => {
      const opened = await open();
      if (opened === false && views[at] === to) { views.splice(at, 1); at--; }
      return opened;
    });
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

  /** To the last view before this one that is of none of these kinds. False: there is none. */
  async function leaveKinds(kinds) {
    leave();
    let to = at;
    while (views[to] && (kinds.has(views[to].kind) || !exists(views[to]))) to--;
    if (!views[to]) return false;
    at = to;
    await holding(() => show(views[to]));
    return true;
  }

  /** The session goes on under another id. */
  function rekey(oldId, newId) {
    // Its conversation so far can still be on screen, and is left with one step back.
    const now = current();
    for (const view of views) if (view.sessionId === oldId && !view.run /* its files stay with the old one */ && !(TRANSCRIPTS.has(view.kind) && sameView(view, now))) Object.assign(view, { id: newId, sessionId: newId });
  }

  return { changed, during, go, leaveKinds, rekey, can: (step) => !!views[target(step)] };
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

/** -1 for the key of Back, 1 for Forward, else 0. anywhere: also in a text field, whose key it is else. */
const viewHistoryStep = (e, { anywhere = false } = {}) => ({ back: -1, forward: 1 }[AppKeys.actionOf(e, { anywhere })] || 0);

// --- This window ---

const isViewShown = (el) => el.style.display !== 'none';

function viewOnScreen() {
  if (noteGraph) return { kind: 'graph', id: '' };
  if (isViewShown(settingsViewer)) {
    const { scope, projectPath } = window._settingsOf || { scope: 'global' };
    return { kind: 'settings', id: scope === 'project' ? projectPath : '', scope, projectPath };
  }
  if (isViewShown(jsonlViewer) && window.AgentsPage?.isOpen()) {
    const run = window.AgentsPage.runNow();
    return { kind: 'agents', id: run ? `${historySessionId} ${run}` : historySessionId, sessionId: historySessionId, run };
  }
  if (isViewShown(jsonlViewer)) return historySessionId && { kind: 'messages', id: historySessionId, sessionId: historySessionId };
  if (isViewShown(planViewer) || isViewShown(memoryViewer)) return openedNote && viewOfNote(openedNote);
  if (isViewShown(statsViewer)) return { kind: 'stats', id: '' };
  if (globalThis.AskPage?.isOpen()) return { kind: 'ask', id: '' };
  if (globalThis.ProjectsOverview?.isOpen()) return { kind: 'projects', id: '' };
  if (globalThis.FolderPage?.isOpen()) return { kind: 'folder', id: window.FolderPage.folderNow() };
  if (globalThis.ChangesPage?.isOpen()) return { kind: 'changes', id: window.ChangesPage.folderNow() || '' };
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
    case 'agents':
    case 'messages': return sessionMap.has(view.sessionId);
    case 'project': return !!findTreeProject(view.id);
    case 'task': return taskLogViews.has(view.id);
    default: return true;
  }
}

/** 'projects': the list of the projects that were made by hand, not their overview (showTab in app.js). */
function clickTab(name) {
  if (activeTab === name) return;
  if (name !== 'projects') { document.querySelector(`.sidebar-tab[data-tab="${name}"]`).click(); return; }
  takeViewTurn(); // as a click on a tab does (view-turn.js)
  showTab(name);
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

/** The terminals again. From Ask, opened beside the list of the notes, that list stays with what is searched in it. */
function backToTerminals(sessionId) {
  if (window.AskPage?.isBesideList()) hideAllViewers();
  else showTerminalArea(sessionId);
}

async function showGrid(sessionId) {
  backToTerminals(sessionId);
  if (!gridViewActive) showGridView();
  // It was empty when it was left, or a session was opened in it a moment before that.
  if (!sessionId && gridCards.has(activeSessionId)) sessionId = activeSessionId;
  if (sessionId) showSession(sessionId);
  if (activeTab === 'projects') onSessionShown(sessionId);
}

async function showPastView(view) {
  closeCoveringViews({ focus: false });
  if (view.kind !== 'graph') closeNoteGraph({ focus: false });
  switch (view.kind) {
    case 'session':
      backToTerminals(view.id);
      if (gridViewActive) hideGridView();
      // Not openSession: it starts one that has ended behind its last output.
      showSession(view.id);
      if (activeTab === 'projects') onSessionShown(view.id);
      return undefined;
    case 'grid': return showGrid(view.id);
    case 'task':
      backToTerminals(null);
      return showTaskLog(view.projectPath, view.label);
    case 'agents':
    case 'messages':
      if (activeTab === 'projects') hideProjectChrome();
      else clickTab('sessions');
      return view.kind === 'agents' ? window.AgentsPage.open(view.sessionId, { run: view.run }) : showJsonlViewer(sessionMap.get(view.id));
    case 'plan':
    case 'memory':
      if (view.tab === 'memory') showNotes(view.list);
      else clickTab(view.tab);
      return openNote(view.note, { step: { place: view.place }, focus: true });
    case 'graph':
      clickTab('memory');
      if (isViewShown(jsonlViewer)) { hideAllViewers(); showPaneAfterProject(); } // else the messages lay under it, and were there again after it
      return openNoteGraph(view.place);
    case 'project':
      clickTab('projects');
      return selectProject(view.id, { tab: projectTab(view.id) });
    case 'stats': return showStats();
    case 'ask': return window.AskPage.show();
    case 'projects': return window.ProjectsOverview.show();
    case 'folder': return window.FolderPage.show(view.id);
    case 'changes': return window.ChangesPage.open({ folderPath: view.id || null });
    case 'settings': return returnToSettings(view.scope, view.projectPath) ? undefined : openSettingsViewer(view.scope, view.projectPath);
    default: return undefined;
  }
}

const viewHistory = createViewHistory({
  current: () => viewOnScreen(),
  exists: canShowView,
  show: showPastView,
  placeOf: () => (noteGraph ? noteGraph.place() : placeInNote()),
  moved: () => updateNoteNav(),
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
  if (step < 0 && !noteGraph && isViewShown(jsonlViewer) && inner && !inner.hidden) { inner.click(); return; }
  viewHistory.go(step).catch((err) => console.error('[views] the view could not be shown', err));
}

/** True when the key is that of Back or Forward and not the terminal's or a text field's. */
function handleViewHistoryKey(e) {
  const step = viewHistoryStep(e);
  if (!step) return false;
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

/** "Close" of a message history and of the Agents page: to what was there before all of them, in one click. kinds: for another page (ask-page.js). */
async function closeMessages(kinds = TRANSCRIPTS) {
  closeOpenMenus();
  ignoreHeldKey(); // Enter on the button would go on into the terminal
  if (await viewHistory.leaveKinds(kinds)) return;
  backToTerminals(activeSessionId);
  if (openSessions.has(activeSessionId)) showSession(activeSessionId);
  else placeholder.style.display = '';
}

// After history-find.js and history-jump.js, which take their own Escape first.
if (typeof document !== 'undefined') document.addEventListener('keydown', leaveMessages);

/** Called by app.js once its elements are there. */
function startViewHistory() {
  document.getElementById('history-close-btn').addEventListener('click', () => {
    closeMessages().catch((err) => console.error('[views] the messages could not be closed', err));
  });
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
