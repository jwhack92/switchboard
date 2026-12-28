// The order "By hand" of the Sessions list (list-views.js): where a session goes
// that is dragged by its handle to another place in its group, or moved with
// Alt+Up and Alt+Down. Projects have an order of their own and groups of folders, which
// main keeps; the same keys move them, and so does a drag (project-drag.js).
//
// One order for all windows, in localStorage: which windows use it is each
// one's own choice.
//
// Looks up when it is called: sidebarContent, refreshSidebar, sessionMap, cachedAllProjects (app.js), isListedAbove (sidebar.js), ActiveTop (active-top.js),
// sessionSignals, projectOrder, takeProjectOrder, syncProjects (signals-client.js),
// ListViews, SidebarMotion, SidebarModel, showStatusNote (status-note.js), ProjectStars,
// FolderGroups, FolderGroupsView, sessionNameOf, listedFolderName.
(function () {
  'use strict';

  const KEY = 'sessionHandOrder';
  const MOST = 3000;

  /**
   * The order with what is on screen in it. A session it does not hold yet stands on top of the
   * list, so it comes first. priorIds(id): the ids it had before a /clear; it goes right before the
   * last of them, which keeps its place too: that session can be opened again, or be on screen as well.
   */
  function withShown(order, shownIds, priorIds = () => []) {
    const held = new Set(order);
    const now = new Map();    // an earlier id -> the one that goes on
    const fresh = [];
    for (const id of shownIds) {
      if (held.has(id)) continue;
      const prior = priorIds(id).findLast((old) => held.has(old) && !now.has(old));
      if (prior) now.set(prior, id);
      else fresh.push(id);
    }
    return [...fresh, ...order.flatMap((id) => (now.has(id) ? [now.get(id), id] : [id]))];
  }

  /** `id` right before or after `overId`. Both have to be in the order. */
  function moved(order, id, overId, after) {
    if (id === overId || !order.includes(id) || !order.includes(overId)) return order;
    const rest = order.filter((one) => one !== id);
    rest.splice(rest.indexOf(overId) + (after ? 1 : 0), 0, id);
    return rest;
  }

  /**
   * No more than `most` ids, taken off from the end: first of sessions that are gone, then of old
   * ones. worth(id): 0 gone, 1 old, 2 in the list, which stays: its row would go to the top.
   */
  function trimmed(order, most, worth) {
    let kept = order;
    for (const least of [0, 1]) {
      let over = kept.length - most;
      if (over <= 0) break;
      kept = kept.reduceRight((rest, id) => {
        if (over > 0 && worth(id) === least) over--;
        else rest.push(id);
        return rest;
      }, []).reverse();
    }
    return kept;
  }

  /** Which of these boxes, { top, bottom } each, is nearest to that height. The first of two that are as near. */
  function nearest(boxes, y) {
    const far = boxes.map(({ top, bottom }) => Math.max(top - y, y - bottom, 0));
    return far.indexOf(Math.min(...far));
  }

  const api = { withShown, moved, trimmed, nearest };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  // --- The page ---

  window.ListHand = api;
  const ROW = '.session-item[data-session-id]:not(.rowless)';
  /** What it goes on from: the parts of the work before it (session-chains.js), and the ids its terminal had. */
  function priorIds(id) {
    const parts = window.SessionChains.partsOf({ sessionId: id }).map((part) => part.sessionId);
    return [...parts.slice(0, Math.max(0, parts.indexOf(id))), ...sessionSignals.get(id)?.priorIds || []];
  }
  let order = read();
  let at = null;    // id -> place, made when it is asked for

  function read() {
    try {
      const stored = JSON.parse(localStorage.getItem(KEY));
      return Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [];
    } catch { return []; }
  }

  function take(next) {
    order = next;
    at = null;
    return order;
  }

  function save(next) {
    const shown = new Set(next.length > MOST ? shownIds() : []);
    take(trimmed(next, MOST, (id) => (shown.has(id) || (sessionMap.has(id) && isListedAbove(sessionMap.get(id))) ? 2 : sessionMap.has(id) ? 1 : 0)));
    localStorage.setItem(KEY, JSON.stringify(order));
  }

  /** A function that answers the place of a session, for orderRows() in list-views.js. */
  function places() {
    at ||= new Map(order.map((id, i) => [id, i]));
    return (id) => at.get(id) ?? priorIds(id).map((old) => at.get(old)).findLast((place) => place !== undefined);
  }

  const list = document.getElementById('sidebar-content');
  const OLDER = '#older-fold, .older-here';    // the newest first, whatever the order
  const shownIds = () => [...list.querySelectorAll(ROW)].filter((row) => !row.closest(OLDER)).map((row) => row.dataset.sessionId);

  /** The order is chosen: it begins with what is on screen. */
  const begin = () => save(withShown(take(read()), shownIds(), priorIds));

  function put(id, overId, after) {
    // Read again: what another window has just moved may not be told here yet, and would be undone.
    const before = withShown(take(read()), shownIds(), priorIds);
    save(moved(before, id, overId, after));
    SidebarMotion.drawMoved();    // asked for here, so it does not wait for the pointer to leave
    return before;
  }

  // --- Dragging a row (session-drag.js has the gesture) ---

  let drop = null;    // { row, after }

  const isOn = () => window.ListViews.now().order === 'hand';
  // The active sessions on top have an order of their own, whatever that of the list is (active-top.js).
  const inCards = (row) => !!row?.closest('.active-cards');
  const canPlace = (row) => !!row?.matches(ROW) && list.contains(row) && (inCards(row) || (isOn() && !row.closest(OLDER)));

  // Between the cards of a project the color of its box is seen: there the nearest card counts.
  const besideCards = (on, from) => on === from.parentElement || (!!on && on === from.closest('.card-group'));
  function cardAt(from, y) {
    const rows = [...from.parentElement.children].filter((row) => row.matches(ROW));
    return rows[nearest(rows.map((row) => row.getBoundingClientRect()), y)];
  }

  /** Marks where it would go. A session stays in its group: no other folder or state can be given to it. */
  function over(id, x, y) {
    const from = list.querySelector(`.session-item[data-session-id="${CSS.escape(id)}"]`);
    // The pointer is captured, so the page has to say what it is over.
    const on = canPlace(from) ? document.elementFromPoint(x, y) : null;
    const row = on?.closest(ROW) || (inCards(from) && besideCards(on, from) ? cardAt(from, y) : null);
    const box = row && row !== from && row.parentElement === from.parentElement ? row.getBoundingClientRect() : null;
    mark(box && { row, after: y > box.top + box.height / 2 });
  }

  function mark(to) {
    drop = to;
    for (const el of list.querySelectorAll('.session-item:is(.drop-before, .drop-after)')) if (el !== to?.row) el.classList.remove('drop-before', 'drop-after');
    to?.row.classList.toggle('drop-before', !to.after);
    to?.row.classList.toggle('drop-after', to.after);
  }

  /** The drag is over: takes the marks away and answers what puts it there. */
  function end() {
    const to = drop && { id: drop.row.dataset.sessionId, after: drop.after, isCard: inCards(drop.row) };
    mark(null);
    return (id) => {
      if (to?.isCard) sayMovedTop(sessionNameOf(id) || 'New session', window.ActiveTop.put(id, to.id, to.after));
      else if (to) sayMovedRow(id, put(id, to.id, to.after));
    };
  }

  // --- Undo of a drag: the hand can let go too early, and where it was is not to be seen. The keys go back by themselves. ---

  const MOVED_UNDO_MS = 10000;
  const sayMoved = (text, run, still) => showStatusNote({ text, ms: MOVED_UNDO_MS, action: { label: 'Undo', run, still } });

  /** One on top: a session or a whole project. move: the answer of active-top.js, null when nothing was moved. */
  function sayMovedTop(name, move) {
    if (!move) return;
    sayMoved(`Moved “${name}”`, () => { if (move.isAsMoved()) move.back(); else sayNotBack(); }, move.isAsMoved);
  }

  function sayMovedRow(id, before) {
    const after = JSON.stringify(order);
    if (after === JSON.stringify(before)) return;
    const isAsMoved = () => JSON.stringify(read()) === after;
    sayMoved(`Moved “${sessionNameOf(id) || 'New session'}”`, () => {
      if (!isAsMoved()) { sayNotBack(); return; }
      save(before);
      SidebarMotion.drawNow();
    }, isAsMoved);
  }

  const sayNotBack = () => showStatusNote({ text: 'Not undone: the list was changed again since', ms: MOVED_UNDO_MS });

  const placesNow = () => JSON.parse(JSON.stringify({ groups: FolderGroups.all(), order: projectOrder }));

  /** answer: of main, with what stood there before: another window can have moved one that this one did not know of yet. wasBy: the order of the list then. */
  function sayMovedFolder(name, answer, wasBy) {
    if (!answer) return; // nothing was moved
    const { before } = answer;
    const after = placesNow();
    // As main compares them (folder-groups.js in the root): what came since does not count.
    const placesOf = ({ groups, order }) => JSON.stringify([groups.map(({ id, name, folders }) => [id, name, folders]), order.filter((path) => after.order.includes(path))]);
    if (JSON.stringify(after) === JSON.stringify(before)) return;
    const isByHand = window.ListViews.now().order !== wasBy;
    sayMoved(`Moved “${name}”${isByHand ? '. The list is now in the order made by hand' : ''}`, async () => {
      if (!await FolderGroups.putBack(before, after)) { sayNotBack(); return; }
      if (isByHand && window.ListViews.now().order === 'hand') window.ListViews.choose({ order: wasBy }); // not over what was chosen since
      SidebarMotion.drawNow();
    }, () => placesOf(placesNow()) === placesOf(after));
  }

  // --- The keys ---

  /** One that has ended, a session or all those of a project on top, and only waits for the pointer to leave: nothing can stand beside it. */
  const isGone = (el) => (el.matches('.card-group') ? !el.querySelector('.session-item:not(.held-gone)') : el.matches('.held-gone'));
  /** The nearest one of the same kind on that side that can be seen. */
  function neighbour(el, down, selector) {
    let next = el;
    do next = down ? next.nextElementSibling : next.previousElementSibling; while (next && (!next.matches(selector) || isGone(next)));
    return next;
  }

  // --- Folders and groups of folders: el is their .project-group or .folder-group ---

  /** A project on top, right before or after another one there. Its folder in the list below keeps its place. byDrag: with Undo. */
  function moveTop(el, over, after, { byDrag = false } = {}) {
    const name = el.querySelector('.card-project').textContent;    // before the list is drawn
    const move = window.ActiveTop.putProject(el.dataset.projectPath, over.dataset.projectPath, after);
    if (byDrag) sayMovedTop(name, move);
  }

  const isGroup = (el) => el.matches('.folder-group');
  const groupOf = (el) => el.dataset.groupId || FolderGroups.groupOf(el.dataset.projectPath)?.id || null;

  /** Those with a star stand first, then the open ones, whatever the order, so each stays among its own. */
  function partOf(el) {
    const folders = isGroup(el) ? [...el.querySelectorAll('.project-group')] : [el];
    if (folders.some((folder) => ProjectStars.has(folder.dataset.projectPath))) return 'starred';
    return folders.every((folder) => folder.classList.contains('low')) ? 'low' : 'open';
  }

  // Not grouped by folder, the list shows no groups of folders: then no move may change one.
  const showsGroups = () => window.ListViews.now().group === 'folder';
  const canMeet = (a, b) => showsGroups() || groupOf(a) === groupOf(b);
  /** Whether one dropped on the other can make nothing new of them. */
  const isTogether = (a, b) => !showsGroups() || (!!groupOf(a) && groupOf(a) === groupOf(b));

  /** Past its neighbor, a group being one of them. Out of its group or into another one it goes with "Group…" in its menu. */
  async function moveFolder(el, down) {
    const next = neighbour(el, down, '.project-group[data-project-path], .folder-group');
    if (!next || partOf(next) !== partOf(el) || !canMeet(el, next)) return;
    await dropFolder(el, { el: next, mark: down ? 'after' : 'before' });
  }

  /** Moves a folder or a group beside another one, or a folder into a group. byDrag: with Undo. mark: 'before', 'after', 'into'. */
  async function dropFolder(what, { el, mark }, { byDrag = false } = {}) {
    // Looked up now: a draw on the way can change the elements.
    const [path, over, own, id] = [what.dataset.projectPath, el.dataset.projectPath, groupOf(what), groupOf(el)];
    const [movesGroup, overGroup] = [isGroup(what), isGroup(el)];
    const next = { ...(overGroup ? { group: id } : { path: over }), after: mark === 'after' };
    // A folder whose first session was just started is not in main's order yet,
    // and main moves only what it knows.
    const name = movesGroup ? FolderGroups.byId(own)?.name : listedFolderName(path);
    await syncProjects(cachedAllProjects);
    const wasBy = window.ListViews.now().order;
    if (mark === 'into') {
      const answer = await (id ? FolderGroups.put([path], { id }) : FolderGroupsView.pair(over, path));
      if (byDrag) sayMovedFolder(name, answer, wasBy);
      return;
    }
    const answer = await (movesGroup ? FolderGroups.move(own, next)
      : overGroup ? FolderGroups.put([path], null, next)
        : own !== id ? FolderGroups.put([path], id && { id }, next)
          : FolderGroups.order(path, SidebarModel.dropBefore(projectOrder, path, over, next.after)));
    // By name it would go right back.
    if (window.ListViews.now().order === 'name') {
      window.ListViews.choose({ order: 'hand' });
      if (!byDrag) showStatusNote({ key: 'list-order', text: 'The list is now in the order made by hand. View has the other orders.', ms: 8000 });
    }
    SidebarMotion.drawMoved();    // asked for here, so it does not wait for the pointer to leave
    if (byDrag) sayMovedFolder(name, answer, wasBy);
  }

  list.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const down = e.key === 'ArrowDown';
    const row = e.target.closest(ROW);
    const head = e.target.closest('.top-head, .project-header, .folder-group-header');
    if (!row && !head) return;
    e.preventDefault();
    e.stopPropagation();
    if (head?.matches('.top-head')) {
      const next = neighbour(head.parentElement, down, '.card-group');
      if (next) moveTop(head.parentElement, next, down);
      return;
    }
    if (head) { if (head.parentElement.matches('[data-project-path], .folder-group')) moveFolder(head.parentElement, down); return; }
    if (inCards(row)) {
      const over = neighbour(row, down, ROW);
      if (over) window.ActiveTop.put(row.dataset.sessionId, over.dataset.sessionId, down);
      return;
    }
    if (!isOn()) {
      showStatusNote({ key: 'list-order', text: 'To move a session, choose the order By hand in the View menu above the list.', ms: 8000 });
      return;
    }
    const next = canPlace(row) && neighbour(row, down, ROW);
    if (next) put(row.dataset.sessionId, next.dataset.sessionId, down);
  });

  // After a /clear the terminal goes on under another id. Kept now: after a restart nobody knows the old one.
  window.api?.onSessionForked?.((oldId, newId) => {
    if (take(read()).includes(oldId)) save(withShown(order, [newId], () => [oldId]));
  });

  // Another window has moved one.
  window.addEventListener('storage', ({ key }) => {
    if (key !== KEY) return;
    take(read());
    if (isOn() && typeof refreshSidebar === 'function') refreshSidebar({ reason: 'sessions' }); // app.js may not have run yet, and draws it then
  });

  Object.assign(api, { places, priorIds, begin, canPlace, over, end, isGroup, partOf, canMeet, isTogether, dropFolder, moveTop, isGone });
})();
