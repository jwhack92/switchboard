// What depends on where the rows of the Sessions list are: the row height that
// shows them all, and the reach of every alarm - how many a closed group holds,
// chips for the ones out of view, the jumps to them, and a row for one that this
// window lists nowhere.
//
// What an alarm is, session-state.js says; the arithmetic is sidebar-model.js.
// The list can get its size before the next script tag has run, so the layout
// functions use nothing from a later file.

const sidebarList = document.getElementById('sidebar-content');
const JUMPED_MS = 1200;
const FOLDER_UNDER_PX = 300;    // so narrow a sidebar has the name of the folder under that of the session (list-views.css)
const UNDER_NAME_PX = 12;
const CARDS_EDGES_PX = 10;    // over and under the cards and over the pinned lines (active-top.css)
let jumpedToId = null;    // the row of the last jump: the next jump goes on from it

/** The worst alarm under a group header and how many. The stylesheet shows it on a closed one. */
function buildRollup(states) {
  const worst = SessionState.rollupOf(states);
  const rollup = document.createElement('span');
  rollup.className = 'project-rollup' + (worst ? ' ' + worst.state : '');
  rollup.hidden = !worst;
  if (worst) {
    rollup.textContent = (worst.state === 'error' ? '▲ ' : '◆ ') + worst.count;
    rollup.title = SessionState.alarmText(worst.state, worst.count);
  }
  return rollup;
}

/**
 * The alarms that have no row in this render: the session's project is hidden,
 * a filter leaves it out, or it died in another window before anything was
 * saved. Without a row they would stay in the count line with nothing to click.
 * found: 'search' or 'filter' while one is on.
 */
function buildRowlessGroup(rowIds, { found = null } = {}) {
  const alarms = new Map(countedStates().filter(({ st }) => st.alarm).map(({ id, st }) => [id, st]));
  const ids = SidebarModel.rowlessAlarms([...alarms.keys()], rowIds);
  if (!ids.length) return null;
  const group = document.createElement('div');
  group.id = 'rowless-alarms';
  const header = document.createElement('div');
  header.className = 'rowless-header';
  header.textContent = found === 'search' ? 'Not found by the search' : found ? 'Left out by the filter' : 'Not listed here';
  group.append(header, ...ids.map((id) => buildRowlessItem(id, alarms.get(id))));
  return group;
}

function buildRowlessItem(sessionId, st) {
  const session = sessionMap.get(sessionId);
  const item = document.createElement('div');
  item.className = 'session-item rowless';
  item.id = 'si-' + sessionId;
  item.dataset.sessionId = sessionId;
  const row = document.createElement('div');
  row.className = 'session-row';
  const name = document.createElement('div');
  name.className = 'session-summary';
  // Without a conversation it is in no list, and only main knows what it is called.
  const signals = sessionSignals.get(sessionId);
  const { name: given, projectPath } = signals?.title || {};
  const folder = projectPath && shortProjectPath(projectPath);
  name.textContent = session ? SessionChains.nameOf(session)
    : given ? cleanDisplayName(given) : folder ? `New session in ${folder}` : sessionId.slice(0, 8);
  name.title = session?.projectPath || projectPath || sessionId;
  if (session && window.PinColors?.ofSession(session)) {
    window.PinColors.dressRow(item, session);
    name.title += `\n${window.PinColors.pinText(session)}`; // no pin stands here to say it
  }
  row.append(buildStateSymbol(), name, buildSessionPill());

  if (signals?.exit || signals?.faultId) {
    const dismiss = document.createElement('button');
    dismiss.className = 'rowless-dismiss';
    dismiss.textContent = 'Dismiss';
    row.append(dismiss);
  }
  item.append(row);
  showSessionState(item, st);
  return item;
}

/** Asked at the click: main may have replaced the fault since the row was drawn. */
function dismissAlarm(sessionId) {
  const signals = sessionSignals.get(sessionId);
  if (signals?.exit) window.api.dismissSessionExit(sessionId);
  if (signals?.faultId) window.api.dismissMainFault(signals.faultId);
}

/** The closed headers that hide a row, the outermost first. */
function closedHeadersOver(row) {
  const GROUP = '.project-group, .worktree-group, .folder-group';
  const headers = [];
  for (let group = row.closest(GROUP); group; group = group.parentElement.closest(GROUP)) {
    if (group.firstElementChild.classList.contains('collapsed')) headers.unshift(group.firstElementChild);
  }
  return headers;
}

/** What is on the page in place of a row inside a closed group or a closed fold; else the row itself. */
function shownFor(row) {
  const [header] = closedHeadersOver(row);
  if (header) return header;
  if (row.getClientRects().length) return row;
  // An older session is an alarm there only while the pointer holds the list.
  if (row.closest('.older-rest')) return row.closest('.older-folder').firstElementChild;
  return row.closest('.slug-group')?.firstElementChild || row;
}

const ALARM_ROWS = '.session-item[data-state="error"], .session-item[data-state="attention"]';
const SHARED_ROWS = '.session-item:has(.session-shared)'; // shared-files.js

/** Each alarm row, or what is shown for it, by its place in the list. The same for the rows of another kind. */
function alarmItems(rows = ALARM_ROWS, kindOf = (row) => row.dataset.state) {
  const origin = sidebarList.getBoundingClientRect().top - sidebarList.scrollTop;
  const items = [];
  for (const row of SidebarMotion.outline(sidebarList, rows)) {
    const kind = kindOf(row);
    const shown = shownFor(row);
    const same = items.find((item) => item.shown === shown && item.kind === kind);
    if (same) { same.count += 1; continue; }
    const box = shown.getBoundingClientRect();
    items.push({ top: box.top - origin, bottom: box.bottom - origin, kind, count: 1, row, shown });
  }
  return items;
}

/** The part of the list that can be seen. */
function listView() {
  return { top: sidebarList.scrollTop, bottom: sidebarList.scrollTop + sidebarList.clientHeight };
}

function updateEdgeChips() {
  const view = listView();
  const { above, below } = SidebarModel.edgeChips(alarmItems(), view.top, view.bottom);
  for (const [edge, chips] of [['top', above], ['bottom', below]]) {
    const wrapper = sidebarList.querySelector('.edge-chips-' + edge);
    if (!wrapper) continue;
    // Left alone when nothing changed, so a chip is not replaced under a click.
    const shown = chips.map((chip) => chip.text).join();
    if (wrapper.dataset.shown === shown) continue;
    wrapper.dataset.shown = shown;
    wrapper.replaceChildren(...chips.map((chip) => {
      const button = document.createElement('button');
      button.className = 'edge-chip ' + chip.kind;
      button.dataset.kind = chip.kind;
      button.dataset.edge = edge;
      button.innerHTML = SidebarModel.pillSymbol(chip.kind);
      button.append(chip.text);
      return button;
    }));
  }
}

/** A chip goes to the nearest alarm past its edge; the count line to the next one after the last jump. Answers its row. */
function jumpToAlarm(kind, edge) {
  SidebarMotion.flush();    // the count line counts a session whose row still waits
  const items = kind === 'shared' ? alarmItems(SHARED_ROWS, () => kind)
    : kind === 'yours' ? alarmItems('.session-item', (row) => (window.ActiveTop.isYours(row.dataset.sessionId) ? kind : '')) : alarmItems();
  const view = listView();
  let at;
  if (edge === 'top') {
    at = items.findLastIndex((item) => item.kind === kind && item.bottom <= view.top);
    // Drawing what waited can have brought it into view.
    if (at < 0) at = SidebarModel.nextAlarm(items, kind, -Infinity);
  } else if (edge === 'bottom') {
    at = SidebarModel.nextAlarm(items, kind, view.bottom - 1);
  } else {
    const last = items.find((item) => item.kind === kind && item.row.id === jumpedToId);
    const from = last && last.bottom > view.top && last.top < view.bottom ? last.top : view.top - 1;
    at = SidebarModel.nextAlarm(items, kind, from);
  }
  if (at < 0) return null;
  const { row } = items[at];
  jumpedToId = row.id;
  for (const header of closedHeadersOver(row)) {
    header.classList.remove('collapsed');
    if (header.matches('.folder-group-header')) FolderGroupsView.opened(header);
  }
  fitRows();    // the rows just shown may lower all of them, so before the scroll
  row.scrollIntoView({ block: 'center' });
  updateEdgeChips();
  markJumped(row);
  return row;
}

/** For a moment, so that the eye finds it. */
function markJumped(el) {
  el.classList.add('jumped');
  setTimeout(() => el.classList.remove('jumped'), JUMPED_MS);
}

/**
 * Lowers the rows when that is what it takes to show all of them. Of the older
 * ones only the line of their fold counts, also of those opened in place: that
 * moves nothing above them. A closed group below the last row does not count at all.
 * With `hold` a change waits until the pointer has left the sidebar.
 */
function fitRows({ hold = false } = {}) {
  const cardsPx = window.ActiveTop?.fit({ hold }) || 0;    // the active sessions on top, when they are larger than a row
  let rows = 0;
  let headers = 0;
  let foldsPx = 0;
  let headersSoFar = 0;
  let underPx = 0;
  const isNarrow = sidebarList.parentElement.clientWidth <= FOLDER_UNDER_PX;
  for (const el of SidebarMotion.outline(sidebarList, '.top-head, .folder-group-header, .project-header, .worktree-header, .rowless-header, .older-fold-head, .others-head, .session-item')) {
    // First, for it asks nothing of the layout: an older row counts for nothing, nor does a worktree in a project opened in place.
    const isRow = el.classList.contains('session-item');
    if (el.closest(isRow ? '#older-fold, .older-here' : '.closed .worktree-group') || (cardsPx && el.closest('.active-cards'))) continue;
    if (!el.getClientRects().length) continue;    // inside a closed group
    if (el.matches('.older-fold-head, .others-head')) foldsPx += el.offsetHeight;
    else if (!isRow) headersSoFar++;
    else {
      rows++;
      headers = headersSoFar;
      if (isNarrow && el.classList.contains('names-folder')) underPx += UNDER_NAME_PX;
    }
  }
  const px = SidebarModel.fitRowHeight({ availablePx: sidebarList.clientHeight - (cardsPx && cardsPx + CARDS_EDGES_PX) - underPx, rows, headers, foldsPx }) + 'px';
  if (sidebarList.style.getPropertyValue('--row-h') === px) return;
  if (hold) SidebarMotion.owe();
  else sidebarList.style.setProperty('--row-h', px);
}

/**
 * After every render, and whenever the list has another size or a group was
 * opened or closed. A render gives the places its rows had before it.
 */
function layoutSidebar({ hold = SidebarMotion.isHeld(), before = SidebarMotion.places(sidebarList) } = {}) {
  window.ActiveTop?.seen();    // or not any more
  if (!sidebarList.clientHeight) return;    // another tab is shown
  fitRows({ hold });
  updateEdgeChips();
  SidebarMotion.slide(sidebarList, before, updateEdgeChips);
}

// The second click of a double click is for what the first one was on. What the first one
// opened can lie under the pointer by then, and a click on a session would start it. After one
// that hit nothing, a press that slipped off its row, nothing was opened: then it counts.
const NOTHING = Symbol('no part of the list');
let clickedOn = null;
const partAt = (el) => { const part = el.closest('.session-item, .top-head, .project-header, .worktree-header, .folder-group-header, .slug-group-header, .sessions-more-toggle, .older-fold-head, .others-head'); return part && (part.id || part.parentElement.id + ' ' + part.classList[0]); };
for (const type of ['click', 'dblclick']) {
  sidebarList.addEventListener(type, (e) => {
    const part = partAt(e.target);
    if (type === 'click' && e.detail < 2) clickedOn = part || (e.target.matches(GAPS) ? NOTHING : null);
    else if (part !== clickedOn && !(type === 'click' && clickedOn === NOTHING)) { e.stopPropagation(); e.preventDefault(); }
  }, true);
}

// Bound once on the list: its content is patched on every render.
const JUMP = '.edge-chip, #sidebar-countline button';
const GAPS = '#sidebar-content, #active-top, .active-cards, .card-group, .group-cards, #pinned-top, .pinned-lines, #others-fold, .others-list, .folder-group, .folder-group-folders, #older-fold, .older-folders, .older-folder, .sessions-older, .project-group, .project-sessions, .worktree-group, .worktree-sessions, .older-here, .slug-group, .slug-group-sessions, .slug-group-older';
// The keyboard stays where it is, also after a click where no row is or on Active and All. Those clicks still end the typing of a name.
const keepKeyboard = (e) => {
  if (e.target.closest(JUMP) || ((e.target.matches(GAPS) || e.target.closest('.list-switch')) && !document.activeElement?.matches('.session-rename-input'))) e.preventDefault();
};
// Beside the gear and beside the search (index.html).
const countLine = document.getElementById('sidebar-countline');
for (const el of [sidebarList, countLine, document.getElementById('list-view-switch')]) el?.addEventListener('mousedown', keepKeyboard);
countLine?.addEventListener('click', (e) => {
  const part = e.target.closest(JUMP)?.dataset.part;
  if (!part || e.detail > 1) return;    // the second click of two would open the next one as well
  const row = jumpToAlarm(part);
  if (!row || part === 'shared') return;
  // Who calls is opened. One that has ended or broke is only shown: a click on its row can start it again.
  const id = row.dataset.sessionId;
  if (!activePtyIds.has(id) || openSessions.get(id)?.closed) return;
  if (!e.detail) ignoreHeldKey();    // held, Enter would go on into its terminal
  row.click();
});
// The Tab key can bring one into view for which there is no room: then the first ones come back.
countLine?.addEventListener('focusout', () => { countLine.scrollTop = 0; });
sidebarList.addEventListener('click', (e) => {
  const target = e.target.closest(JUMP);
  if (target) jumpToAlarm(target.dataset.kind || target.dataset.part, target.dataset.edge);
  else if (!e.target.closest('.session-item')) layoutSidebar();    // a header may just have opened or closed its group
});
sidebarList.addEventListener('scroll', updateEdgeChips, { passive: true });
new ResizeObserver(() => layoutSidebar()).observe(sidebarList);
