// open-failure.js: what the window shows when a session's terminal could not be
// opened: the reason in place of the terminal, with Retry.
//
// The failed session keeps its entry in openSessions, marked closed, with
//   entry.openFailure = { options, known, projectPath, busy, panel }
// so that Retry asks for the same launch again. What a first start was meant to
// do (a prompt, a fork, a project) is with its pending entry (relaunch-options.js).
//
// On Windows main answers before it knows whether the program came (pty-spawn.js).
// Until then the entry holds what a failure needs:
//   entry.startedWith    { options, known, projectPath }, as above
//   entry.onNotStarted   (error) => tells who started it in the background; called once
//
// Depends on globals: openSessions, pendingSessions, activeSessionId, activePtyIds,
// gridViewActive, pollActiveSessions, refreshSidebar (app.js), showSession, flushTerminalBuffer (terminal-manager.js),
// dropUnopened, openSession (app.js), settleElsewhere (session-elsewhere.js),
// resolveDefaultSessionOptions, showResumeSessionDialog (dialogs.js), RelaunchOptions (relaunch-options.js),
// showJsonlViewer (jsonl-viewer.js), setSessionMcpActive (file-panel.js), showStatusNote (status-note.js), pathBasename (projects-view.js)

/**
 * The open-terminal call. A call that rejects is an answer too: { ok: false, error }.
 * A session that starts gets the size of its terminal with it.
 */
async function askForTerminal(sessionId, projectPath, isNew, options) {
  try {
    const entry = openSessions.get(sessionId);
    const result = await window.api.openTerminal(sessionId, projectPath, isNew, options, entry && sizeToStartWith(entry));
    if (result?.size && openSessions.get(sessionId) === entry) takeStartSize(entry, result.size);
    if (result?.noWorktree) noteNoWorktree(projectPath);
    return result;
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

/** The settings ask for a worktree, and main has left it out: the folder is in no git repository. */
function noteNoWorktree(projectPath) {
  showStatusNote({ key: 'no-worktree', text: `No worktree, not a git repository: ${pathBasename(projectPath)}`, ms: 12000 });
}

function openFailureReason(error) {
  const text = String(error || '').replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
  if (/^session ended before it could be adopted$/.test(text)) return 'It ended while this window was loading.';
  const spawn = /^The terminal could not be started: ([\s\S]*)$/.exec(text);
  if (spawn) return `The terminal could not be started: ${spawn[1]}`;
  return text || 'Switchboard gave no reason.';
}

/**
 * The options a stopped session is asked for with. One whose first start failed
 * gets that start again: its fork, first prompt or project (relaunch-options.js).
 *   chosen   what the user has just chosen in the Resume dialog, or null: the
 *            folder's settings as they are now, and what was chosen for it before
 */
async function sessionStartOptions(sessionId, projectPath, chosen) {
  const now = chosen || await resolveDefaultSessionOptions({ projectPath }, sessionId);
  return RelaunchOptions.again(pendingSessions.get(sessionId)?.launch, now, chosen);
}

/**
 *   options       what was chosen for it in the Resume dialog: Retry keeps it
 *   known         what Retry tells main on top of the settings
 *   projectPath   where it was to start
 *   focus         false: the view stays where it is, and the caller says that it
 *                 did not start (the notice of a schedule, the bar of the restore)
 */
function sessionOpenFailed(entry, error, { options = null, known = null, projectPath = entry.session.projectPath, focus = true } = {}) {
  const { sessionId } = entry.session;
  entry.closed = true;
  // Dismissed or closed while the answer was on its way.
  if (openSessions.get(sessionId) !== entry) return;
  if (entry.openFailure) entry.openFailure.panel.remove();
  entry.openFailure = { options, known, projectPath, busy: false, panel: buildOpenFailurePanel(entry, openFailureReason(error)) };
  entry.element.appendChild(entry.openFailure.panel);
  const pending = pendingSessions.get(sessionId);
  if (pending) pending.exited = true;
  refreshSidebar(); // the row was drawn as a running one
  if (!focus) return;
  showSession(sessionId);
  focusOpenFailure(entry);
}

/** The program of a session that main had already answered ok for did not start. The view stays where it is. */
function sessionNotStarted(entry, error) {
  const { session, onNotStarted } = entry;
  const typing = entry.element.contains(document.activeElement);
  // Its schedule has no run yet: the one that Retry starts is it.
  const launch = pendingSessions.get(session.sessionId)?.launch;
  if (launch && session.scheduleId) launch.options.scheduleId = session.scheduleId;
  sessionOpenFailed(entry, error, { ...entry.startedWith, focus: false });
  if (typing) focusOpenFailure(entry);
  // The terminal has the reason as text. The panel says it, and after a Retry
  // that works it would stand above the session.
  flushTerminalBuffer(session.sessionId);
  entry.terminal.write('\x1bc');
  entry.onNotStarted = null;
  if (onNotStarted) onNotStarted(error);
}

/** The panel takes the keyboard, so Tab reaches Retry and nothing is typed into a dead terminal. */
function focusOpenFailure(entry) {
  const panel = entry.openFailure?.panel;
  // One of its buttons may have it: in the grid, that is what selects the card.
  if (panel && !panel.contains(document.activeElement)) panel.focus();
}

/** Gives the keyboard to the session on screen: its terminal, or the panel over it. */
function focusSessionView(entry) {
  if (entry.openFailure) focusOpenFailure(entry);
  else entry.terminal.focus();
}

/**
 * A click on the row of a session that failed to open. It is a retry with
 * options (Resume with options), and when the session runs by now: opened in
 * another window, it is attached here. Resolves like retryOpen.
 */
async function showOpenFailure(entry, options = null) {
  showSession(entry.session.sessionId);
  focusOpenFailure(entry);
  if (options || activePtyIds.has(entry.session.sessionId)) return retryOpen(entry, options);
}

/** Resolves to main's refusal when it did not open again. */
async function retryOpen(entry, newOptions = null) {
  const failure = entry.openFailure;
  if (!failure || failure.busy) return;
  failure.busy = true;
  const { session } = entry;
  const { sessionId } = session;
  const { projectPath, known } = failure;
  for (const btn of failure.panel.querySelectorAll('button')) btn.disabled = true;
  failure.panel.querySelector('.open-failure-retry').textContent = 'Opening…';
  const options = newOptions ? { ...failure.options, ...newOptions } : failure.options;
  let result;
  try {
    const isTerminal = session.type === 'terminal';
    const sent = isTerminal ? (session.cloud ? await window.CloudSessions.terminalOptions(session) : { type: 'terminal' }) : { ...await sessionStartOptions(sessionId, projectPath, options), ...known };
    entry.closed = false;
    result = await askForTerminal(sessionId, projectPath, isTerminal, sent);
  } catch (err) {
    result = { ok: false, error: String((err && err.message) || err) };
  }
  const onScreen = activeSessionId === sessionId;
  if (result.elsewhere) { // it runs in another program by now (session-elsewhere.js)
    dropUnopened(sessionId);
    if (!onScreen) return result;
    return settleElsewhere(session, result.elsewhere, (elsewhere) => openSession(session, { ...options, elsewhere }, { projectPath, restored: known }));
  }
  if (!result.ok) {
    sessionOpenFailed(entry, result.error, { options, known, projectPath, focus: onScreen });
    return result;
  }
  failure.panel.remove();
  entry.openFailure = null;
  entry.startedWith = { options, known, projectPath };
  const pending = pendingSessions.get(sessionId);
  if (pending) pending.exited = false;
  if (pending?.launch) RelaunchOptions.started(pending.launch);
  if (typeof setSessionMcpActive === 'function') setSessionMcpActive(sessionId, !!result.mcpActive);
  if (onScreen) showSession(sessionId);
  // The pane was fitted while there was no terminal to tell, and a fit that
  // changes nothing says nothing.
  window.api.resizeTerminal(session.sessionId, entry.terminal.cols, entry.terminal.rows);
  pollActiveSessions();
  refreshSidebar();
}

function buildOpenFailurePanel(entry, reason) {
  const { session } = entry;
  const pending = pendingSessions.get(session.sessionId);
  const isClaude = session.type !== 'terminal';
  const panel = document.createElement('div');
  panel.className = 'open-failure';
  panel.tabIndex = -1;
  panel.setAttribute('role', 'alert');
  const line = (className, text) => {
    const el = document.createElement('div');
    el.className = className;
    el.textContent = text;
    panel.appendChild(el);
    return el;
  };
  line('open-failure-title', isClaude ? 'This session did not open' : 'This terminal did not open');
  line('open-failure-reason', reason);
  const actions = line('open-failure-actions', '');
  const button = (className, label, onClick) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    actions.appendChild(btn);
  };
  button('open-failure-retry', 'Try again', () => retryOpen(entry));
  // Not for a session whose instructions came with the launch (hasTranscript:
  // "create scheduled task"): the settings form would put its own over them.
  if (isClaude && !pending?.launch?.options.hasTranscript) {
    button('', 'Change settings…', () => showResumeSessionDialog(session));
  }
  if (isClaude && !pending) {
    button('', 'Message history', () => showJsonlViewer(session));
  }
  window.FolderMoved?.offer(reason, button);
  return panel;
}
