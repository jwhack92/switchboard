// When the Sessions list is drawn, and how it moves.
//
// A change of place slides, so the eye can follow it, and it waits while the
// pointer is over the sidebar: a row must not go from under a click. What a row
// says, the count line, the chips and the roll-ups do not wait for the pointer.
// But what many sessions change by themselves is drawn together, at most once a
// second (drawSoon), and not while nobody sees the list. An alarm never waits.
//
// Loaded before sidebar-layout.js, whose first layout can come before the next
// script tag: what belongs to a later file is looked up at the call.
(function () {
  'use strict';

  const MOTION_MS = 200;
  const DRAW_GAP_MS = 1000;
  const ALARM_GAP_MS = 100;    // nobody sees that an alarm comes this much later, and each draw of a long list is a part of it
  const VISIBLE_PX = 0.5;    // at a UI scale of 135% two equal places differ by a fraction

  function motionMs(reducedMotion) {
    return reducedMotion ? 0 : MOTION_MS;
  }

  /** What is on screen stays, in its order; what is new waits. An id in both is drawn from the new list. */
  function holdOrder(displayedIds, nextIds) {
    const displayed = new Set(displayedIds);
    const next = new Set(nextIds);
    return {
      order: [...displayedIds],
      keepOld: displayedIds.filter((id) => !next.has(id)),
      holdBack: nextIds.filter((id) => !displayed.has(id)),
    };
  }

  /** How far from its new place each block that moved was before. */
  function flipDeltas(before, after) {
    const deltas = new Map();
    for (const [id, top] of after) {
      if (before.has(id) && Math.abs(before.get(id) - top) >= VISIBLE_PX) deltas.set(id, before.get(id) - top);
    }
    return deltas;
  }

  /** After a /clear the terminal goes on under another id: old row id -> new row id. */
  function renamedRows(signals) {
    const renamed = new Map();
    for (const [id, { priorIds }] of signals) {
      if (priorIds && priorIds.length) renamed.set('si-' + priorIds[priorIds.length - 1], 'si-' + id);
    }
    return renamed;
  }

  /**
   * The elements of a list that match, in their order, but none from inside a row or a head. Nine
   * tenths of the list are in there, and a render asks for its rows and heads many times.
   */
  function outline(root, selector, found = []) {
    for (const el of root.children) {
      if (el.matches(selector)) found.push(el);
      if (el.firstElementChild && !CLOSED_PARTS.has(el.classList[0])) outline(el, selector, found);
    }
    return found;
  }
  const CLOSED_PARTS = new Set(['session-item', 'folder-group-header', 'project-header', 'top-head', 'worktree-header', 'older-fold-head', 'others-head', 'slug-group-header', 'sessions-more-toggle', 'edge-chips']);

  // --- the hold ---

  let over = false;     // the pointer is over the sidebar
  let owed = false;     // a change of place waits for it to leave
  let stale = false;    // a change that no draw has shown yet (drawSoon)

  let dragging = false;    // a project is being dragged, and the page hears nothing of the pointer
  // A name is being typed in a row: a row that goes to another place loses its box, and the
  // rest of the name would go to the terminal. The first click of a double click starts the session.
  const renaming = () => typeof document !== 'undefined' && !!document.querySelector('#sidebar-content .session-rename-input');
  // The first click of a double click can move the row away, and the second would hit what is there then.
  const DOUBLE_CLICK_MS = 600;
  let pressed = null;    // the timer while a second click can follow
  function press() {
    clearTimeout(pressed);
    pressed = setTimeout(() => { pressed = null; release(); }, DOUBLE_CLICK_MS);
  }

  const isHeld = () => over || dragging || pressed !== null || renaming();
  const owe = () => { owed = true; };

  function release() {
    if (isHeld()) return;
    stale ||= owed;
    seenAgain();
  }

  // --- what is drawn together ---

  let drawnAtMs = -Infinity;
  let alarmDrawnAtMs = -Infinity;    // when the last draw for an alarm was done
  let drawTimer = null;
  let drawDueMs = 0;    // when it runs
  // Like the project lists (project-reload.js): a hidden window or another tab shows no rows.
  const isOnScreen = () => typeof projectReload === 'undefined' || projectReload.isOnScreen();

  /**
   * For what changes by itself: the first change shows at once, and those right
   * after it together. Unseen it waits for seenAgain(). atOnce: for an alarm. That one waits only
   * for others that come with it: when ten sessions asked together, the list was drawn ten times in a row.
   */
  function drawSoon({ atOnce = false } = {}) {
    stale = true;
    if (!isOnScreen()) return;
    const now = performance.now();
    const dueMs = Math.min(drawnAtMs + DRAW_GAP_MS, atOnce ? alarmDrawnAtMs + ALARM_GAP_MS : Infinity);
    const draw = () => {
      seenAgain();
      if (atOnce) alarmDrawnAtMs = performance.now(); // once it is done: a slow draw leaves time for the rest
    };
    if (dueMs <= now) draw();
    else if (!drawTimer || dueMs < drawDueMs) {
      clearTimeout(drawTimer);
      drawDueMs = dueMs;
      drawTimer = setTimeout(() => { drawTimer = null; draw(); }, dueMs - now);
    }
  }

  /** Every draw of the list says so as it begins: it shows all there is, whoever asked for it. */
  function drawn() {
    clearTimeout(drawTimer);
    drawTimer = null;
    drawnAtMs = performance.now();
    owed = stale = false;
  }

  /**
   * Shows what was not drawn yet, seen or not: the order of the rows is about to be asked. Places stay held.
   * Main can tell of a change before app.js has run. The first list shows it.
   */
  function catchUp() {
    if (stale && typeof refreshSidebar === 'function') refreshSidebar({ reason: 'sessions' });
  }

  /** The list may be on screen again. */
  function seenAgain() {
    if (isOnScreen()) catchUp();
  }

  function setDragging(on) {
    dragging = on;
    release();
  }

  // The elements whose children have places that can be held.
  const BOXES = '.active-cards, .group-cards, .pinned-lines, .others-list, .folder-group-folders, .project-sessions, .worktree-sessions, .older-here, .older-folders, .sessions-older, .slug-group-sessions, .slug-group-older, #rowless-alarms';
  const keyed = (el) => [...el.children].filter((child) => child.id);
  // A folder of the Older fold that does not show all has no rows for the rest (sidebar.js).
  const isShort = (box) => box.dataset.unfilled === '1';

  /**
   * Gives `next`, the list about to be drawn, the members and the order that
   * `live` has on the page. A row that is gone stays, dimmed; one that only went
   * to another group is drawn from there. askedId: a group that the user just opened
   * or closed; it is drawn as it is now, in its old place.
   */
  function holdList(live, next, renamed, askedId = null) {
    const rows = new Map([...next.querySelectorAll('.session-item')].map((row) => [row.id, row]));
    const shown = new Set([...live.querySelectorAll('.session-item')].map((row) => row.id));

    const keepGone = (el) => {
      const copy = el.cloneNode(true);
      if (copy.matches('.session-item')) {
        copy.classList.add('held-gone');
        showSessionState(copy, stateForId(copy.dataset.sessionId));
      }
      // The rows of a group that is gone are looked up one by one below.
      for (const box of [copy, ...copy.querySelectorAll(BOXES)]) {
        if (box.matches(BOXES)) keyed(box).forEach((child) => child.remove());
      }
      return copy;
    };

    const holdBox = (liveBox, nextBox) => {
      // The rest of a folder was folded away: nobody sees it go.
      const isGone = (el) => isShort(nextBox) && el.matches('.older-rest');
      const liveById = new Map(keyed(liveBox).filter((el) => !isGone(el)).map((el) => [el.id, el]));
      const nextById = new Map(keyed(nextBox).map((el) => [el.id, el]));
      const displayed = [...liveById.keys()].map((id) => {
        const to = renamed.get(id);
        return to && rows.has(to) && !shown.has(to) ? to : id;
      });
      const nextIds = [...nextById.keys()];
      const { order, keepOld, holdBack } = holdOrder(displayed, nextIds);
      // It was just asked for, and comes below what is there.
      if (isShort(liveBox)) order.push(...holdBack.filter((id) => nextById.get(id).matches('.older-rest')));
      if (order.join() !== nextIds.join()) owe();
      for (const id of keepOld) nextById.set(id, rows.get(id) || keepGone(liveById.get(id)));
      nextBox.replaceChildren(...[...nextBox.children].filter((el) => !el.id), ...order.map((id) => nextById.get(id)));
      for (const id of order) {
        const [from, to] = [liveById.get(id), nextById.get(id)];
        if (!from) continue;
        // In the Older fold, whether it waits behind "show all".
        const isRest = from.classList.contains('older-rest');
        if (isRest !== to.classList.contains('older-rest')) {
          owe();
          to.classList.toggle('older-rest', isRest);
        }
        holdInside(from, to);
      }
    };

    // A group that opened gets its rows later, and one that closed keeps its own.
    const holdClosed = (liveEl, nextEl) => {
      const isClosed = liveEl.classList.contains('closed');
      if (isClosed === nextEl.classList.contains('closed')) return;
      owe();
      nextEl.classList.toggle('closed', isClosed);
      // One that is closed and opened in place has rows too.
      const [had, has] = [liveEl, nextEl].map((el) => [...el.children].filter((box) => box.matches(BOXES)));
      if (!had.length) has.forEach((box) => box.remove());
      else if (!has.length) nextEl.append(...had.map((box) => box.cloneNode(false)));
    };

    const holdInside = (liveEl, nextEl) => {
      if (liveEl.id === askedId) return;
      if (liveEl.matches(BOXES)) { holdBox(liveEl, nextEl); return; }
      holdClosed(liveEl, nextEl);
      for (const box of liveEl.children) {
        if (!box.matches(BOXES)) continue;
        const same = [...nextEl.children].find((el) => el.classList.contains(box.classList[0]));
        if (same) holdBox(box, same);
      }
    };

    holdBox(live, next);
  }

  /** Draws the list as it is now. The pointer may be on it, and holds it again from then on. */
  function drawNow() {
    const was = over;
    over = false;
    owed = false;
    try { refreshSidebar({ reason: 'sessions' }); } finally { over = was; }
  }

  /** What a drag or a key has just moved is there at once, also when the drag took less time than a double click. */
  function drawMoved() {
    clearTimeout(pressed);
    pressed = null;
    drawNow();
  }

  /** Draws what waits, now and with no slide: the caller is about to measure or to scroll. */
  function flush() {
    if (!owed && !stale) return;
    still = true;
    try { drawNow(); } finally { still = false; }
  }

  /** For rows just asked for: they are there, with no slide. Places stay held. */
  function drawStill() {
    still = true;
    try { refreshSidebar({ reason: 'sessions' }); } finally { still = false; }
  }

  /** For a change asked for from the sidebar itself: nothing is held until the pointer comes back to the list. */
  function letGo() {
    over = false;
    clearTimeout(pressed);
    pressed = null;
  }

  // --- the slide ---

  let still = false;
  const BLOCKS = '#active-top, .card-group, #pinned-top, #others-fold, .folder-group, .project-group, .worktree-group, #older-fold, .older-folder, .slug-group, #rowless-alarms, .session-item';

  /**
   * Every block that can be seen, and its top inside the block around it. A
   * group carries its rows along, so a row slides only by its own part.
   */
  function places(list) {
    const found = new Map();
    if (still || document.hidden) return found;    // nothing slides then
    const origin = list.getBoundingClientRect().top - list.scrollTop;
    const tops = new Map([[null, origin]]);
    for (const el of outline(list, BLOCKS)) {
      // Out of view in the Older fold, where nothing is laid out (sidebar-marks.css): it is not asked where it is.
      if (!el.checkVisibility({ contentVisibilityAuto: true })) continue;
      const around = el.parentElement.closest(BLOCKS);
      const top = el.getBoundingClientRect().top;
      tops.set(el, top);
      found.set((around ? around.id : '') + ' ' + el.id, { el, around, top: top - tops.get(around) });
    }
    return found;
  }

  /** Whether both lists have the same blocks in the same order: then nothing slides. */
  function sameBlocks(list, next) {
    const [a, b] = [outline(list, BLOCKS), outline(next, BLOCKS)];
    return a.length === b.length && a.every((el, i) => el.id === b[i].id && el.classList.contains('closed') === b[i].classList.contains('closed'));
  }

  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** Slides what moved since `before`, and what is new into view. `done` runs once all of it is in place. */
  function slide(list, before, done) {
    const ms = motionMs(reducedMotion());
    if (!ms || still || !before.size || document.hidden) return;
    const after = places(list);
    const topsOf = (found) => new Map([...found].map(([key, place]) => [key, place.top]));
    const slides = [];
    // One that is out of view before and after is put in its place: with the Older
    // fold open there can be a thousand of them.
    const view = list.getBoundingClientRect();
    const inView = (el, dy) => {
      const { top, bottom } = el.getBoundingClientRect();
      return Math.max(bottom, bottom + dy) > view.top && Math.min(top, top + dy) < view.bottom;
    };
    const moved = [...flipDeltas(topsOf(before), topsOf(after))].filter(([key, dy]) => inView(after.get(key).el, dy));
    // 'add': one that starts while another runs goes on from where the block is.
    for (const [key, dy] of moved) {
      slides.push(after.get(key).el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }],
        { duration: ms, easing: 'ease-out', composite: 'add' }));
    }
    const entered = new Set();
    for (const [key, { el, around }] of after) {
      if (before.has(key)) continue;
      entered.add(el);
      if (entered.has(around) || !inView(el, 0)) continue;    // comes in with its group, or unseen
      slides.push(el.animate([{ transform: 'translateY(-10px)', opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: ms, easing: 'ease-out' }));
    }
    if (slides.length) Promise.allSettled(slides.map((s) => s.finished)).then(done);
  }

  const api = { MOTION_MS, motionMs, holdOrder, flipDeltas, renamedRows, isHeld, owe, release, press, setDragging, drawSoon, drawn, catchUp, seenAgain, holdList, drawNow, drawMoved, flush, drawStill, letGo, places, sameBlocks, slide, outline };

  if (typeof window !== 'undefined') {
    window.SidebarMotion = api;
    const sidebar = document.getElementById('sidebar');
    const enter = () => { over = true; };
    sidebar.addEventListener('pointerenter', enter);
    // The list too: after letGo() the pointer may still be in the sidebar.
    document.getElementById('sidebar-content').addEventListener('pointerenter', enter);
    document.getElementById('sidebar-content').addEventListener('pointerdown', press);
    sidebar.addEventListener('pointerleave', () => {
      over = false;
      release();
    });
    // In a page that loads under the pointer it can have come in before this script ran, and
    // it does not come in again.
    over = sidebar.matches(':hover');
    document.addEventListener('visibilitychange', seenAgain);
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
