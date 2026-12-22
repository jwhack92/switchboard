// The order "By hand" of the Sessions list (list-views.js): where a session goes
// that is dragged by its handle to another place in its group, or moved with
// Alt+Up and Alt+Down. Projects have an order of their own and groups of folders, which
// main keeps; the same keys move them, and so does a drag (project-drag.js).
//
// One order for all windows, in localStorage: which windows use it is each
// one's own choice.
//
// Looks up when it is called: sidebarContent, refreshSidebar, cachedAllProjects (app.js),
// sessionSignals, projectOrder, takeProjectOrder, syncProjects (signals-client.js),
// ListViews, SidebarMotion, SidebarModel, showStatusNote (status-note.js), ProjectStars,
// FolderGroups, FolderGroupsView.
(function () {
  'use strict';

  const KEY = 'sessionHandOrder';
  const MOST = 3000;    // ids of sessions that are long gone fall off the end

  /**
   * The order with what is on screen in it. A session it does not hold yet stands on top of the
   * list, so it comes first. priorIds(id): the ids it had before a /clear; it takes their place.
   */
  function withShown(order, shownIds, priorIds = () => []) {
    const held = new Set(order);
    const renamed = new Map();
    const fresh = [];
    for (const id of shownIds) {
      if (held.has(id)) continue;
      const prior = priorIds(id).findLast((old) => held.has(old) && !renamed.has(old));
      if (prior) renamed.set(prior, id);
      else fresh.push(id);
    }
    return [...fresh, ...order.map((id) => renamed.get(id) || id)];
  }

  /** `id` right before or after `overId`. Both have to be in the order. */
  function moved(order, id, overId, after) {
    if (id === overId || !order.includes(id) || !order.includes(overId)) return order;
    const rest = order.filter((one) => one !== id);
    rest.splice(rest.indexOf(overId) + (after ? 1 : 0), 0, id);
    return rest;
  }

  const api = { withShown, moved };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  // --- The page ---

  window.ListHand = api;
  const ROW = '.session-item[data-session-id]:not(.rowless)';
  const priorIds = (id) => sessionSignals.get(id)?.priorIds || [];
  let order = read();
  let at = null;    // id -> place, made when it is asked for

  function read() {
    try {
      const stored = JSON.parse(localStorage.getItem(KEY));
      return Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [];
    } catch { return []; }
  }

  function save(next) {
    order = next.slice(0, MOST);
    at = null;
    localStorage.setItem(KEY, JSON.stringify(order));
  }

  /** A function that answers the place of a session, for orderRows() in list-views.js. */
  function places() {
    at ||= new Map(order.map((id, i) => [id, i]));
    return (id) => at.get(id) ?? priorIds(id).map((old) => at.get(old)).findLast((place) => place !== undefined);
  }

  const list = document.getElementById('sidebar-content');
  const shownIds = () => [...list.querySelectorAll(ROW)].filter((row) => !row.closest('#older-fold')).map((row) => row.dataset.sessionId);

  /** The order is chosen: it begins with what is on screen. */
  const begin = () => save(withShown(order, shownIds(), priorIds));

  function put(id, overId, after) {
    save(moved(withShown(order, shownIds(), priorIds), id, overId, after));
    draw();
  }

  /** Asked for here, so it does not wait for the pointer to leave. */
  function draw() {
    SidebarMotion.letGo();
    refreshSidebar({ reason: 'sessions' });
  }

  // --- Dragging a row (session-drag.js has the gesture) ---

  let drop = null;    // { row, after }

  const isOn = () => window.ListViews.now().order === 'hand';
  const canPlace = (row) => isOn() && !!row?.matches(ROW) && list.contains(row) && !row.closest('#older-fold');

  /** Marks where it would go. A session stays in its group: no other folder or state can be given to it. */
  function over(id, x, y) {
    const from = list.querySelector(`.session-item[data-session-id="${CSS.escape(id)}"]`);
    // The pointer is captured, so the page has to say what it is over.
    const row = canPlace(from) ? document.elementFromPoint(x, y)?.closest(ROW) : null;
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
    const to = drop && { id: drop.row.dataset.sessionId, after: drop.after };
    mark(null);
    return (id) => { if (to) put(id, to.id, to.after); };
  }

  // --- The keys ---

  /** The nearest one of the same kind on that side that can be seen. */
  function neighbour(el, down, selector) {
    let next = el;
    do next = down ? next.nextElementSibling : next.previousElementSibling; while (next && !next.matches(selector));
    return next;
  }

  // --- Folders and groups of folders: el is their .project-group or .folder-group ---

  const isGroup = (el) => el.matches('.folder-group');
  const groupOf = (el) => el.dataset.groupId || FolderGroups.groupOf(el.dataset.projectPath)?.id || null;

  /** Those with a star stand first, then the open ones, whatever the order, so each stays among its own. */
  function partOf(el) {
    const folders = isGroup(el) ? [...el.querySelectorAll('.project-group')] : [el];
    if (folders.some((folder) => ProjectStars.has(folder.dataset.projectPath))) return 'starred';
    return folders.every((folder) => folder.classList.contains('closed')) ? 'closed' : 'open';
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

  /** Moves a folder or a group beside another one, or a folder into a group; for a drop too (project-drag.js). mark: 'before', 'after', 'into'. */
  async function dropFolder(what, { el, mark }) {
    // Looked up now: a draw on the way can change the elements.
    const [path, over, own, id] = [what.dataset.projectPath, el.dataset.projectPath, groupOf(what), groupOf(el)];
    const [movesGroup, overGroup] = [isGroup(what), isGroup(el)];
    const next = { ...(overGroup ? { group: id } : { path: over }), after: mark === 'after' };
    // A folder whose first session was just started is not in main's order yet,
    // and main moves only what it knows.
    await syncProjects(cachedAllProjects);
    if (mark === 'into') { await (id ? FolderGroups.put([path], { id }) : FolderGroupsView.pair(over, path)); return; }
    if (movesGroup) await FolderGroups.move(own, next);
    else if (overGroup) await FolderGroups.put([path], null, next);
    else if (own !== id) await FolderGroups.put([path], id && { id }, next);
    else takeProjectOrder(await window.api.moveProject(path, SidebarModel.dropBefore(projectOrder, path, over, next.after)));
    // By name it would go right back.
    if (window.ListViews.now().order === 'name') {
      window.ListViews.choose({ order: 'hand' });
      showStatusNote({ key: 'list-order', text: 'The list is now in the order made by hand. View has the other orders.', ms: 8000 });
    }
    draw();
  }

  list.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const down = e.key === 'ArrowDown';
    const row = e.target.closest(ROW);
    const head = e.target.closest('.project-header, .folder-group-header');
    if (!row && !head) return;
    e.preventDefault();
    e.stopPropagation();
    if (head) { if (head.parentElement.matches('[data-project-path], .folder-group')) moveFolder(head.parentElement, down); return; }
    if (!isOn()) {
      showStatusNote({ key: 'list-order', text: 'To move a session, choose the order By hand in the View menu above the list.', ms: 8000 });
      return;
    }
    const next = canPlace(row) && neighbour(row, down, ROW);
    if (next) put(row.dataset.sessionId, next.dataset.sessionId, down);
  });

  // Another window has moved one.
  window.addEventListener('storage', ({ key }) => {
    if (key !== KEY) return;
    order = read();
    at = null;
    if (isOn()) refreshSidebar({ reason: 'sessions' });
  });

  Object.assign(api, { places, begin, canPlace, over, end, isGroup, partOf, canMeet, isTogether, dropFolder });
})();
