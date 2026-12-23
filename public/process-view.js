// The process view: which running session uses how much.
//
// Opened with the Processes button in the status bar, in any window. Main
// (process-view.js in the root) reads the process list while a view is open
// and its window can be seen, and sends it here every few seconds.
//
// A session can be ended from here, through the same question and the same
// stop as everywhere else. Single processes are only shown.
//
// Whether a session can be stopped, and what is open in it: process-left.js.
//
// Depends on globals: ProcessLeft (process-left.js), sessionMap, confirmAndStopSession, sessionOnScreenSeen
// (app.js), SessionChains (session-chains.js), shortProjectPath (utils.js),
// handleQuickSwitchKey (quick-switcher.js), handleViewHistoryKey
// (view-history.js), holdDialogKeys (dialog-keys.js), StopUndo (stop-undo.js),
// EndedLeft (ended-left.js), openSessionWork (work-page.js)

const NOT_KNOWN = '\u2013';

function formatProcessMemory(bytes) {
  if (bytes === null) return NOT_KNOWN;
  const mb = Math.ceil(bytes / 1048576);
  return mb < 1024 ? `${mb} MB` : `${(bytes / 1073741824).toFixed(1)} GB`;
}

function formatProcessCpu(percent) {
  if (percent === null) return NOT_KNOWN;
  return `${percent < 9.95 ? Number(percent.toFixed(1)) : Math.round(percent)}%`;
}

function processViewName(item) {
  // Opened while the page still loads: app.js, which has the sessions, comes later. The next reading has the names.
  const session = typeof sessionMap === 'undefined' ? null : sessionMap.get(item.sessionId);
  const name = session && SessionChains.nameOf(session);
  return name || (item.isPlainTerminal ? 'Terminal' : 'Session ' + item.sessionId.slice(0, 8));
}

function processViewNote(list) {
  if (list.state === 'starting') return 'Reading the process list\u2026';
  if (list.state === 'error') return `The processes could not be read: ${list.error}. Trying again in ${Math.round(list.retryMs / 1000)} s.`;
  return list.sessions.length ? '' : 'No session is running.';
}

let processView = null; // { render, close } while it is on screen

function openProcessView() {
  if (processView) return;
  const rows = new Map(); // session id → its row, in the order on screen
  let shown = null;
  let pointerInList = false;
  const left = ProcessLeft.createLeft(() => { if (shown) render(shown); });

  const make = (className, parent, tag = 'div', text = '') => {
    const el = document.createElement(tag);
    el.className = className;
    if (tag === 'button') el.type = 'button';
    if (text) el.textContent = text;
    if (parent) parent.appendChild(el);
    return el;
  };
  const overlay = make('process-view-overlay');
  const box = make('process-view', overlay);
  box.tabIndex = -1;
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'Processes');
  const header = make('process-view-header', box);
  make('process-view-title', header, 'h3', 'Processes');
  const closeBtn = make('process-view-close', header, 'button', 'Close');
  const note = make('process-view-note', box);
  note.setAttribute('role', 'status');
  const head = make('process-view-row process-view-head', box);
  make('process-view-toggle-head', head, 'span', 'Session');
  make('process-view-left', head, 'span', 'Still open');
  make('process-view-memory', head, 'span', 'Memory');
  make('process-view-cpu', head, 'span', 'CPU');
  make('process-view-count', head, 'span', 'Processes');
  const listEl = make('process-view-list', box);
  const ended = window.EndedLeft?.createEndedLeft({ onOpen: (sessionId) => { close({ focus: false }); openSessionWork(sessionId); } });
  if (ended) box.appendChild(ended.el);
  const footer = make('process-view-footer', box);
  /** It was stopped without a question. Its row stays, for the Undo in the status bar lies behind this view. */
  const canUndo = (sessionId) => !!window.StopUndo?.has(sessionId);

  function makeRow(sessionId) {
    const el = make('process-view-item');
    const line = make('process-view-row', el);
    const toggle = make('process-view-toggle', line, 'button');
    toggle.setAttribute('aria-expanded', 'false');
    const name = make('process-view-name', toggle, 'span');
    const folder = make('process-view-folder', toggle, 'span');
    const state = make('process-view-state', toggle, 'span');
    const left = make('process-view-left', line, 'span');
    const memory = make('process-view-memory', line, 'span');
    const cpu = make('process-view-cpu', line, 'span');
    const count = make('process-view-count', line, 'span');
    const end = make('process-view-end', line, 'button');
    const children = make('process-view-children', el);
    children.hidden = true;
    toggle.addEventListener('click', () => {
      children.hidden = !children.hidden;
      toggle.setAttribute('aria-expanded', String(!children.hidden));
    });
    end.addEventListener('click', () => { if (canUndo(sessionId)) window.StopUndo.undo(sessionId); else confirmAndStopSession(sessionId); });
    return { el, name, folder, state, left, memory, cpu, count, end, children, processes: [] };
  }

  /** item is null for a session that has ended while its row stays. */
  function fillRow(row, item, undo) {
    row.el.classList.toggle('is-ended', !item);
    const open = item ? left.of(item) : { text: '', title: '', kind: 'none' };
    row.left.textContent = open.text;
    row.left.title = open.title;
    row.left.className = `process-view-left is-${open.kind}`;
    row.memory.textContent = formatProcessMemory(item && item.memoryBytes);
    row.cpu.textContent = formatProcessCpu(item && item.cpu);
    row.count.textContent = item && item.processCount ? String(item.processCount) : NOT_KNOWN;
    row.end.textContent = undo ? 'Undo' : !item ? 'Stopped' : item.stop === 'stopping' ? 'Stopping\u2026' : 'Stop';
    row.end.disabled = !undo && (!item || item.stop === 'stopping');
    row.end.classList.toggle('can-undo', undo);
    row.end.title = undo ? 'Stopped. Start it again, where it was' : '';
    row.state.textContent = item && (item.stop === 'stalled' || item.stop === 'failed') ? 'Did not stop' : '';
    if (item) {
      row.name.textContent = processViewName(item);
      row.folder.textContent = item.projectPath ? shortProjectPath(item.projectPath) : '';
      row.folder.title = item.projectPath || '';
    }
    let processes = item ? item.processes : [];
    if (pointerInList && !row.children.hidden) {
      // A line more or less would move the rows below under the pointer. One
      // that has ended keeps its line, and a new one waits, until it leaves.
      processes = row.processes.map((p) => processes.find((q) => q.pid === p.pid) || { ...p, memoryBytes: null, cpu: null });
    }
    row.processes = processes;
    row.children.replaceChildren(...processes.map((p) => {
      const line = make('process-view-row process-view-process');
      const name = make('process-view-process-name', line, 'span');
      name.style.paddingLeft = `${Math.min(p.depth, 8) * 14}px`;
      name.textContent = p.name;
      make('process-view-pid', line, 'span').textContent = String(p.pid);
      make('process-view-memory', line, 'span').textContent = formatProcessMemory(p.memoryBytes);
      make('process-view-cpu', line, 'span').textContent = formatProcessCpu(p.cpu);
      return line;
    }));
  }

  function render(list) {
    shown = list;
    note.textContent = processViewNote(list);
    left.look(list.sessions.filter((item) => !item.isPlainTerminal).map((item) => item.sessionId));
    footer.textContent = `${ProcessLeft.ABOUT} ` + 'Memory that processes share is counted in each of them. '
      + `CPU is a share of the whole computer: 100% is all ${list.cores} cores.`;
    const items = new Map(list.sessions.map((item) => [item.sessionId, item]));
    // Rows that move would put another session's End under the pointer.
    const stay = [...rows.keys()].filter((id) => pointerInList || items.has(id) || canUndo(id));
    const order = [...new Set([...(pointerInList || stay.some((id) => !items.has(id)) ? stay : []), ...items.keys()])];
    const focused = document.activeElement;
    for (const [id, row] of rows) if (!order.includes(id)) row.el.remove();
    const old = new Map(rows);
    rows.clear();
    order.forEach((id, i) => {
      const row = old.get(id) || makeRow(id);
      rows.set(id, row);
      fillRow(row, items.get(id) || null, !items.has(id) && canUndo(id));
      if (listEl.children[i] !== row.el) listEl.insertBefore(row.el, listEl.children[i] || null);
    });
    // Moving a row takes the focus off its button.
    if (document.activeElement === document.body) keepFocus(focused);
  }

  /** Back to where the keyboard was in the view, or to the view itself. */
  function keepFocus(el) {
    if (el && el !== box && box.contains(el)) el.focus({ preventScroll: true });
    if (!box.contains(document.activeElement)) box.focus({ preventScroll: true });
  }

  function tell() {
    const mine = processView;
    if (!document.hidden) left.ask();
    const before = shown;
    window.api.watchProcessView(document.hidden ? 'hidden' : 'visible').then((list) => {
      // A later reading can be here before this answer: with the older one the rows would change their places.
      if (list && processView === mine && shown === before) render(list);
    }, () => {
      note.textContent = 'The processes could not be read. Close this and open it again. If it stays so, restart Switchboard.';
    });
  }

  /** focus: false when the user goes on to a session, not back to where they were. */
  function close({ focus = true } = {}) {
    processView = null;
    left.close();
    ended?.close();
    document.removeEventListener('visibilitychange', tell);
    overlay.remove();
    window.api.watchProcessView('closed').catch(() => {});
    keys.release({ focus });
    if (focus && document.hasFocus()) sessionOnScreenSeen();
  }

  listEl.addEventListener('mouseenter', () => { pointerInList = true; });
  listEl.addEventListener('mouseleave', () => { pointerInList = false; if (shown) render(shown); });
  closeBtn.addEventListener('click', () => close());
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) { e.preventDefault(); close(); } });
  overlay.addEventListener('keydown', (e) => {
    // Nothing pressed here is a shortcut of the page underneath, but the ways to a session and back work.
    e.stopPropagation();
    if (handleQuickSwitchKey(e) || handleViewHistoryKey(e)) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  });

  processView = { render, close };
  document.body.appendChild(overlay);
  const keys = holdDialogKeys(overlay, { start: () => box.focus({ preventScroll: true }) });
  document.addEventListener('visibilitychange', tell);
  closeBtn.focus();
  tell();
}

document.getElementById('process-view-btn').addEventListener('click', openProcessView);
window.api.onProcessView((list) => { if (processView) processView.render(list); });
