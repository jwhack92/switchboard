// --- Quick switcher ----------------------------------------------------------
//
// Cmd/Ctrl+Shift+P opens a list of every session over the page: type to filter
// by session name, folder or project, arrows to choose, Enter to go there.
// Cmd/Ctrl+Shift+J goes straight to the next session that needs you.
//
// A session another window is showing stays there: that window is brought to
// the front (window-registry.js focusSession). A click in the sidebar pulls
// such a session over instead; a switcher is for going to a session, not for
// moving it.
//
// Classic script, loaded before app.js. The functions down to quickSwitchItems
// are pure and take what they need, so node --test can run them. The rest
// reads app.js's globals when it is called:
//   cachedAllProjects, cachedProjectTreeAll, attentionSessions,
//   responseReadySessions, sessionBusyState, sessionEventTime, activeSessionId,
//   activePtyIds, openSessions, sessionMap, openSession, showSession,
//   clearNotifications, isOwnedElsewhere
// and utils.js (cleanDisplayName, shortProjectPath, formatDate), dialogs.js
// (restoreFocusAfterAppDialog).
//
// Names come from transcripts, folders and projects, so every text goes in
// through textContent.

/** Rows built at once. The rest is counted under the list: typing narrows it. */
const QUICK_SWITCH_MAX_ROWS = 60;

const QUICK_SWITCH_LABELS = { attention: 'Needs you', ready: 'Finished', working: 'Working' };
const QUICK_SWITCH_ORDER = { attention: 0, ready: 1, working: 2 };

/**
 * What a session is doing: 'attention', 'ready' (finished, not looked at),
 * 'working', or '' for anything else.
 *
 * The only place this file asks. These sets hold what THIS window was told,
 * and main tells only the window that shows a session, so a session in another
 * window has no status here.
 */
function quickSwitchStatus(sessionId) {
  if (attentionSessions.has(sessionId)) return 'attention';
  if (responseReadySessions.has(sessionId)) return 'ready';
  if (sessionBusyState.get(sessionId) === true) return 'working';
  return '';
}

/** Needs you, finished and unread, working, then the rest; newest first in each. */
function rankQuickSwitchItems(items) {
  const rank = (item) => QUICK_SWITCH_ORDER[item.status] ?? 3;
  return [...items].sort((a, b) => rank(a) - rank(b) || b.time - a.time);
}

/** Every word of the query has to be in the name, the folder or the project. */
function filterQuickSwitchItems(items, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((item) => {
    const text = `${item.name}\n${item.folder}\n${item.project}`.toLowerCase().replace(/\\/g, '/');
    return words.every(word => text.includes(word.replace(/\\/g, '/')));
  });
}

/** 'open' for Cmd/Ctrl+Shift+P, 'next' for Cmd/Ctrl+Shift+J, else null. */
function quickSwitchKey(e, mac) {
  // By code: the letter in e.key follows the keyboard layout and Caps Lock.
  if (!(mac ? e.metaKey : e.ctrlKey) || !e.shiftKey || e.altKey) return null;
  if (e.code === 'KeyP') return 'open';
  if (e.code === 'KeyJ') return 'next';
  return null;
}

/** Every session the switcher offers, ranked. An archived one only while it runs. */
function quickSwitchItems() {
  const projectNames = new Map();
  const sessions = new Map();
  const add = (list) => {
    for (const s of list || []) {
      if (s && s.sessionId && (!s.archived || activePtyIds.has(s.sessionId))) sessions.set(s.sessionId, s);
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
    name: cleanDisplayName(session.name || session.aiTitle || session.summary) || 'New session',
    folder: session.projectPath ? shortProjectPath(session.projectPath) : '',
    project: projectNames.get(session.sessionId) || '',
    status: quickSwitchStatus(session.sessionId),
    time: sessionEventTime(session),
  })));
}

/** Go to a session: here, or in the window that is showing it. */
async function goToSession(session) {
  if (isOwnedElsewhere(session.sessionId)) {
    const id = session.sessionId;
    const reply = await window.api.focusSession(id).catch(() => null);
    if (reply && reply.ok) {
      // Looked at over there, so whatever this window still held about it is old.
      clearNotifications(id);
      return;
    }
    // That window closed in the meantime; nobody shows the session now.
  }
  await openSession(session);
}

/** Main brought this window to the front for a session it shows. */
function showFocusedSession(sessionId) {
  const entry = openSessions.get(sessionId);
  // An ended one stays as it is: openSession would start it again.
  if (entry && entry.closed) return;
  if (entry) { showSession(sessionId); return; }
  const session = sessionMap.get(sessionId);
  if (session) openSession(session);
}

let quickSwitcher = null; // { close } while the list is on screen
let quickSwitchNoteTimer = 0;

function goToNextNeedingYou() {
  const next = quickSwitchItems().find(i => i.status === 'attention' && i.session.sessionId !== activeSessionId);
  if (!next) { showQuickSwitchNote('No session needs you'); return; }
  if (quickSwitcher) quickSwitcher.close({ restoreFocus: false });
  goToSession(next.session);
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
  const action = quickSwitchKey(e, isMac);
  if (!action) return false;
  if (e.type === 'keydown') {
    e._handled = true;
    e.preventDefault();
    if (!e.repeat) {
      if (action === 'next') goToNextNeedingYou();
      else if (quickSwitcher) quickSwitcher.close();
      else openQuickSwitcher();
    }
  }
  return true;
}

function openQuickSwitcher() {
  // Not over a dialog: it is asking something, and its keys are its own.
  if (quickSwitcher || document.querySelector('.modal-overlay, .add-project-overlay, .new-session-overlay')) return;
  const previous = document.activeElement;
  const items = quickSwitchItems();
  let shown = [];
  let selected = 0;

  const make = (className, parent, tag = 'div') => {
    const el = document.createElement(tag);
    el.className = className;
    if (parent) parent.appendChild(el);
    return el;
  };
  const overlay = make('quick-switch-overlay');
  const box = make('quick-switch', overlay);
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Go to session');
  const input = make('quick-switch-input', box, 'input');
  input.type = 'text';
  input.spellcheck = false;
  input.placeholder = 'Go to session: name, folder or project';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', 'quick-switch-list');
  const listEl = make('quick-switch-list', box);
  listEl.id = 'quick-switch-list';
  listEl.setAttribute('role', 'listbox');
  const footer = make('quick-switch-footer', box);

  function select(index) {
    selected = index;
    [...listEl.children].forEach((row, i) => {
      row.classList.toggle('selected', i === index);
      row.setAttribute('aria-selected', String(i === index));
    });
    const row = listEl.children[index];
    if (row) {
      input.setAttribute('aria-activedescendant', row.id);
      row.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function render() {
    const found = filterQuickSwitchItems(items, input.value);
    shown = found.slice(0, QUICK_SWITCH_MAX_ROWS);
    listEl.replaceChildren(...shown.map((item, i) => {
      const id = item.session.sessionId;
      const row = make('quick-switch-row' + (item.status ? ' is-' + item.status : ''));
      row.id = 'quick-switch-row-' + i;
      row.setAttribute('role', 'option');
      make('quick-switch-dot', row, 'span');
      const text = make('quick-switch-text', row);
      make('quick-switch-name', text).textContent = item.name;
      make('quick-switch-where', text).textContent = [item.project, item.folder].filter(Boolean).join(' · ');
      const state = id === activeSessionId ? 'Current' : QUICK_SWITCH_LABELS[item.status] || (item.time ? formatDate(new Date(item.time)) : '');
      make('quick-switch-state', row, 'span').textContent = isOwnedElsewhere(id) ? `${state} · other window` : state;
      row.addEventListener('click', () => go(i));
      return row;
    }));
    footer.textContent = !found.length ? 'No session matches'
      : found.length > shown.length ? `${found.length - shown.length} more: type to narrow the list`
      : 'Enter opens · Esc closes';
    // With nothing typed the session you are in is not where you want to go.
    const skip = !input.value.trim() && shown.length > 1 && shown[0].session.sessionId === activeSessionId;
    select(skip ? 1 : 0);
  }

  function close({ restoreFocus = true } = {}) {
    overlay.remove();
    quickSwitcher = null;
    if (restoreFocus) restoreFocusAfterAppDialog(previous);
  }

  function go(index) {
    const item = shown[index];
    if (!item) return;
    // The terminal gets the keyboard first; a session opened here then takes it.
    close();
    goToSession(item.session);
  }

  input.addEventListener('input', render);
  overlay.addEventListener('keydown', (e) => {
    if (handleQuickSwitchKey(e)) { e.stopPropagation(); return; }
    // Nothing typed here is a shortcut of the page underneath.
    e.stopPropagation();
    // Enter and the arrows belong to an input method while it composes.
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) go(selected); }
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
  render();
  input.focus();
}

if (typeof window !== 'undefined' && window.api && window.api.onShowSession) {
  window.api.onShowSession(showFocusedSession);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { rankQuickSwitchItems, filterQuickSwitchItems, quickSwitchKey, QUICK_SWITCH_MAX_ROWS };
}
