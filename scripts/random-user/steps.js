'use strict';

// The steps of the random user (scripts/random-user.js): which one comes next.
// Pure, so that a seed always gives the same list. A step names what it wants
// (window 1, session 17), never what is there: one that cannot be done at that
// moment is passed over. So steps can be taken out of a list and the rest still
// means the same, which is how the shortest list for a failure is found.

const { KEY_GROUPS } = require('../../public/keyboard-keys');

const PROJECTS = ['harbor', 'lighthouse', 'pier', 'dunes'];
const COUNT = 40;
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const word = (n) => { let out = ''; for (let i = n; i > 0 || !out; i = Math.floor(i / 26)) out = LETTERS[i % 26] + out; return out; };

const sessionNumber = (i) => ({
  id: `f0000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`,
  project: PROJECTS[i % PROJECTS.length],
  title: `Boat ${LETTERS[Math.floor(i / 10)]}${LETTERS[i % 10]} of the fleet`,
});
const SESSIONS = Array.from({ length: COUNT }, (_, i) => sessionNumber(i));
/** Another number of sessions, 99 at the most. Before the steps are made: they name them by their number. */
function haveSessions(count) { SESSIONS.splice(0, SESSIONS.length, ...Array.from({ length: count }, (_, i) => sessionNumber(i))); }

/** Numbers from 0 to 1, always the same for a seed (mulberry32). */
function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- The keys of keyboard-keys.js ---

const NAMED = {
  Enter: ['Enter', 13, '\r'], Esc: ['Escape', 27], Space: [' ', 32, ' ', 'Space'], Tab: ['Tab', 9], Backspace: ['Backspace', 8],
  Up: ['ArrowUp', 38], Down: ['ArrowDown', 40], Left: ['ArrowLeft', 37], Right: ['ArrowRight', 39],
  Home: ['Home', 36], End: ['End', 35], PageUp: ['PageUp', 33], PageDown: ['PageDown', 34], F1: ['F1', 112], F5: ['F5', 116], F10: ['F10', 121], Menu: ['ContextMenu', 93],
  '[': ['[', 219, '[', 'BracketLeft'], ']': [']', 221, ']', 'BracketRight'], '/': ['/', 191, '/', 'Slash'],
};
const MODIFIERS = { Alt: 1, Ctrl: 2, Shift: 8 };

/** 'Ctrl+Shift+P' as the page gets it: { key, code, keyCode, modifiers, text }. Null for the mouse. */
function parseKey(name) {
  const parts = name.split('+');
  const last = parts.pop();
  if (!parts.every((part) => part in MODIFIERS)) return null;
  const modifiers = parts.reduce((sum, part) => sum | MODIFIERS[part], 0);
  const typed = !(modifiers & 3);
  if (/^[A-Z]$/.test(last)) {
    const key = modifiers & 8 ? last : last.toLowerCase();
    return { key, code: `Key${last}`, keyCode: last.charCodeAt(0), modifiers, ...(typed && { text: key }) };
  }
  if (!NAMED[last]) return null;
  const [key, keyCode, text, code = key] = NAMED[last];
  return { key, code, keyCode, modifiers, ...(typed && text && { text }) };
}

// The menu of the window has these, and a key sent to the page does not get there. The steps zoom and reload do the same.
const MENU_KEYS = ['zoom', 'full-screen', 'reload', 'quit', 'hide', 'dev-tools'];
// A letter alone is what the user types, and the step `type` knows who has to get it.
const KEYS = [...new Set(KEY_GROUPS.flatMap(({ keys }) => keys).filter((key) => !MENU_KEYS.includes(key.id))
  .flatMap(({ key }) => [...key.matchAll(/`([^`]+)`/g)].map((m) => m[1])))].filter((name) => parseKey(name) && !/^[A-Z/]$/.test(name));

// --- What there is to do ---

const VIEWS = ['settings', 'help', 'stats', 'processes', 'files', 'messages', 'git', 'changed', 'switcher', 'prompts', 'answers', 'recent', 'projects', 'plans', 'memory', 'project', 'projectSettings', 'newDialog'];
// "box" is the input box of Claude Code, which "Message all" and a saved prompt need.
const SAYINGS = ['ask', 'work', 'rest', 'fail', 'later', 'permit', 'permit', 'permit twice', 'run', 'halt', 'stay', 'box', 'box', 'box', 'box', 'turns'];
const FILTERS = ['Pinned', 'Running', 'Today', 'Archived']; // of the View menu

const ENDS = ['Enter', 'Enter', 'Enter', 'Escape', 'nothing'];
const NAMES = ['own', 'own', 'own', 'notes.md', 'docs', 'a/b.md'];
const OWN = ['switcher', 'grid', 'start', 'message-all', 'answers', 'prompts']; // actions of app-keys.js

// Of kept.js: the settings it changes, and the places where it types something that is not sent.
const SETS = ['worktree', 'chrome', 'sidebarStrip', 'questionSound', 'planNotice', 'permissionMode', 'uiScale', 'terminalTheme', 'restoreOnStartup', 'terminalFontSize', 'readingSize', 'visibleSessionCount', 'worktreeName', 'addDirs', 'projectBaseDir'];
const PLACES = ['new session', 'start', 'attempts', 'cloud', 'next message', 'message all', 'saved prompt', 'schedule', 'todo', 'commit', 'merge', 'project name', 'branch', 'folder setting', 'set name', 'search'];

const COLORS = ['None', 'Red', 'Green', 'Blue'];
/** What stands in the menu of the model button, and the line it types. */
const MODELS = [['Opus', '/model opus'], ['Haiku', '/model haiku'], ['Low', '/effort low'], ['High', '/effort high']];

/** What stands behind "…" in the header (header-more.js). Not "Hand off": what it writes is the hook's business. */
const HEADER_MENU = ['Message history', 'Work of this session', 'Git history', 'Agents', 'Next messages', 'Auto handoff', 'Copy session ID'];

// Of git-hands.js, and what desk-hands.js looks for in the quick switcher: an ID, names, folders, actions, settings, a pull request, what was said.
const GIT_ACTS = ['open', 'stage', 'stage', 'unstage', 'key', 'all', 'none', 'commit', 'commit', 'commit', 'amend', 'discard', 'discard', 'several', 'how', 'history', 'refresh'];
const QUERIES = ['id', 'id', '', 'boat c', 'harbor', 'dunes', '#47', 'gate', 'zzz', 'this session', 'open', 'grid', 'font', 'needs you', 'message', 'process', 'tidy'];

/** how often, name, what else it needs. The window `w` is chosen for every one. */
const KINDS = [
  [22, 'open', (r) => ({ s: r.below(SESSIONS.length), how: r.one(['click', 'click', 'switcher']) })],
  [8, 'openThenType', (r) => ({ s: r.below(SESSIONS.length) })],
  [16, 'type', () => ({})],
  [8, 'say', (r) => ({ text: r.one(SAYINGS) })],
  [8, 'background', (r) => ({ s: r.below(SESSIONS.length), text: r.one(SAYINGS) })],
  [6, 'write', (r) => ({ s: r.below(SESSIONS.length) })],
  [5, 'stop', (r) => ({ from: r.one(['header', 'row']), answer: r.one(['yes', 'yes', 'yes', 'no', 'later']) })],
  [4, 'rename', (r) => ({ s: r.below(SESSIONS.length), end: r.one(['Enter', 'Enter', 'Escape', 'click', 'nothing']) })],
  [3, 'pin', (r) => ({ s: r.below(SESSIONS.length) })],
  [2, 'unread', (r) => ({ s: r.below(SESSIONS.length) })],
  [6, 'aside', (r) => ({ s: r.below(SESSIONS.length), until: r.one(['an hour', 'news', 'news', 'back', 'Escape']) })],
  [8, 'agents', (r) => ({ s: r.below(SESSIONS.length), end: r.chance(0.5) })],
  [4, 'archive', (r) => ({ s: r.below(SESSIONS.length), undo: r.chance(0.7) })],
  [4, 'search', (r) => ({ text: r.one(['boat a', 'boat', 'fleet', 'zzz', 'boat cb']) })],
  [4, 'clearSearch', (r) => ({ how: r.one(['button', 'Escape']) })],
  [3, 'filter', (r) => ({ label: r.one(FILTERS) })],
  [6, 'grid', (r) => ({ how: r.one(['button', 'key']) })],
  [3, 'card', (r) => ({ n: r.below(12), twice: r.chance(0.3) })],
  [6, 'move', (r) => ({ to: r.one(['other', 'other', 'new']) })],
  [3, 'newWindow', () => ({})],
  [3, 'closeWindow', () => ({})],
  [3, 'reopenWindow', () => ({})],
  [3, 'reload', () => ({})],
  [22, 'view', (r) => ({ view: r.one(VIEWS), s: r.below(SESSIONS.length) })],
  [24, 'leave', (r) => ({ how: r.one(['Escape', 'sessions']) })],
  [4, 'resize', (r) => ({ width: 800 + 20 * r.below(89), height: 600 + 20 * r.below(41) })],
  [2, 'zoom', (r) => ({ by: r.one([-1, 0, 0, 1]) })],
  [18, 'key', (r) => ({ key: r.one(KEYS) })],
  [4, 'tab', (r) => ({ times: 1 + r.below(8), back: r.chance(0.3) })],
  [3, 'back', (r) => ({ by: r.one([-1, -1, 1]) })],
  [3, 'newSession', (r) => ({ p: r.below(PROJECTS.length), plain: r.chance(0.3) })],
  [5, 'projectTab', (r) => ({ n: r.below(8) })],
  [5, 'projectRow', (r) => ({ n: r.below(12) })],
  [2, 'sidebar', () => ({})],
  // What features.js does.
  [6, 'group', (r) => ({ act: r.one(['new', 'new', 'into', 'into', 'out', 'fold', 'fold', 'rename', 'dissolve', 'undo']), p: r.below(PROJECTS.length), n: r.below(4), end: r.one(ENDS) })],
  [12, 'byHand', (r) => ({ act: r.one(['file', 'folder', 'rename', 'rename', 'move', 'move', 'bin', 'undo', 'undo', 'open']), n: r.below(12), to: r.below(12), name: r.one(NAMES), end: r.one([...ENDS, 'click']) })],
  [6, 'tidy', (r) => ({ act: r.one(['open', 'choose', 'archive', 'archive', 'back', 'undo', 'undo', 'delete', 'all', 'sort']), n: r.below(20), answer: r.one(['yes', 'no', 'later']) })],
  [5, 'worktree', (r) => ({ act: r.one(['new', 'new', 'remove', 'remove', 'clean', 'session', 'size', 'look']), n: r.below(5), answer: r.one(['yes', 'yes', 'no', 'later']) })],
  [5, 'prompt', (r) => ({ act: r.one(['pick', 'pick', 'new', 'new', 'delete', 'undo']), n: r.below(4), end: r.one(ENDS) })],
  [6, 'messageAll', (r) => ({ act: r.one(['send', 'send', 'send', 'draft', 'cancel', 'chip']), n: r.below(9) })],
  [5, 'startField', (r) => ({ p: r.chance(0.5) ? r.below(PROJECTS.length) : null, end: r.one(['Enter', 'behind', 'Escape', 'later']) })],
  [5, 'label', (r) => ({ s: r.below(SESSIONS.length), text: r.one(['paint', 'needs work', 'paint, tide', '']), end: r.one(ENDS) })],
  [2, 'labelFilter', (r) => ({ n: r.below(3) })],
  [3, 'look', (r) => ({ look: r.one(['light', 'dark', 'system']) })],
  [8, 'answer', (r) => ({ where: r.one(['grid', 'list']), n: r.below(3) })],
  [4, 'ownKey', (r) => ({ id: r.one(OWN), key: r.one(['Ctrl+Shift+U', 'Ctrl+Shift+Q', 'Ctrl+Shift+Z', 'Ctrl+Shift+Y', '', 'default', 'default']), use: r.chance(0.5) })],
  [3, 'fileFromOutside', (r) => ({ p: r.below(PROJECTS.length) })],
  [3, 'typeText', () => ({})],
  // What newest.js does.
  [9, 'nextMessages', (r) => ({ act: r.one(['add', 'add', 'add', 'add', 'pause', 'pause', 'send', 'send', 'up', 'down', 'edit', 'delete', 'undo']), s: r.below(SESSIONS.length), n: r.below(4), end: r.one(ENDS) })],
  [6, 'attempts', (r) => ({ act: r.one(['new', 'new', 'compare', 'compare', 'file', 'open', 'change', 'keep', 'keep', 'fold', 'apart']), n: r.below(4), end: r.one(ENDS), answer: r.one(['yes', 'yes', 'no', 'later']) })],
  [7, 'startSet', (r) => ({ act: r.one(['save', 'save', 'start', 'start', 'start', 'stop', 'undo', 'delete', 'new', 'rename', 'out', 'up', 'down']), n: r.below(4), end: r.one([...ENDS, 'click']) })],
  [6, 'cloud', (r) => ({ act: r.one(['open', 'new', 'link', 'link', 'attach', 'attach', 'take', 'remove', 'remove', 'undo']), n: r.below(6), end: r.one([...ENDS, 'click']) })],
  [5, 'model', (r) => ({ value: r.one(MODELS), box: r.chance(0.5), back: r.chance(0.2) })],
  [4, 'pull', (r) => ({ act: r.one(['on', 'on', 'off', 'header', 'menu', 'repair', 'repair']), n: r.below(4) })],
  [6, 'merge', (r) => ({ act: r.one(['open', 'more', 'into', 'merge', 'merge', 'merge', 'undo', 'undo', 'ask']), n: r.below(6), end: r.one([...ENDS, 'click']) })],
  [6, 'replace', (r) => ({ act: r.one(['look', 'one', 'one', 'all', 'all', 'undo', 'undo']), n: r.below(6), back: r.chance(0.4), answer: r.one(['yes', 'yes', 'no', 'later']) })],
  [5, 'editDiff', (r) => ({ act: r.one(['edit', 'edit', 'take', 'undo']), end: r.one([...ENDS, 'click']) })],
  [5, 'color', (r) => ({ what: r.one(['session', 'session', 'folder']), s: r.below(SESSIONS.length), p: r.below(PROJECTS.length), name: r.one(COLORS) })],
  [4, 'work', (r) => ({ act: r.one(['open', 'copy', 'file', 'button']), s: r.below(SESSIONS.length), n: r.below(6) })],
  [4, 'agentsPage', (r) => ({ act: r.one(['open', 'row', 'row', 'filter', 'search', 'close']), n: r.below(6) })],
  [4, 'carry', (r) => ({ act: r.one(['export', 'export', 'import', 'import', 'undo', 'cancel']), n: r.below(6), end: r.one(ENDS) })],
  // What day.js does.
  [6, 'headerMenu', (r) => ({ label: r.one(HEADER_MENU), way: r.one(['click', 'click', 'click', 'Escape', 'twice']) })],
  [3, 'context', (r) => ({ part: 10 + r.below(85), ultracode: r.chance(0.4), due: r.chance(0.4) })],
  [5, 'notice', (r) => ({ act: r.one(['update', 'later', 'line', 'line', 'any']), n: r.below(4) })],
  [5, 'details', (r) => ({ s: r.below(SESSIONS.length), end: r.one(['Escape', 'x', 'outside', 'link', 'nothing']) })],
  [6, 'fewer', (r) => ({ n: r.below(6), what: r.one(['line', 'line', 'line', 'project']) })],
  [6, 'placeKept', (r) => ({ n: r.below(7), how: r.one(['search', 'search', 'Pinned', 'Running', 'Today']) })],
  [5, 'claudeFile', (r) => ({ file: r.below(3), show: r.chance(0.5) })],
  [8, 'limit', (r) => ({ act: r.one(['meet', 'met', 'met', 'menu', 'mark', 'all', 'choose', 'dismiss']), s: r.below(SESSIONS.length), n: r.below(6) })],
  [4, 'work3', (r) => ({ act: r.one(['open', 'part', 'rename', 'rename', 'fold']), end: r.one(['Enter', 'Enter', 'Escape']) })],
  [2, 'clearIt', (r) => ({ s: r.below(SESSIONS.length) })],
  [8, 'print', (r) => ({ s: r.below(SESSIONS.length), lines: r.one([5, 40, 300]), ms: r.one([0, 5, 20]) })],
  [5, 'graph', (r) => ({ act: r.one(['open', 'close', 'filter', 'note', 'button', 'button']), n: r.below(4) })],
  [4, 'scale', (r) => ({ scale: r.one([1, 1.25, 1.5, 2]), ...r.one([{ width: 1920, height: 1080 }, { width: 2560, height: 1440 }, { width: 1600, height: 1200 }]) })],
  [2, 'slowly', (r) => ({ times: r.one([2, 4]), steps: 3 + r.below(8) })],
  [4, 'stopOther', (r) => ({ s: r.below(SESSIONS.length), answer: r.one(['yes', 'yes', 'no']) })],
  [1, 'quit', (r) => ({ answer: r.one(['Escape', 'Cancel', 'session', 'stop', 'stop']), restore: r.one(['auto', 'auto', 'ask', 'off']) })],
  [2, 'secondStart', () => ({})],
  // What kept.js does.
  [9, 'setting', (r) => ({ set: r.one(SETS), n: r.below(6), p: r.chance(0.5) ? r.below(PROJECTS.length) : null, end: r.one(['Enter', 'Enter', 'Escape', 'click', 'reload']), undo: r.chance(0.6) })],
  [9, 'typed', (r) => ({ field: r.one(PLACES), by: r.one(['Escape', 'Escape', 'view', 'view', 'reload', 'reload', 'crash', 'window']), keep: r.chance(0.5) })],
  [3, 'archiveAll', (r) => ({ p: r.below(PROJECTS.length), answer: r.one(['yes', 'yes', 'yes', 'Enter', 'Escape']), undo: r.chance(0.8) })],
  [3, 'enterIsNo', (r) => ({ s: r.below(SESSIONS.length) })],
  [5, 'menu', (r) => ({ which: r.one(['row', 'row', 'folder', 'folder', 'view', 'header', 'new']), s: r.below(SESSIONS.length), down: 1 + r.below(14) })],
  [4, 'firstMessage', (r) => ({ s: r.below(SESSIONS.length), end: r.one(['Enter', 'Enter', 'Escape', 'nothing']) })],
  [3, 'changedBy', (r) => ({ n: r.below(6) })],
  [2, 'weekday', (r) => ({ day: r.below(7) })],
  [4, 'halfStarted', (r) => ({ s: r.below(SESSIONS.length), ms: r.one([0, 30, 100, 300, 800]) })],
  // What git-hands.js does.
  [7, 'outside', (r) => ({ act: r.one(['change', 'change', 'change', 'stash', 'branch', 'commit']), n: r.below(12) })],
  [16, 'gitTab', (r) => ({ act: r.one(GIT_ACTS), n: r.below(12), answer: r.one(['yes', 'yes', 'yes', 'no', 'Enter', 'later']), end: r.one(ENDS) })],
  [2, 'branches', (r) => ({ n: r.below(10) })],
  [4, 'pullMake', (r) => ({ act: r.one(['look', 'write', 'make', 'make']), end: r.one([...ENDS, 'click']) })],
  // What desk-hands.js does.
  [11, 'file', (r) => ({ act: r.one(['open', 'type', 'type', 'save', 'save', 'under', 'under', 'notice']), where: r.one(['project', 'panel']), n: r.below(6), end: r.one(['save', 'both']) })],
  [7, 'halfTyped', (r) => ({ how: r.one(['other', 'other', 'new', 'reload', 'crash', 'window', 'view']), send: r.chance(0.6) })],
  [8, 'switcher', (r) => ({ query: r.one(QUERIES), down: r.one([0, 0, 1, 2, 5]), end: r.one(['Enter', 'Enter', 'Enter', 'Escape', 'Ctrl', 'click']), s: r.below(SESSIONS.length) })],
  [4, 'takeBack', (r) => ({ n: r.below(8), stops: r.chance(0.5), send: r.chance(0.6) })],
  [5, 'putAt', (r) => ({ n: r.below(12), from: r.one(['terminal', 'terminal', 'file']), send: r.chance(0.6) })],
  [2, 'goOn', (r) => ({ s: r.below(SESSIONS.length), end: r.one(['Enter', 'twice', 'nothing', 'Escape']) })],
  [4, 'stopUndo', (r) => ({ undo: r.chance(0.8) })],
  [4, 'cardType', (r) => ({ n: r.below(12) })],
  [1, 'crash', () => ({})],
  [1, 'pause', (r) => ({ ms: 200 + 100 * r.below(14) })],
];
const OFTEN = 8;

// What card-hands.js does, with the active sessions on top (--cards). Apart from the others, so that a seed without them stays what it was.
const CARD_ACTS = ['open', 'open', 'open', 'rename', 'pin', 'pin', 'aside', 'aside', 'back', 'archive', 'stop', 'stop', 'again', 'again', 'again', 'unread', 'clear', 'move', 'move'];
const LIST_LINES = ['Folder', 'State', 'Nothing', 'Last used', 'Name', 'By hand', 'Sort the list now', 'Fold all groups', 'Unfold all groups', 'One row for work'];
const CARD_KINDS = [
  [22, 'others', () => ({})],
  [16, 'listView', (r) => ({ view: r.one(['active', 'all']), how: r.one(['click', 'click', 'key']) })],
  [4, 'onTop', (r) => ({ on: r.chance(0.65) })],
  [8, 'listAs', (r) => ({ line: r.one(LIST_LINES) })],
  [70, 'onCard', (r) => ({ act: r.one(CARD_ACTS), n: r.below(60), part: r.one(['card', 'card', 'card', 'pinned', 'other']), end: r.one(['Enter', 'Enter', 'Escape', 'click', 'nothing']), undo: r.chance(0.6) })],
  [18, 'moveCard', (r) => ({ n: r.below(60), to: r.below(60), how: r.one(['drag', 'drag', 'Alt+Up', 'Alt+Down']), undo: r.chance(0.3) })],
  [20, 'flows', (r) => ({ n: r.below(60), act: r.one(['begin', 'begin', 'more', 'more', 'done', 'done', 'finish']) })],
  [24, 'cardSays', (r) => ({ n: r.below(60), who: r.one(['claude', 'claude', 'asks', 'user']) })],
  [8, 'cardContext', (r) => ({ n: r.below(60), part: 10 + r.below(85) })],
  [14, 'walk', (r) => ({ down: r.below(9), end: r.one(['Enter', 'Escape', 'nothing', 'nothing']) })],
];
/** With the cards on, these come so many times as often: what a card has to follow. All others less: what they do is far from the list. */
const NEAR = { open: 1, openThenType: 1, type: 1, say: 2, background: 4, write: 1, stop: 1, rename: 1, pin: 1, aside: 1, agents: 2, archive: 1, search: 4, clearSearch: 4, filter: 3, move: 2, newWindow: 2, closeWindow: 1.5, reopenWindow: 2, reload: 1, resize: 1, newSession: 1, print: 1, sidebar: 1, clearIt: 2, stopUndo: 1, archiveAll: 1, attempts: 1, details: 1, menu: 1, grid: 1, slowly: 1, scale: 1, halfStarted: 1, quit: 1, crash: 1, limit: 1 };
const FAR = 0.2;
const kindsWithCards = () => [...KINDS.map(([weight, kind, more]) => [weight * (NEAR[kind] ?? FAR), kind, more]), ...CARD_KINDS];

/** The first `count` steps of a seed. often: names of kinds that come so many times as often. cards: with those of the cards on top. at: its number, which a step keeps when others are taken out. */
function makeSteps(seed, count, often = [], { cards = false } = {}) {
  const kinds = (cards ? kindsWithCards() : KINDS).map(([weight, kind, more]) => [often.includes(kind) ? weight * OFTEN : weight, kind, more]);
  const total = kinds.reduce((sum, [weight]) => sum + weight, 0);
  const random = createRandom(seed);
  const r = {
    below: (n) => Math.floor(random() * n),
    one: (list) => list[Math.floor(random() * list.length)],
    chance: (p) => random() < p,
  };
  const steps = [];
  let w = 0;
  for (let at = 1; at <= count; at++) {
    if (r.chance(0.2)) w = r.below(3); // the user stays in a window for a while
    let left = random() * total;
    const [, kind, more] = kinds.find(([weight]) => (left -= weight) < 0) || kinds[0];
    // hurry: the next step comes before this one has had its effect.
    steps.push({ at, w, kind, ...more(r), ...(r.chance(0.2) && { hurry: true }) });
  }
  return steps;
}

/**
 * The shortest list that still fails, by leaving out parts of it.
 * fails(lists) tries several at once and answers with the first that failed, or null.
 */
async function shortest(steps, fails, atOnce = 4) {
  let parts = 2;
  while (steps.length > 1) {
    const size = Math.ceil(steps.length / parts);
    const lists = [];
    for (let from = 0; from < steps.length; from += size) lists.push([...steps.slice(0, from), ...steps.slice(from + size)]);
    // The beginning is left out first: what happened long ago matters least.
    let found = null;
    for (let i = 0; i < lists.length && !found; i += atOnce) found = await fails(lists.slice(i, i + atOnce));
    if (found) { steps = found; parts = Math.max(2, parts - 1); } else if (size === 1) break;
    else parts = Math.min(steps.length, parts * 2);
  }
  return steps;
}

module.exports = { OWN, SETS, PLACES, PROJECTS, SESSIONS, KEYS, KINDS, CARD_KINDS, haveSessions, createRandom, makeSteps, parseKey, shortest, word };
