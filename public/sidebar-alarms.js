// Keeps every alarm of the Sessions list in reach: how many a closed group
// holds, chips for the ones out of view, the jumps to them, and a row for one
// that this window lists nowhere.
//
// What an alarm is, session-state.js says; the arithmetic is sidebar-model.js.
// Loaded before app.js, so its globals are looked up only when something is asked.

const sidebarList = document.getElementById('sidebar-content');
const COUNT_LINE_PX = 22;
const JUMPED_MS = 1200;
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
 */
function buildRowlessGroup(rowIds) {
  const alarms = new Map(countedStates().filter(({ st }) => st.alarm).map(({ id, st }) => [id, st]));
  const ids = SidebarModel.rowlessAlarms([...alarms.keys()], rowIds);
  if (!ids.length) return null;
  const group = document.createElement('div');
  group.id = 'rowless-alarms';
  const header = document.createElement('div');
  header.className = 'rowless-header';
  header.textContent = 'Not listed here';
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
  name.textContent = session ? cleanDisplayName(session.name || session.aiTitle || session.summary) : sessionId.slice(0, 8);
  name.title = session?.projectPath || sessionId;
  row.append(buildStateSymbol(), name, buildSessionPill());

  const signals = sessionSignals.get(sessionId);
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
  const GROUP = '.project-group, .worktree-group';
  const headers = [];
  for (let group = row.closest(GROUP); group; group = group.parentElement.closest(GROUP)) {
    if (group.firstElementChild.classList.contains('collapsed')) headers.unshift(group.firstElementChild);
  }
  return headers;
}

/** Each alarm row, or the closed header that hides it, by its place in the list. */
function alarmItems() {
  const origin = sidebarList.getBoundingClientRect().top - sidebarList.scrollTop;
  const items = [];
  const byHeader = new Map();
  for (const row of sidebarList.querySelectorAll('.session-item[data-state="error"], .session-item[data-state="attention"]')) {
    const kind = row.dataset.state;
    const header = closedHeadersOver(row)[0];
    const key = header && header.id + ' ' + kind;
    if (key && byHeader.has(key)) { byHeader.get(key).count += 1; continue; }
    const box = (header || row).getBoundingClientRect();
    const item = { top: box.top - origin, bottom: box.bottom - origin, kind, count: 1, row };
    if (key) byHeader.set(key, item);
    items.push(item);
  }
  return items;
}

/** The part of the list that can be seen: the count line lies over its top. */
function listView() {
  return { top: sidebarList.scrollTop + COUNT_LINE_PX, bottom: sidebarList.scrollTop + sidebarList.clientHeight };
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

/** A chip goes to the nearest alarm past its edge; the count line to the next one after the last jump. */
function jumpToAlarm(kind, edge) {
  const items = alarmItems();
  const view = listView();
  let at;
  if (edge === 'top') {
    at = items.findLastIndex((item) => item.kind === kind && item.bottom <= view.top);
  } else if (edge === 'bottom') {
    at = SidebarModel.nextAlarm(items, kind, view.bottom - 1);
  } else {
    const last = items.find((item) => item.kind === kind && item.row.id === jumpedToId);
    const from = last && last.bottom > view.top && last.top < view.bottom ? last.top : view.top - 1;
    at = SidebarModel.nextAlarm(items, kind, from);
  }
  if (at < 0) return;
  const { row } = items[at];
  jumpedToId = row.id;
  for (const header of closedHeadersOver(row)) header.classList.remove('collapsed');
  row.scrollIntoView({ block: 'center' });
  row.classList.add('jumped');
  setTimeout(() => row.classList.remove('jumped'), JUMPED_MS);
  layoutSidebar();
}

/** After every render, and whenever the list has another size or a group was opened or closed. */
function layoutSidebar() {
  if (!sidebarList.clientHeight) return;    // another tab is shown
  updateEdgeChips();
}

// Bound once on the list: its content is patched on every render.
const JUMP = '.edge-chip, #sidebar-countline button';
// The keyboard stays with the terminal.
sidebarList.addEventListener('mousedown', (e) => { if (e.target.closest(JUMP)) e.preventDefault(); });
sidebarList.addEventListener('click', (e) => {
  const target = e.target.closest(JUMP);
  if (target) jumpToAlarm(target.dataset.kind || target.dataset.part, target.dataset.edge);
  else layoutSidebar();    // a header may just have opened or closed its group
});
sidebarList.addEventListener('scroll', updateEdgeChips, { passive: true });
new ResizeObserver(layoutSidebar).observe(sidebarList);
