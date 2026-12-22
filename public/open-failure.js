// open-failure.js: what the window shows when a session's terminal could not be
// opened: the reason in place of the terminal, with Retry.
//
// The failed session keeps its entry in openSessions, marked closed, with
//   entry.openFailure = { isNew, options, busy, panel }
// so that Retry asks for the same launch again: a first prompt, a fork or a
// project that was part of it is still there.
//
// Depends on globals: openSessions, pendingSessions, activeSessionId, activePtyIds,
// gridViewActive, pollActiveSessions, refreshSidebar (app.js), showSession (terminal-manager.js),
// resolveDefaultSessionOptions, showResumeSessionDialog (dialogs.js),
// showJsonlViewer (jsonl-viewer.js), setSessionMcpActive (file-panel.js),
// showStatusNote, clearStatusNote (status-note.js), cleanDisplayName (utils.js)

/** The open-terminal call. A call that rejects is an answer too: { ok: false, error }. */
async function askForTerminal(sessionId, projectPath, isNew, options) {
  try {
    return await window.api.openTerminal(sessionId, projectPath, isNew, options);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

function openFailureReason(error) {
  const text = String(error || '').replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
  const gone = /^project directory no longer exists: ([\s\S]*)$/.exec(text);
  if (gone) return `The folder ${gone[1]} no longer exists.`;
  const spawn = /^Error spawning PTY: ([\s\S]*)$/.exec(text);
  if (spawn) return `The terminal could not be started: ${spawn[1]}`;
  return text || 'Switchboard gave no reason.';
}

/**
 *   isNew, options   what open-terminal was asked with. No options on a session
 *                    that is not new: the folder's settings, read again at Retry.
 *   focus            false for a scheduled launch: the view stays where it is
 *                    and the status bar says it.
 */
function sessionOpenFailed(entry, error, { isNew = false, options = null, focus = true } = {}) {
  const { session } = entry;
  const { sessionId } = session;
  entry.closed = true;
  // Dismissed or closed while the answer was on its way.
  if (openSessions.get(sessionId) !== entry) return;
  if (entry.openFailure) entry.openFailure.panel.remove();
  const reason = openFailureReason(error);
  entry.openFailure = { isNew, options, busy: false, panel: null };
  entry.openFailure.panel = buildOpenFailurePanel(entry, reason);
  entry.element.appendChild(entry.openFailure.panel);
  const pending = pendingSessions.get(sessionId);
  if (pending) pending.exited = true;
  refreshSidebar();
  if (focus) {
    showSession(sessionId);
    focusOpenFailure(entry);
    return;
  }
  const name = cleanDisplayName(session.name || session.aiTitle || session.summary) || 'New session';
  showStatusNote({
    key: 'open:' + sessionId,
    text: `${session.scheduleId ? 'A scheduled session' : `“${name}”`} did not start: ${reason}`,
    error: true,
    action: { label: 'Show', run: () => { if (openSessions.get(sessionId) === entry) showOpenFailure(entry); } },
  });
}

/** The panel takes the keyboard, so Tab reaches Retry and nothing is typed into a dead terminal. */
function focusOpenFailure(entry) {
  if (!gridViewActive && entry.openFailure) entry.openFailure.panel.focus();
}

/**
 * A click on the row of a session that failed to open. It is a retry with
 * options (Resume with config), and when the session runs by now: opened in
 * another window, it is attached here.
 */
async function showOpenFailure(entry, options = null) {
  clearStatusNote('open:' + entry.session.sessionId);
  showSession(entry.session.sessionId);
  focusOpenFailure(entry);
  if (options || activePtyIds.has(entry.session.sessionId)) await retryOpen(entry, options);
}

async function retryOpen(entry, newOptions = null) {
  const failure = entry.openFailure;
  if (!failure || failure.busy) return;
  failure.busy = true;
  const { session } = entry;
  const { sessionId, projectPath } = session;
  clearStatusNote('open:' + sessionId);
  for (const btn of failure.panel.querySelectorAll('button')) btn.disabled = true;
  failure.panel.querySelector('.open-failure-retry').textContent = 'Opening…';
  // Over the first ones: what the settings form does not know (a first prompt,
  // a fork, the project) stays part of the launch.
  const options = newOptions ? { ...failure.options, ...newOptions } : failure.options;
  let result;
  try {
    const sent = options || (failure.isNew ? null : await resolveDefaultSessionOptions({ projectPath }));
    entry.closed = false;
    result = await askForTerminal(sessionId, projectPath, failure.isNew, sent);
  } catch (err) {
    result = { ok: false, error: String((err && err.message) || err) };
  }
  const onScreen = activeSessionId === sessionId;
  if (!result.ok) {
    sessionOpenFailed(entry, result.error, { isNew: failure.isNew, options, focus: onScreen });
    return;
  }
  failure.panel.remove();
  entry.openFailure = null;
  const pending = pendingSessions.get(sessionId);
  if (pending) pending.exited = false;
  if (typeof setSessionMcpActive === 'function') setSessionMcpActive(sessionId, !!result.mcpActive);
  if (onScreen) showSession(sessionId);
  // The pane was fitted while there was no terminal to tell, and a fit that
  // changes nothing says nothing.
  window.api.resizeTerminal(session.sessionId, entry.terminal.cols, entry.terminal.rows);
  pollActiveSessions();
  refreshSidebar();
}

function buildOpenFailurePanel(entry, reason) {
  const { session, openFailure } = entry;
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
  button('open-failure-retry', 'Retry', () => retryOpen(entry));
  // Not for a session whose instructions came with the launch (hasTranscript:
  // "create scheduled task"): the settings form would put its own over them.
  if (isClaude && !(openFailure.options && openFailure.options.hasTranscript)) {
    button('', 'Change settings…', () => showResumeSessionDialog(session));
  }
  if (isClaude && !openFailure.isNew && !pendingSessions.has(session.sessionId)) {
    button('', 'View messages', () => showJsonlViewer(session));
  }
  return panel;
}
