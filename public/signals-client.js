// This window's copy of main's signals (session-signals.js), and the one question
// its surfaces ask about a session. public/session-state.js answers it.
//
// Loaded before sidebar.js and app.js, and main can send a signal between two
// script tags, so their globals are looked up only when something is asked.

const sessionSignals = new Map();
let signalsDrawnKey = '';

async function refreshSessionSignals() {
  if (!window.api || typeof window.api.getSessionSignals !== 'function') return;
  let snapshot;
  try { snapshot = await window.api.getSessionSignals(); } catch { return; }
  if (!snapshot || typeof snapshot !== 'object') return;
  sessionSignals.clear();
  for (const [id, entry] of Object.entries(snapshot)) sessionSignals.set(id, entry);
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
    alive: !!(signals && signals.live) || (typeof isSessionRunning === 'function' && isSessionRunning(sessionId)),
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
  if (typeof projectsLoadedOnce !== 'undefined' && !projectsLoadedOnce) return;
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
