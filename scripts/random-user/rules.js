'use strict';

// What must hold after every step of the random user, whatever it was. LOOK is
// read in each window; the rest is pure and compares what the windows said.
//
// Each finding is { rule, text }. The rule is a short fixed name: the search for
// the shortest list of steps looks for the same one again.

const { OWN } = require('./steps');
const { SCREEN, judgeScreen } = require('./screen');

/** The dialogs of features. One is over at the latest when another one opens. */
const DIALOGS = ['.nm-box', '.attempts-dialog', '.start-sets', '.cs-dialog', '.gl-dialog', '.wt-clean', '.carry-dialog', '.message-all', '.folder-group-dialog', '.al-box', '.quick-switch', '.app-dialog'];

/** An expression for the page: what it shows, and where the keyboard is. Changes nothing. */
// The observer stays, and with it all that is known around it: it stands apart, or it keeps the terminal that had the keyboard at the first look.
const LOOK = `(() => {
  window.randomUserLong ??= (() => { const seen = { ms: 0 }; new PerformanceObserver((list) => { for (const { duration } of list.getEntries()) seen.ms = Math.max(seen.ms, duration); }).observe({ type: 'longtask' }); return seen; })();
  return (() => {
  const seen = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const nameOf = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + [...el.classList].map((c) => '.' + c).join('');
  const at = document.activeElement;
  const layers = [...document.querySelectorAll(KEY_LAYERS)].filter(seen);
  const open = [...openSessions].map(([id, e]) => ({ id, closed: !!e.closed, opening: !!e.opening, failed: !!e.openFailure, shown: seen(e.element), keyboard: e.terminal.textarea === at }));
  const active = activeSessionId;
  const session = active && (sessionMap.get(active) || openSessions.get(active)?.session);
  const row = active && sidebarContent.querySelector('.session-item[data-session-id="' + CSS.escape(active) + '"]');
  const summary = row && row.querySelector('.session-summary');
  const panes = seen(projectPanes);
  // The words "no session" stay under a terminal that covers them: what counts is what is on top.
  const box = placeholder.parentElement.getBoundingClientRect();
  const onTop = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2).find((el) => placeholder.parentElement.contains(el));
  return {
    screen: ${SCREEN},
    window: myWindowId, tab: activeTab, grid: gridViewActive, active, task: !!activeTaskView,
    focus: !at || at === document.body ? null : { name: nameOf(at), seen: seen(at), inert: !!at.closest('[inert]'), inTop: !!layers.length && layers.at(-1).contains(at) },
    layers: layers.map(nameOf), modal: !!layers.length && !layers.at(-1).matches('.history-panel, .ctx-menu, .new-session-popover, .session-move-menu'),
    question: seen(document.querySelector('.app-dialog')),
    dialogs: ${JSON.stringify(DIALOGS)}.flatMap((kind) => [...document.querySelectorAll(kind)].filter(seen).map(() => kind)),
    views: [settingsViewer, jsonlViewer, planViewer, memoryViewer, statsViewer, projectViewer, ...['ask-viewer', 'folder-viewer', 'overview-viewer', 'changes-viewer'].map((id) => document.getElementById(id))].filter(Boolean).filter(seen).map((el) => el.id),
    area: seen(terminalArea), placeholder: seen(placeholder), placeholderOnTop: !!onTop && placeholder.contains(onTop), gridShown: seen(gridViewer),
    header: seen(terminalHeader) ? { id: terminalHeaderId.textContent, name: terminalHeaderName.textContent } : null,
    title: document.title, wantedTitle: (() => {
      const own = seen(document.getElementById('overview-viewer')) ? { name: 'Projects' } : seen(document.getElementById('folder-viewer')) ? { name: listedFolderName(FolderPage.folderNow()) }
        : seen(document.getElementById('changes-viewer')) ? { name: 'Changes' } : isViewShown(projectViewer) ? selectedProject() : null;
      return windowTitleOf(own ? null : session, own);
    })(),
    // What is one for all windows (judgeShared).
    colors: getComputedStyle(document.body).backgroundColor,
    keys: Object.fromEntries(${JSON.stringify(OWN)}.map((id) => [id, AppKeys.label(id)])),
    groups: FolderGroups.all().map(({ name, folded, folders }) => name + (folded ? ' (folded)' : '') + ': ' + [...folders].sort().join(', ')).sort(),
    sessions: Object.fromEntries([...sessionMap].filter(([id]) => !pendingSessions.has(id)).map(([id, s]) => [id, { name: cleanDisplayName(s.name || s.aiTitle || s.summary) || '', archived: !!s.archived, pinned: !!s.starred, labels: (s.labels || []).join(', '), color: PinColors.ofSession(s) }])),
    rows: Object.fromEntries([...sidebarContent.querySelectorAll('.session-item')].filter((el) => el.closest('.project-group, #older-fold') && !el.querySelector('.session-rename-input')).map((el) => [el.dataset.sessionId, { name: el.querySelector('.session-summary')?.textContent, group: el.closest('.folder-group')?.querySelector('.folder-group-name').textContent || '', older: !!el.closest('#older-fold'), beside: SessionChains.ownRows(el.dataset.sessionId).join() }])),
    name: session ? SessionChains.nameOf(session) || '' : null, // of the whole work, when its row stands for more than one session
    // An attempt stands there by its number, under the name of the task (attempts.js).
    row: summary && !row.closest('.attempts-group') && projectReload.isOnScreen() ? summary.textContent : null, rowActive: !!row && row.classList.contains('active'),
    activeRows: [...sidebarContent.querySelectorAll('.session-item.active')].map((el) => el.dataset.sessionId),
    paneRows: panes ? [...projectPanes.querySelectorAll('.pane-session.here')].map((el) => el.dataset.sessionId) : [],
    cards: [...gridCards.keys()], focusedCards: [...document.querySelectorAll('.grid-card.focused')].map((el) => el.dataset.sessionId),
    // No transcript yet, or the terminal of a cloud session that has ended and says why: only its own window has it.
    begins: [...pendingSessions.keys(), ...open.filter(({ id, closed }) => closed && openSessions.get(id).session.type === 'terminal').map(({ id }) => id)],
    owners: Object.fromEntries(sessionOwners), running: [...activePtyIds], open,
    // What each place says of a session. Read, or not, is this window's own.
    // A row whose name is being typed is drawn again when that is over (sidebar.js), and a list
    // behind another tab when it is seen again (sidebar-motion.js).
    states: Object.fromEntries([...sessionSignals].map(([id, signals]) => {
      const st = stateForId(id);
      const row = sidebarContent.querySelector('.session-item[data-session-id="' + CSS.escape(id) + '"]');
      return [id, { state: st.state, row: row && projectReload.isOnScreen() && !row.querySelector('.session-rename-input') ? row.dataset.state : null, asks: SessionState.callsUser(signals), switcher: quickSwitchStatus(id), live: !!signals.live && isQuickSwitchRunning(id) }];
    })),
    count: seen(document.getElementById('waiting-count-btn')) ? parseInt(document.getElementById('waiting-count-btn').textContent, 10) : 0,
    overflow: document.documentElement.scrollLeft || document.body.scrollLeft || document.documentElement.scrollTop || 0,
  };
})();
})()`;

const short = (id) => (id ? String(id).slice(0, 2) === 'f0' ? `session ${Number(String(id).slice(-2))}` : `session ${String(id).slice(0, 8)}` : 'none');

const IN_SWITCHER = { running: 'working', long: 'working', ready: 'ready' };

/** What is wrong in one window. */
function judgeWindow(look) {
  const found = [];
  const bad = (rule, text) => found.push({ rule, text: `window ${look.window}: ${text}` });
  const { focus, layers, views, open, active } = look;
  const shown = open.filter((s) => s.shown);
  if (look.screen) found.push(...judgeScreen(look.window, look.screen));

  // Settings lie over the page of a project, which stays as it is (view-return.js).
  const both = views.includes('settings-viewer') ? views.filter((id) => id !== 'project-viewer') : views;
  if (both.length > 1) bad('two views', `${views.join(' and ')} are on screen together`);
  if (views.length && look.area) bad('view and terminals', `${views[0]} and the terminals are on screen together`);
  if (!views.length && !look.placeholder && !look.gridShown && !shown.length && !look.task) bad('nothing on screen', 'the pane is empty, without the words that say what to do');
  if (look.placeholderOnTop && (shown.length || views.length)) bad('placeholder', `"no session" is on screen with ${views[0] || short(shown[0].id)}`);
  if (look.overflow) bad('page scrolled', 'the whole page has been scrolled inside its window');

  // A question can stand over the dialog it is about.
  const dialogs = (look.dialogs || []).filter((kind) => kind !== '.app-dialog');
  if (dialogs.length > 1 || (look.dialogs || []).length > dialogs.length + 1) bad('two dialogs', `${look.dialogs.join(' and ')} are open together`);

  // The keyboard. A layer (a dialog, a menu, the process view) has it while it is open.
  const target = shown.find((s) => s.id === active && !s.closed && !s.failed);
  if (focus && !focus.seen) bad('keyboard in something hidden', `it is in ${focus.name}`);
  if (focus && focus.inert) bad('keyboard in something hidden', `it is in ${focus.name}, which is inert`);
  // Nowhere is fine there: after a click on the text of a dialog, and Tab and Escape still belong to it.
  if (look.modal && focus && !focus.inTop) bad('keyboard behind a dialog', `it is in ${focus.name}, under ${layers.at(-1)}`);
  if (!focus && target && !layers.length) bad('keyboard nowhere', `${short(active)} is on screen and gets no key`);
  const typing = open.find((s) => s.keyboard);
  if (typing && typing.id !== active) bad('keyboard in another session', `it is in ${short(typing.id)}, and ${short(active)} is the active one`);

  if (!look.grid && !look.task) {
    if (shown.length > 1) bad('two sessions', `${shown.map((s) => short(s.id)).join(' and ')} are on screen together`);
    if (shown.length && shown[0].id !== active) bad('another session on screen', `${short(shown[0].id)}, and ${short(active)} is the active one`);
    if (active && look.area && open.some((s) => s.id === active) && !shown.length) bad('session not on screen', `${short(active)} is the active one, and its terminal is hidden`);
  }
  if (look.grid && look.gridShown) {
    const live = open.filter((s) => !s.closed && !look.cards.includes(s.id));
    if (live.length) bad('session without a card', `${short(live[0].id)} is open, and not in the grid`);
    const gone = look.cards.filter((id) => !open.some((s) => s.id === id));
    if (gone.length) bad('card without a session', short(gone[0]));
    if (look.focusedCards.length && look.focusedCards.join() !== active) bad('another card marked', `${look.focusedCards.map(short).join(' and ')}, and ${short(active)} is the active one`);
  }

  // One name for one session. A row whose name is being typed has none to compare.
  if (look.header && !look.task && !look.grid) {
    if (look.header.id !== active) bad('header of another session', `it says ${short(look.header.id)}, and ${short(active)} is the active one`);
    else if (look.name !== null && look.header.name !== look.name) bad('names differ', `the header says "${look.header.name}", the session is "${look.name}"`);
  }
  if (look.row !== null && look.name !== null && look.row !== look.name) bad('names differ', `the list says "${look.row}", the session is "${look.name}"`);
  if (!look.task && look.title !== look.wantedTitle) bad('names differ', `the window is titled "${look.title}" and not "${look.wantedTitle}"`);
  if (look.tab === 'sessions') {
    if (look.activeRows.some((id) => id !== active)) bad('another row marked', `${look.activeRows.map(short).join(' and ')}, and ${short(active)} is the active one`);
    if (look.row !== null && !look.rowActive) bad('row not marked', `${short(active)} is the active one`);
  }
  for (const [id, { state, row, asks, switcher, live }] of Object.entries(look.states)) {
    if (row && look.tab === 'sessions' && row !== state) bad('states differ', `the row says that ${short(id)} is "${row}", and it is "${state}"`);
    const wanted = state === 'aside' ? 'aside' : !live ? '' : asks ? 'attention' : IN_SWITCHER[state] ?? '';
    // One in error can be unread too.
    if (switcher !== wanted && !(state === 'error' && switcher === 'ready')) bad('states differ', `the switcher says that ${short(id)} is "${switcher}", and it is "${state}"`);
  }
  const asking = Object.values(look.states).filter(({ asks }) => asks).length;
  if (look.count !== asking) bad('states differ', `the status bar counts ${look.count} that need you, and ${asking} do`);
  if (look.paneRows.some((id) => id !== active)) bad('another row marked', `in the project: ${look.paneRows.map(short).join(' and ')}, and ${short(active)} is the active one`);
  return found;
}

/** What all windows have to say the same of: the sessions, their groups and labels, the keys and the look. */
function judgeShared(first, other) {
  const found = [];
  const bad = (text) => found.push({ rule: 'lists differ', text: `${text} (windows ${first.window} and ${other.window})` });
  const say = JSON.stringify;
  if (!first.keys || !other.keys) return found;
  if (first.colors !== other.colors) bad(`the ground is ${first.colors} and ${other.colors}`);
  for (const id of Object.keys(first.keys)) if (first.keys[id] !== other.keys[id]) bad(`the key of ${id} is "${first.keys[id]}" and "${other.keys[id]}"`);
  if (say(first.groups) !== say(other.groups)) bad(`the groups are ${say(first.groups)} and ${say(other.groups)}`);
  // Elsewhere the lists are read again when they come on screen (project-reload.js).
  if (![first, other].every(({ tab }) => tab === 'sessions' || tab === 'projects')) return found;
  for (const part of ['sessions', 'rows']) {
    for (const id of new Set([...Object.keys(first[part]), ...Object.keys(other[part])])) {
      const [a, b] = [first[part][id], other[part][id]];
      // Which rows there are is each window's own: its filters, its search, its folds.
      if (part === 'rows' && (!a || !b || first.tab !== 'sessions' || other.tab !== 'sessions')) continue; // a list that is not on screen is drawn when it comes
      // The Older fold has no groups, and what is in it hangs on what each window has open.
      if (part === 'rows' && a.older !== b.older) { if (a.name !== b.name) bad(`the row of ${short(id)} is "${a.name}" and "${b.name}"`); continue; }
      // A part of the work that is not read yet in one window has a row of its own there, and the newest its own name.
      if (part === 'rows' && a.beside !== b.beside) continue;
      if (first.begins.includes(id) || other.begins.includes(id)) continue;
      if (say(a) !== say(b)) bad(`${part === 'rows' ? 'the row of ' : ''}${short(id)} is ${say(a)} and ${say(b)}`);
    }
  }
  return found;
}

/** What is wrong between the windows. */
function judge(looks) {
  const found = looks.flatMap(judgeWindow);
  const here = new Map();
  for (const look of looks) {
    for (const s of look.open.filter((o) => !o.closed)) {
      if (here.has(s.id)) found.push({ rule: 'session in two windows', text: `${short(s.id)} is open in windows ${here.get(s.id)} and ${look.window}` });
      here.set(s.id, look.window);
    }
  }
  for (const look of looks) {
    for (const [id, owner] of Object.entries(look.owners)) {
      if (here.has(id) && owner != null && owner !== here.get(id)) found.push({ rule: 'windows disagree', text: `window ${look.window} believes that ${short(id)} is in window ${owner}, and it is in ${here.get(id)}` });
    }
  }
  const [first, ...others] = looks;
  // Finished and at rest are the same to main: which one it is depends on who has read it.
  const inMain = (look, id) => { const state = look.states[id]?.state || ''; return state === 'ready' ? 'idle' : state; };
  for (const other of others) {
    found.push(...judgeShared(first, other));
    for (const id of new Set([...Object.keys(first.states), ...Object.keys(other.states)])) {
      // Only marked as unread, it does not run: this window's own.
      if (![first, other].some((look) => look.states[id]?.live || look.states[id]?.state === 'aside')) continue;
      if (inMain(first, id) !== inMain(other, id)) found.push({ rule: 'windows disagree', text: `${short(id)} is "${inMain(first, id)}" in window ${first.window} and "${inMain(other, id)}" in window ${other.window}` });
    }
  }
  return found;
}

// What a terminal says by itself: answers to questions of the program, focus reports, the mouse.
// eslint-disable-next-line no-control-regex
const BY_ITSELF = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\|\x1b\[[?>=<]?[\d;:]*[cRnIOMmtuy]|\x1b\[\?[\d;]*\$y/g;
/** What was typed, out of all that a program got. An Enter from before the program took over its terminal comes as a line end. */
const typedIn = (raw) => raw.replace(BY_ITSELF, '').replace(/\n/g, '\r');

const inOrder = (text, lines) => { let at = 0; return lines.every((line) => { const found = text.indexOf(line, at); at = found + line.length; return found >= 0; }); };

/**
 * Whether the programs got what they should.
 *   got       { sessionId: what each has got since the last look }
 *   expected  { sessionId: text it had to get }
 *   anything  ids that may have got something, a key pressed in their terminal for example
 *   maybe     { sessionId: text it can get, whole or the end of it }: typed while it was starting
 */
function judgeTyped(got, expected = {}, anything = [], maybe = {}) {
  const found = [];
  const say = JSON.stringify;
  for (const [id, raw] of Object.entries(got)) {
    const typed = typedIn(raw);
    // A key pressed there can stand between two lines, not in one.
    if (anything.includes(id) && inOrder(typed, (expected[id] || '').split(/(?<=\r)/))) continue;
    if (id in expected) {
      // A question it asked for, and its answer; or a session that was on its way to this window, and the end of what was typed.
      if (maybe[id] && typed.length > expected[id].length && typed.startsWith(expected[id]) && maybe[id].endsWith(typed.slice(expected[id].length))) continue;
      const early = typed.endsWith(expected[id]) ? typed.slice(0, typed.length - expected[id].length) : null;
      if (early === null || !(maybe[id] || '').endsWith(early)) found.push({ rule: 'typed text is wrong', text: `${short(id)} got ${say(typed)} and not ${say(expected[id])}` });
    } else if (id in maybe) {
      if (!maybe[id].endsWith(typed)) found.push({ rule: 'typed text is wrong', text: `${short(id)} got ${say(typed)} of ${say(maybe[id])}` });
    } else if (typed) found.push({ rule: 'typed into another session', text: `${short(id)} got ${say(typed)}` });
  }
  for (const id of Object.keys(expected)) if (!(id in got) && expected[id]) found.push({ rule: 'typed text is lost', text: `${short(id)} did not get ${say(expected[id])}` });
  return found;
}

/**
 * What stays wrong from look to look. Several sessions at work change something all the time,
 * and the list says it up to a second later: then there is hardly a moment in which nothing is
 * wrong, but none of it stays. Answers a function: (found, now) => found, each with `forMs`.
 */
function createLasting() {
  let since = new Map();
  return (found, now) => {
    const key = ({ rule, text }) => `${rule}\n${text}`;
    since = new Map(found.map((one) => [key(one), since.get(key(one)) ?? now]));
    return found.map((one) => ({ ...one, forMs: now - since.get(key(one)) }));
  };
}

module.exports = { createLasting, LOOK, judge, judgeWindow, judgeTyped, typedIn, short };
