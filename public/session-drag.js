// --- Dragging a session between windows ---
//
// Why this is hand-rolled instead of HTML5 drag-and-drop:
//
//  1. HTML5 DnD does not cross BrowserWindows. There is no shared dataTransfer
//     between two OS windows, so a drop in window B can never see what window A
//     picked up.
//  2. .terminal-container already owns dragenter/dragover/drop for FILE drops
//     (terminal-manager.js setupDragAndDrop). An HTML5 session drag would light
//     up every terminal it passed over and then be swallowed by that handler's
//     `if (!files.length) return`.
//
// So: pointer events + setPointerCapture here, and the main process owns cursor
// tracking, the floating ghost, and hit-testing which window is underneath
// (session-move.js). This renderer only says "a drag started" and "it ended",
// and then moves the session to where main says it was dropped.
//
// Pointer capture is what makes releasing over another window work: while a
// button is held and captured, Chromium keeps delivering pointer events to the
// capturing element even when the cursor is outside the window. The existing
// sidebar-resize handle relies on the same behaviour.
//
// Depends on globals: openSessions, sessionMap, activeSessionId, activePtyIds
// Depends on: moveSessionTo (session-snapshot.js), cleanDisplayName,
//             shortProjectPath (utils.js / sidebar.js), holdMenuKeys (menu-keys.js)

const DRAG_THRESHOLD_PX = 6;
// How long after a drag a click on the same row is swallowed. The row's
// click-to-open is an on-property (sidebar.js rebindSidebarEvents), so it cannot
// be unwrapped — it has to be suppressed in the capture phase.
const CLICK_SUPPRESS_MS = 350;

let pending = null;   // pointer down, not yet past the threshold
let active = null;    // a real drag in flight
let lastDragEndedAt = 0;

function sessionLabel(sessionId) {
  const session = sessionMap.get(sessionId) || (openSessions.get(sessionId) || {}).session;
  if (!session) return { label: sessionId.split('-')[0], subtitle: '' };
  const name = (typeof cleanDisplayName === 'function'
    ? cleanDisplayName(session.name || session.aiTitle || session.summary)
    : (session.name || session.summary)) || sessionId.split('-')[0];
  const subtitle = session.projectPath && typeof shortProjectPath === 'function'
    ? shortProjectPath(session.projectPath) : '';
  return { label: name, subtitle };
}

function rowFor(sessionId) {
  return document.querySelector(`.session-item[data-session-id="${sessionId}"]`);
}

function canDrag(sessionId) {
  // Only a live session can be handed over: a dead one has no PTY to re-attach
  // and its view is just a transcript this window can rebuild on its own.
  return !!sessionId && activePtyIds.has(sessionId);
}

function beginPending(e, sessionId) {
  if (active || !sessionId) return;
  if (e.button !== 0) return;
  const row = window.ListHand?.canPlace(e.target.closest?.('.session-item'));
  if (!canDrag(sessionId) && !row) return;
  pending = {
    sessionId,
    startX: e.clientX,
    startY: e.clientY,
    pointerId: e.pointerId,
    target: e.currentTarget || e.target,
  };
}

async function promote() {
  const { sessionId, target, pointerId } = pending;
  pending = null;
  active = { sessionId, pointerId, target };

  try { target.setPointerCapture(pointerId); } catch {}

  document.body.classList.add('session-dragging');
  // The sidebar row has no user-select:none of its own, so a pointer drag would
  // otherwise select the summary text.
  document.body.style.userSelect = 'none';
  const row = rowFor(sessionId);
  if (row) row.classList.add('dragging');

  const { label, subtitle } = sessionLabel(sessionId);
  // A marker for the focus watch (focus-watch.js): main is about to track the
  // cursor and float the ghost. finish() marks the other end.
  try { window.TermDiag && window.TermDiag.focusMark('drag-start'); } catch {}
  // One that does not run can only go to another place in the list (list-hand.js).
  if (!canDrag(sessionId)) { active.isHere = true; return; }
  const res = await window.api.sessionDragStart(sessionId, label, subtitle);
  if (!res || !res.ok) finish({ cancelled: true });
}

function onPointerMove(e) {
  if (pending) {
    if (e.pointerId !== pending.pointerId) return;
    const dx = Math.abs(e.clientX - pending.startX);
    const dy = Math.abs(e.clientY - pending.startY);
    if (dx > DRAG_THRESHOLD_PX || dy > DRAG_THRESHOLD_PX) promote();
    return;
  }
  // The ghost and hit-testing live in the main process, because they have to
  // work outside this window's bounds. Here only the place in the list is marked.
  if (active && e.pointerId === active.pointerId) window.ListHand?.over(active.sessionId, e.clientX, e.clientY);
}

async function onPointerUp(e) {
  if (pending && e.pointerId === pending.pointerId) {
    pending = null;
    return;
  }
  if (!active || e.pointerId !== active.pointerId) return;

  const { sessionId, isHere } = active;
  window.ListHand?.over(sessionId, e.clientX, e.clientY);
  const place = window.ListHand?.end();
  finish({});
  if (isHere) { place?.(sessionId); return; }
  try {
    const drop = await window.api.sessionDragEnd();
    if (drop?.noop) place?.(sessionId);    // over this window, and no other lies on top there
    // The snapshot is taken now, not at drag start, so anything the session
    // printed mid-drag comes across too.
    if (drop && drop.ok && !drop.noop) await moveSessionTo(sessionId, drop.targetWindowId, drop.point);
  } catch (err) {
    console.error('[tearoff] drag-end failed', err);
    globalThis.sayFailure?.('The session was not moved. It is still in this window', err, 'Drag it again, or right-click the handle and choose the window.');
  }
}

function onPointerCancel(e) {
  if (pending && e.pointerId === pending.pointerId) { pending = null; return; }
  if (!active || e.pointerId !== active.pointerId) return;
  finish({ cancelled: true });
  window.api.sessionDragCancel().catch(() => {});
}

function finish({ cancelled }) {
  try { window.TermDiag && window.TermDiag.focusMark(cancelled ? 'drag-cancel' : 'drag-end'); } catch {}
  if (active) {
    try { active.target.releasePointerCapture(active.pointerId); } catch {}
    const row = rowFor(active.sessionId);
    if (row) row.classList.remove('dragging');
  }
  window.ListHand?.end();
  active = null;
  pending = null;
  lastDragEndedAt = Date.now();
  document.body.classList.remove('session-dragging', 'session-drop-target');
  document.body.style.userSelect = '';
  if (cancelled) lastDragEndedAt = 0; // a cancelled drag should not eat the click
}

// --- "Move to window…" menu (right-click the handle) ----------------------

let menuEl = null;
let menuKeys = null; // its keyboard while it is open

function closeMoveMenu() {
  document.removeEventListener('mousedown', onMenuOutside, true);
  if (!menuEl) return;
  menuEl.remove();
  menuEl = null;
  menuKeys.release();
}
function onMenuOutside(e) {
  if (menuEl && !menuEl.contains(e.target)) closeMoveMenu();
}

async function openMoveMenu(sessionId, x, y) {
  closeMoveMenu();
  const myId = typeof window._getMyWindowId === 'function' ? window._getMyWindowId() : null;
  let windows = [];
  try { windows = await window.api.listWindows(); } catch {}

  menuEl = document.createElement('div');
  menuEl.className = 'session-move-menu';
  menuEl.setAttribute('aria-label', 'Move session to');

  const title = document.createElement('div');
  title.className = 'session-move-menu-title';
  title.textContent = 'Move session to';
  menuEl.appendChild(title);

  const add = (label, hint, onClick, disabled) => {
    const b = document.createElement('button');
    b.className = 'session-move-menu-item';
    b.disabled = !!disabled;
    b.innerHTML = `<span>${escapeHtml(label)}</span>${hint ? `<em>${escapeHtml(hint)}</em>` : ''}`;
    if (!disabled) b.onclick = () => { closeMoveMenu(); onClick(); };
    menuEl.appendChild(b);
    return b;
  };

  const others = windows.filter(w => w.id !== myId);
  for (const w of others) {
    const n = w.sessionCount;
    add(windowLabel(w), n ? `${n} session${n === 1 ? '' : 's'}` : 'empty', () => moveSessionTo(sessionId, w.id));
  }
  if (!others.length) add('No other windows', '', () => {}, true);

  const sep = document.createElement('div');
  sep.className = 'session-move-menu-sep';
  menuEl.appendChild(sep);
  add('New window', 'tear off', () => moveSessionTo(sessionId, null));

  document.body.appendChild(menuEl);
  // Keep it on screen.
  const r = menuEl.getBoundingClientRect();
  menuEl.style.left = Math.min(x, window.innerWidth - r.width - 8) + 'px';
  menuEl.style.top = Math.min(y, window.innerHeight - r.height - 8) + 'px';

  document.addEventListener('mousedown', onMenuOutside, true);
  menuKeys = holdMenuKeys(menuEl, { items: '.session-move-menu-item', close: closeMoveMenu }); // menu-keys.js
}

// --- wiring --------------------------------------------------------------

function sessionIdFromEvent(e) {
  const handle = e.target.closest && e.target.closest('.session-drag-handle');
  if (handle) {
    const item = handle.closest('.session-item[data-session-id]');
    return item ? item.dataset.sessionId : null;
  }
  // Dragging the header of a grid card, or the single-view terminal header,
  // moves the session it belongs to.
  const card = e.target.closest && e.target.closest('.grid-card-header');
  if (card) {
    const wrapper = card.closest('.grid-card[data-session-id]');
    return wrapper ? wrapper.dataset.sessionId : null;
  }
  const header = e.target.closest && e.target.closest('#terminal-header-info');
  if (header) return activeSessionId;
  return null;
}

function initSessionDrag() {
  document.addEventListener('pointerdown', (e) => {
    const sessionId = sessionIdFromEvent(e);
    if (!sessionId) return;
    beginPending(e, sessionId);
  }, true);

  document.addEventListener('pointermove', onPointerMove, true);
  document.addEventListener('pointerup', onPointerUp, true);
  document.addEventListener('pointercancel', onPointerCancel, true);

  // Escape aborts an in-flight drag.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && active) {
      e.preventDefault();
      finish({ cancelled: true });
      window.api.sessionDragCancel().catch(() => {});
    }
  }, true);

  // Swallow the click that follows a drag. Capture phase, because the row's
  // handler is an on-property that cannot be intercepted by another bubble
  // listener on the same node.
  document.addEventListener('click', (e) => {
    if (Date.now() - lastDragEndedAt > CLICK_SUPPRESS_MS) return;
    if (!e.target.closest) return;
    if (e.target.closest('.session-item, .grid-card-header, #terminal-header-info')) {
      e.stopPropagation();
      e.preventDefault();
    }
  }, true);

  // Never let the handle itself start a text selection or a native drag.
  document.addEventListener('dragstart', (e) => {
    if (e.target.closest && e.target.closest('.session-drag-handle')) e.preventDefault();
  }, true);

  document.addEventListener('contextmenu', (e) => {
    const handle = e.target.closest && e.target.closest('.session-drag-handle');
    if (!handle) return;
    const item = handle.closest('.session-item[data-session-id]');
    if (!item) return;
    const sessionId = item.dataset.sessionId;
    if (!canDrag(sessionId)) return;
    e.preventDefault();
    openMoveMenu(sessionId, e.clientX, e.clientY);
  }, true);
}
