// Moving a live session from one window to another, and the drag gesture that
// triggers it.
//
// The PTY never moves. It is owned by the main process, and a "move" is purely a
// change of which renderer is allowed to see and drive it. What makes that safe
// is ORDER — get it wrong and you either lose the session's output or end up
// with two windows writing one PTY's cols/rows:
//
//   1. registry.setOwner(session → target)      ownership flips FIRST, so the
//                                               source's teardown is a no-op
//                                               (clearOwner is owner-guarded)
//   2. handover.begin()                         keeps the snapshot and holds the
//                                               output until the target opened
//                                               the session
//   3. target renderer: 'adopt-session'         builds a fresh xterm and opens
//                                               the session; main sends the
//                                               snapshot and what came after it
//   4. source renderer: 'release-session'       disposes its xterm WITHOUT
//                                               sending close-terminal
//
// A DOM node cannot cross BrowserWindows, so the terminal is genuinely rebuilt
// in the destination. Continuity comes from the source handing over the lines of
// its xterm buffer (all 10k of them, public/terminal-carry.js) — main's own
// outputBuffer is a 256KB tail and would visibly truncate history. How that
// joins up with the output of the meantime: session-handover.js.

const { screen } = require('electron');
const windowPlace = require('./window-place');

const POLL_MS = 30;

let registry = null;
let dragProxy = null;
let log = console;
let createWindow = null;
let getLiveSession = null;
let handover = null;

// The in-flight drag, or null. Only one at a time — a second pointer-down
// while dragging is ignored by the renderer, and defensively here too.
let drag = null;
let pollTimer = null;

function init(ctx) {
  registry = ctx.registry;
  dragProxy = ctx.dragProxy;
  log = ctx.log || console;
  createWindow = ctx.createWindow;
  getLiveSession = ctx.getLiveSession;
  handover = ctx.handover;
}

/**
 * Tell the window that was DISPLAYING the session to drop its view, when that
 * is not the window the drag came from.
 *
 * The drag handle is on every sidebar row and canDrag needs only a live pty
 * (public/session-drag.js:55), so the window a session is dragged FROM is not
 * necessarily the window showing it: from window A you can drag a session that
 * window B is displaying. Only `sourceWindowId` used to be released, so B kept
 * a mounted xterm for a session it no longer owns — output routes to the new
 * owner, and B's keystrokes and resizes are dropped by the owner guards, so
 * the view looks live and is frozen. Its row does flip to `owned-elsewhere`,
 * but clicking that short-circuits on the still-present entry and only
 * re-shows the dead view, so nothing but another drag or a reload recovers it.
 *
 * setOwner returns the displaced owner for exactly this purpose
 * (window-registry.js); both call sites used to discard it.
 */
function releaseDisplacedOwner(prevOwner, sourceWindowId, sessionId) {
  if (prevOwner == null || prevOwner === sourceWindowId) return;
  registry.sendTo(prevOwner, 'release-session', sessionId);
}

// --- the move itself -----------------------------------------------------

/**
 * @param {object} p
 * @param {string} p.sessionId
 * @param {number|null} p.targetWindowId  null → tear off into a new window
 * @param {{text:string,mark:number,rows?:object}|null} p.snapshot
 *        the source window's terminal, null when it does not show the session
 * @param {number} p.sourceWindowId
 * @param {{x:number,y:number}} [p.point] where it was dropped, to place a new window
 */
function moveSession({ sessionId, targetWindowId, snapshot, sourceWindowId, point }) {
  const session = getLiveSession(sessionId);
  if (!session) return { ok: false, error: 'session is not running' };

  let target = targetWindowId == null ? null : registry.windowById(targetWindowId);

  if (target && target.id === sourceWindowId) {
    return { ok: false, error: 'already in that window', noop: true };
  }
  // Dragged by its row in one window onto the window that shows it.
  if (target && registry.ownerId(sessionId) === target.id) {
    registry.focusSession(sessionId);
    return { ok: true, targetWindowId: target.id, noop: true };
  }

  const created = !target;
  if (created) {
    // Tear off: a new window, positioned where it was dropped so it lands under
    // the cursor rather than on top of the window it came from.
    target = createWindow({ bounds: newWindowBoundsAt(point) });
    if (!target) return { ok: false, error: 'could not create a window' };
  }

  // Flip ownership before telling anyone, so the source's release cannot detach
  // a session the target is about to display.
  const prevOwner = registry.setOwner(sessionId, target.id);
  const adopt = handover.begin(session, { sessionId, windowId: target.id, snapshot });
  // Null while the page of the target is loading: it is told when it has loaded.
  if (adopt) registry.sendTo(target.id, 'adopt-session', adopt);
  registry.sendTo(sourceWindowId, 'release-session', sessionId);
  releaseDisplacedOwner(prevOwner, sourceWindowId, sessionId);
  if (!created) {
    if (target.isMinimized()) target.restore();
    target.focus();
  }
  log.info(`[move] ${sessionId}: window ${sourceWindowId} → ${created ? 'new ' : ''}window ${target.id}`);
  return { ok: true, targetWindowId: target.id, created };
}

/** Bounds for a torn-off window: at the drop point, or anywhere without one. */
function newWindowBoundsAt(point) {
  if (!point) return { width: windowPlace.WIDTH, height: windowPlace.HEIGHT };
  return windowPlace.boundsAtDrop(point, screen.getDisplayNearestPoint(point).workArea);
}

// --- the drag gesture ----------------------------------------------------

function dragStart({ sessionId, sourceWindowId, label, subtitle }) {
  if (drag) dragCancel();
  const point = screen.getCursorScreenPoint();
  drag = { sessionId, sourceWindowId, label, subtitle, hoverWindowId: null };
  dragProxy.show(label, subtitle, point);
  pollTimer = setInterval(tick, POLL_MS);
  tick();
  return { ok: true };
}

function tick() {
  if (!drag) return;
  // Only the page the drag came from can end it. Without its window the ghost
  // would follow the cursor for good.
  if (!registry.windowById(drag.sourceWindowId)) { dragCancel(); return; }
  const point = screen.getCursorScreenPoint();
  dragProxy.move(point);

  const hovered = registry.windowAtPoint(point);
  const hoverWindowId = hovered ? hovered.id : null;

  // 'new' when released over empty desktop, 'none' over the window it came
  // from (releasing there does nothing), 'move' over any other window.
  const mode = hoverWindowId == null ? 'new'
    : hoverWindowId === drag.sourceWindowId ? 'none'
    : 'move';
  dragProxy.setMode(mode);

  if (hoverWindowId !== drag.hoverWindowId) {
    drag.hoverWindowId = hoverWindowId;
    // Every window needs this: the one being hovered lights up, the others
    // must clear a highlight they may still be showing.
    registry.broadcast('session-drag-hover', {
      sessionId: drag.sessionId,
      hoverWindowId,
      sourceWindowId: drag.sourceWindowId,
      mode,
    });
  }
}

function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  dragProxy.hide();
}

function dragCancel() {
  if (!drag) return { ok: true };
  stopPolling();
  registry.broadcast('session-drag-hover', { sessionId: drag.sessionId, hoverWindowId: null, mode: 'none' });
  drag = null;
  return { ok: true };
}

/** The page of a window has crashed or was replaced by a reload: a drag it began can't end any more. */
function cancelFrom(windowId) {
  if (drag && drag.sourceWindowId === windowId) dragCancel();
}

/**
 * Pointer released. Answers where: the page then takes the snapshot, which can
 * need a moment, and asks for the move. The cursor may be elsewhere by then.
 */
function dragEnd() {
  if (!drag) return { ok: false, error: 'no drag in progress' };
  const { sessionId, sourceWindowId, hoverWindowId } = drag;
  const point = screen.getCursorScreenPoint();
  stopPolling();
  registry.broadcast('session-drag-hover', { sessionId, hoverWindowId: null, mode: 'none' });
  drag = null;

  // Dropped back on its own window: nothing to do.
  if (hoverWindowId === sourceWindowId) return { ok: true, noop: true };
  return { ok: true, targetWindowId: hoverWindowId, point };
}

function isDragging() {
  return !!drag;
}

module.exports = { init, moveSession, dragStart, dragEnd, dragCancel, cancelFrom, isDragging };
