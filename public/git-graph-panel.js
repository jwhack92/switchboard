// git-graph-panel.js: where the History view (git-graph-view.js) opens.
//
//   openSessionHistory(sessionId)       over the window, for the folder of a
//                                       session: the History button in the
//                                       terminal header, in every window
//   renderProjectGitHistory(project, body, folderPath)
//                                       in a project's Git tab
//   openPanelOver(...)                  the panel itself, for session-files.js too
//
// Depends on globals: createGitGraphView (git-graph-view.js), activeSessionId,
// sessionMap, openSessions (app.js), cleanDisplayName (utils.js),
// sessionOnScreenSeen (app.js), handleQuickSwitchKey, ignoreHeldKey
// (quick-switcher.js), handleViewHistoryKey (view-history.js), alertDialog
// (dialogs.js), holdDialogKeys, isTopLayer (dialog-keys.js).
// All of them are asked for at a click or a key, so only the order after
// dialogs.js matters.

let historyPanel = null; // the one panel over the window, whatever is in it: { sessionId, close, rekey }

/**
 * A panel over the window that is about one session. view() makes what is in it:
 * { mount(body), focus(), destroy() }, and rekey(oldId, newId) when it asks main by the id again.
 * There is only ever one.
 */
function openPanelOver({ sessionId, title, view: makeView }) {
  if (historyPanel) historyPanel.close();
  const session = sessionMap.get(sessionId) || openSessions.get(sessionId)?.session;
  const name = session ? cleanDisplayName(session.name || session.aiTitle || session.summary) : '';
  let behind = activeSessionId; // the panel can be about another session than the one on screen

  const overlay = makeEl('div', 'gg-overlay');
  const panel = makeEl('div', 'gg-panel');
  panel.tabIndex = -1; // a click on its text keeps the keyboard in the panel
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', title);
  const top = makeEl('div', 'gg-panel-top');
  const closeBtn = makeEl('button', 'gg-btn', 'Close');
  closeBtn.title = 'Close (Esc)';
  top.append(makeEl('span', 'gg-panel-title', title), makeEl('span', 'gg-panel-name', name), closeBtn);
  const body = makeEl('div', 'gg-panel-body');
  panel.append(top, body);
  overlay.append(panel);

  const view = makeView();
  let closed = false;
  /** focus: false when the user goes on to another session, not back to this one. */
  function close({ focus = true } = {}) {
    if (closed) return;
    closed = true;
    historyPanel = null;
    document.removeEventListener('keydown', onKey);
    view.destroy();
    overlay.remove();
    keys.release({ focus });
    if (focus && document.hasFocus()) sessionOnScreenSeen();
  }
  function onKey(e) {
    if (e.key !== 'Escape' || e.defaultPrevented || !isTopLayer(overlay)) return;
    // A dialog opened over the panel has the focus, and this key is its own.
    if (document.activeElement !== document.body && !overlay.contains(document.activeElement)) return;
    e.preventDefault();
    close();
  }
  // The terminal behind takes the focus on its own, after a repaint of the
  // sidebar for one, and the panel takes it back. When it is another session's
  // terminal, the user has moved on: close.
  function leave(target) {
    if (activeSessionId === behind || !target.closest?.('#terminals')) return false;
    close({ focus: false });
    if (document.hasFocus()) sessionOnScreenSeen();
    return true;
  }
  closeBtn.addEventListener('click', () => close());
  overlay.addEventListener('mousedown', (e) => {
    if (e.target !== overlay) return;
    e.preventDefault(); // or the press takes the keyboard from the terminal again
    close();
  });
  // Nothing else pressed here is a shortcut of the page underneath, but Alt+Left goes back from the panel.
  overlay.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || handleQuickSwitchKey(e)) return;
    handleViewHistoryKey(e);
    e.stopPropagation();
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(overlay);
  const keys = holdDialogKeys(overlay, { leave, start: () => view.focus() });
  view.mount(body);
  view.focus();
  historyPanel = {
    sessionId, close,
    /** The session goes on under another id: it is still the one the user looks at. */
    rekey(oldId, newId) {
      if (behind === oldId) behind = newId;
      if (this.sessionId !== oldId) return;
      this.sessionId = newId;
      view.rekey?.(oldId, newId);
    },
  };
}

function openSessionHistory(sessionId) {
  openPanelOver({ sessionId, title: 'Git history', view: () => createGitGraphView({ sessionId }) });
}

function addHistoryButton() {
  const controls = document.getElementById('terminal-header-controls');
  if (!controls) return;
  const btn = makeEl('button', 'fp-toolbar-btn header-icon-btn');
  btn.append(makeEl('span', 'header-btn-label', 'Git history')); // hidden in a narrow header
  btn.setAttribute('aria-label', 'Git history');
  btn.id = 'terminal-history-btn';
  btn.title = 'Git history of this session\'s folder';
  btn.addEventListener('click', async () => {
    if (activeSessionId) openSessionHistory(activeSessionId);
    // A task's log has the header too, and belongs to no session.
    else await alertDialog('Open a session first. Git history shows the repository of its folder.');
  });
  controls.appendChild(btn);
}
addHistoryButton();

// The Projects tab rebuilds a project's page when the project changes. The
// view is kept and moved to the new page, so the place in the list stays.
let projectHistory = null; // { key, view }

function renderProjectGitHistory(project, body, folderPath) {
  const key = `${project.id}\n${folderPath}`;
  if (!projectHistory || projectHistory.key !== key) {
    if (projectHistory) projectHistory.view.destroy();
    projectHistory = { key, view: createGitGraphView({ projectId: project.id, folderPath }) };
  }
  projectHistory.view.mount(body);
}
