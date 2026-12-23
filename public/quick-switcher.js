// --- Quick switcher ----------------------------------------------------------
//
// Cmd/Ctrl+Shift+P opens a list of every session over the page: type to filter
// by session name, folder, group of folders or project, arrows to choose, Enter to go there.
// Cmd/Ctrl+Shift+J goes straight to the next session that needs you, and when
// none is left to the next one that has finished and was not read.
//
// The beginning of a session's id finds it too, an archived one as well, and
// #123 or the address of a pull request the sessions whose conversation names it.
//
// Typed text also finds projects and folders to start a session in, and what the
// app can do now (switcher-actions.js). They come after the sessions.
//
// A session another window is showing stays there: that window is brought to
// the front (window-registry.js focusSession). A click in the sidebar pulls
// such a session over instead; a switcher is for going to a session, not for
// moving it.
//
// Classic script, loaded before app.js and after session-lookup.js. The
// functions down to quickSwitchItems are pure and take what they need, so
// node --test can run them. The rest reads app.js's globals when it is called:
//   cachedAllProjects, cachedProjectTreeAll, attentionSessions,
//   responseReadySessions, sessionEventTime, activeSessionId,
//   activePtyIds, openSessions, sessionMap, openSession, clearNotifications,
//   isOwnedElsewhere, runsElsewhere (session-elsewhere.js), myWindowId, activeTab, isTerminalShown, setActiveSession
// signals-client.js (stateForId, sessionNeedsYou, needsYouSince),
// view-history.js (viewHistory), switcher-actions.js (switcherProjects,
// switcherActions, findSwitcherExtras, readPicks, rememberPick)
// session-chains.js (SessionChains) and utils.js (cleanDisplayName, shortProjectPath, formatDate), dialogs.js
// (restoreFocusAfterAppDialog), plans-memory-view.js (hideAllViewers),
// projects-view.js (hideProjectChrome, onSessionShown), git-graph-panel.js
// (historyPanel), process-view.js (processView).
//
// Names come from transcripts, folders and projects, so every text goes in
// through textContent.

/** Rows built at once. The rest is counted under the list: typing narrows it. */
const QUICK_SWITCH_MAX_ROWS = 60;

/**
 * As many as can be in view, and some more. The others follow when nothing was typed for a moment, or when the arrows
 * get there: the browser needs most of the time between a letter and its result to lay out rows, and nobody sees these.
 */
const QUICK_SWITCH_AT_ONCE = 16;
const QUICK_SWITCH_REST_MS = 150;

const QUICK_SWITCH_LABELS = { attention: 'Needs you', ready: 'Finished', working: 'Working', aside: 'Set aside' };
const QUICK_SWITCH_ORDER = { attention: 0, ready: 1, working: 2 };

const quickSwitchRank = () => (typeof require === 'function' ? require('./search-rank') : SearchRank);

/** So many sessions at the end of the list for what was said in them. */
const QUICK_SWITCH_SAID = 10;

/** Every dialog of the page. The switcher keeps out of their way. */
const QUICK_SWITCH_DIALOGS = '.quit-question, .modal-overlay, .add-project-overlay, .new-session-overlay, .task-confirm-overlay';

// Not isSessionRunning: sidebar.js has a function of that name with another
// rule, and of two top-level functions the page keeps only the later one.
function isQuickSwitchRunning(sessionId) {
  const entry = openSessions.get(sessionId);
  return activePtyIds.has(sessionId) || !!(entry && !entry.closed);
}

/**
 * What a session is doing: 'attention', 'ready' (finished, not looked at),
 * 'working', 'aside' (set aside until later), or '' for anything else.
 *
 * The only place this file asks, and it goes by the state of the row
 * (signals-client.js), for a session in any window. A question counts beside an
 * error too, as it does in the status bar. The mark of a finish is this window's
 * own and can outlive a session (the sidebar clears it only on rows it shows),
 * so one that does not run has no status.
 */
function quickSwitchStatus(sessionId) {
  const { state } = stateForId(sessionId);
  if (state === 'aside') return 'aside';
  if (!isQuickSwitchRunning(sessionId)) return '';
  if (sessionNeedsYou(sessionId)) return 'attention';
  // Before 'ready': a session can be marked unread by hand while it works.
  if (state === 'running' || state === 'long') return 'working';
  if (responseReadySessions.has(sessionId)) return 'ready';
  return '';
}

/** Needs you, finished and unread, working, then the rest; newest first in each. */
function rankQuickSwitchItems(items, timeOf = (item) => item.time) {
  const rank = (item) => QUICK_SWITCH_ORDER[item.status] ?? 3;
  return [...items].sort((a, b) => rank(a) - rank(b) || timeOf(b) - timeOf(a));
}

const quickSwitchWords = (query) => quickSwitchRank().plain(query).replace(/\\/g, '/').split(/\s+/).filter(Boolean);
const quickSwitchText = (item) => quickSwitchRank().plain(`${item.name}\n${item.ownName || ''}\n${item.folder}\n${item.project}\n${item.group || ''}`).replace(/\\/g, '/');

/** Every word of the query has to be in the name, the folder, its group or the project, or it is the beginning of the id. */
function filterQuickSwitchItems(items, query, { id = null, also = new Set() } = {}) {
  const words = quickSwitchWords(query);
  if (!words.length) return items;
  return items.filter((item) => {
    const sessionId = item.session?.sessionId;
    if (also.has(sessionId) || (id && sessionId?.startsWith(id))) return true;
    if (item.archived) return false; // only what was asked for by its id or number
    const text = quickSwitchText(item);
    return words.every(word => text.includes(word));
  });
}

/**
 * What typing leaves, the best first: all words in the name before some in the folder or the project, whole words
 * before parts. Where that is equal it is the order of the list (rankQuickSwitchItems).
 *   isLoose  when no session has the words: without those that only join others, "fixed" for "fix", and a letter that is wrong
 *   inOrder  the ids of `also` are the best first
 */
function findQuickSwitchItems(items, query, { id = null, also = new Set(), inOrder = false, isLoose = true, timeOf } = {}) {
  const { tellingWords, titlePoints, plain, fits, nearestWord } = quickSwitchRank();
  let words = quickSwitchWords(query);
  let found = filterQuickSwitchItems(items, query, { id, also });
  if (!words.length) return rankQuickSwitchItems(found, timeOf);
  if (!found.length && isLoose) {
    const texts = new Map(items.filter((item) => !item.archived).map((item) => [item, quickSwitchText(item)]));
    const having = (wanted) => [...texts.keys()].filter((item) => wanted.every((word) => fits(texts.get(item), word) > 0));
    words = tellingWords(words);
    found = having(words);
    if (!found.length) {
      const all = [...texts.values()];
      words = words.map((word) => (all.some((text) => text.includes(word)) ? word : nearestWord(word, all) || word));
      found = having(words);
    }
  }
  const worth = new Map(found.map((item) => [item, Math.max(...[item.name, item.ownName || ''].map((name) => titlePoints(plain(name), words).points))]));
  const place = new Map(inOrder ? [...also].map((one, i) => [one, i]) : []);
  const placeOf = (item) => place.get(item.session.sessionId) ?? -1;
  return rankQuickSwitchItems(found, timeOf).sort((a, b) => worth.get(b) - worth.get(a) || placeOf(a) - placeOf(b));
}

/** The sessions in whose conversation the words are, the best first, without those that are listed for their name. */
function saidQuickSwitchItems(items, ids, listed) {
  const byId = new Map(items.map((item) => [item.session.sessionId, item]));
  const has = new Set(listed.map((item) => item.session?.sessionId));
  return [...ids].filter((id) => byId.has(id) && !has.has(id)).map((id) => ({ ...byId.get(id), isSaid: true }));
}

/** One or two letters are in nearly every conversation; two signs of Chinese are a word. */
const asksConversations = (query) => query.length > 2 || /[^\x00-\x7f]/.test(query);

/** 'open' for the key of the switcher, 'next' for the one to the next session that needs you or is unread, else null. */
function quickSwitchKey(e) {
  return { switcher: 'open', 'next-waiting': 'next' }[AppKeys.actionOf(e)] || null;
}

/** Every session the switcher offers, ranked. An archived one only while it runs, or marked as such with `archived`. */
function quickSwitchItems({ archived = false } = {}) {
  const projectNames = new Map();
  const sessions = new Map();
  const add = (list) => {
    for (const s of list || []) {
      if (s && s.sessionId && (archived || !s.archived || isQuickSwitchRunning(s.sessionId))) sessions.set(s.sessionId, s);
    }
  };
  for (const folder of cachedAllProjects || []) add(folder.sessions);
  for (const project of cachedProjectTreeAll?.projects || []) {
    for (const list of [project.sessions, ...(project.tracks || []).map(t => t.sessions)]) {
      add(list);
      for (const s of list || []) projectNames.set(s.sessionId, project.name);
    }
  }
  return rankQuickSwitchItems([...sessions.values()].map(session => ({
    session,
    name: (cleanDisplayName(SessionChains.titleOf(session)) || 'New session') + SessionChains.partText(session),
    ownName: cleanDisplayName(session.name || session.aiTitle || session.summary), // the row can be called after the whole work
    folder: session.projectPath ? shortProjectPath(session.projectPath) : '',
    project: projectNames.get(session.sessionId) || '',
    group: FolderGroups.nameOf(session.projectPath),
    running: isQuickSwitchRunning(session.sessionId),
    archived: !!session.archived && !isQuickSwitchRunning(session.sessionId),
    status: quickSwitchStatus(session.sessionId),
    time: sessionEventTime(session),
  })));
}

/**
 * Go to a listed session: here, or in the window that is showing it.
 *
 * The list may be a while old. A running session can have ended since, or
 * have got a new id in another window (/clear, a plan accepted, a fork), and
 * opening it under what the list knew would start a second Claude. So main is
 * asked first, and one that was running is never started again from here.
 */
function goToSession(item) {
  return viewHistory.during(() => goToListedSession(item));
}

async function goToListedSession({ session, running }) {
  const id = session.sessionId;
  const entry = openSessions.get(id);
  if (entry && !entry.closed) { await openSessionHere(session); return; }
  const meta = await window.api.getSessionMeta(id).catch(() => null);
  if (meta && !meta.exited) {
    if (meta.ownerWindowId != null && meta.ownerWindowId !== myWindowId) {
      const reply = await window.api.focusSession(meta.sessionId).catch(() => null);
      if (reply && reply.ok) {
        // Looked at over there, so whatever this window still held is old.
        clearNotifications(id);
        keepKeyboardHere();
        return;
      }
      // That window closed in the meantime; nobody shows the session now.
    }
    await openSessionHere(sessionMap.get(meta.sessionId) || { ...session, sessionId: meta.sessionId, projectPath: meta.projectPath });
    return;
  }
  if (running) { showQuickSwitchNote('That session has ended'); keepKeyboardHere(); return; }
  await openSessionHere(session);
}

/** No session came on screen here. A list that closed for one has left the keyboard nowhere. */
function keepKeyboardHere() {
  if (!document.activeElement || document.activeElement === document.body) restoreFocusAfterAppDialog(null);
}

/** The session the user sees. activeSessionId alone stays set behind Stats and the other views. */
function sessionOnScreen() {
  return activeSessionId && isTerminalShown(activeSessionId) ? activeSessionId : null;
}

/** Put away the two views that lie over the whole window. */
function closeCoveringViews(how) {
  if (typeof historyPanel !== 'undefined' && historyPanel) historyPanel.close(how);
  if (typeof processView !== 'undefined' && processView) processView.close(how);
}

/** Put away what covers the terminals, for this session or, with null, one that is about to start. */
function showTerminalArea(sessionId) {
  closeCoveringViews({ focus: false });
  // In grid view a session opens under whatever view is on top of the grid.
  if (activeTab !== 'sessions' && activeTab !== 'projects') {
    // The tab shows the active session and clears its marks: that has to be
    // this one. Until its terminal is open here the old one stays on screen,
    // and the header with it.
    const entry = openSessions.get(sessionId);
    if (entry && !entry.closed) setActiveSession(sessionId);
    document.querySelector('.sidebar-tab[data-tab="sessions"]').click();
  } else {
    hideAllViewers();
    if (activeTab === 'projects') hideProjectChrome();
  }
}

/** Open a session in this window and make sure it can be seen. */
async function openSessionHere(session) {
  showTerminalArea(session.sessionId);
  await openSession(session);
  // Not when the user went on to another one while it was opening.
  if (activeTab === 'projects' && activeSessionId === session.sessionId) onSessionShown(session.sessionId);
}

/** Main brought this window to the front for a session it shows. */
function showFocusedSession(sessionId) {
  if (quickSwitcher) quickSwitcher.close();
  window.RecentFiles?.close(); // its files are those of the session before
  window.SavedPrompts?.leaveSession(); // saved-prompts.js
  window.StartBox?.close(); // its text stays (start-box.js)
  window.AnswerOutside?.close(); // answer-outside.js
  closeOpenMenus();
  // The Enter that chose it may still be down, and now repeats in this window.
  ignoreHeldKey();
  const entry = openSessions.get(sessionId);
  if (entry?.closed) { // openSession would start it again: what it printed last is shown
    showTerminalArea(sessionId);
    showSession(sessionId);
    return;
  }
  const session = sessionMap.get(sessionId) || (entry && entry.session);
  closeCoveringViews({ focus: !session });
  if (session) openSessionHere(session);
}

let ignoringHeldKey = false;

/**
 * Drop the repeats of a key that is still down, until it comes up or another
 * one goes down. The key that closes the list hands the keyboard to a terminal
 * at once: a held Enter would go on to answer the prompt waiting there, and a
 * held Escape would interrupt the session. The character of the key itself goes
 * there too: the browser sends it after the keydown, to what has the keyboard then.
 */
function ignoreHeldKey() {
  if (ignoringHeldKey) return;
  ignoringHeldKey = true;
  const onKey = (e) => {
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    if (e.type === 'keypress' || (e.type === 'keydown' && e.repeat)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    ignoringHeldKey = false;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keypress', onKey, true);
    window.removeEventListener('keyup', onKey, true);
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keypress', onKey, true);
  window.addEventListener('keyup', onKey, true);
}

let quickSwitcher = null; // { close } while the list is on screen
let quickSwitchNoteTimer = 0;

// Looking at a session does not end its wait, so the shortcut remembers where it
// has been. Without this it would go back and forth between two of them.
const jumpedTo = new Set();

/** The sessions with this status, the one that has waited longest first. */
function longestWaitFirst(items, status) {
  const since = (item) => (status === 'attention' ? needsYouSince(item.session.sessionId) : null) ?? item.time;
  return items.filter((item) => item.status === status).sort((a, b) => since(a) - since(b));
}

/** Those that need you, each once; then those that finished and were not read, which ends with the look at them; then from the start. */
function goToNextNeedingYou() {
  const items = quickSwitchItems();
  const waiting = longestWaitFirst(items, 'attention');
  const ids = new Set(waiting.map(i => i.session.sessionId));
  for (const id of jumpedTo) if (!ids.has(id)) jumpedTo.delete(id);
  const here = sessionOnScreen();
  const elsewhere = (item) => item.session.sessionId !== here;
  const others = waiting.filter(elsewhere);
  const unread = longestWaitFirst(items, 'ready').filter(elsewhere);
  if (!others.length && !unread.length) { showQuickSwitchNote('No session needs you, and none is unread in this window'); return; }
  let next = others.find(i => attentionSessions.has(i.session.sessionId))   // not looked at yet
    || others.find(i => !jumpedTo.has(i.session.sessionId))
    || unread[0];
  if (!next) { jumpedTo.clear(); next = others[0]; }
  if (here) jumpedTo.add(here);
  jumpedTo.add(next.session.sessionId);
  if (quickSwitcher) quickSwitcher.close();
  goToSession(next);
}

function showQuickSwitchNote(text) {
  document.querySelector('.quick-switch-note')?.remove();
  const note = document.createElement('div');
  note.className = 'quick-switch-note';
  note.setAttribute('role', 'status');
  note.textContent = text;
  document.body.appendChild(note);
  clearTimeout(quickSwitchNoteTimer);
  quickSwitchNoteTimer = setTimeout(() => note.remove(), 1500);
}

/**
 * Both shortcuts. True when the key is one of them, so that a terminal keeps
 * it from the shell; it acts on the first key-down only, not on repeats.
 */
function handleQuickSwitchKey(e) {
  const action = quickSwitchKey(e);
  if (!action) return false;
  if (e.type === 'keydown') {
    e._handled = true;
    e.preventDefault();
    // Not over a dialog: it is asking something, and its keys are its own.
    if (!e.repeat && !document.querySelector(QUICK_SWITCH_DIALOGS)) {
      ignoreHeldKey();
      closeOpenMenus(); // open-menus.js
      if (action === 'next') goToNextNeedingYou();
      else if (quickSwitcher) quickSwitcher.close();
      else openQuickSwitcher();
    }
  }
  return true;
}

function openQuickSwitcher() {
  if (quickSwitcher) return;
  const previous = document.activeElement;
  const items = quickSwitchItems();
  const here = sessionOnScreen();
  let extras = null; // asked for with the first letter: the list opens without them
  let shown = [];
  let selected = 0;
  let closed = false;
  let left = 0; // found, but not listed
  let everyItem = null; // the archived ones too: for an id or a number
  let searching = null; // the words main searches the conversations for now
  let named = { query: null, ids: new Set(), isMore: false }; // the sessions whose conversation has the words or names the pull request, from main
  let asking = 0;
  let adding = 0;
  let isAskedFor = false; // as makeRow() takes it, for the rows that come later

  const make = (className, parent, tag = 'div') => {
    const el = document.createElement(tag);
    el.className = className;
    if (parent) parent.appendChild(el);
    return el;
  };
  const overlay = make('quick-switch-overlay');
  const box = make('quick-switch', overlay);
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Quick switcher');
  const input = make('quick-switch-input', box, 'input');
  input.type = 'text';
  input.spellcheck = false;
  input.placeholder = 'Session, project, folder path, action or setting';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', 'quick-switch-list');
  const listEl = make('quick-switch-list', box);
  listEl.id = 'quick-switch-list';
  listEl.setAttribute('role', 'listbox');
  listEl.setAttribute('aria-label', 'Found');
  const footer = make('quick-switch-footer', box);

  function select(index) {
    if (index >= listEl.children.length) addRows();
    selected = index;
    markChosen(listEl.children, index);
    const row = listEl.children[index];
    if (row) input.setAttribute('aria-activedescendant', row.id);
    else input.removeAttribute('aria-activedescendant');
    tellFooter();
  }

  function tellFooter() {
    const type = shown[selected]?.type;
    footer.textContent = !shown.length ? (input.value.trim() ? (searching === input.value.trim() ? 'Searching the conversations\u2026' : 'Nothing matches') : 'No sessions yet. Type to find a folder to start one in, or an action')
      : type === 'project' ? `Enter starts it · ${isMac ? 'Cmd' : 'Ctrl'}+Enter sets the options first · Esc closes`
      : left ? `${left} more: type to narrow the list`
      : type === 'action' ? 'Enter runs it · Esc closes'
      : type === 'moved' ? 'Enter shows it in Help · Esc closes'
      : 'Enter opens · Esc closes';
  }

  /** The sessions first, as many as leave room for the rest. */
  function find() {
    if (!input.value.trim()) return { found: items, others: [], left: 0 };
    extras ||= { projects: switcherProjects(), actions: switcherActions(here), settings: switcherSettings, moved: switcherMoved, picks: readPicks(localStorage) };
    const picked = (item) => Math.max(item.time, extras.picks.get('session:' + item.session.sessionId) || 0);
    const id = SessionLookup.idQuery(input.value);
    const isNumber = named.query === input.value.trim() && !named.isMore;
    if (id || isNumber) everyItem ||= quickSwitchItems({ archived: true });
    const more = findSwitcherExtras(input.value, extras, extras.picks);
    return {
      isAsked: isNumber,
      found: findQuickSwitchItems(id || isNumber ? everyItem : items, input.value, { id, also: isNumber ? named.ids : undefined, inOrder: !SessionLookup.pullRequestQuery(input.value),
        isLoose: ![more.projects, more.actions, more.settings].some((list) => list.length), timeOf: picked }),
      others: [...more.projects, ...addTypedFolder(input.value, extras.projects), ...more.actions, ...more.settings, ...more.moved],
      left: more.left,
    };
  }

  /** The conversations are main's to search. Its answer comes a moment later, and only counts for what is typed then. */
  async function askConversations({ isMore = false } = {}) {
    const query = input.value.trim();
    if (named.query === query) { if (isMore) addSaid(); return; }
    // Not at once: on a fast computer it would only flicker.
    const slow = setTimeout(() => { if (closed || input.value.trim() !== query) return; searching = query; tellFooter(); }, 400);
    const answer = await window.api.search('session', query, false, null, 'switcher').catch(() => null); // named, or it would end the search of the sidebar
    clearTimeout(slow);
    if (searching === query) { searching = null; if (!closed) tellFooter(); }
    if (!answer || closed || input.value.trim() !== query) return;
    named = { query, ids: new Set(answer.ids.slice(0, QUICK_SWITCH_MAX_ROWS)), passages: answer.passages || {}, isMore };
    if (isMore) addSaid(); else render();
  }

  /** The rows that were left for later (QUICK_SWITCH_AT_ONCE). */
  function addRows() {
    clearTimeout(adding);
    const from = listEl.children.length;
    for (let i = from; i < shown.length; i++) listEl.appendChild(makeRow(shown[i], i, isAskedFor));
  }

  /** Behind all that is there: no row moves, and what is chosen stays chosen. */
  function addSaid() {
    if (shown.some((item) => item.isSaid)) return;
    everyItem ||= quickSwitchItems({ archived: true });
    addRows();
    const said = saidQuickSwitchItems(everyItem, named.ids, shown);
    const room = Math.min(QUICK_SWITCH_SAID, QUICK_SWITCH_MAX_ROWS - shown.length);
    left += Math.max(0, said.length - room);
    const from = shown.length;
    shown.push(...said.slice(0, Math.max(0, room)));
    for (let i = from; i < shown.length; i++) listEl.appendChild(makeRow(shown[i], i));
    tellFooter();
  }

  function fillRow(row, { name, where, state }) {
    make('quick-switch-dot', row, 'span').setAttribute('aria-hidden', 'true');
    const text = make('quick-switch-text', row);
    make('quick-switch-name', text).textContent = name;
    if (where) make('quick-switch-where', text).textContent = where;
    make('quick-switch-state', row, 'span').textContent = state;
  }

  function render() {
    const result = find();
    const sessions = result.found.slice(0, QUICK_SWITCH_MAX_ROWS - result.others.length);
    left = result.left + result.found.length - sessions.length;
    shown = [...sessions, ...result.others];
    isAskedFor = result.isAsked;
    listEl.replaceChildren(...shown.slice(0, QUICK_SWITCH_AT_ONCE).map((item, i) => makeRow(item, i, isAskedFor)));
    clearTimeout(adding);
    if (shown.length > QUICK_SWITCH_AT_ONCE) adding = setTimeout(addRows, QUICK_SWITCH_REST_MS);
    // With nothing typed the session you are in is not where you want to go.
    const skip = !input.value.trim() && shown.length > 1 && shown[0].session.sessionId === here;
    select(skip ? 1 : 0);
  }

  /** isAsked: it is there for its conversation, or can be. */
  function makeRow(item, i, isAsked = item.isSaid) {
    const starts = i > 0 && (item.type !== shown[i - 1].type || item.isSaid !== shown[i - 1].isSaid) ? ' starts-group' : '';
    const row = make(`quick-switch-row${item.type ? ' is-' + item.type : item.status ? ' is-' + item.status : ''}${starts}`);
    row.id = 'quick-switch-row-' + i;
    row.setAttribute('role', 'option');
    if (item.type) {
      fillRow(row, {
        name: item.type === 'project' ? `New session in ${item.name}` : item.name,
        where: [item.group, item.where === item.name ? '' : item.where].filter(Boolean).join(' · '),
        state: item.shortcut || '',
      });
    } else {
      const id = item.session.sessionId;
      const state = id === here ? 'Current' : QUICK_SWITCH_LABELS[item.status] || (item.time ? formatDate(new Date(item.time)) : '');
      fillRow(row, {
        name: item.name,
        where: [item.group, item.project, item.folder, isAsked && named.passages?.[id]?.snippet].filter(Boolean).join(' · '),
        state: item.running && isOwnedElsewhere(id) ? `${state} · other window`
          : !item.running && runsElsewhere(id) ? `${state} · other program`
          : item.archived ? `${state} · archived` : state,
      });
      const mark = window.PinColors?.buildMark(item.session);
      if (mark) row.prepend(mark);
    }
    row.addEventListener('click', (e) => go(i, e));
    return row;
  }

  // A session that finishes opening behind the list takes the focus; the next
  // letters would go to its shell. A dialog may have it.
  function onFocusIn(e) {
    if (!overlay.contains(e.target) && mayTakeKeyboard(overlay)) input.focus();
  }

  function close() {
    closed = true;
    clearTimeout(asking);
    clearTimeout(adding);
    window.api.leaveSearch?.('switcher'); // nobody waits for what was said
    document.removeEventListener('focusin', onFocusIn, true);
    overlay.remove();
    quickSwitcher = null;
    restoreFocusAfterAppDialog(previous);
  }

  /** e: the key or click. With Ctrl (Cmd on a Mac) a new session asks for its options first. */
  function go(index, e) {
    const item = shown[index];
    if (!item) return;
    // The terminal gets the keyboard first; a session opened here then takes it.
    close();
    // An Undo is another one the next time, and the newest slip stays the first.
    if (!item.isOnce) rememberPick(localStorage, item.key || 'session:' + item.session.sessionId, Date.now());
    if (!item.type) { goToSession(item); return; }
    const run = item.type === 'project' && (isMac ? e.metaKey : e.ctrlKey) ? item.configure : item.run;
    Promise.resolve(run()).catch((err) => console.error('[switcher] it did not run:', item.key, err));
  }

  input.addEventListener('input', () => {
    render();
    clearTimeout(asking);
    if (SessionLookup.pullRequestQuery(input.value)) askConversations();
    // Where names have the words too, what was said comes behind them: no row goes away from the Enter that is meant for it.
    else if (asksConversations(input.value.trim())) asking = setTimeout(askConversations, shown.length ? 250 : 100, { isMore: shown.length > 0 });
  });
  overlay.addEventListener('keydown', (e) => {
    if (handleQuickSwitchKey(e)) { e.stopPropagation(); return; }
    // Nothing typed here is a shortcut of the page underneath.
    e.stopPropagation();
    // Enter and the arrows belong to an input method while it composes.
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); ignoreHeldKey(); close(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) { ignoreHeldKey(); go(selected, e); } }
    else if (e.key === 'Tab') e.preventDefault();
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && shown.length) {
      e.preventDefault();
      select((selected + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length);
    }
  });
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) { e.preventDefault(); close(); }
    else if (e.target !== input) e.preventDefault(); // the field keeps the keyboard
  });

  quickSwitcher = { close };
  document.body.appendChild(overlay);
  noteLayer(overlay, () => input.focus(), previous); // dialog-keys.js
  document.addEventListener('focusin', onFocusIn, true);
  render();
  input.focus();
}

if (typeof window !== 'undefined' && window.api && window.api.onShowSession) {
  window.api.onShowSession(showFocusedSession);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { rankQuickSwitchItems, filterQuickSwitchItems, findQuickSwitchItems, saidQuickSwitchItems, asksConversations, quickSwitchKey, QUICK_SWITCH_MAX_ROWS };
}
