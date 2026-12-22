// How the Sessions list moves. A change of place slides, so the eye can follow
// it, and it waits while the pointer is over the sidebar: a row must not go from
// under a click. What a row says, the count line, the chips and the roll-ups
// never wait.
//
// Loaded before sidebar-layout.js, whose first layout can come before the next
// script tag: what belongs to a later file is looked up at the call.
(function () {
  'use strict';

  const MOTION_MS = 200;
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
  const CLOSED_PARTS = new Set(['session-item', 'project-header', 'worktree-header', 'older-fold-head', 'slug-group-header', 'sessions-more-toggle', 'edge-chips']);

  // --- the hold ---

  let over = false;     // the pointer is over the sidebar
  let owed = false;     // a change waits for it to leave

  let dragging = false;    // a project is being dragged, and the page hears nothing of the pointer
  const isHeld = () => over || dragging;
  const owe = () => { owed = true; };

  function release() {
    if (!owed || isHeld()) return;
    owed = false;
    refreshSidebar({ reason: 'sessions' });
  }

  function setDragging(on) {
    dragging = on;
    release();
  }

  // The elements whose children have places that can be held.
  const BOXES = '.project-sessions, .worktree-sessions, .older-folders, .sessions-older, .slug-group-sessions, .slug-group-older, #rowless-alarms';
  const keyed = (el) => [...el.children].filter((child) => child.id);

  /**
   * Gives `next`, the list about to be drawn, the members and the order that
   * `live` has on the page. A row that is gone stays, dimmed; one that only went
   * to another group is drawn from there.
   */
  function holdList(live, next, renamed) {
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
      const liveById = new Map(keyed(liveBox).map((el) => [el.id, el]));
      const nextById = new Map(keyed(nextBox).map((el) => [el.id, el]));
      const displayed = [...liveById.keys()].map((id) => {
        const to = renamed.get(id);
        return to && rows.has(to) && !shown.has(to) ? to : id;
      });
      const nextIds = [...nextById.keys()];
      const { order, keepOld } = holdOrder(displayed, nextIds);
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
      const boxes = [...(isClosed ? nextEl : liveEl).children].filter((el) => el.matches(BOXES));
      if (isClosed) boxes.forEach((box) => box.remove());
      else nextEl.append(...boxes.map((box) => box.cloneNode(false)));
    };

    const holdInside = (liveEl, nextEl) => {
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

  /** Draws what waits, now and with no slide: the caller is about to measure or to scroll. */
  function flush() {
    if (!owed) return;
    still = true;
    try { drawNow(); } finally { still = false; }
  }

  /** For a change asked for from the sidebar itself: nothing is held until the pointer comes back to the list. */
  function letGo() {
    over = false;
  }

  // --- the slide ---

  let still = false;
  const BLOCKS = '.project-group, .worktree-group, #older-fold, .older-folder, .slug-group, #rowless-alarms, .session-item';

  /**
   * Every block that can be seen, and its top inside the block around it. A
   * group carries its rows along, so a row slides only by its own part.
   */
  function places(list) {
    const found = new Map();
    if (document.hidden) return found;    // nothing slides there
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

  const api = { MOTION_MS, motionMs, holdOrder, flipDeltas, renamedRows, isHeld, owe, setDragging, holdList, drawNow, flush, letGo, places, sameBlocks, slide, outline };

  if (typeof window !== 'undefined') {
    window.SidebarMotion = api;
    const sidebar = document.getElementById('sidebar');
    const enter = () => { over = true; };
    sidebar.addEventListener('pointerenter', enter);
    // The list too: after letGo() the pointer may still be in the sidebar.
    document.getElementById('sidebar-content').addEventListener('pointerenter', enter);
    sidebar.addEventListener('pointerleave', () => {
      over = false;
      release();
    });
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
