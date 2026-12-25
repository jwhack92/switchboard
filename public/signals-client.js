// This window's copy of what main keeps for all windows: the signals
// (session-signals.js), with the one question its surfaces ask about a session,
// which public/session-state.js answers; and the order of the projects.
//
// Loaded before sidebar.js and app.js, and main can send a signal between two
// script tags, so their globals are looked up only when something is asked.

const sessionSignals = new Map();
let signalsDrawnKey = '';
let alarmsDrawnKey = '';
let signalsRead = false;    // main has answered once
let needsYouKey = '';
const reportedScreens = new Map();    // sessionId -> the screen state last sent to main
const unknownQuestions = new Map();   // sessionId -> { part, sinceMs, told }: the unknown part of its question, since when, and whether main knows
const QUESTION_DRAWN_MS = 5000;

async function refreshSessionSignals() {
  if (!window.api || typeof window.api.getSessionSignals !== 'function') return;
  let snapshot;
  try { snapshot = await window.api.getSessionSignals(); } catch { return; }
  if (!snapshot || typeof snapshot !== 'object') return;
  sessionSignals.clear();
  for (const [id, entry] of Object.entries(snapshot)) sessionSignals.set(id, entry);
  // A page that was loaded again has its terminal on screen before it knows of any mark.
  if (!signalsRead) window.UnsentText?.seen();
  signalsRead = true;
  beginSessionNews();
  checkOwnedScreens();
  tellWhoNeedsYou();
  redrawIfStateChanged();
  window.TaskList?.signalled();
}

/** Also called by session-news.js, which loads later. */
function beginSessionNews() {
  if (signalsRead) window.SessionNews?.begin(alarmingStates());
}

function applySessionSignal(sessionId, entry) {
  const before = sessionSignals.get(sessionId);
  if (entry) sessionSignals.set(sessionId, entry);
  else sessionSignals.delete(sessionId);
  window.EndedTerminals?.signalChanged(sessionId, before, entry);
  // Started in another window: the next look at who runs is seconds away (app.js).
  if (entry?.live && typeof activePtyIds !== 'undefined' && !activePtyIds.has(sessionId) && typeof noteRunning === 'function') noteRunning(sessionId);
  tellWhoNeedsYou();
  redrawIfStateChanged();
  window.SidebarDetails?.signalled(sessionId);    // the details list what no row shows
  window.TaskList?.signalled(sessionId);          // and no row shows its tasks
  window.ActiveTop?.signalled?.(sessionId);       // nor the tokens of its workflows and which of its agents work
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

/** The session asked something, has no answer yet and is not set aside, whichever window shows it. */
function sessionNeedsYou(sessionId) {
  return SessionState.callsUser(sessionSignals.get(sessionId));
}

/** Since when it waits for an answer, or null. */
const needsYouSince = (sessionId) => sessionSignals.get(sessionId)?.needsYouSinceMs ?? null;

const isSessionSetAside = (sessionId) => SessionState.isSetAside(sessionSignals.get(sessionId));

/** All of them, in every window: for the count in the status bar and the list behind it (answer-outside.js). */
const idsNeedingYou = () => [...sessionSignals].filter(([, signals]) => SessionState.callsUser(signals)).map(([id]) => id);

function tellWhoNeedsYou() {
  const ids = idsNeedingYou();
  const key = ids.join();
  if (key === needsYouKey) return;
  needsYouKey = key;
  window.questionSound?.waitingChanged(ids);
  window.AnswerOutside?.waitingChanged(ids);    // it loads later, and asks once itself
}

function stateForSession(session, nowMs = Date.now()) {
  return stateForId(session.sessionId, nowMs);
}

/**
 * Everything a surface shows from the signals, so a change in it means a redraw.
 * With the ids that still run here and have no signal any more: one that leaves
 * them goes below the fold of the Sessions list.
 */
function signalsStateKey(nowMs = Date.now()) {
  const ending = typeof activePtyIds === 'undefined' ? [] : [...activePtyIds].filter((id) => !sessionSignals.has(id));
  return [...ending.sort(), ...[...sessionSignals.keys()].sort().map((id) => {
    const st = stateForId(id, nowMs);
    const wf = st.workflows;
    return [id, st.state, st.word, st.longMinutes, st.waiting, st.asideText, st.limitText, st.unsent ? 'unsent' : '', wf ? `${wf.count}:${wf.finished}/${wf.started}` : '', sessionSignals.get(id).remote ? 'remote' : '', st.agents].join(',');
  })].join('|');
}

function redrawIfStateChanged() {
  const key = signalsStateKey();
  if (key === signalsDrawnKey) return;
  signalsDrawnKey = key;
  if (typeof gitCommit !== 'undefined') gitCommit.sessionsChanged();
  if (typeof updateGridCardDots === 'function') updateGridCardDots();
  if (typeof activeSessionId !== 'undefined') window.RemoteLink?.showInHeader(activeSessionId);
  if (typeof activeSessionId !== 'undefined') window.ModelChoice?.showInHeader(activeSessionId);
  if (typeof projectsLoadedOnce !== 'undefined' && !projectsLoadedOnce) return;
  const alarming = alarmingStates();
  const alarms = alarming.map(({ id, st }) => `${id},${st.state},${st.word}`).sort().join('|');
  const atOnce = alarms !== alarmsDrawnKey;
  alarmsDrawnKey = alarms;
  if (atOnce) window.SessionNews?.alarms(alarming);
  // Twenty sessions at work change something several times a second.
  window.SidebarMotion?.drawSoon({ atOnce });
}

/** Every session main knows of, whatever this window's lists and filters show. */
function countedStates(nowMs = Date.now()) {
  return [...sessionSignals.keys()]
    .map((id) => ({ id, st: stateForId(id, nowMs) }))
    .filter(({ st }) => st.state !== '');
}

const alarmingStates = () => countedStates().filter(({ st }) => st.alarm);

/**
 * Some prompts send no notification, and Esc makes no busy edge, so the window
 * that owns a terminal reads it while no turn runs. A state is sent when it
 * changes, and again while main's needs-you disagrees with it.
 */
function checkOwnedScreens() {
  const open = window._openSessions;
  const reader = window.PromptScreen;
  if (!open || !reader || typeof handoffScreenRead !== 'function') return;
  if (!window.api || typeof window.api.reportPromptScreen !== 'function') return;
  for (const known of [reportedScreens, unknownQuestions]) for (const id of [...known.keys()]) if (!open.has(id)) known.delete(id);
  for (const [id, view] of open) {
    const signals = sessionSignals.get(id);
    if (view.closed || !signals || !signals.live || SessionState.mayBeInTurn(signals) || signals.isTerminal) continue;
    let state;
    try {
      // The screen is behind while output waits. When it can't catch up now, the next check
      // reads it. Nothing is announced when it has, so that check is asked for here.
      if (typeof catchUpTerminal === 'function' && !catchUpTerminal(id)) { checkSessionsSoon(); continue; }
      const read = handoffScreenRead(id);
      try { window.RemoteLink?.look(id, view, read); } catch (err) { console.warn('[remote-link]', err); }
      state = reader.promptScreen(read).state;
      tellUnknownQuestion(id, signals, state, { ...read, cols: view.terminal?.cols });
    } catch { continue; }
    if (state === 'unknown' || state === 'working') continue;
    const disagrees = signals.needsYou ? state !== 'question' : state === 'question';
    if (!disagrees && reportedScreens.get(id) === state) continue;
    reportedScreens.set(id, state);
    try {
      Promise.resolve(window.api.reportPromptScreen(id, state)).catch(() => reportedScreens.delete(id));
    } catch { reportedScreens.delete(id); }
  }
}

/**
 * A question that waits and is drawn in a form this app does not know: main
 * writes that to the log, once (session-answer.js). It has to look the same for
 * a while, for a check can see a box that is half drawn. Only the name of the part goes.
 */
function tellUnknownQuestion(id, signals, state, read) {
  const waits = signals.needsYou && (state === 'question' || state === 'unknown');
  const part = waits ? window.QuestionScreen?.unknownPart(read) : null;
  const known = unknownQuestions.get(id);
  if (!part) unknownQuestions.delete(id);
  else if (known?.part !== part) unknownQuestions.set(id, { part, sinceMs: Date.now(), told: false });
  else if (!known.told && Date.now() - known.sinceMs >= QUESTION_DRAWN_MS) {
    known.told = true;
    window.api.reportUnknownQuestion?.(id, part);
  }
  // Nothing changes on such a screen any more, so the look after that while is asked for here.
  if (part && !unknownQuestions.get(id).told) checkSessionsSoon();
}

let projectOrder = [];    // the folder of every project, in the order the user gave them

/** Answers whether the order changed. */
function takeProjectOrder(order) {
  if (!Array.isArray(order)) return false;
  const changed = order.join('\n') !== projectOrder.join('\n');
  projectOrder = order;
  return changed;
}

/** Tells main which projects there are, so that it finds a place for the new ones. */
async function syncProjects(projects) {
  try { takeProjectOrder(await window.api.syncProjectOrder(projects.map((p) => p.projectPath))); }
  catch (err) { console.error('[order] not synced:', err); }
}

if (window.api) {
  window.api.onProjectOrder?.((order) => {
    if (!takeProjectOrder(order) || (typeof projectsLoadedOnce !== 'undefined' && !projectsLoadedOnce)) return;
    if (typeof refreshSidebar === 'function') refreshSidebar({ reason: 'sessions' });
  });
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
