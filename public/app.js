const statusBarActivity = document.getElementById('status-bar-activity');
const terminalsEl = document.getElementById('terminals');
const sidebarContent = document.getElementById('sidebar-content');
// The Projects tab's sidebar pane (projects-view.js morphdoms into it). It is
// read at load, so index.html must declare it; renderProjectList() returns
// early when it is missing, which is why the load-time entry-point check
// further down shouts instead of letting the tab fail quietly.
const projectsContent = document.getElementById('projects-content');
const placeholder = document.getElementById('placeholder');
const searchInput = document.getElementById('search-input');
const terminalHeader = document.getElementById('terminal-header');
const terminalHeaderName = document.getElementById('terminal-header-name');
const terminalHeaderId = document.getElementById('terminal-header-id');
const terminalHeaderStatus = document.getElementById('terminal-header-status');
const terminalHeaderShell = document.getElementById('terminal-header-shell');
const terminalStopBtn = document.getElementById('terminal-stop-btn');
const planViewer = document.getElementById('plan-viewer');
const planPanel = new ViewerPanel(planViewer, {
  fileMenu: (...args) => window.FileMenu.showTextMenu(...args),
  language: 'markdown', storageKey: 'markdownPreviewMode',
  onSave: (filePath, content, base) => PlanSession.save(filePath, content, base), // plan-session.js
  ...notePanelOpts('plan'), // plans-memory-view.js
});

// currentPlanContent, currentPlanFilePath, currentPlanFilename → plans-memory-view.js
const loadingStatus = document.getElementById('loading-status');
const sessionFilters = document.getElementById('session-filters');
const searchBar = document.getElementById('search-bar');
const statsContent = document.getElementById('stats-content');
const memoryContent = document.getElementById('memory-content');
const statsViewer = document.getElementById('stats-viewer');
const statsViewerBody = document.getElementById('stats-viewer-body');
const memoryViewer = document.getElementById('memory-viewer');
const memoryPanel = new NotePanel(memoryViewer, {
  fileMenu: (...args) => window.FileMenu.showTextMenu(...args),
  language: 'markdown', storageKey: 'markdownPreviewMode',
  onSave: (filePath, content, base) => window.api.saveMemory(filePath, content, base),
  ...notePanelOpts('memory'),
});
const terminalArea = document.getElementById('terminal-area');
const settingsViewer = document.getElementById('settings-viewer');
const globalSettingsBtn = document.getElementById('global-settings-btn');
const jsonlViewer = document.getElementById('jsonl-viewer');
const jsonlViewerTitle = document.getElementById('jsonl-viewer-title');
const jsonlViewerSessionId = document.getElementById('jsonl-viewer-session-id');
const jsonlViewerBody = document.getElementById('jsonl-viewer-body');
const gridViewer = document.getElementById('grid-viewer');
const gridViewerCount = document.getElementById('grid-viewer-count');
// sessionStorage: per-window. localStorage is shared across every window on
// this origin, so it made view mode a single app-wide flag.
let gridViewActive = sessionStorage.getItem('gridViewActive') === '1';

// Map<sessionId, { terminal, element, fitAddon, session, closed }>
const openSessions = new Map();
window._openSessions = openSessions;
let activeSessionId = sessionStorage.getItem('activeSessionId') || null;
function setActiveSession(id) {
  activeSessionId = id;
  if (id && typeof SessionRecent !== 'undefined') SessionRecent.note(id);
  if (id) window.CardTexts?.seen(id);
  if (typeof showWindowTitle === 'function') showWindowTitle();
  window.ListViews?.screenChanged();
  window.ListStays?.screenChanged();
  window.ActiveTop?.screenChanged();
  window.UnsentText?.screenChanged(id);
  window.LeftOff?.screenChanged(id);
  window.SidebarStrip?.draw();
  // It was written to on a slow timer until now (terminal-manager.js).
  if (id && typeof catchUpTerminal === 'function') catchUpTerminal(id);
  if (id) sessionStorage.setItem('activeSessionId', id);
  else {
    sessionStorage.removeItem('activeSessionId');
    document.querySelectorAll('.session-item.active').forEach((el) => el.classList.remove('active'));
  }
  // A session and a task log are two modes of the SAME pane, and
  // #terminal-stop-btn carries one handler per mode: this file's, guarded by
  // activeSessionId, and task-runner.js's, guarded by activeTaskView. That is
  // sound only while the two flags are mutually exclusive, so every route into
  // session mode has to clear the task one. showSession() does it for itself,
  // but it is not the only route: focusGridCard() (grid-view.js) makes a session
  // active straight from showGridView's rAF, from navigateGrid and from a click
  // on a grid card, and reaches this function without going through showSession.
  // Doing it here covers all of them. leaveTaskLogView is idempotent, so the
  // showSession path — which already called it — pays nothing.
  //
  // Only a REAL session id leaves the task view: showTaskLog sets activeTaskView
  // and then calls setActiveSession(null), which must not undo what it just set.
  if (id && typeof activeTaskView !== 'undefined' && activeTaskView) leaveTaskLogView();
  // Update file panel to show this session's open files/diffs
  if (typeof switchPanel === 'function') switchPanel(id);
  window.FolderPage?.screenChanged();
  // Context meter + Hand off button in the terminal header (ctx-handoff.js)
  if (typeof onActiveSessionChanged === 'function') onActiveSessionChanged(id);
  if (typeof viewHistory !== 'undefined') viewHistory.changed();
  if (typeof showSessionFilesNote === 'function') showSessionFilesNote(id);
  if (!id && typeof showElsewhereNote === 'function') showElsewhereNote(null); // for a session: updateTerminalHeader
  if (typeof RemoteLink !== 'undefined') RemoteLink.showInHeader(id);
  if (typeof ModelChoice !== 'undefined') ModelChoice.showInHeader(id);
  if (typeof PullRequests !== 'undefined') PullRequests.showInHeader(id);
  if (typeof TaskList !== 'undefined') TaskList.showInHeader(id);
  if (typeof NextMessages !== 'undefined') NextMessages.showInHeader(id);
  window.HeaderMore?.showInHeader(id);
  window.EndedTerminals?.letGo();
  // Main records what each window shows, for the next start.
  window.api.noteActiveSession(id);
}
// Persist slug group expand state across reloads
function getExpandedSlugs() {
  try { return new Set(JSON.parse(sessionStorage.getItem('expandedSlugs') || '[]')); } catch { return new Set(); }
}
function saveExpandedSlugs() {
  // One behind "show all" of its folder can have no element now, and keeps its state.
  const expanded = getExpandedSlugs();
  document.querySelectorAll('.slug-group').forEach(g => { if (g.classList.contains('collapsed')) expanded.delete(g.id); else if (g.id) expanded.add(g.id); });
  sessionStorage.setItem('expandedSlugs', JSON.stringify([...expanded]));
}
// What the list shows: set by the View menu (view-menu.js).
let showArchived = false;
let showStarredOnly = false;
let showRunningOnly = false;
let showTodayOnly = false;    // these are true, false, or 'not': turned round (view-menu.js)
let showScheduledOnly = false;
let cachedProjects = [];
let cachedAllProjects = [];
// Projects tab (projects-view.js): project → tracks → sessions, from
// get-project-lists. dedupTree() makes these hold the SAME session objects as
// the two folder caches above, so a rename, pin or exit changes every view.
let cachedProjectTree = { projects: [] };    // archived excluded
let cachedProjectTreeAll = { projects: [] }; // everything
let activePtyIds = new Set();
// Live sessions whose Stop stalled or failed, replaced by the running check; another file reads it behind typeof.
let didNotStopIds = new Set();
let sortedOrder = []; // [{ projectPath, itemIds: [itemId, ...] }, ...] as last drawn: keeps the rows of a project in place (the projects' own order is main's)
let activeTab = 'sessions';
let cachedPlans = [];
let visibleSessionCount = 10;
let sessionMaxAgeDays = 3;
const pendingSessions = new Map(); // sessionId → { session, projectPath, folder, launch }; launch: relaunch-options.js

// --- Multi-window state ---
// myWindowId is this renderer's BrowserWindow id. sessionOwners mirrors main's
// ownership map so the sidebar can show which sessions live in another window
// (and so a click there is understood as "bring it here", not "open a second
// view of it" — main enforces exclusivity either way).
let myWindowId = null;
let knownWindows = [];
const sessionOwners = new Map(); // sessionId → windowId | null
let ownersDrawTimer = null;

function ownerOf(sessionId) {
  const id = sessionOwners.get(sessionId);
  return id === undefined ? null : id;
}
function isOwnedElsewhere(sessionId) {
  const owner = ownerOf(sessionId);
  return owner != null && myWindowId != null && owner !== myWindowId;
}
window._isOwnedElsewhere = isOwnedElsewhere;
window._getMyWindowId = () => myWindowId;
window._getKnownWindows = () => knownWindows;

// Bridge functions for settings-panel.js
window._setVisibleSessionCount = (v) => { visibleSessionCount = v; };
window._setSessionMaxAge = (v) => { sessionMaxAgeDays = v; };
window._applyTerminalTheme = (themeName) => {
  currentThemeName = themeName;
  TERMINAL_THEME = getTerminalTheme();
  recolorTerminals(() => [...openSessions.values(), ...taskLogViews.values()], TERMINAL_THEME, openSessions.get(activeSessionId)); // look-change.js
};

/** Global settings at startup, and what any window has just saved. A damaged value is left out: this window keeps what it has. */
function useSettings(settings) {
  window.SidebarStrip?.use(settings);
  const { uiScale, visibleSessionCount: count, sessionMaxAgeDays: days, terminalTheme } = settings || {};
  if (count >= 1) visibleSessionCount = Number(count);
  if (days >= 1) sessionMaxAgeDays = Number(days);
  if (uiScale >= 0.5 && uiScale <= 3 && typeof window.api.setZoomFactor === 'function') window.api.setZoomFactor(Number(uiScale));
  if (Object.hasOwn(TERMINAL_THEMES, terminalTheme)) window._applyTerminalTheme(terminalTheme);
}
let searchMatchIds = null; // null = no search active; Set<string> = matched session IDs
let searchMatchProjectPaths = null; // Set<string> of project paths matched by name
let searchLimit = null; // how many of searchMatchIds the sidebar draws at once
let searchShown = null; // what the line under the box says about the sessions (searchStatusText), or null

// --- Activity tracking ---
//
// Activity is determined by two signals:
//   1. OSC 0 braille spinner (authoritative: Claude CLI sets title to spinner chars)
//   2. Noise-filtered terminal output (fallback: non-noise, non-TUI-repaint data)
//
// Both feed into setActivity(sessionId, active):
//   active=true  → cli-busy (spinner dot)
//   active=false → response-ready if not focused (terminal state until user clicks)
// OSC 0 idle signal is the authoritative source for marking sessions as idle.
//
const attentionSessions = new Set(); // sessions needing user action (OSC 9)
const responseReadySessions = new Set(); // Claude finished, user hasn't looked (terminal state)
const unreadByHand = new Set(); // the ones in it that the user marked: they stay when the session ends
const sessionBusyState = new Map(); // sessionId → boolean (currently active)
const finishedAway = new Set(); // on screen when it finished, but nobody was looking

/** Is this session's terminal to be seen in this window? activeSessionId stays
 *  set while Stats, a project page or another viewer covers it. */
function isTerminalShown(sessionId) {
  return sessionId === activeSessionId && isTerminalUncovered(sessionId);
}

/** The same for any session of this window: the grid shows several. */
function isTerminalUncovered(sessionId) {
  // The History panel and the process view lie over the whole window.
  if (typeof historyPanel !== 'undefined' && historyPanel) return false;
  if (typeof processView !== 'undefined' && processView) return false;
  const element = openSessions.get(sessionId)?.element;
  return !!element && element.getClientRects().length > 0;
}

function isUserLookingAt(sessionId) {
  // A window that is hidden can still say that it has the focus.
  return document.hasFocus() && !document.hidden && isTerminalShown(sessionId);
}

// The idle title that ends a turn also comes with a question, and the question
// itself about 6 s later. In the logs 127 of 145 came within 7 s, so "finished"
// is held back that long and dropped when it was not true.
const FINISHED_HOLD_MS = 7000;
// Its agents can go on after the turn. It has finished when they have: they are
// asked about when the time is over, and at each change after that.
const finishedAlerts = new Map(); // sessionId → { timer, aloud, waits }
const agentsGoOn = (sessionId) => stateForId(sessionId).agents > 0;

/** aloud: false when the voice reads the reply itself, and only the notification is wanted. */
function announceFinishedSoon(sessionId, aloud = true) {
  dropFinishedAlert(sessionId);
  const timer = setTimeout(() => {
    if (agentsGoOn(sessionId)) { finishedAlerts.get(sessionId).waits = true; return; }
    finishedAlerts.delete(sessionId);
    if (aloud && window.speech) window.speech.announceFinished(sessionId, speechNameFor(sessionId));
    window.sessionAlerts?.finished(sessionId);
  }, FINISHED_HOLD_MS);
  finishedAlerts.set(sessionId, { timer, aloud, waits: false });
}
window.api.onSessionSignals((sessionId) => {
  const held = finishedAlerts.get(sessionId);
  if (held?.waits && !agentsGoOn(sessionId)) announceFinishedSoon(sessionId, held.aloud);
});

/** Returns what was held back, if anything. */
function dropFinishedAlert(sessionId) {
  window.speech?.dropAlert?.(sessionId);
  const held = finishedAlerts.get(sessionId);
  clearTimeout(held?.timer);
  finishedAlerts.delete(sessionId);
  return held;
}

// --- When something last happened to a session ---
//
// The Projects tab sorts by this, not by `modified`: a working session
// rewrites its transcript constantly, so `modified` reshuffles the list several
// times a minute while nothing the user cares about has changed. Only a turn
// ENDING, an attention notification, or a session appearing is an event.
//
// Not persisted: every event coincides with a transcript write, so after a
// restart the transcript's own mtime says the same thing.
const sessionEventTimes = new Map(); // sessionId → ms since epoch

function bumpSessionEvent(sessionId) {
  if (!sessionId) return;
  sessionEventTimes.set(sessionId, Date.now());
  if (typeof refreshProjectViews === 'function') refreshProjectViews({ reason: 'sessions' });
}

/**
 * The time to sort a session by: the later of its last event and the
 * transcript's last message. While the CLI is busy the session keeps the time
 * it had when the turn began (pinned in setActivity), so a running session does
 * not climb the list on every write; the turn ending moves it.
 *
 * Read by projects-view.js (projectSortTime and every pane grouping), so it has
 * to tolerate a session object with no `modified` at all — a just-launched
 * pending row.
 */
function sessionEventTime(session) {
  if (!session) return 0;
  const id = session.sessionId;
  const known = sessionEventTimes.get(id) || 0;
  const t = new Date(session.modified).getTime();
  const modified = Number.isFinite(t) ? t : 0;
  if (known && sessionBusyState.get(id) === true) return known;
  return Math.max(known, modified);
}

function rekeySessionEventTime(oldId, newId) {
  if (oldId === newId || !sessionEventTimes.has(oldId)) return;
  sessionEventTimes.set(newId, sessionEventTimes.get(oldId));
  sessionEventTimes.delete(oldId);
}

// Central activity dispatcher
function setActivity(sessionId, active) {
  // response-ready normally stays latched until the user looks at the session.
  // A fresh busy signal is stronger evidence, though: the session is plainly
  // working again, so it must be able to go straight back to running.
  //
  // This mattered only once the OSC 0 spinner range was fixed (main.js). While
  // busy never fired, nothing could reach the latch; now that it does, without
  // this a session that finished a turn, latched response-ready, and then
  // started working again would sit showing "response ready" the whole time.
  if (active && responseReadySessions.has(sessionId)) {
    responseReadySessions.delete(sessionId);
    unreadByHand.delete(sessionId);
    const item = document.querySelector(`.session-item[data-session-id="${sessionId}"]`);
    if (item) item.classList.remove('response-ready');
  }

  // Working again: whatever it asked for has been answered.
  if (active) {
    clearAttention(sessionId);
    finishedAway.delete(sessionId);
    dropFinishedAlert(sessionId);
  }

  // A session that works can be marked too, by hand: its finish still counts.
  const wasActive = sessionBusyState.get(sessionId) || false;
  if (responseReadySessions.has(sessionId) && !wasActive) {
    return;
  }
  sessionBusyState.set(sessionId, active);

  // A turn is starting: pin the row where it is until the turn ends, so the
  // Projects tab does not reshuffle under the pointer on every transcript
  // write. sessionEventTime() reads this back while sessionBusyState is true.
  if (active && !wasActive) {
    const pinned = sessionMap.get(sessionId);
    if (pinned) sessionEventTimes.set(sessionId, sessionEventTime(pinned));
  }

  if (!wasActive && active) window.speech?.turnStarts?.(sessionId);

  // Idle → busy on the focused session: start the summarizer now so its ~4s
  // startup overlaps the work rather than delaying the spoken reply.
  if (!wasActive && active && sessionId === activeSessionId && window.speech) {
    window.speech.warmUp(sessionId);
  }

  if (wasActive && !active) {
    // A finished turn is the event the Projects tab sorts by.
    bumpSessionEvent(sessionId);
    // Activity ended → response-ready if user isn't looking at this session
    if (attentionSessions.has(sessionId)) {
      // Its question came just ahead of the idle title: blocked, not finished.
    } else {
      const looking = isUserLookingAt(sessionId);
      if (!looking) {
        // Coming back clears the mark of a finish, not one set by hand.
        if (sessionId === activeSessionId && !responseReadySessions.has(sessionId)) finishedAway.add(sessionId);
        responseReadySessions.add(sessionId);
        const item = document.querySelector(`.session-item[data-session-id="${sessionId}"]`);
        if (item) item.classList.add('response-ready');
      }
      // A session you are not looking at gets a short alert. The one on screen
      // gets the reply itself, read from the transcript, and the alert only when
      // you are away and replies are not read.
      const announce = () => announceFinishedSoon(sessionId);
      if (sessionId !== activeSessionId) announce();
      else if (!looking) announceFinishedSoon(sessionId, false);
      if (sessionId === activeSessionId && window.speech) window.speech.speakReply(sessionId, looking ? undefined : announce);
    }
  }

  const row = document.querySelector(`.session-item[data-session-id="${sessionId}"]`);
  if (row) row.classList.toggle('cli-busy', active);
  // The Projects tab rolls working / finished / needs-you up onto its rows.
  if (typeof updateProjectStatusDots === 'function') updateProjectStatusDots();
  if (typeof paintSessionRow === 'function') paintSessionRow(sessionId);
}

// The session is blocked on the user. The idle title that goes with a question has
// usually marked the row finished by now; it is not, so that mark goes.
function markAttention(sessionId) {
  attentionSessions.add(sessionId);
  responseReadySessions.delete(sessionId);
  unreadByHand.delete(sessionId);
  finishedAway.delete(sessionId);
  dropFinishedAlert(sessionId);
  const item = document.querySelector(`.session-item[data-session-id="${sessionId}"]`);
  if (item) {
    item.classList.remove('response-ready');
    item.classList.add('needs-attention');
  }
  if (typeof updateProjectStatusDots === 'function') updateProjectStatusDots();
  if (typeof paintSessionRow === 'function') paintSessionRow(sessionId);
}

function clearAttention(sessionId) {
  if (!attentionSessions.delete(sessionId)) return;
  window.speech?.dropAlert?.(sessionId);
  const item = document.querySelector(`.session-item[data-session-id="${sessionId}"]`);
  if (item) item.classList.remove('needs-attention');
  if (typeof updateProjectStatusDots === 'function') updateProjectStatusDots();
}

function clearUnread(sessionId) {
  responseReadySessions.delete(sessionId);
  const byHand = unreadByHand.delete(sessionId);
  finishedAway.delete(sessionId);
  dropFinishedAlert(sessionId);
  window.sessionAlerts?.seen(sessionId);
  const item = document.querySelector(`.session-item[data-session-id="${sessionId}"]`);
  if (item) {
    item.classList.remove('response-ready');
  }
  if (typeof updateProjectStatusDots === 'function') updateProjectStatusDots();
  if (typeof paintSessionRow === 'function') paintSessionRow(sessionId);
  // Its mark goes, and one that has ended goes below the fold.
  if (byHand && typeof refreshSidebar === 'function') refreshSidebar({ reason: 'sessions' });
}

// User-initiated: put a session back into the response-ready state, as if
// Claude had just finished a turn the user hasn't looked at yet. The mark is a
// reminder: a session that works stays marked as working, for main does not say
// it a second time.
function markUnread(sessionId) {
  if (responseReadySessions.has(sessionId)) return;
  responseReadySessions.add(sessionId);
  unreadByHand.add(sessionId);
  const item = document.querySelector(`.session-item[data-session-id="${sessionId}"]`);
  if (item) item.classList.add('response-ready');
  if (typeof updateProjectStatusDots === 'function') updateProjectStatusDots();
  if (typeof paintSessionRow === 'function') paintSessionRow(sessionId);
}

function clearNotifications(sessionId) {
  clearUnread(sessionId);
  clearAttention(sessionId);
}

/** Another window shows it now, and what happens to it is told only there. Not a finished turn. */
function forgetActivity(sessionId) {
  sessionBusyState.delete(sessionId);
  clearNotifications(sessionId);
  document.querySelector(`.session-item[data-session-id="${sessionId}"]`)?.classList.remove('cli-busy');
}
// Terminal themes, utils (cleanDisplayName, formatDate, escapeHtml)
// are defined in terminal-themes.js and utils.js (loaded before app.js).

// Terminal key bindings, write buffering, isAtBottom, safeFit, fitAndScroll → terminal-manager.js

// --- IPC listeners from main process ---

window.api.onHistoryBegins((sessionId, sizeKey) => {
  const entry = openSessions.get(sessionId);
  if (!entry) return;
  const { history } = entry;
  // Main sends all of the text once more: the session came, went on and came back at once, or its program went to this
  // conversation (/resume) while that was opened. Or it was started for the page before this one, and has printed meanwhile.
  if (!history || history.sizeKey !== undefined || entry.outputMark) { flushTerminalBuffer(sessionId); entry.terminal.write('\x1bc'); }
  if (history) history.sizeKey = sizeKey;
});

window.api.onHistorySent((sessionId, round) => {
  const entry = openSessions.get(sessionId);
  const { history } = entry || {};
  // One that was not opened for its history has it all the same, and main keeps it until it hears that.
  if (entry && !history && round) window.api.historyIn(sessionId, round);
  if (!history) return;
  history.sent = true;
  history.round = round;
  history.finish?.();
});

window.api.onTerminalData((sessionId, data, mark) => {
  const entry = openSessions.get(sessionId);
  if (entry) {
    if (mark) entry.outputMark = mark; // how far a snapshot reaches (session-snapshot.js)
    let buf = terminalWriteBuffers.get(sessionId);
    if (!buf) {
      buf = { chunks: [], size: 0, syncDepth: 0, syncCarry: '', rafId: 0, timerId: 0, hiddenTimerId: 0, hiddenDue: 0, asks: false };
      terminalWriteBuffers.set(sessionId, buf);
    }
    buf.chunks.push(data);
    buf.size += data.length;
    recordRaw(sessionId, data);
    noteOutputForCheck(sessionId);

    // Track sync start/end nesting — see applySyncMarkers in terminal-manager.js
    // for why this is not an `includes` check.
    noteQuestion(buf, data);
    applySyncMarkers(buf, data);

    if (buf.size >= maxPending(sessionId, buf)) {
      flushTerminalBuffer(sessionId);
    } else if (buf.syncDepth > 0) {
      // Inside a synchronized update — keep buffering.
      // Set a safety timeout so we never hold data forever.
      cancelScheduledFlush(buf);
      if (!buf.timerId) {
        buf.timerId = setTimeout(() => flushTerminalBuffer(sessionId), SYNC_BUFFER_TIMEOUT);
      }
    } else {
      // Not in a sync block (or sync just ended) — flush on next frame, or on
      // a timer when nobody sees this terminal.
      clearTimeout(buf.timerId);
      buf.timerId = 0;
      scheduleFlush(sessionId, buf);
    }
  }
});

// A session's id can change under us (fork, plan-accept). Several maps are
// keyed by it, and gridCards / terminalWriteBuffers were being missed — leaving
// an orphan card that showed "Stopped" with no Stop button and could not be
// destroyed, plus a write buffer whose queued flush wrote nowhere.
function rekeySessionMaps(oldId, newId) {
  if (oldId === newId) return;
  const card = gridCards.get(oldId);
  if (card) {
    card.dataset.sessionId = newId;
    gridCards.delete(oldId);
    gridCards.set(newId, card);
  }
  const buf = terminalWriteBuffers.get(oldId);
  if (buf) {
    terminalWriteBuffers.delete(oldId);
    terminalWriteBuffers.set(newId, buf);
    // Its scheduled flush looks for the old id.
    flushTerminalBuffer(newId);
  }
  try { window.TermDiag && window.TermDiag.rekeySession(oldId, newId); } catch {}
  if (window.speech) window.speech.rekey(oldId, newId);
  window.sessionAlerts?.rekey(oldId, newId);
  if (sessionOwners.has(oldId)) {
    sessionOwners.set(newId, sessionOwners.get(oldId));
    sessionOwners.delete(oldId);
  }
  for (const set of [attentionSessions, responseReadySessions, finishedAway, unreadByHand]) {
    if (set.has(oldId)) { set.delete(oldId); set.add(newId); }
  }
  const heldAlert = dropFinishedAlert(oldId);
  if (heldAlert) announceFinishedSoon(newId, heldAlert.aloud);
  if (sessionBusyState.has(oldId)) {
    sessionBusyState.set(newId, sessionBusyState.get(oldId));
    sessionBusyState.delete(oldId);
  }
  if (gridFocusedSessionId === oldId) gridFocusedSessionId = newId;
  if (typeof SessionRecent !== 'undefined') SessionRecent.rekey(oldId, newId);
  rekeySessionEventTime(oldId, newId);
  // The Projects tab remembers, per project, which session was last open.
  // The tree lists themselves need no fixing: dedupTree() makes them hold the
  // same session objects, whose .sessionId the caller has already rewritten.
  if (typeof rekeyProjectSessionState === 'function') rekeyProjectSessionState(oldId, newId);
  if (typeof viewHistory !== 'undefined') viewHistory.rekey(oldId, newId);
  if (typeof historyPanel !== 'undefined' && historyPanel) historyPanel.rekey(oldId, newId);
}

window.api.onSessionForked((oldId, newId, reason, info) => {
  const entry = openSessions.get(oldId);
  // One that is opening is not attached yet: main told this before it came to that, and answers for the old id.
  if (!entry || entry.opening || entry.adopting) return;
  let clearName = null;
  if (reason === 'clear') {
    try {
      if (typeof handoffContinueName === 'function') clearName = handoffContinueName(oldId);
    } catch {}
    if (typeof clearName !== 'string' || !clearName.trim()) clearName = null;
  }

  // /resume in the terminal: another conversation, with a row, a name and files of its own.
  // The one that was left keeps its row as it is.
  const isOther = reason === 'resume';
  if (isOther) {
    if (openSessions.has(newId)) releaseSessionView(newId); // a start of it that failed: main runs no terminal for it
    entry.session = sessionMap.get(newId) || { sessionId: newId, projectPath: entry.session.projectPath, name: null };
  } else {
    entry.session.sessionId = newId;
    entry.session.pulls = entry.session.forkedFrom = null; // the new transcript names its own
  }
  if (activeSessionId === oldId) setActiveSession(newId);

  openSessions.delete(oldId);
  openSessions.set(newId, entry);
  rekeySessionMaps(oldId, newId);

  // Re-key file panel state for the new session ID
  if (isOther) {
    if (typeof setSessionMcpActive === 'function') setSessionMcpActive(newId, !!filePanelState.get(oldId)?.mcpActive, oldId);
  } else if (typeof rekeyFilePanelState === 'function') rekeyFilePanelState(oldId, newId);

  // Re-key pending session to newId so sidebar item persists until DB has real data
  const pendingEntry = pendingSessions.get(oldId);
  pendingSessions.delete(oldId);
  if (pendingEntry && !isOther) {
    pendingEntry.sessionId = newId;
    pendingSessions.set(newId, pendingEntry);
  }
  if (!isOther) sessionMap.delete(oldId);
  sessionMap.set(newId, entry.session);

  // The header shows the active session's id.
  if (activeSessionId === newId) terminalHeaderId.textContent = newId;

  // What follows a re-key lives in three places, on purpose.
  //   main (session-transitions.js rekey): everything that is a database row or
  //     a main-process map: the owner, the pin, the project filing, plan links,
  //     the schedule.
  //   here: this window's own maps (above) and the name, because the list of
  //     names Continue has given is in the window's storage (continue-name.js).
  //   ctx-handoff.js (its own listener, which runs before this one): the handoff
  //     entry.
  // The name. A fork or a plan-accept is the same conversation under a new id:
  // its saved name goes along unchanged, and stays "ours" if Continue gave it.
  // A /clear starts a new conversation in the same terminal: it gets the name
  // Continue would give (handoffContinueName: the title the session was showing
  // and the next number), asked above under the OLD id, before anything moved.
  // The cleared conversation keeps its name. A /resume goes to a conversation
  // that has its own. Main has to know the name before
  // the reload below, or the row comes back unnamed. Nothing here may stop the
  // re-key. The header title is not written here: syncTerminalHeaderName, at
  // the end of loadProjects, is its only writer.
  if (reason === 'clear') entry.session.name = clearName;
  const carriedName = isOther ? null : entry.session.name;
  if (typeof carriedName === 'string' && carriedName.trim()) {
    const notSaved = (err) => console.warn('[fork] the session name was not carried to the new id', err);
    try { Promise.resolve(window.api.renameSession(newId, carriedName)).catch(notSaved); } catch (err) { notSaved(err); }
    try {
      const names = typeof handoffNameStore === 'function' ? handoffNameStore() : null;
      if (reason === 'clear') {
        if (names) names.remember(newId, carriedName);
      } else {
        if (names && names.isOurs(oldId, carriedName)) names.remember(newId, carriedName);
      }
    } catch {}
  }

  loadProjects().then(() => {
    if (activeSessionId !== newId) return;
    const item = document.querySelector(`[data-session-id="${newId}"]`);
    if (item) {
      document.querySelectorAll('.session-item.active').forEach(el => el.classList.remove('active'));
      item.classList.add('active');
    }
  });
  pollActiveSessions();
});

window.api.onProcessExited((sessionId, exitCode, signal, userStopped, startError, endReason) => {
  const entry = openSessions.get(sessionId);
  const session = sessionMap.get(sessionId);
  // Main answers before what it started or attached to can end. So this is the end of the one before, and its place is taken.
  // Main is not told that it was heard: when nothing comes to run in that place, tellUnheard() has it.
  if (entry?.opening) {
    entry.missedEnd = true;
    if (entry.outputMark) { // started for the page before this one, it has printed into this terminal
      flushTerminalBuffer(sessionId);
      entry.terminal.write('\x1bc');
      entry.outputMark = 0;
    }
    pollActiveSessions();
    return;
  }
  if (entry) {
    entry.closed = true;
    if (!entry.adopting) window.api.endHeard?.(sessionId); // else adoptSession shows it
  } else if (ownerOf(sessionId) === myWindowId && myWindowId !== null) tellUnheard(sessionId, 'opening'); // it was to come here (showOwnSession)

  if (entry && startError) {
    sessionNotStarted(entry, startError);
    if (gridViewActive) updateGridCount();
    if (typeof updateProjectStatusDots === 'function') updateProjectStatusDots();
    pollActiveSessions();
    return;
  }

  const intentional = wasIntentionalExit({ exitCode, signal, userStopped });

  // A Claude session that died stays mounted behind an exit banner so the user
  // can read the error it printed (claude / devbox / shell stderr) — without
  // this, a fast-failing pre-launch command tears the terminal down before the
  // error is readable. Cleanup is deferred to openSession, which destroys the
  // closed entry when the user re-clicks the session. The sidebar row stays
  // put too, so there's somewhere to relaunch from.
  // A plain terminal does so only when something of Switchboard's took it down.
  // So does the terminal of a cloud session, whatever its end: it says why it could not attach, or where the new session is.
  if (((session?.type !== 'terminal' || endReason) && !intentional) || (session?.cloud && entry && !userStopped)) {
    if (entry) {
      try {
        // The last output waits for the next frame, and what the banner is there
        // to keep readable is in it: it goes first.
        flushTerminalBuffer(sessionId);
        const reason = signal ? `signal ${signal}` : `code ${exitCode}`;
        // First the mouse, which a program that dies does not give back: without it
        // the error it left can't be selected. Also in ADOPT_EXIT_BANNER below.
        entry.exitBanner = `\x1b[?9l\x1b[?1000l\x1b[?1002l\x1b[?1003l\r\n\x1b[33m── ${session?.cloud ? 'this terminal has ended' : 'session exited'} (${reason}) ──\x1b[0m\r\n`;
        // What a shell answers when there is no such program, and what an old claude says, are in exit-advice.js.
        if (!session?.cloud && exitCode !== 127) entry.exitBanner += '\x1b[33mClick it in the list to start it again and go on.\x1b[0m\r\n';
        if (endReason) entry.exitBanner += `\x1b[33m${endReason}\x1b[0m\r\n`;
        entry.terminal.write(entry.exitBanner);
        window.ExitAdvice.follow(entry, { exitCode, cloud: !!session?.cloud });
      } catch {}
    }
    // A pending session that died never wrote a .jsonl, so loadProjects keeps
    // re-injecting it. Mark it dead so it stops sorting as a running session.
    const pending = pendingSessions.get(sessionId);
    if (pending) pending.exited = true;
    if (gridViewActive) updateGridCount();
    if (typeof updateProjectStatusDots === 'function') updateProjectStatusDots();
    pollActiveSessions();
    return;
  }

  // Everything else — plain terminals (always ephemeral) and Claude sessions
  // the user ended themselves — goes away.
  if (entry) destroySession(sessionId);
  const stoppedHere = typeof SessionRecent !== 'undefined' && SessionRecent.wasLeft(sessionId);
  if (gridViewActive) {
    updateGridCount();
  } else if (activeSessionId === sessionId) {
    setActiveSession(null);
    terminalHeader.style.display = 'none';
    placeholder.style.display = '';
    if (stoppedHere) SessionRecent.fill(sessionId);
  }

  // Drop the sidebar row for sessions with nothing to reopen: plain terminals,
  // and Claude sessions still pending (no .jsonl was ever written). A session
  // that produced real data keeps its row and reloads from the DB.
  if (session?.type === 'terminal' || pendingSessions.has(sessionId)) {
    pendingSessions.delete(sessionId);
    for (const projList of [cachedProjects, cachedAllProjects]) {
      for (const proj of projList) {
        proj.sessions = proj.sessions.filter(s => s.sessionId !== sessionId);
      }
    }
    // The project tree holds the same rows; dropping it from one cache and not
    // the other leaves a ghost in the project pane that nothing can clear.
    if (typeof removeSessionFromTrees === 'function') removeSessionFromTrees(sessionId);
    sessionMap.delete(sessionId);
    sessionEventTimes.delete(sessionId);
    if (typeof forgetProjectSessionState === 'function') forgetProjectSessionState(sessionId);
    refreshSidebar();
    // The pending marker can outlive the .jsonl by a beat (reconciliation only
    // runs in loadProjects), so re-sync: a session that did write real data
    // gets its row back from the DB rather than vanishing until the next watch.
    if (session?.type !== 'terminal') loadProjects();
  }

  pollActiveSessions();
});

// ── Session tear-off (see session-drag.js for the gesture) ──────────────

/** The banner an adopt shows when the session it was carrying is already gone. */
const ADOPT_EXIT_BANNER = '\x1b[?9l\x1b[?1000l\x1b[?1002l\x1b[?1003l\r\n\x1b[33m── the session ended while it moved ──\x1b[0m\r\n';

/**
 * Mount a session that died while it was being dragged between windows.
 *
 * The move is already irreversible by the time we learn this: the source
 * window has been told to release, so its terminal is gone, and main has given
 * out the only copy of the scrollback, `history`, in its answer. So
 * this paints that history into a fresh, closed terminal rather than throwing
 * it away - the user dragged a session and must land on its output, not on an
 * empty window. Nothing here attaches: there is no PTY left to attach to, and
 * asking for one would spawn a replacement.
 */
function showAdoptedCorpse(sessionId, { history, rows = null, projectPath, isPlainTerminal, size = null, banner = ADOPT_EXIT_BANNER }) {
  let session = sessionMap.get(sessionId);
  if (!session) {
    session = {
      sessionId,
      projectPath: projectPath || '',
      // Carried through the move, captured while the session was alive
      // (session-handover.js). Without it a dead plain terminal
      // is indistinguishable from a dead Claude session, and clicking the
      // corpse would try to `claude --resume` a bare shell.
      type: isPlainTerminal ? 'terminal' : undefined,
      modified: new Date().toISOString(),
      summary: '',
    };
    sessionMap.set(sessionId, session);
  }
  if (openSessions.has(sessionId)) releaseSessionView(sessionId);
  const entry = createTerminalEntry(session);
  showSession(sessionId);
  fitForHistory(entry, size);
  try {
    if (rows) takeRowsIn(entry, rows);
    if (history) entry.terminal.write(history);
    entry.terminal.write(banner);
  } catch (e) {
    console.warn('[tearoff] corpse replay failed', e);
  }
  entry.closed = true;
  sessionOwners.delete(sessionId);
  loadProjects();
  // Without this the row keeps rendering as running — and keeps offering a
  // drag handle — until the next idle poll, up to 30s away.
  pollActiveSessions();
}

// This window is taking over a session. The PTY never moved — only the view. A
// live xterm cannot cross BrowserWindows, so we build a fresh one and open the
// session. Main then sends the text of the terminal it was moved from, all the
// session printed since, and the live output (session-handover.js).
async function adoptSession({ sessionId, projectPath, isPlainTerminal }, depth = 0) {
  // A marker for the focus watch (focus-watch.js), once per adopt, not per retry.
  if (!depth) { try { window.TermDiag && window.TermDiag.focusMark('adopt'); } catch {} }
  try {
    // The session may not be in this window's sidebar at all, so resolve its
    // metadata from main rather than from the local sessionMap.
    let session = sessionMap.get(sessionId);
    if (!session) {
      // Null means main has already forgotten it — it exited during the move.
      // Opening it below gets that answer, with the history.
      const meta = await window.api.getSessionMeta(sessionId);
      // main answers with the id the session lives under NOW. A fork or
      // plan-accept landing mid-move re-keys it, and everything after this
      // point — the terminal entry, the attach, the ownership — has to use
      // the new id or it binds to a key nothing else uses.
      if (meta && meta.rekeyedFrom) sessionId = meta.sessionId;
      const listed = sessionMap.get(sessionId); // the lists can have come meanwhile
      session = listed || {
        sessionId,
        projectPath: (meta && meta.projectPath) || projectPath || '',
        type: (meta ? meta.isPlainTerminal : isPlainTerminal) ? 'terminal' : undefined,
        modified: new Date().toISOString(),
        summary: '',
      };
      sessionMap.set(sessionId, session);
      // Without a transcript yet, only the window it comes from has a row for
      // it (as in openRestoredSession). loadProjects drops this one when there is one.
      if (!listed && meta && !meta.exited && session.type !== 'terminal') {
        session.summary = 'New session';
        pendingSessions.set(sessionId, { session, projectPath: session.projectPath, folder: encodeProjectPath(session.projectPath) });
      }
    }

    // A window that has just reloaded can be opening this one already, as its
    // active session. Opened a second time, its output would come twice.
    const here = openSessions.get(sessionId);
    if (here && !here.closed && !depth) {
      showSession(sessionId);
      fitForHistory(here);
      return;
    }
    if (here) releaseSessionView(sessionId);

    // Shown and fitted first: the history must not arrive in a terminal of 80 columns.
    const entry = createTerminalEntry(session);
    entry.history = {}; // so main hears of that size once the history is in
    const { cols, rows } = entry.terminal;
    showSession(sessionId);
    fitForHistory(entry);

    // adopt:true: attach to what is running. For a session that has ended
    // main answers `exited` and never starts a new process.
    let result = null;
    entry.adopting = true;
    try {
      result = await window.api.openTerminal(sessionId, session.projectPath, false, { adopt: true });
    } finally {
      entry.adopting = false;
      if (!result?.ok) entry.history = null;
    }
    // Clicked here meanwhile, after its end had taken this terminal away: that one stays, and has an answer of its own.
    const other = openSessions.get(sessionId);
    if (other && other !== entry) {
      if (other.opening) other.missedEnd = true;
      return;
    }
    if (!result || !result.ok) {
      // Alive, but re-keyed between our liveness check and this call (a fork
      // or plan-accept landed in the gap). Adopt the id it actually lives
      // under now instead of declaring a running session dead. Depth-capped
      // because this recurses, and a re-key chain should never be long.
      if (result && result.rekeyedTo && result.rekeyedTo !== sessionId && depth < 3) {
        releaseSessionView(sessionId);
        pendingSessions.delete(sessionId); // nothing runs under that id any more
        await adoptSession({ sessionId: result.rekeyedTo, projectPath, isPlainTerminal }, depth + 1);
        return;
      }

      // It has gone on to another window already, which shows it. When it ended there main has no text of it for this one.
      if (result?.openElsewhere || (result?.exited && result.wentOn)) {
        pendingSessions.delete(sessionId);
        dropUnopened(sessionId);
        return;
      }

      // It ended during the move. The 'process-exited' broadcast for that same
      // death can have been handled here already: destroySession has then taken
      // the entry away, or the entry has a banner with the exit code. Either
      // way the history goes into a new one, with that banner behind it.
      if (result && result.exited) {
        const pending = pendingSessions.get(sessionId);
        if (pending) pending.exited = true; // its row must not go on saying that it runs
        showAdoptedCorpse(sessionId, {
          history: result.history,
          rows: result.rows,
          projectPath: session.projectPath,
          isPlainTerminal: isPlainTerminal || session.type === 'terminal',
          banner: entry.exitBanner,
        });
        window.api.endHeard(sessionId);
        return;
      }
      try { entry.terminal.write(`\r\nThis session could not be shown here: ${result && result.error}. Click it in the list to try again.\r\n`); } catch {}
      // Do NOT mark the entry closed when the session is alive and we simply
      // ran out of retries: `closed` is what makes a later click take the
      // destroy-then-reopen path, which for an id main no longer holds is a
      // spawn — the very thing this whole change exists to prevent. Only a
      // session we actually believe is dead gets closed.
      const stillLive = !!(result && result.rekeyedTo);
      if (!stillLive) entry.closed = true;
      loadProjects();
      return;
    }
    if (typeof setSessionMcpActive === 'function') setSessionMcpActive(sessionId, !!result.mcpActive);

    sessionOwners.set(sessionId, myWindowId);
    window.UnsentText?.seen(); // the mark of a text at its prompt came along (unsent-text.js)
    // Main asks a Claude session to redraw at the first size after it was
    // opened, and xterm does not report the same size again. A plain terminal
    // is told only when the fit changed nothing, so that nobody was told.
    const { terminal } = entry;
    endHistory(entry, () => {
      if (session.type !== 'terminal' || (terminal.cols === cols && terminal.rows === rows)) {
        window.api.resizeTerminal(entry.session.sessionId, terminal.cols, terminal.rows);
      }
    });
    // The session is probably not in this window's sidebar yet.
    loadProjects();
    pollActiveSessions();
  } catch (e) {
    console.error('[tearoff] adopt failed', e);
    globalThis.sayFailure?.('A session came to this window, but cannot be shown', e, 'It may still run. Click it in the list to open it.');
  }
}
window.api.onAdoptSession(adoptSession);

// Another window has taken this session. Drop our view WITHOUT close-terminal —
// the new owner is already attached, and detaching would pull it out from under
// them.
// One that is opening was clicked here again since: as with an end, main told this before it came to that, and answers it next.
window.api.onReleaseSession((sessionId) => {
  forgetActivity(sessionId); // also one this window has not opened again after a reload
  if (!openSessions.has(sessionId) || openSessions.get(sessionId).opening) return;
  try { window.TermDiag && window.TermDiag.focusMark('release'); } catch {}
  const wasActive = activeSessionId === sessionId;
  // Its open diff goes along (mcp-bridge.js setMcpWindow). Closed here without an answer.
  if (typeof closeAllDiffs === 'function') closeAllDiffs(sessionId);
  releaseSessionView(sessionId);
  sessionOwners.delete(sessionId);
  if (wasActive) {
    setActiveSession(null);
    if (!gridViewActive) {
      terminalHeader.style.display = 'none';
      placeholder.style.display = '';
      if (typeof SessionRecent !== 'undefined') SessionRecent.fill(sessionId);
    }
  }
  refreshSidebar();
  updateRunningIndicators();
});

window.api.onSessionOwnerChanged(({ sessionId, windowId }) => {
  const wasElsewhere = isOwnedElsewhere(sessionId);
  if (windowId == null) {
    sessionOwners.delete(sessionId);
    listReleasedSession(sessionId);
  } else sessionOwners.set(sessionId, windowId);
  if (windowId !== null && windowId === myWindowId && isNotShown(sessionId)) setTimeout(showOwnSession, OWN_SESSION_MS, sessionId);
  // Opened there, so read and answered there: nothing would take the marks away here.
  if (isOwnedElsewhere(sessionId)) clearNotifications(sessionId);
  // The row's "open in another window" mark. A window that closes changes many at once.
  if (isOwnedElsewhere(sessionId) !== wasElsewhere) {
    clearTimeout(ownersDrawTimer);
    ownersDrawTimer = setTimeout(() => { if (projectsLoadedOnce) refreshSidebar({ reason: 'sessions' }); }, 50);
  }
  updateRunningIndicators();
  checkSessionsSoon();
  sessionRestore.check();
});

const OWN_SESSION_MS = 1000;
/** There is no terminal of it here, or only the one that has ended before. One that failed to open says so itself. */
function isNotShown(sessionId) {
  const entry = openSessions.get(sessionId);
  return !entry || (entry.closed && !entry.openFailure && !entry.adopting);
}
/**
 * Main has a session down for this window, and it has no terminal here: the page was loaded again while main
 * started it, or it got its new id then. Every other window says that it is open here. Nothing changes on the screen.
 */
async function showOwnSession(sessionId) {
  const isMissing = () => ownerOf(sessionId) === myWindowId && isNotShown(sessionId);
  if (!isMissing()) return;
  const meta = await window.api.getSessionMeta(sessionId).catch(() => null);
  if (!meta || meta.exited || meta.sessionId !== sessionId || meta.ownerWindowId !== myWindowId || !isMissing()) return;
  openRestoredSession({ sessionId, projectPath: meta.projectPath, type: meta.isPlainTerminal ? 'terminal' : undefined, running: true })
    .catch((err) => { console.warn('[windows] a session of this window is not shown', err); return tellUnheard(sessionId, 'opening'); });
}

window.api.onWindowsChanged((windows) => {
  knownWindows = Array.isArray(windows) ? windows : [];
  window.ListViews?.windowsChanged(knownWindows);
  sessionRestore.check();
});

// Highlight this window as a drop target while a session is dragged over it.
window.api.onSessionDragHover(({ hoverWindowId, sourceWindowId, mode }) => {
  const isTarget = hoverWindowId != null && hoverWindowId === myWindowId && myWindowId !== sourceWindowId;
  document.body.classList.toggle('session-drop-target', !!isTarget);
  if (mode === 'none' || hoverWindowId == null) {
    // Nothing to show here.
  }
});

// --- Speech: naming and the status-bar toggle ---

// What a session is called out loud. The sidebar title identifies a session best
// ("Review Pass"), the slug identifies its project ("pr-review"); prefer the
// title and fall back to the slug. Capped because a session that was never
// renamed is titled with its whole first prompt, and reading that aloud is not
// an announcement.
const SPOKEN_NAME_MAX = 48;
/** The whole name, or ''. */
function sessionNameOf(sessionId) {
  const session = sessionMap.get(sessionId);
  return String((session && (cleanDisplayName(SessionChains.titleOf(session)) || session.slug)) || '').trim();
}
function speechNameFor(sessionId) {
  const name = sessionNameOf(sessionId);
  if (!name) return 'a session';
  if (name.length <= SPOKEN_NAME_MAX) return name;
  const cut = name.slice(0, SPOKEN_NAME_MAX);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > 16 ? cut.slice(0, lastSpace) : cut).trim();
}

const speechEl = document.getElementById('status-bar-speech');

let speechBtn = null; // one for good: a new one at every click would not have the keyboard

function renderSpeechControl() {
  if (!speechEl) return;
  const available = !!(window.tts && window.tts.isAvailable());
  const on = available && window.speech && window.speech.isEnabled();

  const trouble = on && window.speech.trouble?.();

  const btn = speechBtn || document.createElement('button');
  btn.className = 'stop-btn' + (trouble ? ' speech-fails' : on ? ' speech-on' : '');
  btn.setAttribute('aria-pressed', String(!!on));
  // Off it is in the View menu. The one that was just pressed keeps the keyboard until that goes on.
  btn.hidden = !on && document.activeElement !== btn;
  btn.textContent = trouble ? 'Voice fails' : on ? 'Voice on' : 'Voice off';
  btn.title = available
    ? (on ? 'Replies and alerts are read aloud, as chosen in Settings. Click to silence.'
          : 'Click to have replies and alerts read aloud, as chosen in Settings.')
    : 'No voice was found on this computer';
  if (trouble) btn.title = `The last text could not be spoken (${trouble}). Check the sound output and the voices of the system. Click to silence.`;
  btn.disabled = !available;
  if (speechBtn) return;
  speechBtn = btn;
  btn.addEventListener('click', switchVoice);
  btn.addEventListener('blur', () => setTimeout(renderSpeechControl));
  speechEl.replaceChildren(btn);
}

function switchVoice() {
  if (!window.speech) return;
  window.speech.setEnabled(!window.speech.isEnabled());
  speechChanged('voice');
}

/** The voice was switched here or in another window, or fails; or another window muted a session. */
function speechChanged(what) {
  if (what === 'mutes') { refreshSidebar({ reason: 'sessions' }); return; } // the button in its row
  // Switched on in the middle of a turn: its reply is read as well.
  for (const [id, busy] of sessionBusyState) if (busy) window.speech.noteTurn(id);
  renderSpeechControl();
}

// Voices arrive about a second after load and the button's enabled state depends
// on them, so render once now and again once the list settles.
if (window.tts) {
  renderSpeechControl();
  if (window.speech) window.speech.onChanged(speechChanged);
  window.tts.loadVoices().then(renderSpeechControl).catch(() => {});
}

// --- Terminal notifications (iTerm2 OSC 9 — "needs attention") ---
// What a message means is decided once, in main, by harnesses/claude.js
// classifyNotification; `notice` is its answer.
window.api.onTerminalNotification((sessionId, message, notice) => {
  if (notice?.kind === 'attention') {
    // The session on screen is marked too, unless the user is looking at it.
    if (!isUserLookingAt(sessionId)) {
      markAttention(sessionId);
      // The CLI asking for something is an event: it should move the session up
      // the Projects tab even mid-turn, which is the one case sessionEventTime's
      // busy pin must not suppress.
      bumpSessionEvent(sessionId);
      // Its own reply says it better than an alert.
      const byVoice = !!window.speech && (window.speech.isReadingReply(sessionId)
        || window.speech.announceAttention(sessionId, speechNameFor(sessionId), notice.text));
      window.sessionAlerts?.question(sessionId, notice.text, { byVoice });
    }
  } else if (notice?.kind === 'idle') {
    // The delayed reminder of a finished turn. Normally the idle title has ended
    // the turn a minute earlier and this changes nothing.
    setActivity(sessionId, false);
  }

  // Show in header if active
  if (sessionId === activeSessionId && terminalHeaderPtyTitle) {
    terminalHeaderPtyTitle.textContent = message;
    terminalHeaderPtyTitle.style.display = '';
  }
});

// The user has the session on screen in front of him now. That it still waits for
// an answer is the pill's to say (needsYou, session-signals.js). A row marked
// unread by hand keeps that mark.
function sessionOnScreenSeen() {
  if (!activeSessionId || !isTerminalShown(activeSessionId)) return;
  clearAttention(activeSessionId);
  window.sessionAlerts?.seen(activeSessionId);
  if (finishedAway.has(activeSessionId)) clearUnread(activeSessionId);
}
window.addEventListener('focus', sessionOnScreenSeen);
// The terminal area comes back from behind another view.
new ResizeObserver(() => { if (document.hasFocus()) sessionOnScreenSeen(); }).observe(terminalArea);
// Hidden with the focus, and back with it: no 'focus' comes then.
document.addEventListener('visibilitychange', () => { if (!document.hidden && document.hasFocus()) sessionOnScreenSeen(); });

// --- CLI busy state (OSC 0 title spinner detection) ---
window.api.onCliBusyState((sessionId, busy) => {
  setActivity(sessionId, busy);
});

// --- Single entry point for all sidebar renders ---
// resort=true: re-sort the rows of each project by priority+time (use for user-initiated actions)
// resort=false (default): preserve existing DOM order, new items go to top
//
// `reason` is passed straight through to the Projects tab. 'sessions' means
// only the session list moved, so the project page patches itself in place
// instead of rebuilding — a rebuild several times a minute would throw away
// the Plan tab's expansion state, an open Add-todo field and any inline edit.
function refreshSidebar({ resort = false, reason = 'project' } = {}) {
  // When searching, always use all projects (search ignores archive filter)
  let projects = (searchMatchIds !== null)
    ? cachedAllProjects
    : (showArchived ? cachedAllProjects : cachedProjects);

  // One row for work that went on in a new session. What is found in an earlier part is found in that row.
  const folded = SessionChains.fold(projects, cachedAllProjects, searchMatchIds);
  projects = folded.projects;
  const all = projects;    // what a search leaves out too: the active ones stay on top

  if (searchMatchIds === null) window.SearchOrder?.set(null);
  else {
    // A filter button narrows the list further on, so it must get every hit.
    window.SearchOrder?.set([...searchMatchIds], folded.rowOf);
    const { ids, shown } = pickSearchHits(projects, folded.hits, { limit: sidebarFiltered() ? Infinity : searchLimit });
    if (searchShown) Object.assign(searchShown, { shown, found: folded.hits.size });
    projects = projects.map(p => {
      const hasMatchingSessions = p.sessions.some(s => ids.has(s.sessionId));
      const projectMatched = searchMatchProjectPaths && searchMatchProjectPaths.has(p.projectPath);
      if (!hasMatchingSessions && !projectMatched) return null;
      return {
        ...p,
        sessions: hasMatchingSessions ? p.sessions.filter(s => ids.has(s.sessionId)) : [],
        _projectMatchedOnly: projectMatched && !hasMatchingSessions,
      };
    }).filter(Boolean);
  }

  renderProjects(projects, resort, all);
  if (typeof nameGridCards === 'function') nameGridCards(); // a row can be called something else now
  showSessionsFound(); // a filter button draws the list again and changes what the line has to say
  if (typeof refreshProjectViews === 'function') refreshProjectViews({ reason });
  window.FolderPage?.refresh();
  window.ProjectsOverview?.refresh();
}

// --- The filters this window had before a reload (list-place.js) ---
if (typeof ListPlace !== 'undefined') {
  ({ showStarredOnly = false, showRunningOnly = false, showTodayOnly = false, showScheduledOnly = false, showArchived = false } = ListPlace.filters());
}

// --- Runs of claude -p are listed only on request (View menu) ---
const scriptedRuns = createScriptedRuns({
  isOpen: (id) => openSessions.has(id) || activePtyIds.has(id) || pendingSessions.has(id) || id === activeSessionId,
  reload: () => loadProjects({ resort: true }),
  onChange: () => window.ViewMenu?.paint(),
});
window.ViewMenu?.paint();

// --- Global settings gear button ---
globalSettingsBtn.innerHTML = ICONS.gear(18);
globalSettingsBtn.addEventListener('click', (e) => { if (e.detail < 2) SettingsFind.press(); }); // not for the second click of a double click: that would close them

// --- Search (debounced, per-tab FTS) ---
let searchDebounceTimer = null;
let searchVersion = 0;   // an answer that comes after the box changed, or was left, is dropped
let searchReading = false; // not every conversation was read yet when the last answer came
const searchClear = document.getElementById('search-clear');
const searchTitlesToggle = document.getElementById('search-titles-toggle');
const searchStatus = document.getElementById('search-status');
let searchTitlesOnly = false;

// Load persisted preference
(async () => {
  const saved = await window.api.getSetting('searchTitlesOnly');
  if (saved) {
    searchTitlesOnly = true;
    searchTitlesToggle.classList.add('active');
    searchTitlesToggle.ariaPressed = 'true';
  }
})();

searchTitlesToggle.addEventListener('click', async () => {
  searchTitlesOnly = !searchTitlesOnly;
  searchTitlesToggle.classList.toggle('active', searchTitlesOnly);
  searchTitlesToggle.ariaPressed = String(searchTitlesOnly);
  await window.api.setSetting('searchTitlesOnly', searchTitlesOnly);
  if (searchInput.value.trim()) runSearch();
});

/** isInList: it can be read in the list, so here it is only for those who hear it. */
function showSearchStatus(text, { isInList = false } = {}) {
  searchStatus.textContent = text;
  searchStatus.hidden = !text;
  searchStatus.classList.toggle('in-list', isInList);
}

function sidebarFiltered() {
  return showStarredOnly || showRunningOnly || showTodayOnly || showScheduledOnly;
}

let filterLine = ''; // what the line says because the filter buttons left nothing

/** The line for a search over sessions, after every draw of the list. */
function showSessionsFound() {
  if (searchShown) {
    const text = searchStatusText({ ...searchShown, filtered: sidebarFiltered() });
    showSearchStatus(text, { isInList: window.ActiveTop?.sayFound(text) });
    return;
  }
  window.ActiveTop?.sayFound('');
  // The filter buttons can leave nothing. Only its own line is taken away again, not that a search failed.
  if (searchStatus.textContent !== filterLine) return;
  const empty = activeTab === 'sessions' && sidebarFiltered() && !sidebarContent.querySelector('.session-item:not(.rowless), #older-fold');
  filterLine = empty ? emptyFilterText({ pinned: showStarredOnly, running: showRunningOnly, today: showTodayOnly, scheduled: showScheduledOnly }) : '';
  showSearchStatus(filterLine);
}

/** The answer of a search that is on its way is not wanted any more. */
function leaveSearch() {
  searchVersion++;
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = null;
  window.api.leaveSearch();
}

/** Empties the box. Nothing is filtered then, and an answer on its way filters nothing either. */
function forgetSearch() {
  leaveSearch();
  filterLine = '';
  searchInput.value = '';
  searchBar.classList.remove('has-query');
  searchMatchIds = searchMatchProjectPaths = searchLimit = searchShown = null;
  searchReading = false;
  setSearchPassages();
  showSearchStatus('');
  hideSearchAlso();
}

function clearSearch() {
  forgetSearch();
  // Both tabs are driven by searchMatchIds: the Sessions tab filters its
  // folder groups, the Projects tab its project rows (renderProjectList).
  if (activeTab === 'sessions' || activeTab === 'projects') {
    refreshSidebar({ resort: true });
    // The place is that of the Sessions list: it waits while the box of the other tab is emptied.
    if (activeTab === 'sessions' && typeof ListPlace !== 'undefined') ListPlace.searchEnded();
  } else if (activeTab === 'memory') renderMemories();
  else if (activeTab === 'changes') window.ChangesPage.draw();
}

searchClear.addEventListener('click', () => {
  clearSearch();
  searchInput.focus();
});

/** Gives the keyboard from the box to the session on screen. It stays when none is to be seen. */
function leaveSearchBox() {
  const entry = activeSessionId && isTerminalShown(activeSessionId) ? openSessions.get(activeSessionId) : null;
  if (!entry) return;
  ignoreHeldKey();
  focusSessionView(entry);
}

// Escape takes the search back. In the empty box it gives the keyboard to the session on screen.
searchInput.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.isComposing) return;
  e.preventDefault();
  if (searchInput.value) { clearSearch(); return; }
  if (activeTab === 'sessions' && window.SearchIn?.clear()) return;
  leaveSearchBox();
});

searchInput.addEventListener('input', () => {
  // Toggle clear button visibility
  searchBar.classList.toggle('has-query', searchInput.value.length > 0);
  leaveSearch();
  // Long enough that quick typing asks once. An answer that the next key overtakes is not drawn.
  searchDebounceTimer = setTimeout(runSearch, 100);
});

const SEARCH_SESSIONS = 'Search sessions and notes…';
searchInput.placeholder = SEARCH_SESSIONS;
const SEARCH_TYPES = { sessions: 'session', projects: 'session', memory: 'notes' };

async function runSearch() {
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = null;
  const tab = activeTab;
  if (tab === 'changes') { window.ChangesPage.draw(); return; } // it has all of them here
  const type = SEARCH_TYPES[tab];
  const query = searchInput.value.trim();
  if (!type) return;
  if (!query) { clearSearch(); return; }

  const mine = ++searchVersion;
  const slow = setTimeout(() => { if (mine === searchVersion) showSearchStatus('Searching\u2026'); }, 400);
  let answer;
  try {
    // A limit of the box (search-in.js) is one of sessions: no notes beside them then.
    const only = window.SearchIn?.sessionIds();
    // The notes draw their own list (plans-memory-view.js).
    const asked = tab === 'memory' ? searchMemories(query, searchTitlesOnly, () => mine === searchVersion) : window.api.search(type, query, searchTitlesOnly, only);
    if (only) hideSearchAlso(); else searchAlso(tab, query, searchTitlesOnly, { isHeld: true });   // asked for second, shown with the list
    answer = await asked;
    if (tab === 'memory') return;
    if (mine !== searchVersion) return; // what else was found belongs to the next one by now, and waits for its list
    if (tab === 'sessions') await searchAlsoWithList();
  } catch (err) {
    console.error('[search] failed', err);
    if (mine !== searchVersion) return;
    searchAlsoWithList();
    searchShown = null;   // or the next draw puts the line of the last search back
    showSearchStatus('The search failed. Try again.');
    return;
  } finally {
    clearTimeout(slow);
  }
  if (mine !== searchVersion) return;
  showSearchAnswer(tab, answer, query);
}

function showSearchAnswer(tab, { ids, shown, words, passages, coverage, late, done, files, instead, some }, query) {
  // The Projects tab shows projects, not sessions: it needs all of them, and has its own "No project matches."
  const isOther = tab === 'sessions' && typeof ListPlace !== 'undefined' && ListPlace.searchBegins(query);
  searchMatchIds = new Set(ids);
  searchLimit = shown;
  searchReading = coverage === 'reading';
  // When title-only, also match project names
  searchMatchProjectPaths = null;
  if (searchTitlesOnly && words.length && !window.SearchIn?.sessionIds()) {
    const named = cachedAllProjects.filter(p => {
      const name = shortProjectPath(p.projectPath).toLowerCase();
      return words.every(w => name.includes(w));
    });
    if (named.length) searchMatchProjectPaths = new Set(named.map(p => p.projectPath));
  }
  searchShown = tab === 'projects' ? null : {
    found: ids.length, noun: 'session', folders: searchMatchProjectPaths?.size || 0, coverage, late, done, files, instead, some,
  };
  if (!searchShown) showSearchStatus(looseText({ instead, some }));
  setSearchPassages(tab === 'sessions' ? passages : {}, words);
  refreshSidebar({ resort: true });   // it writes the line, and adds how many it draws
  if (isOther) sidebarContent.scrollTop = 0; // the browser held on to a row of the list before
}

// While the conversations are read for the first time: count on, and search again when all are there.
window.api.onSearchState(({ ready, failed, late, done, files }) => {
  if (!searchReading) return;
  if ((ready && !late) || failed) {
    searchReading = false;   // once: more states come while that search runs
    runSearch();
  } else if (searchShown) {
    Object.assign(searchShown, { done, files });
    showSessionsFound();
  }
});

// --- Stop session helper ---
/**
 * A row for a session that never produced a transcript, and is not running.
 *
 * These exist so a session that died on launch can be relaunched or read, but
 * nothing on disk backs them — so nothing else can ever clear them, and without
 * a way out they sit in the sidebar for good.
 */
function isDismissibleSession(sessionId) {
  return pendingSessions.has(sessionId) && !activePtyIds.has(sessionId);
}

/**
 * Drop such a row. Purely renderer state, so it cannot come back.
 *
 * Fork note: this window only. With multi-window tear-off another window still
 * shows the row until its own sidebar is refreshed — cosmetic, since nothing on
 * disk backs it either way, but upstream never had to consider it.
 */
function dismissSession(sessionId) {
  pendingSessions.delete(sessionId);
  sessionMap.delete(sessionId);
  sessionEventTimes.delete(sessionId);
  for (const projList of [cachedProjects, cachedAllProjects]) {
    for (const proj of projList) {
      proj.sessions = proj.sessions.filter(s => s.sessionId !== sessionId);
    }
  }
  if (typeof removeSessionFromTrees === 'function') removeSessionFromTrees(sessionId);
  if (typeof forgetProjectSessionState === 'function') forgetProjectSessionState(sessionId);
  if (openSessions.has(sessionId)) destroySession(sessionId);
  if (activeSessionId === sessionId) {
    setActiveSession(null);
    terminalHeader.style.display = 'none';
    placeholder.style.display = '';
  }
  attentionSessions.delete(sessionId);
  responseReadySessions.delete(sessionId);
  unreadByHand.delete(sessionId);
  refreshSidebar();
}

async function confirmAndStopSession(sessionId) {
  // Once more when it has something to lose that nobody was told of.
  for (let next = { id: sessionId, found: '' }; next;) next = await askAndStop(next.id, next.found);
}

/** found: what main found to lose when it was to be stopped unasked (stop-rest.js). Returns { id, found } to ask again, or nothing. */
async function askAndStop(sessionId, found) {
  // The open session's record, held across the box: a re-key rewrites its id
  // (the session-forked listener), so the stop goes to the id it has then.
  const held = typeof openSessions !== 'undefined' ? openSessions.get(sessionId) : undefined;
  const currentId = () => (held && held.session && held.session.sessionId) || sessionId;
  // Named, for the row under the pointer may have moved just before the click.
  const name = stopQuestionName(sessionMap.get(sessionId) || held?.session, sessionId);
  let unasked = false;
  if (globalThis.StopTurn?.works(currentId())) {
    const what = await StopTurn.ask(name, currentId()); // stop-turn.js
    if (what === 'other') StopTurn.stop(currentId());
    if (what !== true) return;
  } else {
    const session = sessionMap.get(sessionId) || held?.session;
    unasked = !found && !!globalThis.StopUndo?.mayStop(session, currentId()); // stop-undo.js
    const loses = !!found || StopWords.loses(session, currentId());
    if (!unasked && !await confirmDialog(StopWords.ofOne(session, currentId()) || StopWords[found] || '', { title: `Stop ${name}?`, confirm: 'Stop', danger: loses })) return;
    // It began something while the question said that nothing is lost: that was not agreed to.
    if (!unasked && !loses && activePtyIds.has(currentId()) && StopWords.loses(session, currentId())) return { id: currentId(), found: '' };
  }
  const stopping = currentId();
  const wasShown = !gridViewActive && activeSessionId === stopping; // it can end before main answers
  noteStopping(stopping, true);
  let why = '';
  const stopped = await stopSessionPlain(stopping, unasked ? { atRest: true, onRefused: (what) => { why = what; } } : {});
  noteStopping(stopping, false);
  if (!stopped) {
    // Not stopped: the terminal stays on screen and in the running set.
    if (typeof SessionRecent !== 'undefined') SessionRecent.wasLeft(currentId());
    refreshSidebar();
    return why ? { id: currentId(), found: why } : null;
  }
  const id = currentId();
  activePtyIds.delete(id);
  if (!gridViewActive && activeSessionId === id) {
    setActiveSession(null);
    terminalHeader.style.display = 'none';
    placeholder.style.display = '';
    // It can take seconds to end. Until then its terminal stood there without a name, and took what was typed.
    openSessions.get(id)?.element.classList.remove('visible');
    if (typeof SessionRecent !== 'undefined') SessionRecent.fill(id);
  }
  if (unasked) StopUndo.stopped(id, wasShown);
  refreshSidebar();
}

/** Sessions whose Stop has not been answered yet: 0.4 s for claude, up to 8 s for one that does not react. */
const stoppingIds = new Set();
function isStopping(id) { return stoppingIds.has(id); }
function noteStopping(id, on) {
  if (on) stoppingIds.add(id); else stoppingIds.delete(id);
  if (typeof updateTerminalHeader === 'function') updateTerminalHeader();
}

/** What the question before a stop calls a session. Without a name it is titled with its whole first prompt. */
function stopQuestionName(session, sessionId) {
  const name = session && SessionChains.nameOf(session);
  if (!name) return 'session ' + sessionId.slice(0, 8);
  return `“${name.length > 80 ? `${name.slice(0, 80).trim()}…` : name}${SessionChains.partText(session)}”`;
}

// The two functions below are the only code under public/ that makes the stop
// call. Every other place asks one of them and gets a boolean; neither rejects.
// What main can answer, and what each makes of it:
//   { ok: true, ended }                   the kill was sent. Both ask main to
//                                         wait: ended is true once the session
//                                         has ended, and false, not stopped,
//                                         when it has not after 8 s; a main
//                                         that does not wait sends no ended,
//                                         which counts as ended.
//   { ok: false, error: 'not running' }   no terminal under that id: stopped,
//                                         and it may be archived. With rekeyedTo
//                                         the terminal lives on under that id.
//   { ok: false, error: 'stop failed' }   the kill threw: not stopped.
//   { ok: false, error: 'not at rest' }   only with atRest, for a stop nobody was asked about: it has
//                                         something to lose, and why says what. Not stopped.
//   anything else, or no answer           not stopped.
// A call that rejects counts as not stopped too: an older main rejects when the
// kill throws.
// On rekeyedTo the plain one tries once more under the new id: a Stop button
// exists only on a row believed to be running, so the click meant that
// terminal. It never tries a third time: a second move counts as not stopped.
// The waiting one never tries again: it is for Archive, and an Archive of a
// conversation that moved on must not kill the live terminal; the conversation
// under the old id has none, so it may be archived.
// Called stopped before its end, a session could be resumed in that time, and
// the resume would only show the terminal that is about to close.
async function stopSessionPlain(sessionId, { atRest = false, onRefused = () => {} } = {}) {
  const ask = async (id) => {
    if (typeof SessionRecent !== 'undefined') SessionRecent.leave(id);
    // What main could not end it tells itself (main-fault-notice.js).
    try { return await window.api.stopSession(id, { wait: true, ...(atRest && { atRest }) }); } catch (err) {
      globalThis.sayFailure?.('The session was not stopped', err, 'Press Stop again. If that does not help, stop its program under Processes in the status bar.');
      return null;
    }
    finally { if (typeof checkSessionsSoon === 'function') checkSessionsSoon(); }
  };
  const movedTo = (answer) => (answer && answer.error === 'not running' && typeof answer.rekeyedTo === 'string' && answer.rekeyedTo) || null;
  const stopped = (answer) => !!answer && ((answer.ok === true && answer.ended !== false) || (answer.error === 'not running' && !movedTo(answer)));
  const said = (answer) => { if (answer?.error === 'not at rest') onRefused(answer.why); return stopped(answer); };
  const first = await ask(sessionId);
  const newId = movedTo(first);
  if (!newId) return said(first);
  return said(await ask(newId));
}

async function stopSessionForArchive(sessionId, { atRest = false, onRefused = () => {} } = {}) {
  let answer;
  if (typeof SessionRecent !== 'undefined') SessionRecent.leave(sessionId);
  try { answer = await window.api.stopSession(sessionId, { wait: true, ...(atRest && { atRest }) }); } catch { return false; }
  if (!answer) return false;
  if (answer.error === 'not at rest') onRefused(answer.why);
  if (answer.ok === true) return answer.ended !== false;
  return answer.error === 'not running';
}

// --- Terminal header controls ---
terminalStopBtn.addEventListener('click', () => {
  if (activeSessionId) confirmAndStopSession(activeSessionId);
  window.keyboardSomewhere?.(); // without a question the button is gone until the session has ended, and that can take 8 s
});


// --- Poll for active PTY sessions ---
// A check follows within 3 s when something it could find has changed: a
// signal, an owner, output (session-check.js). With nothing changed it runs
// every 30 s while the window can be seen, and not at all while it cannot.
// Every renderer path that starts a session (launchNewSession, openSession,
// launchTerminalSession, onSessionForked) calls pollActiveSessions()
// itself.
const POLL_FAST_MS = 3000;
const POLL_IDLE_MS = 30000;
let pollTimer = null;
const sessionCheck = SessionCheck.create({ fastMs: POLL_FAST_MS, idleMs: POLL_IDLE_MS, isHidden: () => document.hidden });
// True once loadProjects has filled the lists. Before that the status bar would read "0 sessions" from empty lists.
let projectsLoadedOnce = false;

function scheduleActiveSessionsPoll() {
  if (pollTimer) clearTimeout(pollTimer);
  const delay = sessionCheck.delay(activePtyIds.size);
  pollTimer = delay === null ? null : setTimeout(pollActiveSessions, delay, true);
}

function checkSessionsSoon() {
  if (sessionCheck.changed()) scheduleActiveSessionsPoll();
}

/**
 * Output can bring a question on the screen, or take it off. While a session works, nothing of that is read. While only
 * its workflow runs it is, but not for each output: its lines change all the time, and its signals lead to checks.
 */
function noteOutputForCheck(sessionId) {
  const signals = sessionSignals.get(sessionId);
  if (!signals?.busy && !signals?.isTerminal) checkSessionsSoon();
}

function showWhoRuns() {
  updateRunningIndicators();
  updateTerminalHeader();
}

/** Main says of a session that it runs, before the next check has asked (signals-client.js). */
function noteRunning(sessionId) {
  activePtyIds.add(sessionId);
  showWhoRuns();
}

async function pollActiveSessions(byTimer = false) {
  sessionCheck.begins(byTimer);
  try {
    const ids = await window.api.getActiveSessions();
    activePtyIds = new Set(ids);
    showWhoRuns();
  } catch {}
  try {
    if (typeof window.api.getStopStates === 'function') {
      didNotStopIds = new Set(await window.api.getStopStates());
      updateTerminalHeader();
    }
  } catch {}
  try { if (typeof refreshSessionSignals === 'function') await refreshSessionSignals(); } catch {}
  scheduleActiveSessionsPoll();
}

function updateGridCardDots() {
  for (const [sid, card] of gridCards) {
    const running = activePtyIds.has(sid);
    const busy = sessionBusyState.get(sid) || false;
    const dot = card.querySelector('.grid-card-dot');
    if (dot) dot.className = 'grid-card-dot ' + (busy ? 'busy' : (running ? 'running' : 'stopped'));
    if (dot && typeof stateForId === 'function') {
      const st = stateForId(sid).state;
      dot.classList.toggle('attention', st === 'attention');
      dot.classList.toggle('error', st === 'error');
      dot.classList.toggle('busy', st === 'running' || st === 'long');
      dot.classList.toggle('running', running && !(st === 'running' || st === 'long'));
    }
    if (typeof TaskList !== 'undefined') TaskList.showOnCard(card, sid);
  }
  if (typeof GridCards !== 'undefined') GridCards.paintAll();
}

function updateRunningIndicators() {
  // One that is just starting or has got a new id is not in the set yet (session-marks.js).
  const isAlive = (id) => activePtyIds.has(id) || openSessions.get(id)?.closed === false;
  dropEndedMarks({ attention: attentionSessions, busy: sessionBusyState, away: finishedAway, ready: responseReadySessions, byHand: unreadByHand }, isAlive);
  document.querySelectorAll('.session-item').forEach(item => {
    const id = item.dataset.sessionId;
    const running = activePtyIds.has(id);
    let changed = item.classList.contains('has-running-pty') !== running;
    item.classList.toggle('has-running-pty', running);
    if (!running) {
      item.classList.toggle('needs-attention', attentionSessions.has(id));
      if (item.classList.contains('response-ready') !== responseReadySessions.has(id)) changed = true;
      item.classList.toggle('response-ready', responseReadySessions.has(id));
      item.classList.toggle('cli-busy', sessionBusyState.get(id) === true);
    }
    // A clean exit leaves no signal, so nothing else draws the row again.
    if (changed && typeof paintSessionRow === 'function') paintSessionRow(id);
    if (changed && typeof handoffPaintChips === 'function') handoffPaintChips(id); // the context is that of one that runs
  });
  // Update slug group running dots
  document.querySelectorAll('.slug-group').forEach(group => {
    const hasRunning = group.querySelector('.session-item.has-running-pty') !== null;
    const dot = group.querySelector('.slug-group-dot');
    if (dot) dot.classList.toggle('running', hasRunning);
  });
  // The poll is the only thing that notices a PTY that died outside this
  // window, so the project rows have to be rolled up from here too.
  if (typeof updateProjectStatusDots === 'function') updateProjectStatusDots();
  updateGridCardDots();
}

/** Asked after every change, in every window. A text that is written again is drawn again, so only another one is written. */
function updateTerminalHeader() {
  if (!activeSessionId) return;
  const running = activePtyIds.has(activeSessionId);
  const didNotStop = running && typeof didNotStopIds !== 'undefined' && didNotStopIds.has(activeSessionId);
  const stopping = running && typeof isStopping === 'function' && isStopping(activeSessionId);
  const opening = !running && openSessions.get(activeSessionId)?.opening;
  const look = didNotStop && !stopping ? 'did-not-stop' : (running ? 'running' : 'stopped');
  if (terminalHeaderStatus.className !== look) terminalHeaderStatus.className = look;
  const status = stopping ? 'Stopping\u2026' : didNotStop ? 'Did not stop' : running ? 'Running' : opening ? 'Starting\u2026' : 'Stopped';
  if (terminalHeaderStatus.textContent !== status) terminalHeaderStatus.textContent = status;
  terminalStopBtn.style.display = running && !stopping ? '' : 'none';
  updatePtyTitle();
  if (typeof showElsewhereNote === 'function') showElsewhereNote(activeSessionId);
  if (typeof RemoteLink !== 'undefined') RemoteLink.showInHeader(activeSessionId);
  if (typeof ModelChoice !== 'undefined') ModelChoice.showInHeader(activeSessionId);
  if (typeof PullRequests !== 'undefined') PullRequests.showInHeader(activeSessionId);
  if (typeof TaskList !== 'undefined') TaskList.showInHeader(activeSessionId);
  if (typeof NextMessages !== 'undefined') NextMessages.showInHeader(activeSessionId);
}

const terminalHeaderPtyTitle = document.getElementById('terminal-header-pty-title');

function updatePtyTitle() {
  if (!activeSessionId || !terminalHeaderPtyTitle) return;
  const entry = openSessions.get(activeSessionId);
  const title = entry?.ptyTitle || '';
  if (terminalHeaderPtyTitle.textContent !== title) terminalHeaderPtyTitle.textContent = title;
  terminalHeaderPtyTitle.style.display = title ? '' : 'none';
}

scheduleActiveSessionsPoll();
window.api.onSessionSignals?.(() => checkSessionsSoon());
window.api.onMainFault?.(() => checkSessionsSoon());
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollActiveSessions(); });

// Refresh sidebar timeago labels every 30s so "now" ticks forward
whileVisible(() => {
  for (const [sessionId, session] of sessionMap) {
    if (!session.modified) continue;
    const item = document.getElementById('si-' + sessionId);
    if (!item) continue;
    const timeEl = item.querySelector('.session-time');
    if (!timeEl) continue;
    const text = SidebarModel.ageText(new Date(session.modified).getTime(), Date.now());
    if (timeEl.textContent !== text) timeEl.textContent = text;
  }
  window.ActiveTop?.tick();
  window.ProjectsOverview?.refresh();
}, 30000);

// Shared session map so all caches reference the same objects
const sessionMap = new Map();

function dedup(projects) {
  for (const p of projects) {
    for (let i = 0; i < p.sessions.length; i++) {
      const s = p.sessions[i];
      if (sessionMap.has(s.sessionId)) {
        Object.assign(sessionMap.get(s.sessionId), s);
        p.sessions[i] = sessionMap.get(s.sessionId);
      } else {
        sessionMap.set(s.sessionId, s);
      }
    }
  }
}

/**
 * After a reload: what this window still keeps of sessions that are gone. It
 * stays open for days, and the file beside an ended session is kept whole.
 */
function forgetGoneSessions() {
  // Empty while the index is built: nothing is gone then.
  if (!cachedAllProjects.length) return;
  const inProjects = (cachedProjectTreeAll?.projects || []).flatMap((p) => [p.sessions, ...(p.tracks || []).map((t) => t.sessions)]);
  const kept = [sessionMap, sessionEventTimes];
  // Not dropped as they are: a file beside the session can have unsaved text.
  if (typeof filePanelState !== 'undefined') kept.push({ keys: () => filePanelState.keys(), delete: forgetFilePanel });
  const gone = dropGoneSessions(kept, {
    lists: [...cachedAllProjects.map((p) => p.sessions), scriptedRuns.leftOut, ...inProjects],
    held: [...pendingSessions.keys(), ...openSessions.keys(), ...activePtyIds, activeSessionId],
  });
  if (window.speech) for (const id of gone) window.speech.forget(id);
}

// Every reload goes through here, so two of them never run into each other (project-reload.js).
const projectReload = ProjectReload.create({
  load: loadProjectsNow,
  // Nothing is redrawn that nobody sees: the change waits for the tab or the window.
  onScreen: () => !document.hidden && (activeTab === 'sessions' || activeTab === 'projects'),
  isEmpty: () => cachedAllProjects.length === 0,
});
function loadProjects(options) {
  return projectReload.load(options);
}
const activityPatch = SessionActivity.create({
  sessions: sessionMap,
  lists: () => ({ folders: [cachedProjects, cachedAllProjects], trees: [cachedProjectTree, cachedProjectTreeAll] }),
});

/** The lists as main sent them become those of this window. */
function takeProjectLists(answer) {
  const { projects: defaultProjects, allProjects, tree, treeAll, oneRow } = typeof answer === 'string' ? JSON.parse(answer) : answer;
  cachedProjects = defaultProjects;
  cachedAllProjects = allProjects;
  SessionChains.setOn(oneRow);
  cachedProjectTree = tree;
  cachedProjectTreeAll = treeAll;
  loadingStatus.style.display = 'none';
  loadingStatus.className = '';
  dedup(cachedProjects);
  dedup(cachedAllProjects);
  // Must run after dedup(): it folds the tree's session rows onto the SAME
  // objects the folder caches hold, which is what keeps a pin or a rename in
  // one tab visible in the other.
  if (typeof dedupTree === 'function') {
    dedupTree(cachedProjectTree);
    dedupTree(cachedProjectTreeAll);
  }

  // After dedup(): a scripted run that is not listed is still known by its id.
  scriptedRuns.leaveOut([cachedProjects, cachedAllProjects], [cachedProjectTree, cachedProjectTreeAll]);

  // Reconcile pending sessions: remove ones that now have real data
  for (const [sid, pending] of [...pendingSessions]) {
    const realExists = allProjects.some(p => p.sessions.some(s => s.sessionId === sid));
    if (realExists) {
      pendingSessions.delete(sid);
    } else {
      // Still pending — re-inject into cached data
      for (const projList of [cachedProjects, cachedAllProjects]) {
        let proj = projList.find(p => samePathKey(p.projectPath) === samePathKey(pending.projectPath));
        if (!proj) {
          // Project not in list (no other sessions) — create a synthetic entry
          proj = { folder: pending.folder, projectPath: pending.projectPath, sessions: [] };
          projList.unshift(proj);
        }
        if (!proj.sessions.some(s => s.sessionId === sid)) {
          proj.sessions.unshift(pending.session);
        }
      }
      // A pending session has no transcript, so the tree main just built does
      // not contain it either. Without this a session launched from a project
      // vanishes from that project's pane on the very next refresh.
      if (typeof injectPendingIntoTree === 'function') injectPendingIntoTree(pending.session);
    }
  }
}

async function loadProjectsNow({ resort, reason }) {
  const wasEmpty = cachedProjects.length === 0;
  if (wasEmpty) {
    loadingStatus.textContent = 'Loading\u2026';
    loadingStatus.className = 'active';
    loadingStatus.style.display = '';
  }
  // When sessions were only used, the lists that are here are right but for that.
  const isPatched = reason === 'activity' && activityPatch.apply();
  if (!isPatched) activityPatch.reading();
  if (reason === 'activity') reason = 'sessions'; // what is drawn knows no other word for it
  const [answer] = await Promise.all([
    isPatched ? null : window.api.getProjectLists(),
    // Scheduled tasks ride along: the folder clocks and the session chips read
    // the cache it fills, and both are rebuilt by the refreshSidebar below.
    typeof loadSchedules === 'function' ? loadSchedules().catch(() => null) : null,
  ]);
  if (!isPatched) {
    takeProjectLists(answer);
    activityPatch.read();
  }

  // Track active plain terminals in pendingSessions/sessionMap (data now comes from backend)
  try {
    const activeTerminals = await window.api.getActiveTerminals();
    for (const { sessionId, projectPath, projectId, trackId } of activeTerminals) {
      if (pendingSessions.has(sessionId)) continue; // already tracked
      const folder = encodeProjectPath(projectPath);
      // Find the session object already injected by the backend
      let session;
      for (const proj of cachedAllProjects) {
        session = proj.sessions.find(s => s.sessionId === sessionId);
        if (session) break;
      }
      if (!session) continue;
      // An attached folder can sit outside the project's root, so cwd alone is
      // not enough to say where a raw terminal belongs. These are undefined
      // until main's get-active-terminals reply carries them (see needsWiring).
      if (projectId) session.projectId = projectId;
      if (trackId) session.trackId = trackId;
      pendingSessions.set(sessionId, { session, projectPath, folder });
      sessionMap.set(sessionId, session);
      if (typeof injectPendingIntoTree === 'function') injectPendingIntoTree(session);
    }
  } catch {}

  // None of these three needs another one's answer.
  const polled = pollActiveSessions().then(forgetGoneSessions);
  // task-runner.js builds each project's task button out of project.tasks /
  // .taskError / .hasTaskFile, and only hydrateProjectTasks ever sets them. It
  // has to run BEFORE the render, not after: renderProjects reads those fields
  // synchronously while building the header, and a later hydration would leave
  // the badge stale until the next unrelated refresh. Both lists are passed
  // because main answers the two lists with distinct project
  // objects (dedup() shares sessions between them, not the projects).
  // It swallows its own IPC failure, so a missing handler costs the task
  // buttons their data and never the sidebar.
  //
  // The second argument adds every project root and attached folder, so a
  // project's task menu is complete even for a folder with no sessions of its
  // own — those folders are in the tree and in no `projects` list at all.
  const extraPaths = typeof treeTaskPaths === 'function' ? treeTaskPaths(cachedProjectTreeAll) : [];
  await Promise.all([
    polled,
    typeof hydrateProjectTasks === 'function' ? hydrateProjectTasks([cachedProjects, cachedAllProjects], extraPaths) : null,
    typeof syncProjects === 'function' ? syncProjects(cachedAllProjects) : null,
  ]);
  refreshSidebar({ resort, reason });
  window.SearchIn?.refresh();
  if (!projectsLoadedOnce && typeof ListPlace !== 'undefined') ListPlace.restore();
  if (!projectsLoadedOnce && typeof listReleasedSessions === 'function') listReleasedSessions();
  projectsLoadedOnce = true;
  window.FirstStart?.show();
  syncTerminalHeaderName();
  // The corner notice names a session by the title of its row: one drawn before the rows were loaded gets its title now.
  if (typeof MainFaultNotice !== 'undefined' && MainFaultNotice && typeof MainFaultNotice.redraw === 'function') MainFaultNotice.redraw();
}

// Sidebar rendering (slugId, folderId, buildSlugGroup, renderProjects,
// rebindSidebarEvents, buildSessionItem, startRename) → sidebar.js


/**
 * `project` is either a folder row from the Sessions tab ({ projectPath, … })
 * or a project/track launch target from the Projects tab, which also carries
 * projectId/trackId (projects-view.js launchTargetFor).
 *
 * `focus: false` is what a SCHEDULED launch passes (public/schedules.js
 * launchScheduledSession). A background schedule that fired while the user was
 * mid-sentence in another session must not yank the view — the terminal is
 * still created and attached, it is just not shown.
 *
 * `name` starts the session with a typed name already on it, as if it had been
 * renamed the moment it appeared ("Continue in new session" passes one:
 * ctx-handoff.js handoffContinue, continue-name.js).
 *
 * Resolves to the new session's id, or null when its terminal could not be
 * opened.
 */
async function launchNewSession(project, sessionOptions, { focus = true, name = null } = {}) {
  const sessionId = crypto.randomUUID();
  if (focus) takeViewTurn();
  const projectPath = project.projectPath;
  const options = { ...(sessionOptions || {}) };
  const givenName = typeof name === 'string' && name.trim() ? name.trim() : null;
  const session = {
    sessionId,
    summary: 'New session',
    firstPrompt: '',
    projectPath,
    name: givenName,
    starred: 0,
    archived: 0,
    messageCount: 0,
    modified: new Date().toISOString(),
    created: new Date().toISOString(),
  };

  // Launched from a project (or one of its tracks): main files the session
  // there when it spawns, and the Projects tab shows it right away. Both
  // copies are needed — the option tells main, the session field tells the
  // tree injection below where to put the row before main has replied.
  if (project.projectId) {
    options.projectId = project.projectId;
    if (project.trackId) options.trackId = project.trackId;
    session.projectId = project.projectId;
    session.trackId = project.trackId || null;
  }
  // It goes on from another session, whose pin and labels it takes over (main does the same).
  if (options.goesOnFrom) {
    session.goesOn = { id: options.goesOnFrom, kind: 'handoff' };
    const { starred = 0, color = null, labels = [] } = sessionMap.get(options.goesOnFrom) || {};
    Object.assign(session, { starred, color, labels });
  }
  // Started by a scheduled task: the row carries a clock chip, and main
  // records the run against the schedule (recordScheduleRun) from scheduleId.
  if (options.scheduleId) {
    session.scheduleId = options.scheduleId;
    session.scheduledAt = new Date().toISOString();
  }

  // Track as pending (no .jsonl yet), with all it takes to start it again
  const folder = encodeProjectPath(projectPath);
  const launch = RelaunchOptions.remember(options, () => resolveDefaultSessionOptions(project));
  pendingSessions.set(sessionId, { session, projectPath, folder, launch });
  StartOptions.keep(sessionId, options, launch.settings);

  // Inject into cached project data so it appears in sidebar immediately
  sessionMap.set(sessionId, session);
  for (const projList of [cachedProjects, cachedAllProjects]) {
    let proj = projList.find(p => samePathKey(p.projectPath) === samePathKey(projectPath));
    if (!proj) {
      proj = { folder, projectPath, sessions: [] };
      projList.unshift(proj);
    }
    proj.sessions.unshift(session);
  }
  if (typeof injectPendingIntoTree === 'function') injectPendingIntoTree(session);
  if (focus) window.SidebarMotion?.letGo();    // asked for just now: its row does not wait for the pointer to leave
  refreshSidebar();

  const entry = createTerminalEntry(session);
  entry.opening = true;
  if (focus) showSession(sessionId); // at once, as in openSession

  // Saved the way a rename is, and sent before the terminal is asked for, so
  // main has the name ahead of the request that starts the session and nothing
  // can index the session and find it unnamed. Not awaited, and a save that
  // fails is only logged: the session matters more than what it is called.
  if (givenName) {
    const notSaved = (err) => console.warn('[launch] the session name was not saved', err);
    try { Promise.resolve(window.api.renameSession(sessionId, givenName)).catch(notSaved); } catch (err) { notSaved(err); }
  }

  // Open terminal in main process with session options. `null` rather than an
  // empty object: main treats a present options object as an explicit config.
  const result = await askForTerminal(sessionId, projectPath, true, Object.keys(options).length ? options : null);
  entry.opening = false;
  if (!result.reattached) entry.history = null;
  if (!result.ok) {
    sessionOpenFailed(entry, result.error, { focus: focus && activeSessionId === sessionId });
    return null;
  }
  RelaunchOptions.started(launch);
  if (typeof setSessionMcpActive === 'function') setSessionMcpActive(sessionId, !!result.mcpActive);

  // A scheduled launch runs in the background: it shows up in the lists like
  // any session, but does not take over whatever the user is looking at.
  // Shown at the click, and not again: the user may be somewhere else by now.
  // The grid shows every open session, so there it gets its card.
  if (focus || gridViewActive) placeOpened(entry, false);
  pollActiveSessions();
  return sessionId;
}

async function showTerminalHeader(session) {
  const displayName = cleanDisplayName(SessionChains.titleOf(session));
  terminalHeaderName.textContent = displayName;
  terminalHeaderId.textContent = session.sessionId;
  terminalHeader.style.display = '';
  updateTerminalHeader();

  // Show active shell profile. The header can be another session's, or a task
  // log's, by the time an answer is there.
  const isGone = () => terminalHeaderId.textContent !== session.sessionId;
  try {
    const effective = await window.api.getEffectiveSettings(session.projectPath);
    if (isGone()) return;
    const profileId = effective.shellProfile || 'auto';
    if (profileId === 'auto') {
      terminalHeaderShell.style.display = 'none';
    } else {
      const profiles = await window.api.getShellProfiles();
      if (isGone()) return;
      const profile = profiles.find(p => p.id === profileId);
      terminalHeaderShell.textContent = profile ? profile.name : profileId;
      terminalHeaderShell.style.display = '';
    }
  } catch {
    if (!isGone()) terminalHeaderShell.style.display = 'none';
  }
}

// The only writer of the header title after the first draw. The first draw is
// showTerminalHeader; the task log writes its own label (public/task-runner.js
// showTaskLog). Called at the end of loadProjects and by the sidebar's rename.
// In grid view the cards get their names. Does nothing while a task log has the pane, where the
// header belongs to something else.
function syncTerminalHeaderName() {
  if (typeof showWindowTitle === 'function') showWindowTitle();
  if (gridViewActive) { if (typeof nameGridCards === 'function') nameGridCards(); return; }
  if (!activeSessionId) return;
  const s = sessionMap.get(activeSessionId) || openSessions.get(activeSessionId)?.session;
  if (!s) return;
  if (typeof PullRequests !== 'undefined') PullRequests.showInHeader(activeSessionId); // the list may tell of a new one
  // It names other sessions, which may be the renamed ones.
  if (typeof showSessionFilesNote === 'function') showSessionFilesNote(activeSessionId);
  const title = cleanDisplayName(SessionChains.titleOf(s));
  if (!title || title === terminalHeaderName.textContent) return;
  terminalHeaderName.textContent = title;
}

// Every call into the task runner from this file and from sidebar.js is
// typeof-guarded, because task-runner.js is a separate classic script
// (index.html:154) and a sidebar that throws mid-render is worse than a missing
// button. The cost of that is that the feature can go quietly inert again —
// which is exactly how it shipped in the first place, reachable from nowhere.
// So check the entry points once, at load, and say so if they are gone. Top-
// level function declarations in a classic script land on `window`, so this
// sees them; it runs after task-runner.js has been evaluated.
for (const entryPoint of ['createProjectTaskButton', 'showTaskPopover', 'hydrateProjectTasks', 'restoreActiveTaskView', 'leaveTaskLogView']) {
  if (typeof window[entryPoint] !== 'function') {
    console.error(`[task] ${entryPoint}() is missing — the project task runner is not wired up`);
  }
}

// Same check for the Projects tab, for the same reason and with more force:
// every call into projects-view.js and schedules.js from this file and from
// sidebar.js is typeof-guarded, so the whole slice can go inert without a
// single error — which is exactly how the last harvested feature shipped. One
// report at load, naming what is missing, rather than silence.
{
  const missing = [];
  for (const fn of [
    // projects-view.js
    'renderProjectList', 'showProjectHome', 'refreshProjectViews', 'leaveProjectViews',
    'updateProjectStatusDots', 'dedupTree', 'injectPendingIntoTree', 'removeSessionFromTrees',
    'treeTaskPaths', 'rekeyProjectSessionState', 'forgetProjectSessionState',
    'selectedProject', 'enterWorking', 'onSessionShown',
    'hideProjectChrome', 'showContextMenu', 'sessionMenuItems', 'sessionMoveItems',
    'projectRootLabel', 'projectFolderMode', 'findTreeProject', 'taskPseudoProject',
    'updateProjectTaskIndicators',
    // schedules.js
    'loadSchedules', 'schedulesForFolder', 'decorateScheduleButton',
    'showFolderScheduleMenu', 'scheduleChipHtml',
  ]) {
    if (typeof window[fn] !== 'function') missing.push(fn + '()');
  }
  if (!projectsContent) missing.push('#projects-content');
  if (!document.querySelector('.sidebar-tab[data-tab="projects"]')) missing.push('.sidebar-tab[data-tab="projects"]');
  if (missing.length) {
    console.error('[projects] the Projects tab is not fully wired up — missing: ' + missing.join(', '));
  }
}

// And for the context meter (ctx-handoff.js): its two entry points are called
// through typeof guards from sidebar.js (the row chip) and setActiveSession
// above (the header), so a missing script tag would lose the feature without a
// word. One report at load.
{
  const missing = ['handoffChipState', 'onActiveSessionChanged'].filter(fn => typeof window[fn] !== 'function');
  if (missing.length) {
    console.error('[handoff] the context meter is not wired up — missing: ' + missing.map(fn => fn + '()').join(', '));
  }
}

// The extension point showTaskLog() calls (`if (typeof onTaskLogShown ===
// 'function')`, task-runner.js). A task log is a single full-width pane, but
// showTaskLog only hides #grid-viewer — it leaves #terminals in .grid-layout, so
// in grid mode the log would be laid out as one more cell beside the very
// sessions it is meant to replace, at whatever width the column happens to be.
// hideGridView() unwraps the cards and drops the layout class. The reverse
// direction needs nothing here: showGridView() already removes .visible from
// every .terminal-container, the task log's container included.
//
// MERGED, not two functions. projects-view.js declares an onTaskLogShown() of
// its own (the enterWorking half below). Two top-level `function` declarations
// of the same name in two classic scripts do not throw — the script that loads
// LAST silently wins, and app.js is last in index.html — so the other copy is
// dead weight, not a second handler. Both bodies have to live here or one of
// the two behaviours is lost with nothing to show for it at runtime. See
// needsWiring: the projects-view.js declaration should be deleted outright.
function onTaskLogShown() {
  if (gridViewActive) hideGridView();
  // Projects tab: the log opens BESIDE the project's pane, not over it.
  if (activeTab !== 'projects') return;
  if (typeof selectedProject !== 'function' || typeof enterWorking !== 'function') return;
  const project = selectedProject();
  if (project) enterWorking(project, null);
}

// Terminal lifecycle (createTerminalEntry, destroySession, showSession, setupDragAndDrop) → terminal-manager.js

/** Takes away the terminal of a session main did not open. A second click may have shown it by now. */
function dropUnopened(sessionId) {
  destroySession(sessionId);
  if (activeSessionId !== sessionId) return;
  setActiveSession(null);
  if (gridViewActive) return;
  terminalHeader.style.display = 'none';
  placeholder.style.display = '';
  if (typeof SessionRecent !== 'undefined') SessionRecent.fill(sessionId);
}

/**
 * focus: false opens it behind whatever is on screen. projectPath: start it
 * there and not in the session's own directory.
 * restored: only for a session of the last run, what Retry tells main on top of
 * the settings of that moment (open-failure.js).
 * size: { cols, rows } the text that is to come was made for. A line that is broken at another width stays broken.
 * Resolves to main's refusal when the terminal could not be opened.
 */
async function openSession(session, customOptions, { focus = true, projectPath = session.projectPath, restored = null, size = null } = {}) {
  const { sessionId } = session;
  if (focus) takeViewTurn();
  // Claude Code has deleted it: there is nothing to start, but its copy can be read (session-keep.js).
  if (focus && session.onlyCopy && !openSessions.has(sessionId)) return showJsonlViewer(session);

  // It has ended on screen, and is opened again behind it: the new terminal comes where the old one was.
  let inPlace = false;

  // If already open, handle closed-session cleanup or just show it
  if (openSessions.has(sessionId)) {
    const entry = openSessions.get(sessionId);
    if (entry.openFailure) return focus ? showOpenFailure(entry, customOptions) : retryOpen(entry, customOptions);
    // To be read. Started again, it could make a second cloud session: that is done on the page of them.
    if (entry.closed && session.cloud) { if (focus) showSession(sessionId); return; }
    if (entry.closed) {
      inPlace = !focus && !gridViewActive && activeSessionId === sessionId && entry.element.classList.contains('visible');
      destroySession(sessionId);
      if (session.type === 'terminal') {
        launchTerminalSession({ projectPath: session.projectPath });
        return;
      }
    } else {
      if (focus) showSession(sessionId);
      return;
    }
  }

  const entry = createTerminalEntry(session);
  entry.history = {}; // before it is shown: main hears of its size once the history is in, or none comes
  if (size) { fitForHistory(entry, size); entry.lastSize = size; }
  // On screen at once: main takes up to a second to start it, and until then the
  // click seemed lost and what was typed went to the session before.
  entry.opening = true;
  if (focus) showSession(sessionId);
  else if (inPlace) {
    entry.element.classList.add('visible');
    fitAndScroll(entry);
    if (document.activeElement === document.body) focusSessionView(entry); // the old one had the keyboard
  }

  // Open terminal in main process
  entry.startedWith = { projectPath, ...(restored ? { known: restored } : { options: customOptions }) };
  const options = await sessionStartOptions(sessionId, projectPath, customOptions);
  let result = await askForTerminal(sessionId, projectPath, false, restored?.hasTranscript ? { ...options, unlessOpenElsewhere: true } : options);
  if (result.openElsewhere) {
    if (options.adopt) { dropUnopened(sessionId); return; } // it was to be shown again, and another window has it by now
    if (activeSessionId !== sessionId) { entry.history = null; releaseSessionView(sessionId); return; }
    // Clicked here as well while it was opening: that moves it here.
    result = await askForTerminal(sessionId, projectPath, false, options);
  }
  entry.opening = false;
  if (entry.missedEnd && !result.ok && !options.adopt) tellUnheard(sessionId, 'opening');
  if (!result.reattached) historyOver(entry); // it did not run, or does not open: no history comes
  // Another one was clicked while this one was opening: that one stays on screen.
  const isWanted = focus && activeSessionId === sessionId;
  if (result.elsewhere) {
    dropUnopened(sessionId);
    // Opened by the app and not by a click: nobody is asked, it just stays closed.
    if (!focus) return result;
    const settle = () => settleElsewhere(session, result.elsewhere, (elsewhere) => openSession(session, { ...options, elsewhere }, { focus, projectPath }));
    // Main can take seconds to find it out. A question then would take the
    // keyboard from the session that was clicked in the meantime.
    return isWanted ? settle() : noteElsewhere(session, result.elsewhere, settle);
  }
  if (!result.ok) {
    sessionOpenFailed(entry, result.error, { ...entry.startedWith, focus: isWanted });
    return result;
  }
  if (typeof setSessionMcpActive === 'function') setSessionMcpActive(sessionId, !!result.mcpActive);

  // Relaunching a session that had died clears the dead marker on its pending entry
  const pending = pendingSessions.get(sessionId);
  if (pending) pending.exited = false;
  if (pending?.launch) RelaunchOptions.started(pending.launch);

  // Shown at the click: not again, the user may be somewhere else by now.
  if (result.reattached) endHistory(entry, (hasSize) => placeOpened(entry, false, true, hasSize));
  else placeOpened(entry, false);
  pollActiveSessions();
}

/** A session that has just opened comes on screen, or, when not `show`, waits behind what is there. isRunning: it did before. */
function placeOpened(entry, show, isRunning = false, hasSize = false) {
  const { sessionId } = entry.session;
  if (show) {
    showSession(sessionId);
  } else if (gridCards.has(sessionId) || (activeSessionId === sessionId && !gridViewActive)) {
    // Shown while it was opening, so it was fitted before there was a PTY to
    // tell, and xterm does not report the same size again.
    window.api.resizeTerminal(sessionId, entry.terminal.cols, entry.terminal.rows);
  } else if (gridViewActive) {
    // Also the active one: it stays that when it is stopped, and its card goes.
    wrapInGridCard(sessionId);
    updateGridCount();
    fitAndScroll(entry);
    if (isRunning) askForRedraw(entry);
  } else {
    if (hasSize) keepSizeUnseen(entry);
    else if (!entry.fitted) fitUnseen(entry);
    if (isRunning) askForRedraw(entry);
  }
}

// --- The sessions of the last run ---

/**
 * Opens one of them behind whatever is on screen. Throws when it does not open.
 * running: it never stopped, only this window's page did (after a crash).
 * notStarted(error): called when it opened and its program then did not start.
 */
async function openRestoredSession({ sessionId, projectPath, type, running, cols, rows }, notStarted = null) {
  // hasTranscript: main has seen the file. Without it a session that is not in
  // the cache yet would be started new under an id that is taken.
  // adopt: main attaches to a running session, and starts nothing if it has just ended.
  const isTerminal = type === 'terminal' && !running;
  const options = running ? { adopt: true } : isTerminal ? { type }
    : { ...(await resolveDefaultSessionOptions({ projectPath }, sessionId)), hasTranscript: true };
  // Opened by hand in the meantime. Opening it here would take it away from
  // the other window.
  const entry = openSessions.get(sessionId);
  if ((entry && !entry.closed) || isOwnedElsewhere(sessionId)) return;
  if (!sessionMap.has(sessionId)) {
    const session = { sessionId, projectPath, type, modified: new Date().toISOString(), summary: isTerminal ? 'Terminal' : running && type !== 'terminal' ? 'New session' : '' };
    sessionMap.set(sessionId, session);
    // Without a transcript yet, only the page that crashed knew of it: without
    // this it would run without a row to reach it by.
    if (running && type !== 'terminal') pendingSessions.set(sessionId, { session, projectPath, folder: encodeProjectPath(projectPath) });
  }
  // The recorded directory, not the row's: the row follows a session into a
  // worktree, which may be gone by now.
  const refused = await openSession(sessionMap.get(sessionId), options, { focus: false, projectPath, restored: running ? {} : isTerminal ? { type } : { hasTranscript: true }, size: cols ? { cols, rows } : null });
  if (running && refused?.rekeyedTo) return followRestored({ sessionId, projectPath, type, running, cols, rows }, refused.rekeyedTo);
  if (running && refused?.exited) { // no start that failed: tellUnheard() says that it has ended
    const pending = pendingSessions.get(sessionId);
    if (pending) pending.exited = true;
    dropUnopened(sessionId);
  }
  if (refused) throw new Error(refused.error);
  const opened = openSessions.get(sessionId);
  if (opened) opened.onNotStarted = notStarted;
  // It is in no list on disk: main lists it, with its name, from now on.
  if (isTerminal) loadProjects();
}

/** It got another id (/clear, a fork) after main had named it to this page. Nothing runs under the one it had. */
async function followRestored(one, newId) {
  const isShown = activeSessionId === one.sessionId;
  destroySession(one.sessionId);
  pendingSessions.delete(one.sessionId);
  await openRestoredSession({ ...one, sessionId: newId });
  if (isShown) showRestoredSession(newId);
}

/** After a crash of this window's page, or at a start: attaches to the sessions it showed, which kept running. */
async function reattachAfterCrash(list) {
  // The remembered id is not opened by itself, as after a reload: if that
  // session ended while the page was down, it would be started again. One that is
  // open by now was moved here meanwhile (adoptSession), and stays on screen.
  if (!openSessions.has(activeSessionId)) activeSessionId = null;
  // The one on screen first, and the others behind it. In the grid all are on screen, and the cards keep their order.
  const first = gridViewActive ? [] : list.sessions.filter((s) => s.sessionId === list.activeSessionId);
  for (const sessions of [first, list.sessions.filter((s) => !first.includes(s))]) {
    await runRestore({ ...list, sessions }, { openOne: openRestoredSession, showActive: showRestoredSession, wait: async () => {}, gapMs: 0 });
  }
  if (list.sessions.some((s) => pendingSessions.has(s.sessionId))) loadProjects();
  if (list.ended) showEndedAway(list.ended, list.activeSessionId);
  await tellUnheard(list.activeSessionId, list.crashed ? 'crashed' : 'loaded');
  if (!activeSessionId) setActiveSession(null);
}

/** Tells of the sessions of this window that ended while no page could show it (ended-unheard.js). activeId: the one to show, as in showEndedAway(). */
async function tellUnheard(activeId, why) {
  if (why === 'opening') await initialViewReady.catch(() => {}); // a page that has just loaded tells of all of them then
  // One that is being opened here is left out: that says itself what came of it.
  const isWaiting = (entry) => !!entry && (!entry.closed || entry.adopting);
  const ended = (await window.api.endedUnheard()).filter(({ sessionId }) => !isWaiting(openSessions.get(sessionId)));
  if (ended.length || why === 'crashed') showEndedAway(ended, activeId, why);
  for (const { sessionId } of ended) window.api.endHeard(sessionId); // not before: a page that crashes until here has told nobody
}

// Why nobody saw them end: what the terminal says, and the one line in the status bar.
const AWAY = {
  closed: { while: 'while Switchboard was closed', line: (names) => `Ended while Switchboard was closed: ${names}` },
  opening: { while: 'before it was shown here', line: (names) => `Ended before it was shown here: ${names}` },
  loaded: { while: 'while this window was loading', line: (names) => `Ended while this window was loading: ${names}` },
  crashed: { while: 'while this window was down', line: (names) => names ? `This window crashed. Ended meanwhile: ${names}` : `This window crashed and was loaded again.${openSessions.size ? ' Its sessions went on.' : ''}` },
};

/**
 * Sessions of this window that ended while no page could show it. The one that was
 * on screen is there again with its last output, the others are marked in the list. After a start
 * the line of while-away.js counts them. It knows no terminals: those are named here. After a crash
 * one line names all of them, and that they ended is not said in the other (ended-unheard.js).
 */
function showEndedAway(ended, activeId, why = 'closed') {
  const shown = ended.find((s) => s.sessionId === activeId);
  if (shown && !openSessions.has(activeSessionId) && terminalArea.style.display !== 'none') {
    const { exitCode, signal, cols, rows } = shown;
    const how = signal ? `signal ${signal}` : `code ${exitCode ?? 0}`;
    showAdoptedCorpse(shown.sessionId, {
      history: shown.history, rows: shown.lines, projectPath: shown.projectPath, isPlainTerminal: shown.type === 'terminal', size: cols ? { cols, rows } : null,
      banner: `\x1b[?9l\x1b[?1000l\x1b[?1002l\x1b[?1003l\r\n\x1b[33m\u2500\u2500 ended ${AWAY[why].while} (${how}) \u2500\u2500\x1b[0m\r\n`,
    });
  }
  const others = ended.filter(({ sessionId }) => sessionId !== shown?.sessionId);
  const sessions = others.filter(({ type }) => type !== 'terminal');
  for (const { sessionId } of sessions) markUnread(sessionId);
  // The list was drawn before: those with a mark stand above the older ones. Also when the pointer happens to lie on the
  // list as the window comes, but not while the window is in use.
  if (sessions.length && why === 'opening') refreshSidebar({ reason: 'sessions' });
  else if (sessions.length) SidebarMotion.drawNow();
  const nameOf = ({ sessionId, type, projectPath }) => {
    if (type === 'terminal') return `Terminal in ${String(projectPath).split(/[\\/]/).pop()}`;
    const session = sessionMap.get(sessionId);
    return (session && SessionChains.nameOf(session)) || 'New session';
  };
  const names = (why === 'closed' ? others.filter(({ type }) => type === 'terminal') : ended).map(nameOf);
  if (!names.length && why !== 'crashed') return;
  const listed = names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');
  showStatusNote({ key: 'ended-away', text: AWAY[why].line(listed) });
}

/** Shows the session this window showed last time, unless the user is on something else by now. */
function showRestoredSession(sessionId) {
  // Another window may have taken it, or it may have ended, while the rest opened.
  const entry = openSessions.get(sessionId);
  if (!entry || entry.closed) return;
  const typing = document.activeElement && document.activeElement.matches('input, textarea, select');
  if (typing || openSessions.has(activeSessionId) || activeTaskView || terminalArea.style.display === 'none') return;
  const show = () => showSession(sessionId);
  if (globalThis.CardTexts) CardTexts.byItself(show); else show();
}

// Handle window resize. Each pane's own ResizeObserver sees most of these, and
// shares the timer with this. This one is for a change that moves no pane: the
// window going to a monitor with another scale factor.
window.addEventListener('resize', () => {
  if (gridViewActive) {
    for (const entry of openSessions.values()) fitWhenSettled(entry);
  } else if (activeSessionId && openSessions.has(activeSessionId)) {
    fitWhenSettled(openSessions.get(activeSessionId));
  }
});

// --- Tab switching ---
// The Sessions list still has the rows and the order of a search that a tab switch cleared.
let listWasSearched = false;
const tabShows = new Map(); // name of a tab → what shows it
/**
 * What a click on the tab does. 'projects' is the list of the projects that were made by hand, with the page of one:
 * the click on that tab opens the overview of all projects (projects-overview.js), and a row there leads here.
 * isUnder: a page comes over the terminals at once, so they are not shown first.
 */
function showTab(name, how) { tabShows.get(name)(how); }
document.querySelectorAll('.sidebar-tab').forEach(tab => {
  tab.addEventListener('click', () => (tab.dataset.tab === 'projects' ? window.ProjectsOverview.open() : showTab(tab.dataset.tab)));
  tabShows.set(tab.dataset.tab, ({ isUnder = false } = {}) => {
    const tabName = tab.dataset.tab;
    if (tabName === activeTab) { showLitTab(); return; } // lit-tab.js
    // Leaving the Projects tab takes its page, strip and pane with it —
    // otherwise the project chrome stays on screen under the next viewer.
    if (activeTab === 'projects' && typeof leaveProjectViews === 'function') leaveProjectViews();
    const leftTab = activeTab;
    activeTab = tabName;
    document.querySelectorAll('.sidebar-tab').forEach(t => {
      t.classList.toggle('active', t.dataset.tab === tabName);
      t.ariaCurrent = t.dataset.tab === tabName ? 'page' : null;
    });

    // The search belongs to its tab, and is back with it.
    if (searchMatchIds !== null) listWasSearched = true;
    if (typeof ListPlace !== 'undefined') ListPlace.keepQuery(leftTab, searchInput.value);
    forgetSearch();

    // Hide all sidebar content areas
    sidebarContent.style.display = 'none';
    if (projectsContent) projectsContent.style.display = 'none';
    statsContent.style.display = 'none';
    memoryContent.style.display = 'none';
    if (leftTab === 'changes') window.ChangesPage.hideTab();
    searchTitlesToggle.hidden = tabName === 'changes'; // it has no texts to leave out
    sessionFilters.style.display = 'none';
    window.ActiveTop?.paintSwitch();
    document.getElementById('sidebar-countline').hidden = tabName !== 'sessions';
    searchBar.style.display = 'none';
    showNoteGraphButton(tabName === 'memory');
    showNoteKinds(tabName === 'memory');

    if (tabName === 'sessions') {
      sessionFilters.style.display = '';
      searchBar.style.display = '';
      searchInput.placeholder = SEARCH_SESSIONS;
      sidebarContent.style.display = '';
      if (!isUnder) showTerminalsAgain(); // lit-tab.js
      // Catch up on changes that happened while on another tab
      SidebarMotion.seenAgain();
      if (projectReload.pending()) loadProjects({ resort: listWasSearched });
      else if (listWasSearched) refreshSidebar({ resort: true });
      else showSessionsFound(); // leaving the tab emptied the line
      listWasSearched = false;
    } else if (tabName === 'projects') {
      // The Projects tab shares the main area with Sessions: the same grid,
      // the same active terminal, wrapped in the project strip and pane.
      searchBar.style.display = '';
      searchInput.placeholder = 'Search projects…';
      if (projectsContent) projectsContent.style.display = '';
      if (projectReload.pending()) {
        // The lists can take a while, and it would lie over the session the user went to meanwhile.
        const stillWanted = takeViewTurn(); // view-turn.js
        loadProjects().then(() => { if (stillWanted() && typeof showProjectHome === 'function') showProjectHome(); });
      } else {
        if (typeof renderProjectList === 'function') renderProjectList();
        if (typeof showProjectHome === 'function') showProjectHome();
      }
    } else if (tabName === 'changes') {
      searchBar.style.display = '';
      searchInput.placeholder = 'Search changes…';
      window.ChangesPage.showTab();
    } else if (tabName === 'stats') {
      statsContent.style.display = '';
      // Immediately show stats viewer in main area
      hideAllViewers();
      placeholder.style.display = 'none';
      terminalArea.style.display = 'none';
      statsViewer.style.display = 'flex';
      loadStats();
    } else if (tabName === 'memory') {
      searchBar.style.display = '';
      searchInput.placeholder = 'Search notes and sessions…';
      memoryContent.style.display = '';
      loadMemories();
    }
    window.SearchIn?.paint();
    if (tabName === 'memory' && (leftTab === 'projects' || window.ProjectsOverview?.isOpen() || window.ChangesPage?.isOpen())) showPaneAfterProject();
    // The notes are read anew each time: a search there starts over.
    const query = typeof ListPlace !== 'undefined' && (tabName === 'sessions' || tabName === 'projects') ? ListPlace.queryOf(tabName) : '';
    if (query) {
      searchInput.value = query;
      searchBar.classList.add('has-query');
      runSearch();
    }
    window.FirstStart?.show();
    // Not opened with its button, which would have the keyboard, but from the quick switcher.
    if (tabName !== 'sessions') window.keyboardSomewhere?.();
  });
});

// The notes & viewer helpers → plans-memory-view.js


// Grid view → grid-view.js
// Initialize grid observers now that DOM refs are ready
initGridObservers();
startViewHistory();

// JSONL viewer (renderJsonlText, formatDuration, makeCollapsible, renderJsonlEntry, showJsonlViewer) → jsonl-viewer.js

// Stats view (loadStats, buildUsageSection, buildDailyBarChart, buildHeatmap, calculateStreak, buildStatsSummary) → stats-view.js

// Memory viewer → plans-memory-view.js


// Dialogs (resolveDefaultSessionOptions, forkSession, showNewSessionPopover,
// showNewSessionDialog, showResumeSessionDialog, showAddProjectDialog, launchTerminalSession) → dialogs.js


// --- Sidebar toggle ---
{
  const sidebar = document.getElementById('sidebar');
  const collapseBtn = document.getElementById('sidebar-collapse-btn');
  const expandBtn = document.getElementById('sidebar-expand-btn');

  // The button that was pressed is gone afterwards: the other one takes the keyboard.
  collapseBtn.addEventListener('click', () => { sidebar.classList.add('collapsed'); expandBtn.focus(); });
  expandBtn.addEventListener('click', () => { sidebar.classList.remove('collapsed'); collapseBtn.focus(); });
}

// --- Sidebar resize ---
{
  const sidebar = document.getElementById('sidebar');
  const handle = document.getElementById('sidebar-resize-handle');
  // The same as #sidebar's min-width in style.css: 250 px on screen at a UI scale of 135%.
  const SIDEBAR_MIN_WIDTH = 185;
  let dragging = false;

  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    dragging = true;
    handle.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  });

  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const width = Math.min(600, Math.max(SIDEBAR_MIN_WIDTH, e.clientX));
    sidebar.style.width = width + 'px';
  });

  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    // Refit active terminal
    if (!gridViewActive && activeSessionId && openSessions.has(activeSessionId)) {
      const entry = openSessions.get(activeSessionId);
      safeFit(entry);
    }
    // Save sidebar width to settings
    const width = parseInt(sidebar.style.width);
    if (width) window.api.mergeSetting('global', { sidebarWidth: width });
  });
}

{
  // Global keyboard shortcuts (covers non-terminal focus)
  // When a terminal is focused, xterm's customKeyEventHandler fires first and sets
  // e._handled to prevent the document listener from double-firing the same action.
  document.addEventListener('keydown', (e) => {
    if (e._handled) return;
    // Which keys these are: app-keys.js. The quick switcher and the next session that needs you.
    if (handleQuickSwitchKey(e)) return;
    // History lies over the page, also while the focus is on neither. Its Escape has a listener of its own.
    if (typeof historyPanel !== 'undefined' && historyPanel) return;
    // New Scratch session (view-menu.js)
    if (window.ViewMenu?.handleScratchKey(e)) return;
    // Grid, new window and others (WINDOW_SHORTCUTS in grid-view.js)
    if (handleWindowShortcut(e)) return;
    // Back and Forward (view-history.js)
    if (handleViewHistoryKey(e)) return;
    // Session navigation
    handleSessionNavKey(e);
  });
}

// Ctrl+wheel over a terminal changes the terminal font size, in every window.
// Capturing, so that the terminal under the pointer does not scroll as well.
terminalsEl.addEventListener('wheel', (e) => {
  if (terminalFont.onWheel(e)) { e.preventDefault(); e.stopPropagation(); }
}, { capture: true, passive: false });
window.api.onSettingsChanged?.(patch => {
  useSettings(patch);
  if (window.speech) window.speech.settingsChanged();
  refreshSidebar();
});
AppKeys.onChange(() => refreshSidebar()); // its tooltips name keys
window.api.onTerminalFontChanged?.(settings => terminalFont.apply(settings));

// Warm up xterm.js renderer so first terminal open is fast
setTimeout(() => {
  const warmEl = document.createElement('div');
  warmEl.style.cssText = 'position:absolute;left:-9999px;width:400px;height:200px;';
  document.body.appendChild(warmEl);
  const warmTerm = new Terminal({ cols: 80, rows: 10 });
  const warmFit = new FitAddon.FitAddon();
  warmTerm.loadAddon(warmFit);
  warmTerm.open(warmEl);
  warmTerm.write(' ');
  requestAnimationFrame(() => {
    warmTerm.dispose();
    warmEl.remove();
  });
}, 100);


// --- Init: restore settings ---
(async () => {
  const global = await window.api.getSetting('global');
  if (global) {
    if (global.sidebarWidth) {
      document.getElementById('sidebar').style.width = global.sidebarWidth + 'px';
    }
    useSettings(global);
    terminalFont.apply(global);
  }
})();

// Learn our own window id before anything that depends on ownership renders.
// A window that does not know its own id cannot tell "my session" from "a
// session another window is showing", and would happily steal it back.
const windowIdentityReady = (async () => {
  try {
    const info = await window.api.getWindowInfo();
    myWindowId = info && info.windowId != null ? info.windowId : null;
    knownWindows = (info && info.windows) || [];
    if (myWindowId != null) window.ListViews?.knowWindow(myWindowId, knownWindows);
    const owners = await window.api.getSessionOwners();
    for (const [sid, wid] of Object.entries(owners || {})) sessionOwners.set(sid, wid);
  } catch (e) {
    console.warn('[windows] could not resolve window identity', e);
  }
})();

initSessionDrag();

const crashedView = window.api.restoreAfterCrash().catch(() => null);
const initialViewReady = Promise.all([crashedView, loadProjects(), windowIdentityReady]).then(([crashed]) => {
  let opening;
  updateRunningIndicators();
  // Restore grid view preference before opening sessions so they enter grid mode
  if (sessionStorage.getItem('gridViewActive') === '1') {
    showGridView();
  }
  // Restore active session after reload — but never one another window is
  // currently displaying, or a reload here would silently steal it from there.
  if (crashed) {
    opening = reattachAfterCrash(crashed);
  } else if (activeSessionId && !openSessions.has(activeSessionId)) {
    if (isOwnedElsewhere(activeSessionId)) {
      setActiveSession(null);
      refreshSidebar(); // the list was drawn with its row marked
    } else {
      const session = sessionMap.get(activeSessionId);
      const open = () => openSession(session);
      if (session) opening = globalThis.CardTexts ? CardTexts.byItself(open) : open();
    }
  }
  // Reattach to the task log this window was showing before the reload. It runs
  // after the session restore above and returns early when activeSessionId is
  // set, so a restored session always wins the pane; it also needs the task
  // hydration loadProjects() just awaited, or findProject() would not know the
  // saved label and it would silently decline to restore anything.
  if (typeof restoreActiveTaskView === 'function') {
    Promise.resolve(restoreActiveTaskView()).catch(e => console.warn('[task] could not restore task log', e));
  }
  return opening;
});
// Those that main gave to this window before the page knew which one it is.
initialViewReady.catch(() => {}).then(() => {
  for (const [sessionId, windowId] of sessionOwners) if (windowId === myWindowId && isNotShown(sessionId)) setTimeout(showOwnSession, OWN_SESSION_MS, sessionId);
});

// The bar, and the list of what this window reopens (session-restore-runner.js).
// After the view above, so that a session kept through a reload is back first.
const sessionRestore = startSessionRestore({
  api: window.api,
  container: document.body,
  ready: initialViewReady.catch(e => console.warn('[startup] the last view could not be restored', e)),
  openOne: openRestoredSession,
  showActive: showRestoredSession,
  wait: (ms) => new Promise(resolve => setTimeout(resolve, ms)),
  say: (text, action) => showStatusNote({ key: 'not-reopened', error: true, text, action }),
});

// Live-reload sidebar when filesystem changes are detected
window.api.onProjectsChanged((reason, sessions) => {
  activityPatch.note(sessions);
  projectReload.changed(reason);
});
document.addEventListener('visibilitychange', projectReload.resume);

// Status bar
let activityTimer = null;

/** What there is altogether, for the tooltip of the line above the list. */
function totalsText() {
  const totalSessions = cachedAllProjects.reduce((n, p) => n + p.sessions.length, 0);
  const totalProjects = cachedAllProjects.length;
  const running = activePtyIds.size;
  const parts = [];
  if (running > 0) parts.push(`${running} running`);
  parts.push(`${totalSessions} session${totalSessions === 1 ? '' : 's'}`);
  // `cachedAllProjects` counts FOLDERS; a project is a tree node that may span
  // several of them, so the two are listed separately rather than one being
  // relabelled as the other.
  parts.push(`${totalProjects} folder${totalProjects === 1 ? '' : 's'}`);
  const projectCount = (cachedProjectTreeAll?.projects || []).filter(p => p.status === 'active').length;
  if (projectCount > 0) parts.push(`${projectCount} project${projectCount === 1 ? '' : 's'}`);
  return parts.join(' \u00b7 ');
}

window.api.onStatusUpdate((text, type) => {
  if (activityTimer) clearTimeout(activityTimer);
  statusBarActivity.textContent = text;
  statusBarActivity.className = type === 'done' ? 'status-done' : '';
  if (!text || type === 'done') {
    activityTimer = setTimeout(() => {
      statusBarActivity.textContent = '';
      statusBarActivity.className = '';
    }, type === 'done' ? 3000 : 0);
  }
});

// --- Auto-update status + toast ---
const statusBarUpdater = document.getElementById('status-bar-updater');
let updaterStatusTimer = null;
function setUpdaterStatus(text, duration) {
  if (updaterStatusTimer) clearTimeout(updaterStatusTimer);
  statusBarUpdater.textContent = text;
  if (duration) {
    updaterStatusTimer = setTimeout(() => { statusBarUpdater.textContent = ''; }, duration);
  }
}
const updaterHandler = (type, data) => {
  switch (type) {
    case 'checking':
      setUpdaterStatus('Checking for updates…');
      break;
    case 'update-available':
      setUpdaterStatus(`Downloading v${data.version}…`);
      break;
    case 'update-not-available':
      setUpdaterStatus('Up to date', 3000);
      break;
    case 'download-progress':
      setUpdaterStatus(`Updating… ${Math.round(data.percent)}%`);
      break;
    case 'update-downloaded': {
      const ready = () => setUpdaterStatus(`v${data.version} ready — restart to update`);
      const dismissed = localStorage.getItem('update-dismissed');
      if (dismissed === data.version) { ready(); return; }
      setUpdaterStatus(''); // the line beside it says so
      const toast = document.getElementById('update-toast');
      const msg = document.getElementById('update-toast-msg');
      msg.innerHTML = `v${escapeHtml(data.version)} is ready (<a href="https://github.com/doctly/switchboard/releases" target="_blank" class="update-notes-link">release notes</a>)`;
      msg.title = data.releaseName || '';
      toast.classList.remove('hidden');
      logShown('notice of an update');
      document.getElementById('update-restart-btn').onclick = () => window.api.updaterInstall();
      document.getElementById('update-dismiss-btn').onclick = () => {
        toast.classList.add('hidden');
        ready();
        localStorage.setItem('update-dismissed', data.version);
      };
      break;
    }
    case 'error':
      setUpdaterStatus('Update failed. Try again in Settings', 10000);
      break;
  }
};
window.api.onUpdaterEvent(updaterHandler);

// --- Quota gauges in status bar ---
// One bar per limit window the usage API reports — a 5-hour session window, a
// weekly all-models window, and a weekly window per model. Which one bites
// first varies, and the 5-hour is usually the emptiest while resetting within
// the day, so showing a single window would read as "plenty left" while a
// weekly one is the one actually running out. Rows come from the API
// self-describing, so a newly launched model gets a bar without a code change.
const quotaGaugeEl = document.getElementById('status-bar-quota');

// Full labels ("Week (all models)") are too long for a status bar; the tooltip
// carries them in full.
function shortQuotaLabel(row) {
  if (row.kind === 'session') return '5h';
  if (row.kind === 'weekly_all') return 'Week';
  return row.model || row.label;
}

function buildQuotaBar(row) {
  const wrap = document.createElement('span');
  wrap.className = 'quota-item';

  const label = document.createElement('span');
  label.className = 'quota-label';
  label.textContent = shortQuotaLabel(row);
  wrap.appendChild(label);

  const track = document.createElement('span');
  track.className = 'quota-track';
  const fill = document.createElement('span');
  const pct = row.percent;
  fill.className = 'quota-fill' + (pct >= 80 ? ' quota-high' : pct >= 60 ? ' quota-mid' : '');
  fill.style.width = Math.min(Math.max(pct, 1), 100) + '%';
  track.appendChild(fill);
  wrap.appendChild(track);

  const pctEl = document.createElement('span');
  pctEl.className = 'quota-pct';
  pctEl.textContent = pct + '%';
  wrap.appendChild(pctEl);

  wrap.title = `${row.label}: ${pct}%` + (row.reset ? ` \u2014 resets ${row.reset}` : '');
  return wrap;
}

// Non-quota chips that sit alongside the bars: things the account cannot be
// seen anywhere else on this machine when the member dashboard is unavailable.
function buildStateChip({ text, title, tone }) {
  const el = document.createElement('span');
  el.className = 'quota-chip' + (tone ? ' quota-chip-' + tone : '');
  el.textContent = text;
  el.title = title || text;
  return el;
}

function billingChips(usage) {
  const chips = [];
  const b = usage && usage.billing;

  if (usage && usage._verdict === 'unknown') {
    chips.push(buildStateChip({
      text: usage._reason === 'http_429' ? 'Usage: asked too often' : 'Usage: not known',
      title: 'Your usage could not be read. That does not mean that nothing was used.',
      tone: 'warn',
    }));
  }

  if (b && b.canBill) {
    // extra_usage.is_enabled === true means crossing the plan limit bills
    // rather than blocking. Worth stating plainly and permanently.
    chips.push(buildStateChip({
      text: b.capVisible ? 'overage: capped' : 'overage: uncapped',
      title: b.capVisible
        ? `Extra usage is on, with a visible limit (${b.caps.join(', ')}).`
        : 'Extra usage is on, and no spending limit can be seen: past the limit of the plan, '
          + 'Claude goes on and it costs money. '
          + (b.canToggle ? '' : 'You cannot turn it off with this account. ')
          + (b.dashboardAvailable ? '' : 'You cannot see with this account what it cost.'),
      tone: b.capVisible ? 'ok' : 'bad',
    }));
  }

  // Only a reading with numbers says what comes next.
  if (usage && usage.ahead && window.PlanUse) chips.unshift(buildStateChip({ ...window.PlanUse.aheadChip(usage.ahead, Date.now()), tone: usage.ahead.kind === 'reached' ? 'bad' : 'warn' }));

  if (usage && usage.tokenExpiresAtMs) {
    const leftMs = usage.tokenExpiresAtMs - Date.now();
    if (leftMs < 45 * 60 * 1000) {
      chips.push(buildStateChip({
        text: leftMs <= 0 ? 'sign-in expired' : `sign-in: ${Math.max(1, Math.round(leftMs / 60000))} min left`,
        title: leftMs <= 0
          ? 'The sign-in to Claude has expired, so your usage cannot be read. The next session you use renews it.'
          : 'After that your usage cannot be read until a session renews the sign-in to Claude.',
        tone: leftMs <= 0 ? 'bad' : 'warn',
      }));
    }
  }

  if (usage && usage.schemaChanged) {
    chips.push(buildStateChip({
      text: 'Usage may be wrong',
      title: 'Anthropic changed how it reports usage. The percentages may belong to other limits than before.',
      tone: 'warn',
    }));
  }

  return chips;
}

// A sign-in that is missing or was refused usually clears within a minute, when
// the CLI has written a new token, so it is looked at again before the next poll.
const USAGE_SIGN_IN_RECHECK_MS = 45 * 1000;
let usageRecheckTimer = null;

/** In a window that cannot be seen it waits until the window comes back. */
function recheckUsage() {
  if (document.hidden) document.addEventListener('visibilitychange', recheckUsage, { once: true });
  else refreshQuotaGauge();
}

const isUsageSignInReason = (reason) => reason === 'http_401' || reason === 'no_token';

async function refreshQuotaGauge() {
  clearTimeout(usageRecheckTimer);
  try {
    const usage = await window.api.getUsage();
    clearTimeout(usageRecheckTimer);
    if (isUsageSignInReason(usage?._reason)) usageRecheckTimer = setTimeout(recheckUsage, USAGE_SIGN_IN_RECHECK_MS);
    // Prefer the API's self-describing rows; fall back to the flat 5-hour keys.
    const rows = Array.isArray(usage?.limits) && usage.limits.length
      ? usage.limits
      : (usage?.session !== undefined
        ? [{ kind: 'session', label: 'Five hours', percent: usage.session, reset: usage.sessionReset }]
        : []);
    const chips = billingChips(usage);

    // get-usage deliberately reports "I don't know" rather than "0% used", and
    // the renderer used to throw that away and hide the whole bar. A rate limit
    // then looked exactly like a broken feature — which is how it was reported.
    if (usage && usage._verdict === 'unknown') {
      showQuotaUnavailable(usage);
      return;
    }

    if (!rows.length && !chips.length) { quotaGaugeEl.style.display = 'none'; return; }

    quotaGaugeEl.replaceChildren(...rows.map(buildQuotaBar), ...chips);
    quotaGaugeEl.style.display = '';
  } catch (err) {
    // Never fail silently here. A status bar that simply vanishes is
    // indistinguishable from one that broke.
    showQuotaUnavailable({ _reason: 'exception', _detail: err && err.message });
  }
}

// Why the numbers are missing, in the few words a status bar has room for.
function quotaUnavailableText(usage) {
  switch (usage && usage._reason) {
    case 'http_429': return 'Usage: asked too often';
    case 'http_401': return 'Usage: sign-in expired';
    case 'no_token': return 'Usage: not signed in';
    case 'network':  return 'Usage: offline';
    default:         return 'Usage: not known';
  }
}

function showQuotaUnavailable(usage) {
  if (!quotaGaugeEl) return;
  const retry = usage && usage.retryAfterSeconds;
  const title = [
    'Your usage could not be read, so no number is shown.',
    usage && usage._reason === 'no_token' ? 'It belongs to a Claude subscription: type /login in a session to sign in.' : '',
    usage && usage._detail ? usage._detail + '.' : '',
    retry ? 'Switchboard tries again in about ' + retry + ' s.'
      : isUsageSignInReason(usage && usage._reason) ? 'Switchboard looks for a new sign-in every 45 seconds.'
      : 'Switchboard tries again every 5 minutes.',
  ].filter(Boolean).join(' ');

  quotaGaugeEl.replaceChildren(buildStateChip({
    text: quotaUnavailableText(usage),
    title,
    tone: 'warn',
  }));
  quotaGaugeEl.style.display = '';
}
refreshQuotaGauge();
// "Plan usage" lives on these readings (plan-use.js): its early warning, and when a session that
// stopped at a limit goes on. So they go on in a window nobody sees while something uses the plan or waits for it.
const wakeUsage = whileVisible(refreshQuotaGauge, 5 * 60 * 1000, {
  keepsOn: () => [...sessionSignals.values()].some((s) => s.busy || s.work?.agents > 0 || s.limit),
});
window.api.onSessionSignals?.(() => wakeUsage());

// --- Global stop control -------------------------------------------------
//
// Stops every scheduled Claude task and kills any that are running. The state
// lives in a file (%LOCALAPPDATA%\switchboard-driver\HALT), so it survives a
// restart and can be set by something other than this button — a script, or a
// synced folder from a phone. That is the point of a kill switch: it must not
// depend on this window being responsive.
const stopEl = document.getElementById('status-bar-stop');

let stopState = { halted: { halted: false, reason: null }, degraded: false, survivors: [] };
// A short-lived line describing what the last action actually did. Without
// this, pressing Stop with nothing running produces no visible effect beyond
// the banner, which reads as an unresponsive control.
let stopOutcome = null;   // { text, tone, untilMs }
let stopOutcomeTimer = null;

function setStopOutcome(text, tone) {
  stopOutcome = { text, tone, untilMs: Date.now() + 7000 };
  if (stopOutcomeTimer) clearTimeout(stopOutcomeTimer);
  stopOutcomeTimer = setTimeout(() => { stopOutcome = null; renderStopControl(); }, 7000);
}

/** Known, and not only guessed: there is no scheduled task, and none is running. The quick switcher has the stop also then. */
const nothingToStop = () => typeof schedulesRead !== 'undefined' && schedulesRead && !cachedSchedules.length && !stopState.children?.length;

/** The list of scheduled tasks was read (schedules.js). The button is made anew only when it comes or goes: it may have the keyboard. */
function schedulesToStopChanged() {
  const halted = !!stopState.halted?.halted;
  if (!halted && !!document.getElementById('stop-tasks-btn') === nothingToStop()) renderStopControl();
}

function renderStopControl() {
  if (!stopEl) return;
  const halted = !!(stopState.halted && stopState.halted.halted);
  stopEl.replaceChildren();
  stopEl.classList.toggle('is-stopped', halted);

  const outcome = (stopOutcome && stopOutcome.untilMs > Date.now()) ? stopOutcome : null;

  if (!halted) {
    if (nothingToStop()) {
      if (outcome) stopEl.appendChild(buildStopOutcome(outcome));
      return;
    }
    // Deliberately quiet: it is not the thing you should be looking at when
    // nothing is wrong.
    const btn = document.createElement('button');
    btn.id = 'stop-tasks-btn';
    btn.className = 'stop-btn';
    btn.textContent = 'Stop scheduled tasks';
    btn.title = 'Stop every scheduled task, also the ones that run now.\n'
      + 'They stay stopped, after a restart too, until you press Resume.';
    btn.addEventListener('click', engageStop);
    stopEl.appendChild(btn);
    if (outcome) stopEl.appendChild(buildStopOutcome(outcome));
    return;
  }

  const label = document.createElement('span');
  label.className = 'stop-banner';
  label.textContent = 'Scheduled tasks stopped';
  // Say *why* on the surface. A stop that outlives the session that set it is
  // otherwise a mystery on the next launch.
  if (stopState.halted.reason && stopState.halted.reason !== 'stopped from the status bar') {
    label.textContent += ` \u00b7 ${stopState.halted.reason}`;
  }
  label.title = stopState.halted.reason
    ? `Reason: ${stopState.halted.reason}`
    : 'No scheduled task starts until you press Resume.';
  stopEl.appendChild(label);

  // A process we could not kill is the one case that has to be loud — the
  // alternative is reporting a clean stop while something is still running.
  if (stopState.degraded && (stopState.survivors || []).length) {
    const warn = document.createElement('span');
    warn.className = 'stop-banner stop-banner-degraded';
    warn.textContent = `${stopState.survivors.length} still running`;
    warn.title = 'These processes did not stop:\n'
      + stopState.survivors.map(s => `pid ${s.pid}${s.commandLine ? ' — ' + s.commandLine : ''}`).join('\n');
    stopEl.appendChild(warn);
  }

  const resume = document.createElement('button');
  resume.className = 'stop-btn stop-btn-resume';
  resume.textContent = 'Resume';
  resume.title = 'Let scheduled tasks run again.';
  resume.addEventListener('click', clearStop);
  stopEl.appendChild(resume);

  if (outcome) stopEl.appendChild(buildStopOutcome(outcome));
}

function buildStopOutcome(outcome) {
  const el = document.createElement('span');
  el.className = 'stop-outcome' + (outcome.tone ? ' stop-outcome-' + outcome.tone : '');
  el.textContent = outcome.text;
  el.title = outcome.text;
  return el;
}

async function engageStop() {
  // No confirmation on the way in. A stop control that asks "are you sure" is a
  // worse stop control, and the action is recoverable via Resume.
  const btn = document.getElementById('stop-tasks-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Stopping\u2026'; }

  // Read the registry immediately before halting, so the outcome line can be
  // specific about what was actually killed rather than guessing from a cached
  // count. One extra round-trip on a click nobody makes often.
  let wasRunning = 0;
  try {
    const pre = await window.api.getDriverStatus();
    wasRunning = (pre && pre.children ? pre.children : []).length;
  } catch { wasRunning = -1; }

  let res;
  try {
    res = await window.api.haltDriver('stopped from the status bar');
    if (res && res.degraded) {
      stopState = { ...stopState, degraded: true, survivors: res.survivors || [] };
    }
  } catch (err) {
    console.error('[stop] halt failed:', err);
    setStopOutcome('the scheduled tasks could not be stopped: try again', 'bad');
    if (btn) { btn.disabled = false; btn.textContent = 'Stop scheduled tasks'; }
    renderStopControl();
    return;
  }

  const survivors = (res && res.survivors ? res.survivors : []).length;
  const unsure = (res && res.kept ? res.kept : []).length;
  if (survivors) {
    setStopOutcome(`${survivors} process${survivors === 1 ? '' : 'es'} did not stop`, 'bad');
  } else if (unsure) {
    setStopOutcome(`${unsure} process${unsure === 1 ? '' : 'es'} could not be checked in time and may still run: stop again`, 'bad');
  } else if (wasRunning < 0) {
    setStopOutcome('stopped', 'ok');
  } else if (wasRunning === 0) {
    // The common case, and the one that previously looked like a no-op.
    setStopOutcome('stopped \u2014 nothing was running', 'ok');
  } else {
    setStopOutcome(`stopped \u2014 ${wasRunning} ${wasRunning === 1 ? 'was' : 'were'} running`, 'ok');
  }

  await refreshStopState();
}

async function clearStop() {
  // Confirmation belongs on the way OUT. Engaging a stop is the safe direction;
  // lifting one is not, so it should not be a single stray click.
  const reason = stopState.halted && stopState.halted.reason;
  const alive = (stopState.survivors || []).length;
  const msg = [reason && `Why they were stopped: ${reason}`, alive && `${alive} of the processes stopped last time may still run.`].filter(Boolean).join('\n');
  if (!await confirmDialog(msg, { title: 'Let scheduled tasks run again?', confirm: 'Resume' })) return;
  try {
    await window.api.clearDriverHalt();
    setStopOutcome('scheduled tasks may run again', 'ok');
  } catch (err) {
    console.error('[stop] clear failed:', err);
    setStopOutcome('the scheduled tasks could not be resumed: try again', 'bad');
  }
  await refreshStopState();
}

async function refreshStopState({ onlyChanges = false } = {}) {
  const shown = () => JSON.stringify([stopState.halted, stopState.degraded, stopState.survivors]);
  const before = shown();
  try {
    const s = await window.api.getDriverStatus();
    stopState = {
      halted: s.halted || { halted: false, reason: null },
      // A fresh status read cannot know about survivors from a previous halt in
      // another window, so keep what the broadcast told us while still halted.
      degraded: s.halted && s.halted.halted ? stopState.degraded : false,
      survivors: s.halted && s.halted.halted ? stopState.survivors : [],
      children: s.children || [],
    };
  } catch {
    // Leave the last known state rather than implying "not stopped".
  }
  if (onlyChanges && shown() === before) return;
  renderStopControl();
}

// Instant across every window: main broadcasts on halt and on clear.
if (typeof window.api.onDriverHalted === 'function') {
  window.api.onDriverHalted(payload => {
    if (payload) {
      stopState = {
        halted: payload.halted || { halted: false, reason: null },
        degraded: !!payload.degraded,
        survivors: payload.survivors || [],
      };
    }
    renderStopControl();
    // A process you deliberately stopped should not still be running.
    if (stopState.halted && stopState.halted.halted && window.api.speechShutdown) {
      window.api.speechShutdown().catch(() => {});
    }
  });
}

renderStopControl();
refreshStopState();
// Catches a HALT file written by something other than this UI. Slower than the
// broadcast on purpose — this is a fallback, not the primary path. A window
// that comes back asks at once: nobody may think that tasks run when they do not.
whileVisible(() => refreshStopState({ onlyChanges: true }), 60 * 1000, { always: true });
// A click on it opens Plan usage (plan-use.js).

// --- Initialize file panel (MCP bridge UI) ---
if (typeof initFilePanel === 'function') initFilePanel();
