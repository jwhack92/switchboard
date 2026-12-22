// This window's copy of main's signals (session-signals.js), and the one question
// its surfaces ask about a session. public/session-state.js answers it.
//
// Loaded before sidebar.js and app.js, and main can send a signal between two
// script tags, so their globals are looked up only when something is asked.

const sessionSignals = new Map();
let signalsDrawnKey = '';
const reportedScreens = new Map();    // sessionId -> the screen state last sent to main

async function refreshSessionSignals() {
  if (!window.api || typeof window.api.getSessionSignals !== 'function') return;
  let snapshot;
  try { snapshot = await window.api.getSessionSignals(); } catch { return; }
  if (!snapshot || typeof snapshot !== 'object') return;
  sessionSignals.clear();
  for (const [id, entry] of Object.entries(snapshot)) sessionSignals.set(id, entry);
  checkOwnedScreens();
  redrawIfStateChanged();
}

function applySessionSignal(sessionId, entry) {
  if (entry) sessionSignals.set(sessionId, entry);
  else sessionSignals.delete(sessionId);
  redrawIfStateChanged();
}

function stateForId(sessionId, nowMs = Date.now()) {
  const signals = sessionSignals.get(sessionId) || null;
  return SessionState.sessionStateOf({
    signals,
    // isSessionRunning is sidebar.js's, and reads what app.js makes.
    alive: !!(signals && signals.live) || (typeof activePtyIds !== 'undefined' && isSessionRunning(sessionId)),
    responseReady: typeof responseReadySessions !== 'undefined' && responseReadySessions.has(sessionId),
    nowMs,
  });
}

function stateForSession(session, nowMs = Date.now()) {
  return stateForId(session.sessionId, nowMs);
}

/** Everything a surface shows from the signals, so a change in it means a redraw. */
function signalsStateKey(nowMs = Date.now()) {
  return [...sessionSignals.keys()].sort().map((id) => {
    const st = stateForId(id, nowMs);
    const wf = st.workflows;
    return [id, st.state, st.word, st.longMinutes, st.waiting, wf ? `${wf.count}:${wf.finished}/${wf.started}` : ''].join(',');
  }).join('|');
}

function redrawIfStateChanged() {
  const key = signalsStateKey();
  if (key === signalsDrawnKey) return;
  signalsDrawnKey = key;
  if (typeof updateGridCardDots === 'function') updateGridCardDots();
  if (typeof projectsLoadedOnce !== 'undefined' && !projectsLoadedOnce) return;
  drawSignals();
}

// Twenty sessions at work change something several times a second. The first change
// shows at once, and those right after it together.
const SIGNALS_DRAW_GAP_MS = 1000;
let signalsDrawnAtMs = -Infinity;
let signalsDrawTimer = null;

function drawSignals() {
  if (signalsDrawTimer) return;
  const wait = signalsDrawnAtMs + SIGNALS_DRAW_GAP_MS - performance.now();
  if (wait > 0) {
    signalsDrawTimer = setTimeout(() => { signalsDrawTimer = null; drawSignals(); }, wait);
    return;
  }
  signalsDrawnAtMs = performance.now();
  // Nobody sees the lists: they are drawn when they are on screen again (project-reload.js).
  if (typeof projectReload !== 'undefined' && !projectReload.isOnScreen()) { projectReload.changed('sessions'); return; }
  // 'sessions': the project page patches itself and keeps what is being typed.
  if (typeof refreshSidebar === 'function') refreshSidebar({ reason: 'sessions' });
}

/** Every session main knows of, whatever this window's lists and filters show. */
function countedStates(nowMs = Date.now()) {
  return [...sessionSignals.keys()]
    .map((id) => ({ id, st: stateForId(id, nowMs) }))
    .filter(({ st }) => st.state !== '');
}

function inFront(sessionId, { activeSessionId, focused, visible }) {
  return sessionId === activeSessionId && focused && visible;
}

function isSessionInFront(sessionId) {
  return inFront(sessionId, {
    activeSessionId: typeof activeSessionId === 'undefined' ? null : activeSessionId,
    focused: document.hasFocus(),
    visible: document.visibilityState === 'visible',
  });
}

/**
 * Some prompts send no notification, and Esc makes no busy edge, so the window
 * that owns a terminal reads it while the title is idle. A state is sent when it
 * changes, and again while main's needs-you disagrees with it.
 */
function checkOwnedScreens() {
  const open = window._openSessions;
  const reader = window.PromptScreen;
  if (!open || !reader || typeof handoffScreenRead !== 'function') return;
  if (!window.api || typeof window.api.reportPromptScreen !== 'function') return;
  for (const id of [...reportedScreens.keys()]) if (!open.has(id)) reportedScreens.delete(id);
  for (const [id, view] of open) {
    const signals = sessionSignals.get(id);
    if (view.closed || !signals || !signals.live || signals.busy || signals.isTerminal) continue;
    let state;
    try {
      // The screen is behind while output waits. When it can't catch up now, the next check reads it.
      if (typeof catchUpTerminal === 'function' && !catchUpTerminal(id)) continue;
      state = reader.promptScreen(handoffScreenRead(id)).state;
    } catch { continue; }
    if (state === 'unknown') continue;
    const disagrees = signals.needsYou ? state !== 'question' : state === 'question';
    if (!disagrees && reportedScreens.get(id) === state) continue;
    reportedScreens.set(id, state);
    try {
      Promise.resolve(window.api.reportPromptScreen(id, state)).catch(() => reportedScreens.delete(id));
    } catch { reportedScreens.delete(id); }
  }
}

if (window.api) {
  window.api.onSessionSignals?.(applySessionSignal);
  // Main sends nothing for the id a session left, so it is dropped here.
  window.api.onSessionForked?.((oldId) => {
    sessionSignals.delete(oldId);
    return refreshSessionSignals();
  });
  window.api.onMainFault?.(() => refreshSessionSignals());
  // With nothing running in this window the first check is 30 s away.
  refreshSessionSignals();
}
