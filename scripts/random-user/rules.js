'use strict';

// What must hold after every step of the random user, whatever it was. LOOK is
// read in each window; the rest is pure and compares what the windows said.
//
// Each finding is { rule, text }. The rule is a short fixed name: the search for
// the shortest list of steps looks for the same one again.

/** An expression for the page: what it shows, and where the keyboard is. Changes nothing. */
const LOOK = `(() => {
  const seen = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const nameOf = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + [...el.classList].map((c) => '.' + c).join('');
  const at = document.activeElement;
  const layers = [...document.querySelectorAll(KEY_LAYERS)].filter(seen);
  // What is pressed has to show that it has the keyboard, by itself or by a ring round its row. A page or a text field need not.
  const marked = (el) => {
    if (!el.matches(':focus-visible') || !el.matches('button, a[href], summary, [role="button"], [role="tab"], [data-press], .ctx-item')) return true;
    for (let one = el, i = 0; one && i < 5; one = one.parentElement, i++) {
      const style = getComputedStyle(one);
      if ((style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) || (!i && style.boxShadow !== 'none')) return true;
    }
    return false;
  };
  // In a box that scrolls it can be out of view: the next key brings it back.
  const scrolls = (el) => { for (let one = el.parentElement; one && one !== document.body; one = one.parentElement) if (one.scrollHeight > one.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(one).overflowY)) return true; return false; };
  const inWindow = (el) => { if (scrolls(el)) return true; const box = el.getBoundingClientRect(); return box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight; };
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
    window: myWindowId, tab: activeTab, grid: gridViewActive, active, task: !!activeTaskView,
    focus: !at || at === document.body ? null : { name: nameOf(at), seen: seen(at), marked: marked(at), outside: !at.matches('.xterm-helper-textarea') && seen(at) && !inWindow(at), inert: !!at.closest('[inert]'), inTop: !!layers.length && layers.at(-1).contains(at) },
    layers: layers.map(nameOf), modal: !!layers.length && !layers.at(-1).matches('.history-panel, .ctx-menu, .new-session-popover, .session-move-menu'),
    question: seen(document.querySelector('.app-dialog')),
    views: [settingsViewer, jsonlViewer, planViewer, memoryViewer, statsViewer, projectViewer].filter(seen).map((el) => el.id),
    area: seen(terminalArea), placeholder: seen(placeholder), placeholderOnTop: !!onTop && placeholder.contains(onTop), gridShown: seen(gridViewer),
    room: seen(terminalArea) && [...openSessions.values()].some((e) => seen(e.element)) ? Math.round(terminalsEl.getBoundingClientRect().width) : null,
    header: seen(terminalHeader) ? { id: terminalHeaderId.textContent, name: terminalHeaderName.textContent } : null,
    title: document.title, wantedTitle: windowTitleOf(session),
    name: session ? cleanDisplayName(session.name || session.aiTitle || session.summary) || '' : null,
    row: summary ? summary.textContent : null, rowActive: !!row && row.classList.contains('active'),
    activeRows: [...sidebarContent.querySelectorAll('.session-item.active')].map((el) => el.dataset.sessionId),
    paneRows: panes ? [...projectPanes.querySelectorAll('.pane-session.here')].map((el) => el.dataset.sessionId) : [],
    cards: [...gridCards.keys()], focusedCards: [...document.querySelectorAll('.grid-card.focused')].map((el) => el.dataset.sessionId),
    owners: Object.fromEntries(sessionOwners), running: [...activePtyIds], open,
    rows: [...sidebarContent.querySelectorAll('.session-item[data-session-id]')].map((el) => el.dataset.sessionId),
    // What the list has to show when nothing narrows it. Null: something does.
    sessions: searchMatchIds !== null || showRunningOnly || showStarredOnly || showTodayOnly ? null
      : (showArchived ? cachedAllProjects : cachedProjects).flatMap((p) => p.sessions.map((s) => s.sessionId)),
    // Under the pointer the rows keep their places, a new one waits, and only the words change (sidebar-motion.js).
    held: SidebarMotion.isHeld(),
    older: (() => {
      const fold = sidebarContent.querySelector('#older-fold');
      const said = /([0-9]+) session/.exec(fold?.querySelector('.fold-label').textContent || '');
      return fold && { count: said ? Number(said[1]) : 0, rows: isOlderFoldOpen() ? fold.querySelectorAll('.session-item').length : null };
    })(),
    nameless: [...sidebarContent.querySelectorAll('.session-item .session-summary')].filter((el) => !el.textContent.trim()).map((el) => el.closest('.session-item').dataset.sessionId),
    waiting: { ids: idsNeedingYou().length, button: seen(document.getElementById('waiting-count-btn')) ? parseInt(document.getElementById('waiting-count-btn').textContent, 10) : 0,
      cards: document.querySelector('.ao-box') ? document.querySelectorAll('.ao-card').length : null },
    twice: (() => { const had = new Set(), twice = new Set(); for (const { id } of document.querySelectorAll('[id]')) (had.has(id) ? twice : had).add(id); return [...twice].slice(0, 3); })(),
    outside: layers.map((layer) => [layer, layer.matches('.ctx-menu, .new-session-popover, .session-move-menu') ? layer : layer.firstElementChild]).filter(([, box]) => {
      const { left, top, right, bottom, width } = box?.getBoundingClientRect() || {};
      return width > 0 && (left < -1 || top < -1 || right > innerWidth + 1 || bottom > innerHeight + 1);
    }).map(([layer]) => nameOf(layer)),
    overflow: document.documentElement.scrollLeft || document.body.scrollLeft || document.documentElement.scrollTop || 0,
  };
})()`;

/** For the page as it loads: who gave the keyboard to what, the last 40 times. A failure has it in `focused`. */
const WATCH_FOCUS = `(() => {
  if (window.randomUserFocused) return;
  const list = window.randomUserFocused = [];
  const nameOf = (el) => (el?.tagName ? el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + '.' + el.classList.value.replaceAll(' ', '.') : 'nothing');
  const note = (what, el, why = '') => { list.push(Math.round(performance.now()) + ' ' + what + ' ' + nameOf(el) + why); if (list.length > 40) list.shift(); };
  const by = () => new Error().stack.split('\\n').slice(3, 9).map((line) => line.trim().replace(/^at /, '').replace(/file:.*[/]/, '')).join(' < ');
  for (const name of ['focus', 'blur']) {
    const real = HTMLElement.prototype[name];
    HTMLElement.prototype[name] = function (...args) { note(name + '()', this, ', ' + by()); return real.apply(this, args); };
  }
  // The session whose terminal had the keyboard as the last key went down.
  window.addEventListener('keydown', (e) => { window.randomUserKeyTo = [...openSessions].find(([, entry]) => entry.terminal.textarea === e.target)?.[0] || null; }, true);
  for (const type of ['focusin', 'focusout', 'pointerdown', 'keydown']) window.addEventListener(type, (e) => note(type + (e.key ? ' ' + e.key : ''), e.target), true);
})()`;

const short = (id) => (id ? String(id).slice(0, 2) === 'f0' ? `session ${Number(String(id).slice(-2))}` : `session ${String(id).slice(0, 8)}` : 'none');

/** What is wrong in one window. */
function judgeWindow(look) {
  const found = [];
  const bad = (rule, text) => found.push({ rule, text: `window ${look.window}: ${text}` });
  const { focus, layers, views, open, active } = look;
  const shown = open.filter((s) => s.shown);

  // Settings lie over the page of a project, which stays as it is (view-return.js).
  const both = views.includes('settings-viewer') ? views.filter((id) => id !== 'project-viewer') : views;
  if (both.length > 1) bad('two views', `${views.join(' and ')} are on screen together`);
  if (views.length && look.area) bad('view and terminals', `${views[0]} and the terminals are on screen together`);
  if (!views.length && !look.placeholder && !look.gridShown && !shown.length && !look.task) bad('nothing on screen', 'the pane is empty, without the words that say what to do');
  if (look.placeholderOnTop && (shown.length || views.length)) bad('placeholder', `"no session" is on screen with ${views[0] || short(shown[0].id)}`);
  if (look.overflow) bad('page scrolled', 'the whole page has been scrolled inside its window');

  if (look.room !== null && look.room < 150) bad('terminal without room', `it is ${look.room} pixels wide`);

  // The keyboard. A layer (a dialog, a menu, the process view) has it while it is open.
  const target = shown.find((s) => s.id === active && !s.closed && !s.failed);
  if (focus && !focus.seen) bad('keyboard in something hidden', `it is in ${focus.name}`);
  if (focus && focus.marked === false) bad('keyboard does not show', `it is in ${focus.name}, which looks as always`);
  if (focus && focus.outside) bad('keyboard out of the window', `it is in ${focus.name}`);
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

  // The list, and what it says of itself.
  const twice = look.rows.filter((id, i) => look.rows.indexOf(id) !== i);
  if (twice.length) bad('two rows for one session', `${short(twice[0])}`);
  if (look.sessions && look.tab === 'sessions' && !look.held && (!look.older || look.older.rows !== null)) {
    const lost = look.sessions.filter((id) => !look.rows.includes(id));
    if (lost.length) bad('session without a row', `${lost.slice(0, 3).map(short).join(', ')}: ${look.sessions.length} sessions and ${look.rows.length} rows`);
  }
  if (look.older && look.older.rows !== null && !look.held && look.older.rows !== look.older.count) bad('count is wrong', `"Older" says ${look.older.count}, and has ${look.older.rows} rows`);
  if (look.waiting.button !== look.waiting.ids) bad('count is wrong', `the status bar says ${look.waiting.button} waiting, and ${look.waiting.ids} wait`);
  if (look.waiting.cards !== null && look.waiting.cards !== look.waiting.ids) bad('count is wrong', `"Waiting for you" has ${look.waiting.cards} questions, and ${look.waiting.ids} wait`);
  if (look.nameless.length) bad('session without a name', short(look.nameless[0]));
  if (look.twice.length) bad('one id twice', look.twice.join(', '));
  const same = layers.filter((name, i) => layers.indexOf(name) !== i && !/ctx-menu|app-dialog/.test(name));
  if (same.length) bad('layer left over', `two of ${same[0]}`);
  if (look.outside.length) bad('layer out of the window', look.outside[0]);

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
  if (look.paneRows.some((id) => id !== active)) bad('another row marked', `in the project: ${look.paneRows.map(short).join(' and ')}, and ${short(active)} is the active one`);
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
  return found;
}

// What a terminal says by itself: answers to questions of the program, focus reports, the mouse.
// eslint-disable-next-line no-control-regex
const BY_ITSELF = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\|\x1b\[[?>=<]?[\d;:]*[cRnIOMmtuy]|\x1b\[\?[\d;]*\$y/g;
/** What was typed, out of all that a program got. An Enter from before the program took over its terminal comes as a line end. */
const typedIn = (raw) => raw.replace(BY_ITSELF, '').replace(/\n/g, '\r');

/** Every line that had to come has come, in that order. A key or an answer can stand between two. */
function inOrder(typed, wanted = '') {
  let at = 0;
  return (wanted.match(/[^\r]*\r|[^\r]+$/g) || []).every((line) => { const found = typed.indexOf(line, at); at = found + line.length; return found >= 0; });
}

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
    if (anything.includes(id) && inOrder(typed, expected[id])) continue;
    if (id in expected) {
      const early = typed.endsWith(expected[id]) ? typed.slice(0, typed.length - expected[id].length) : null;
      if (early === null || !(maybe[id] || '').endsWith(early)) found.push({ rule: 'typed text is wrong', text: `${short(id)} got ${say(typed)} and not ${say(expected[id])}` });
    } else if (id in maybe) {
      if (!maybe[id].endsWith(typed)) found.push({ rule: 'typed text is wrong', text: `${short(id)} got ${say(typed)} of ${say(maybe[id])}` });
    } else if (typed) found.push({ rule: 'typed into another session', text: `${short(id)} got ${say(typed)}` });
  }
  for (const id of Object.keys(expected)) if (!(id in got) && expected[id]) found.push({ rule: 'typed text is lost', text: `${short(id)} did not get ${say(expected[id])}` });
  return found;
}

module.exports = { LOOK, WATCH_FOCUS, judge, judgeWindow, judgeTyped, typedIn, short };
