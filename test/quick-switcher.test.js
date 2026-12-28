const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const { createAppKeys } = require('../public/app-keys');
const { cut, load } = require('../test-support/source-cut');
const { ELEMENTS } = require('../test-support/page-elements');
const { layerKeys } = require('../test-support/layer-keys');
const {
  rankQuickSwitchItems, filterQuickSwitchItems, findQuickSwitchItems, quickSwitchKey: switchKey, QUICK_SWITCH_MAX_ROWS,
} = require('../public/quick-switcher');

// The quick switcher (public/quick-switcher.js): its list, its keys, and where
// Enter goes. The file runs whole in a vm context against a small fake page.
// What that cannot show, and the app has to: how it looks, that Chromium moves
// the focus as the fake does, and that Windows really brings a window forward.

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const key = (code, more = {}) => ({ type: 'keydown', code, key: '', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, repeat: false, ...more });

// --- Pure rules ---

test('order: needs you, finished, working, the rest; the newest first in each', () => {
  const item = (name, status, time) => ({ name, status, time });
  const items = [
    item('old idle', '', 10), item('working', 'working', 90), item('new idle', '', 99),
    item('finished', 'ready', 5), item('asks, older', 'attention', 1), item('asks, newer', 'attention', 2),
  ];
  assert.deepEqual(rankQuickSwitchItems(items).map(i => i.name),
    ['asks, newer', 'asks, older', 'finished', 'working', 'new idle', 'old idle']);
  assert.equal(items[0].name, 'old idle', 'the list it was given is left alone');
});

test('filter: every word, in any order, in the name, the folder or the project', () => {
  const items = [
    { name: 'Fix login', folder: 'work/shop', project: 'Webshop' },
    { name: 'Fix tests', folder: 'work/tools', project: '' },
  ];
  const names = (q) => filterQuickSwitchItems(items, q).map(i => i.name);
  assert.deepEqual(names(''), ['Fix login', 'Fix tests']);
  assert.deepEqual(names('   '), ['Fix login', 'Fix tests']);
  assert.deepEqual(names('FIX'), ['Fix login', 'Fix tests']);
  assert.deepEqual(names('webshop fix'), ['Fix login']);
  assert.deepEqual(names('tools'), ['Fix tests']);
  assert.deepEqual(names('work\\shop'), ['Fix login'], 'a path typed the Windows way');
  assert.deepEqual(names('fix nothing'), []);
  assert.deepEqual(names('.*'), [], 'text, not a pattern');
  assert.deepEqual(names('loginwork'), [], 'a word does not run from one field into the next');
});

test('order while typing: the name before the folder, whole words before parts, then what the list goes by', () => {
  const item = (name, more = {}) => ({ session: { sessionId: name }, name, folder: 'work/shop', project: '', status: '', time: 1, ...more });
  const items = [item('Login page', { folder: 'work/fix' }), item('Prefix login'), item('Fix login', { time: 2 }), item('Login fix', { status: 'attention' })];
  const names = (q, more) => findQuickSwitchItems(items, q, more).map((i) => i.name);
  assert.deepEqual(names('login fix'), ['Login fix', 'Fix login', 'Prefix login', 'Login page']);
  assert.deepEqual(names('the lgoin'), ['Login fix', 'Fix login', 'Prefix login', 'Login page'].sort((a, b) => names('login').indexOf(a) - names('login').indexOf(b)));
  assert.deepEqual(names('the lgoin', { isLoose: false }), []);
  assert.deepEqual(names('zzz', { also: new Set(['Prefix login', 'Login page']), inOrder: true }), ['Prefix login', 'Login page'], 'as main found them');
});

test('keys: by position, with exactly the platform modifier and Shift', (t) => {
  t.after(() => { delete global.AppKeys; });
  const quickSwitchKey = (e, mac) => { global.AppKeys = createAppKeys({ mac }); return switchKey(e); };
  assert.equal(quickSwitchKey(key('KeyP', { key: 'з' }), false), 'open', 'a Cyrillic layout');
  assert.equal(quickSwitchKey(key('KeyJ'), false), 'next');
  assert.equal(quickSwitchKey(key('KeyK'), false), null);
  assert.equal(quickSwitchKey(key('KeyP', { shiftKey: false }), false), null, 'Ctrl+P belongs to the shell');
  assert.equal(quickSwitchKey(key('KeyJ', { shiftKey: false }), false), null, 'Ctrl+J too');
  assert.equal(quickSwitchKey(key('KeyP', { altKey: true }), false), null, 'AltGr');
  assert.equal(quickSwitchKey(key('KeyP'), true), null, 'Ctrl on a Mac');
  assert.equal(quickSwitchKey(key('KeyP', { ctrlKey: false, metaKey: true }), true), 'open');
});

// --- The list on a fake page ---

function fakePage() {
  const listeners = [];
  const doc = {
    activeElement: null,
    addEventListener: (type, fn) => listeners.push({ type, fn }),
    removeEventListener: (type, fn) => { const i = listeners.findIndex(l => l.type === type && l.fn === fn); if (i >= 0) listeners.splice(i, 1); },
    listeners,
  };
  class El {
    constructor(tag) { Object.assign(this, { tag, className: '', textContent: '', value: '', children: [], attrs: {}, heard: {}, parent: null }); }
    get classList() {
      const names = () => this.className.split(' ').filter(Boolean);
      return { contains: (c) => names().includes(c), toggle: (c, on) => { this.className = names().filter(n => n !== c).concat(on ? [c] : []).join(' '); } };
    }
    set innerHTML(_) { throw new Error('innerHTML must not be used here'); }
    setAttribute(k, v) { this.attrs[k] = v; }
    removeAttribute(k) { delete this.attrs[k]; }
    appendChild(el) { el.parent = this; this.children.push(el); return el; }
    replaceChildren(...els) { this.children = []; els.forEach(el => this.appendChild(el)); }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; }
    addEventListener(type, fn) { (this.heard[type] ||= []).push(fn); }
    focus() { doc.activeElement = this; for (const l of [...listeners]) if (l.type === 'focusin') l.fn({ target: this }); }
    contains(el) { for (; el; el = el.parent) if (el === this) return true; return false; }
    closest(selector) { for (let el = this; el; el = el.parent) if (selector.split(',').some(s => el.classList.contains(s.trim().slice(1)))) return el; return null; }
    scrollIntoView() {}
    all() { return this.children.flatMap(c => [c, ...c.all()]); }
    /** An event on this element, bubbling until something stops it. Says if it reached the page. */
    fire(type, more = {}) {
      const e = { type, target: this, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...more };
      for (let el = this; el && !e.stopped; el = el.parent) for (const fn of el.heard[type] || []) fn(e);
      return e;
    }
  }
  doc.body = new El('body');
  doc.createElement = (tag) => new El(tag);
  doc.querySelector = (selector) => doc.body.all().find(el => selector.split(',').some(s => el.classList.contains(s.trim().slice(1)))) || null;
  return doc;
}

const session = (id, more = {}) => ({ sessionId: id, summary: id, projectPath: 'C:\\work\\' + id, modified: 1, ...more });

/**
 * `running`: ids that run. `live`: what main says about an id when it is asked,
 * by default what the list knew (owned ones are in window 2, this is window 1).
 * `covered`: another view hides the active session. `openReply`: what opening answers.
 */
function harness(sessions, { active = null, owned = {}, running = [], live = {}, focusReply = { ok: true }, projects = [], mac = false, tab = 'sessions', covered = false, openReply,
  folders = [], open = [], view = 'session', handoff = null, typedName = null, otherProgram = [], search = () => ({ ids: [] }) } = {}) {
  const document = fakePage();
  const calls = [];
  let onShow = null;
  const did = (what) => (...args) => { calls.push([what, ...args]); };
  const terminal = document.createElement('textarea');
  document.body.appendChild(terminal);
  terminal.focus();
  const ctx = {
    ClosedWindow: { canReopen: () => false },
    // Nothing of it runs by itself: rest() does what is asked for so many ms later.
    document, console, later: new Map(), setTimeout: (run, ms, more) => { const id = ctx.later.size + 1; ctx.later.set(id, { run: () => run(more), ms }); return id; }, clearTimeout: (id) => ctx.later.delete(id), isMac: mac, calls, terminal,
    cachedAllProjects: [{ sessions }], cachedProjectTreeAll: { projects },
    needsYou: new Set(), sessionNeedsYou: (id) => ctx.needsYou.has(id), since: new Map(), needsYouSince: (id) => ctx.since.get(id) ?? null, aside: new Set(), isSessionSetAside: (id) => ctx.aside.has(id), attentionSessions: new Set(), responseReadySessions: new Set(), sessionBusyState: new Map(),
    // The rule of the rows (session-state.js), as far as a list needs it. agents: go on after the turn. failed: in error.
    agents: new Set(), failed: new Set(),
    stateForId: (id) => ({ state: ctx.failed.has(id) ? 'error' : ctx.aside.has(id) ? 'aside' : ctx.needsYou.has(id) ? 'attention' : ctx.sessionBusyState.get(id) || ctx.agents.has(id) ? 'running' : ctx.responseReadySessions.has(id) ? 'ready' : '' }),
    activePtyIds: new Set([...running, ...Object.keys(owned)]), myWindowId: 1, activeTab: tab, openSessions: new Map(), sessionMap: new Map(sessions.map(s => [s.sessionId, s])),
    activeSessionId: active,
    sessionEventTime: (s) => s.modified,
    isOwnedElsewhere: (id) => !!owned[id], runsElsewhere: (id) => otherProgram.includes(id), copyText: did('copy'), resumeCommand: (s) => 'claude --resume ' + s.sessionId,
    FolderGroups: { nameOf: () => '' },
    cleanDisplayName: (n) => n, shortProjectPath: (p) => p.split('\\').slice(-2).join('/'), formatDate: () => 'then',
    openSession: async (s) => { calls.push(['open', s.sessionId]); return openReply; },
    showSession: did('show'),
    setActiveSession: (id) => { calls.push(['active', id]); ctx.activeSessionId = id; },
    isTerminalShown: (id) => id === ctx.activeSessionId && !covered && !ctx.historyPanel && !ctx.processView,
    hideAllViewers: () => { calls.push(['uncover']); }, hideProjectChrome: () => { calls.push(['hide project page']); }, onSessionShown: (id) => { calls.push(['project of', id]); },
    clearNotifications: (id) => { calls.push(['clear', id]); },
    ...layerKeys((overlay) => document.body.children.at(-1) === overlay),
    restoreFocusAfterAppDialog: (el) => { calls.push(['focus back']); (el || terminal).focus(); },
    cachedProjects: folders, cachedProjectTree: { projects: open }, gridViewActive: false, historyPanel: null, processView: null,
    viewHistory: { during: (run) => run() }, viewOnScreen: () => view && { kind: view }, WINDOW_SHORTCUTS: { prompts: did('prompts'), 'tear-off': did('move'), 'new-window': did('new window'), start: did('start field'), 'message-all': did('message all') }, messageRecipients: () => running,
    launchTargetFor: (p) => ({ projectPath: p.root, projectId: p.id, trackId: null, projectName: p.name }),
    openFirstSession: async (at, { runtime }) => { calls.push(['start', at.projectPath, runtime]); },
    showNewSessionDialog: async (at, { launch }) => { calls.push(['options for', at.projectPath]); ctx.startFromDialog = launch; },
    launchNewSession: async (at, options) => { calls.push(['launch', at.projectPath, options]); },
    closeOpenMenus: () => { ctx.menusClosed = (ctx.menusClosed || 0) + 1; }, showStats: did('stats'), showGrid: did('grid'), toggleGridView: did('leave grid'), openSettingsViewer: did('settings'), openProcessView: did('processes'),
    confirmAndStopSession: did('ask to stop'), openSessionHistory: did('git'), openSessionFiles: did('files'), openSessionWork: did('work'), showJsonlViewer: (s) => did('messages')(s.sessionId),
    toggleSessionStar: (s) => did('star')(s.sessionId), toggleSessionMute: (s) => did('mute')(s.sessionId), refreshSidebar() {},
    SessionChains: require('../test-support/no-session-chains'), stopState: {}, engageStop: did('stop tasks'),
    showPromptDialog: async ({ value }) => { calls.push(['ask name', value]); return typedName; }, saveSessionName: async (s, name) => did('save name')(s.sessionId, name),
    localStorage: { getItem: () => ctx.stored, setItem: (_key, value) => { ctx.stored = value; } }, stored: null,
  };
  const winHeard = [];
  const tabButton = { click() { calls.push(['sessions tab']); ctx.activeTab = 'sessions'; } };
  const query = document.querySelector;
  document.getElementById = () => null;
  ctx.handoffMenuItems = () => (handoff ? [handoff] : []);
  document.querySelector = (selector) => (selector.startsWith('.sidebar-tab') ? tabButton : query(selector));
  ctx.window = { CloudSessions: { isOpen: () => false, open: did('cloud'), startNew: did('new cloud') }, PlanUse: { isOpen: () => false, open: did('plan-use') }, WhileAway: { isOpen: () => false, open: did('away') }, SchedulesPage: { isOpen: () => false, open: did('schedules') }, TidySessions: { isOpen: () => false, open: did('tidy') }, Help: { isOpen: () => false, open: (at) => calls.push(['help', at]) }, addEventListener: (type, fn) => winHeard.push({ type, fn }), removeEventListener: (type, fn) => { const i = winHeard.findIndex(l => l.type === type && l.fn === fn); if (i >= 0) winHeard.splice(i, 1); }, api: {
    getSessionMeta: async (id) => {
      if (id in live) return live[id];
      if (!ctx.activePtyIds.has(id)) return null;
      return { sessionId: id, projectPath: 'C:\\work\\' + id, exited: false, ownerWindowId: owned[id] ? 2 : null };
    },
    onShowSession: (fn) => { onShow = fn; },
    search: async (type, query, titleOnly, only, page) => { calls.push(['search', type, query, titleOnly, page]); return search(query); },
    focusSession: async (id) => { calls.push(['focus window of', id]); if (focusReply instanceof Error) throw focusReply; return focusReply; },
  } };
  vm.createContext(ctx);
  ctx.AppKeys = require('../public/app-keys').createAppKeys();
  ctx.SessionLookup = require('../public/session-lookup');
  vm.runInContext(ELEMENTS, ctx);
  ctx.SearchRank = require('../public/search-rank');
  for (const file of ['public/switcher-actions.js', 'public/quick-switcher.js']) vm.runInContext(read(file), ctx, { filename: file });
  const byClass = (c) => document.body.all().filter(el => el.classList.contains(c));
  return Object.assign(ctx, {
    showFromMain: (id) => onShow(id),
    /** It asked something and nobody has looked at it yet: main's mark and this window's. */
    asks: (id) => { ctx.needsYou.add(id); ctx.attentionSessions.add(id); },
    /** A key event as the window's capture listeners get it: true when one of them kept it from the page. */
    windowKey: (type, k, repeat = false) => { const e = { type, key: k, repeat, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } }; for (const l of [...winHeard]) if (l.type === type && !e.stopped) l.fn(e); return !!(e.stopped && e.prevented); },
    winHeard,
    press: (code, more) => { const e = { ...key(code, more), preventDefault() { this.prevented = true; } }; e.handled = ctx.handleQuickSwitchKey(e); return e; },
    input: () => byClass('quick-switch-input')[0],
    typeKey: (k, more = {}) => byClass('quick-switch-input')[0].fire('keydown', { key: k, code: k, ...more }),
    typeText: (text) => { const el = byClass('quick-switch-input')[0]; el.value = text; el.fire('input'); },
    names: () => byClass('quick-switch-name').map(el => el.textContent),
    states: () => byClass('quick-switch-state').map(el => el.textContent),
    selected: () => byClass('quick-switch-row').findIndex(el => el.classList.contains('selected')),
    byClass,
    /** The rows that a long list gets once nothing is typed. Answers how many times that was asked for. */
    rest: (ms = 150) => { const due = [...ctx.later].filter(([, timer]) => timer.ms === ms); for (const [id, { run }] of due) { ctx.later.delete(id); run(); } return due.length; },
    settle: () => new Promise(setImmediate),
  });
}

test('opening shows the ranked sessions and takes the keyboard; Escape gives it back to the terminal', () => {
  const h = harness([session('idle', { modified: 9 }), session('busy'), session('done'), session('asks')], { running: ['busy', 'done', 'asks'] });
  h.sessionBusyState.set('busy', true); h.responseReadySessions.add('done'); h.asks('asks');
  const e = h.press('KeyP');
  assert.equal(e.handled, true);
  assert.equal(e.prevented, true);
  assert.equal(e._handled, true, 'the document listener must not run it a second time');
  assert.deepEqual(h.names(), ['asks', 'done', 'busy', 'idle']);
  assert.deepEqual(h.states(), ['Needs you', 'Finished', 'Working', 'then']);
  assert.equal(h.document.activeElement, h.input());
  h.typeKey('Escape');
  assert.equal(h.input(), undefined);
  assert.equal(h.document.activeElement, h.terminal);
  assert.deepEqual(h.calls, [['focus back']], 'and no session was opened');
});

test('a session marked unread by hand while it works is shown as working', () => {
  const h = harness([session('busy')], { running: ['busy'] });
  h.sessionBusyState.set('busy', true); h.responseReadySessions.add('busy');
  h.press('KeyP');
  assert.deepEqual(h.states(), ['Working']);
});

test('the list says what the row says: working while agents go on, and not "set aside" of one that has failed since', () => {
  const h = harness([session('agents'), session('failed')], { running: ['agents', 'failed'] });
  h.responseReadySessions.add('agents'); h.agents.add('agents');
  h.aside.add('failed'); h.failed.add('failed');
  assert.deepEqual([h.quickSwitchStatus('agents'), h.quickSwitchStatus('failed')], ['working', '']);
});

test('a key-up or a held key does nothing, and is still kept from the shell; a second press closes', () => {
  const h = harness([session('a')]);
  assert.equal(h.press('KeyP', { type: 'keyup' }).handled, true);
  assert.equal(h.press('KeyP', { repeat: true }).handled, true);
  assert.equal(h.input(), undefined);
  h.press('KeyP');
  h.press('KeyP', { repeat: true });
  assert.ok(h.input(), 'holding the keys does not flicker it');
  h.press('KeyP');
  assert.equal(h.input(), undefined);
  assert.equal(h.press('KeyX').handled, false);
});

test('arrows go round, Enter opens the chosen session', async () => {
  const h = harness([session('a', { modified: 3 }), session('b', { modified: 2 }), session('c', { modified: 1 })]);
  h.press('KeyP');
  assert.equal(h.selected(), 0);
  h.typeKey('ArrowUp');
  assert.equal(h.selected(), 2);
  h.typeKey('ArrowDown'); h.typeKey('ArrowDown');
  assert.equal(h.selected(), 1);
  const e = h.typeKey('Enter');
  assert.equal(e.prevented, true, 'or the terminal that gets the focus also gets the Enter');
  await h.settle();
  assert.deepEqual(h.calls, [['focus back'], ['uncover'], ['open', 'b']]);
  assert.equal(h.input(), undefined);
});

test('a long list is drawn as far as it is seen, and the rest once nothing is typed for a moment', () => {
  const many = Array.from({ length: 40 }, (_, i) => session(`s${i}`, { modified: 100 - i }));
  const rows = (h) => h.byClass('quick-switch-row').length;
  const h = harness(many);
  h.press('KeyP');
  assert.equal(rows(h), 16);
  h.typeText('work/s');
  assert.equal(rows(h), 16);
  const chosen = h.selected();
  assert.equal(h.rest(), 1, 'what was left by the list before is not drawn any more');
  assert.deepEqual([rows(h), h.selected()], [40, chosen]);
  assert.deepEqual(h.names(), many.map((s) => s.sessionId), 'in order, each once');
});

test('the arrows reach a row that is not drawn yet, and Enter opens it', async () => {
  const h = harness(Array.from({ length: 40 }, (_, i) => session(`s${i}`, { modified: 100 - i })));
  h.press('KeyP');
  h.typeKey('ArrowUp');
  assert.equal(h.selected(), 39);
  h.typeKey('Enter');
  await h.settle();
  assert.deepEqual(h.calls.at(-1), ['open', 's39']);
});

test('sessions where the word was said come behind the rows that were still to be drawn, and a closed list draws none', async () => {
  const many = Array.from({ length: 20 }, (_, i) => session(`lamp ${i}`, { modified: 100 - i }));
  const h = harness([...many, session('other')], { search: () => ({ ids: ['other'] }) });
  h.press('KeyP');
  h.typeText('lamp');
  h.rest(250);
  await h.settle();
  assert.deepEqual(h.names(), [...many.map((s) => s.sessionId), 'other']);
  h.typeText('lam');
  h.typeKey('Escape');
  assert.equal(h.rest(), 0);
});

test('the session you are in is listed, but is not the first choice until you type', () => {
  const h = harness([session('here', { modified: 5 }), session('other', { modified: 4 })], { active: 'here' });
  h.press('KeyP');
  assert.deepEqual(h.states(), ['Current', 'then']);
  assert.equal(h.selected(), 1);
  h.typeText('here');
  assert.deepEqual(h.names(), ['here']);
  assert.equal(h.selected(), 0);
});

test('work that is one row is found by the name of its row, the newest part first, and by its own', () => {
  const h = harness([session('old', { name: 'Lamp', modified: 1 }), session('new', { aiTitle: 'Bend the hook', modified: 5 })]);
  h.SessionChains = { titleOf: () => 'Lamp', partText: (s) => (s.sessionId === 'old' ? ' (part 1 of 2)' : '') };
  h.press('KeyP');
  h.typeText('lamp');
  assert.deepEqual(h.names().slice(0, 2), ['Lamp', 'Lamp (part 1 of 2)']);
  h.typeText('hook');
  assert.equal(h.names()[0], 'Lamp');
});

test('typing filters by project too; no match says so and Enter does nothing', async () => {
  const a = session('a'), b = session('b');
  const h = harness([a, b], { projects: [{ name: 'Webshop', sessions: [], tracks: [{ sessions: [b] }] }] });
  h.press('KeyP');
  h.typeText('webshop');
  assert.deepEqual(h.names(), ['b']);
  assert.equal(h.byClass('quick-switch-where')[0].textContent, 'Webshop · work/b');
  h.typeText('zzz');
  assert.equal(h.byClass('quick-switch-footer')[0].textContent, 'Nothing matches');
  h.typeKey('ArrowDown'); h.typeKey('Enter');
  await h.settle();
  assert.deepEqual(h.calls, []);
});

test('Enter and the arrows belong to an input method while it composes', () => {
  const h = harness([session('a'), session('b')]);
  h.press('KeyP');
  h.typeKey('Enter', { isComposing: true });
  h.typeKey('ArrowDown', { keyCode: 229 });
  assert.ok(h.input());
  assert.equal(h.selected(), 0);
});

test('keys pressed in the list do not reach the page underneath, and the shortcuts still work', () => {
  const h = harness([session('a')]);
  const reached = [];
  h.document.body.addEventListener('keydown', (e) => reached.push(e.key));
  h.press('KeyP');
  h.typeKey('g', { ctrlKey: true, shiftKey: true });
  h.typeKey('Tab');
  assert.deepEqual(reached, []);
  h.typeKey('P', { ...key('KeyP'), key: 'P' });
  assert.equal(h.input(), undefined);
});

test('archived sessions are left out unless they run, and one session is listed once', () => {
  const kept = session('kept'), running = session('running', { archived: true });
  const h = harness([kept, session('gone', { archived: true }), running], { projects: [{ name: 'P', sessions: [kept] }] });
  h.activePtyIds.add('running');
  h.press('KeyP');
  assert.deepEqual(h.names().sort(), ['kept', 'running']);
});

test('a long list is cut and says how much is left out', () => {
  const h = harness(Array.from({ length: QUICK_SWITCH_MAX_ROWS + 7 }, (_, i) => session('s' + i)));
  h.press('KeyP');
  h.rest();
  assert.equal(h.names().length, QUICK_SWITCH_MAX_ROWS);
  assert.match(h.byClass('quick-switch-footer')[0].textContent, /^7 more/);
});

test('neither shortcut acts over a dialog', () => {
  for (const name of ['add-project-overlay app-dialog-overlay', 'new-session-overlay', 'task-confirm-overlay']) {
    const h = harness([session('a')], { running: ['a'] });
    h.asks('a');
    const dialog = h.document.createElement('div');
    dialog.className = name;
    h.document.body.appendChild(dialog);
    assert.equal(h.press('KeyP').handled, true);
    assert.equal(h.input(), undefined, name);
    h.press('KeyJ');
    assert.deepEqual(h.calls, [], 'and the other shortcut does not take the keyboard from it');
  }
});

test('a click on a row opens it; a click beside the box closes', async () => {
  const h = harness([session('a', { modified: 2 }), session('b')]);
  h.press('KeyP');
  const row = h.byClass('quick-switch-row')[1];
  assert.equal(row.fire('mousedown').prevented, true, 'the field keeps the keyboard');
  row.fire('click');
  await h.settle();
  assert.deepEqual(h.calls, [['focus back'], ['uncover'], ['open', 'b']]);
  h.press('KeyP');
  h.byClass('quick-switch-overlay')[0].fire('mousedown');
  assert.equal(h.input(), undefined);
});

// --- Sessions of another window ---

test('a session another window shows: that window comes forward and the session is not pulled over', async () => {
  const h = harness([session('a')], { owned: { a: true } });
  h.asks('a');
  h.press('KeyP');
  assert.deepEqual(h.states(), ['Needs you · other window']);
  h.typeKey('Enter');
  await h.settle();
  assert.deepEqual(h.calls, [['focus back'], ['focus window of', 'a'], ['clear', 'a']]);
});

test('a list that closed for a session gives the keyboard back when none comes on screen here', async () => {
  for (const [id, more] of [['theirs', { owned: { theirs: true } }], ['ended', { live: { ended: null } }]]) {
    const h = harness([session(id)], more);
    h.document.activeElement = h.document.body; // "Needs you" lets go of it: the session is next
    await h.goToSession({ session: session(id), running: true });
    assert.deepEqual(h.calls.filter(([what]) => what === 'focus back' || what === 'open'), [['focus back']], id);
  }
  const h = harness([session('theirs')], { owned: { theirs: true } });
  await h.goToSession({ session: session('theirs'), running: true });
  assert.ok(!h.calls.some(([what]) => what === 'focus back'), 'what has the keyboard keeps it');
});

test('when that window has just closed, or main cannot be reached, the session opens here', async () => {
  for (const focusReply of [{ ok: false }, new Error('gone')]) {
    const h = harness([session('a')], { owned: { a: true }, focusReply });
    h.press('KeyP');
    h.typeKey('Enter');
    await h.settle();
    assert.deepEqual(h.calls, [['focus back'], ['focus window of', 'a'], ['uncover'], ['open', 'a']]);
  }
});

test('the window that comes forward shows the session, and never restarts one that ended', async () => {
  const h = harness([session('open'), session('ended'), session('unseen')]);
  h.openSessions.set('open', { closed: false });
  h.openSessions.set('ended', { closed: true });
  for (const id of ['open', 'ended', 'unseen', 'unknown']) h.showFromMain(id);
  await h.settle();
  assert.deepEqual(h.calls, [['uncover'], ['open', 'open'], ['uncover'], ['show', 'ended'], ['uncover'], ['open', 'unseen']]);
});

// --- Found in review ---

test('a session that no longer runs has no status, whatever mark was left on it', async () => {
  const h = harness([session('stopped')]);
  h.asks('stopped'); h.responseReadySessions.add('stopped'); h.sessionBusyState.set('stopped', true);
  h.press('KeyJ');
  await h.settle();
  assert.deepEqual(h.calls, [], 'going to it would start it again');
  h.press('KeyP');
  assert.deepEqual(h.states(), ['then']);
});

test('a session that ended while the list was open is not started again', async () => {
  const h = harness([session('a')], { running: ['a'], live: { a: null } });
  h.press('KeyP');
  h.typeKey('Enter');
  await h.settle();
  assert.deepEqual(h.calls, [['focus back']]);
  assert.equal(h.byClass('quick-switch-note')[0].textContent, 'That session has ended');
});

test('one that got a new id in another window is found under it, not started under the old one', async () => {
  const meta = { sessionId: 'new', projectPath: 'C:\\work\\a', exited: false };
  const there = harness([session('old')], { running: ['old'], live: { old: { ...meta, ownerWindowId: 2 } } });
  there.press('KeyP'); there.typeKey('Enter');
  await there.settle();
  assert.deepEqual(there.calls, [['focus back'], ['focus window of', 'new'], ['clear', 'old']]);
  const nowhere = harness([session('old')], { running: ['old'], live: { old: { ...meta, ownerWindowId: null } } });
  nowhere.press('KeyP'); nowhere.typeKey('Enter');
  await nowhere.settle();
  assert.deepEqual(nowhere.calls, [['focus back'], ['uncover'], ['open', 'new']]);
});

test('the key that closed the list does not run on into the terminal', () => {
  for (const k of ['Enter', 'Escape']) {
    const h = harness([session('a')]);
    h.press('KeyP');
    assert.equal(h.windowKey('keyup', 'p'), false);
    h.typeKey(k);
    assert.equal(h.windowKey('keypress', k), true, 'the character that the browser sends after the keydown');
    assert.equal(h.windowKey('keydown', k, true), true, 'a repeat of the held key');
    assert.equal(h.windowKey('keydown', 'Shift', false), false);
    assert.equal(h.windowKey('keydown', k, true), true, 'a modifier does not end it');
    assert.equal(h.windowKey('keyup', k), false);
    assert.equal(h.windowKey('keydown', k, false), false, 'pressed again, it is meant');
    assert.equal(h.windowKey('keypress', k), false);
    assert.equal(h.windowKey('keydown', k, true), false);
    assert.equal(h.winHeard.length, 0);
  }
  const other = harness([session('a')]);
  other.showFromMain('a');
  assert.equal(other.windowKey('keydown', 'Enter', true), true, 'nor into the window that came forward');
  assert.equal(other.windowKey('keydown', 'x', false), false);
  assert.equal(other.winHeard.length, 0);
});

test('the list keeps the keyboard while something opens behind it, but not from a dialog', () => {
  const h = harness([session('a')]);
  h.press('KeyP');
  h.terminal.focus();
  assert.equal(h.document.activeElement, h.input());
  const dialog = h.document.createElement('div');
  dialog.className = 'add-project-overlay app-dialog-overlay';
  h.document.body.appendChild(dialog);
  const ok = dialog.appendChild(h.document.createElement('button'));
  ok.focus();
  assert.equal(h.document.activeElement, ok);
  dialog.remove();
  h.typeKey('Escape');
  assert.equal(h.document.activeElement, h.terminal);
  assert.equal(h.document.listeners.length, 0);
});

test('a window that comes forward closes its own list', () => {
  const h = harness([session('a')]);
  h.press('KeyP');
  h.window.SavedPrompts = { leaveSession: () => h.calls.push(['close the saved prompts of a session']) };
  h.showFromMain('a');
  assert.equal(h.input(), undefined);
  assert.deepEqual(h.calls.filter(([what]) => what.startsWith('close')).length, 1);
  assert.equal(h.menusClosed, 2, 'the small menus lie above it: closed by the key and by main');
});

test('whatever covers the terminals is put away first', async () => {
  const from = async (tab, active) => { const h = harness([session('a'), session('b')], { tab, active }); h.press('KeyP'); h.typeText('a'); h.typeKey('Enter'); await h.settle(); return h.calls.slice(1); };
  assert.deepEqual(await from('sessions'), [['uncover'], ['open', 'a']], 'Settings and messages open over the Sessions tab');
  assert.deepEqual(await from('stats'), [['sessions tab'], ['open', 'a']]);
  assert.deepEqual(await from('projects', 'a'), [['uncover'], ['hide project page'], ['open', 'a'], ['project of', 'a']]);
  assert.deepEqual(await from('projects', 'b'), [['uncover'], ['hide project page'], ['open', 'a']], 'the user has gone on to another one while it opened');
});

test('from another tab a session that is open here is the active one before the Sessions tab shows anything', async () => {
  const h = harness([session('old'), session('a')], { active: 'old', tab: 'stats', covered: true });
  h.openSessions.set('a', { closed: false });
  h.press('KeyP'); h.typeText('a'); h.typeKey('Enter');
  await h.settle();
  assert.deepEqual(h.calls.slice(1), [['active', 'a'], ['sessions tab'], ['open', 'a']], 'or the tab shows the old one and clears its marks');
  for (const entry of [undefined, { closed: true }]) {
    const other = harness([session('old'), session('a')], { active: 'old', tab: 'stats' });
    if (entry) other.openSessions.set('a', entry);
    other.press('KeyP'); other.typeText('a'); other.typeKey('Enter');
    await other.settle();
    assert.deepEqual(other.calls.slice(1), [['sessions tab'], ['open', 'a']], 'until it is open the old terminal is on screen, and the header is its own');
  }
  const refused = harness([session('old'), session('a')], { active: 'old', tab: 'stats', openReply: { ok: false } });
  refused.press('KeyP'); refused.typeText('a'); refused.typeKey('Enter');
  await refused.settle();
  assert.equal(refused.activeSessionId, 'old', 'one that cannot be opened does not take the header over');
});

test('a session that is active but not on screen can be gone to like any other', async () => {
  const from = (covered) => harness([session('here', { modified: 9 }), session('other')], { active: 'here', running: ['here'], covered, tab: covered ? 'stats' : 'sessions' });
  const h = from(true);
  h.needsYou.add('here');
  h.press('KeyP');
  assert.deepEqual([h.states()[0], h.selected()], ['Needs you', 0], 'not "Current", and not skipped');
  h.press('KeyP');
  h.press('KeyJ');
  await h.settle();
  assert.deepEqual(h.calls.at(-1), ['open', 'here']);
  assert.equal(h.byClass('quick-switch-note').length, 0);
  const seen = from(false);
  seen.needsYou.add('here');
  seen.press('KeyJ');
  assert.equal(seen.byClass('quick-switch-note')[0].textContent, 'No session needs you, and none is unread in this window');
});

test('History and the process view close before a session is shown', async () => {
  const cover = (h) => {
    h.calls.length = 0;
    for (const name of ['historyPanel', 'processView']) h[name] = { close: (how) => { h.calls.push([name, how.focus]); h[name] = null; } };
  };
  const h = harness([session('a'), session('ended')], { active: 'a' });
  h.openSessions.set('a', { closed: false });
  h.openSessions.set('ended', { closed: true });
  cover(h);
  h.showFromMain('a');
  await h.settle();
  const both = (focus) => [['historyPanel', focus], ['processView', focus]];
  assert.deepEqual(h.calls, [...both(false), ['uncover'], ['open', 'a']], 'the focus goes to the session, not back');
  cover(h);
  h.showFromMain('ended');
  assert.deepEqual(h.calls, [...both(false), ['uncover'], ['show', 'ended']], 'shown with what it printed last, and not started');
  cover(h);
  h.press('KeyP'); h.typeKey('Enter');
  await h.settle();
  assert.deepEqual(h.calls.slice(1), [...both(false), ['uncover'], ['open', 'a']]);
});

function registryWith(windows) {
  const load = Module._load;
  const file = require.resolve('../window-registry');
  const before = require.cache[file];
  delete require.cache[file];
  Module._load = function (name, ...rest) {
    return name === 'electron' ? { BrowserWindow: { getAllWindows: () => windows, fromId: (id) => windows.find(w => w.id === id) || null } } : load.call(this, name, ...rest);
  };
  try { return require('../window-registry'); } finally {
    Module._load = load;
    if (before) require.cache[file] = before; else delete require.cache[file];
  }
}

test('the window used last is known, and lies on top of those that overlap it', () => {
  const windows = [1, 2, 3].map((id) => {
    const heard = [];
    return { id, on: (_type, fn) => heard.push(fn), use: () => heard.forEach((fn) => fn()), isDestroyed: () => false, isMinimized: () => false, isFocused: () => false,
      getBounds: () => ({ x: 0, y: 0, width: 100, height: 100 }) };
  });
  const registry = registryWith(windows);
  assert.equal(registry.lastUsed(), null);
  windows.forEach(registry.register);
  assert.equal(registry.lastUsed().id, 1, 'nobody was in one yet');
  const at = () => registry.windowAtPoint({ x: 5, y: 5 }).id;
  for (const id of [3, 1, 2]) windows[id - 1].use();
  assert.deepEqual([registry.lastUsed().id, at()], [2, 2]);
  windows[0].use();
  assert.deepEqual([registry.lastUsed().id, at()], [1, 1]);
  registry.releaseWindow(1);
  assert.deepEqual([registry.lastUsed().id, at()], [2, 2]);
  const early = { ...windows[2], id: 4, isFocused: () => true };
  windows.push(early);
  registry.register(early);
  assert.equal(registry.lastUsed().id, 4, 'it had the front from inside its constructor');
});

test('focusSession restores and focuses the owner, then tells it which session', () => {
  const calls = [];
  const win = (id, minimized) => ({
    id, isDestroyed: () => false, isMinimized: () => minimized,
    restore: () => calls.push(['restore', id]), show: () => calls.push(['show', id]), focus: () => calls.push(['focus', id]),
    webContents: { send: (...args) => calls.push(['send', id, ...args]) },
  });
  const windows = [win(1, false), win(2, true)];
  const registry = registryWith(windows);
  windows.forEach(registry.register);
  registry.setOwner('a', 2);
  registry.setOwner('b', 1);
  registry.setOwner('c', 9);
  assert.equal(registry.focusSession('a'), true);
  assert.deepEqual(calls, [['restore', 2], ['show', 2], ['focus', 2], ['send', 2, 'show-session', 'a']]);
  calls.length = 0;
  assert.equal(registry.focusSession('b'), true);
  assert.deepEqual(calls.map(c => c[0]), ['show', 'focus', 'send']);
  calls.length = 0;
  assert.equal(registry.focusSession('c'), false, 'its window is gone');
  assert.equal(registry.focusSession('nobody'), false);
  assert.deepEqual(calls, []);
});

// --- Next session that needs you ---

test('Ctrl+Shift+J goes to the next session that needs you, never the one on screen', async () => {
  const h = harness([session('here', { modified: 9 }), session('old', { modified: 1 }), session('new', { modified: 2 })], { active: 'here', running: ['here', 'old', 'new'] });
  for (const id of ['here', 'old', 'new']) h.asks(id);
  h.press('KeyJ');
  await h.settle();
  assert.deepEqual(h.calls, [['uncover'], ['open', 'old']], 'the one that has waited longest');
  h.attentionSessions.delete('old');   // showSession clears it
  h.press('KeyJ', { repeat: true });
  h.press('KeyP');
  h.press('KeyJ');
  await h.settle();
  assert.deepEqual(h.calls.slice(2), [['focus back'], ['uncover'], ['open', 'new']], 'and from the open list, which it closes');
  assert.equal(h.input(), undefined);
});

test('Ctrl+Shift+J goes round every session that still waits, not between two of them', async () => {
  const ids = ['c', 'b', 'a'];
  const h = harness(ids.map((id, i) => session(id, { modified: 9 - i })), { active: 'c', running: ids });
  for (const id of ids) h.needsYou.add(id);
  const went = [];
  for (let i = 0; i < 5; i++) {
    h.press('KeyJ');
    await h.settle();
    const to = h.calls.filter(c => c[0] === 'open').at(-1)[1];
    went.push(to);
    h.activeSessionId = to;
  }
  assert.deepEqual(new Set(went.slice(0, 2)), new Set(['b', 'a']), 'the third is reached');
  assert.equal(new Set(went).size, 3, 'and then it starts over');
});

test('a session nobody has looked at comes before one that only still waits', async () => {
  const h = harness([session('here', { modified: 9 }), session('seen', { modified: 8 }), session('unseen', { modified: 1 })], { active: 'here', running: ['here', 'seen', 'unseen'] });
  for (const id of ['seen', 'unseen']) h.needsYou.add(id);
  h.attentionSessions.add('unseen');
  h.press('KeyJ');
  await h.settle();
  assert.deepEqual(h.calls.at(-1), ['open', 'unseen']);
});

test('after those that need you it goes to the finished ones that are not read, the longest wait first, and then starts over', async () => {
  const ids = ['ask late', 'ask early', 'done late', 'done early', 'busy', 'here'];
  const h = harness([...ids.map((id) => session(id, { modified: id.includes('late') ? 8 : 5 })), session('ended', { modified: 1 })], { active: 'here', running: ids });
  // Main says since when a question is open. The transcript can have been written later.
  h.since.set('ask late', 200); h.since.set('ask early', 100);
  for (const id of ['ask late', 'ask early']) h.asks(id);
  for (const id of ['done late', 'done early', 'ended', 'busy']) h.responseReadySessions.add(id);
  h.sessionBusyState.set('busy', true);
  const went = [];
  for (let i = 0; i < 6; i++) {
    h.press('KeyJ');
    await h.settle();
    const to = h.calls.filter((c) => c[0] === 'open').at(-1)[1];
    went.push(to);
    h.activeSessionId = to;
    h.attentionSessions.delete(to); h.responseReadySessions.delete(to);   // as the look at it does
  }
  assert.deepEqual(went, ['ask early', 'ask late', 'done early', 'done late', 'ask early', 'ask late'], 'not one that has ended: that would start it');
  assert.equal(h.byClass('quick-switch-note').length, 0);
});

test('with nothing waiting it says so and leaves the keyboard alone', () => {
  const h = harness([session('a')]);
  h.press('KeyJ'); h.press('KeyJ');
  assert.deepEqual(h.byClass('quick-switch-note').map(el => el.textContent), ['No session needs you, and none is unread in this window']);
  assert.equal(h.document.activeElement, h.terminal);
  assert.deepEqual(h.calls, []);
});

// --- Wiring ---

test('the terminal hands both shortcuts to the switcher and keeps them from the shell', () => {
  const body = cut('public/terminal-manager.js', 'function setupTerminalKeyBindings(', "  terminal.attachCustomKeyEventHandler((e) => {");
  const seen = [];
  const ctx = {
    AppKeys: createAppKeys(), isMac: false, isSessionNavKey: () => false, handleWindowShortcut: () => false, modifiedEnterSequence: () => null, shouldSendSpaceDirectly: () => false, window: {},
    handleQuickSwitchKey: (e) => { seen.push(e.code); return e.code === 'KeyP' || e.code === 'KeyJ'; },
  };
  vm.createContext(ctx);
  vm.runInContext(body + '\n  return handleKey;\n}', ctx);
  const handleKey = ctx.setupTerminalKeyBindings({ hasSelection: () => false }, {});
  assert.equal(handleKey(key('KeyP')), false);
  assert.equal(handleKey(key('KeyJ')), false);
  assert.equal(handleKey(key('KeyK')), true);
  assert.deepEqual(seen, ['KeyP', 'KeyJ', 'KeyK']);
});

test('the page\'s session keys leave the text cursor of a field and the folding of the editor alone, but not a terminal', () => {
  const block = cut('public/app.js', '  // Global keyboard shortcuts (covers non-terminal focus)', '// Ctrl+wheel over a terminal');
  let listener;
  const moved = [];
  let switched = 0;
  const ctx = {
    AppKeys: createAppKeys(), isDialogOpen: () => false, closeOpenMenus() {}, handleViewHistoryKey: () => false,
    isMac: false, handleQuickSwitchKey: (e) => { if (e.code === 'KeyP') switched++; return e.code === 'KeyP'; }, toggleGridView() {}, window: { api: {} },
    document: { addEventListener: (_type, fn) => { listener = fn; } },
    handleSessionNavKey: (e) => { if (ctx.isSessionNavKey(e)) moved.push(e.target.name); },
  };
  const nav = cut('public/grid-view.js', '// --- Session navigation (Cmd+Shift+[/], Cmd+Arrow) ---', undefined);
  const go = ctx.handleSessionNavKey;
  vm.runInNewContext(nav + '{' + block, ctx);
  ctx.handleSessionNavKey = go;
  // Sideways arrows are a word jump in a terminal (session-nav-keys.test.js).
  const arrow = { key: 'ArrowUp' }, bracket = { key: '{', code: 'BracketLeft', shiftKey: true };
  const press = (name, { tag = 'div', cls = '', editable = false, k = arrow } = {}) => listener({
    ...k, ctrlKey: true, preventDefault() {},
    target: { name, tagName: tag.toUpperCase(), isContentEditable: editable, classList: { contains: (c) => c === cls }, closest: (list) => (list.split(', ').includes(tag) ? {} : null) },
  });
  press('search', { tag: 'input' });
  press('area', { tag: 'textarea' });
  press('select', { tag: 'select' });
  press('editor', { editable: true });
  press('page');
  press('terminal', { tag: 'textarea', cls: 'xterm-helper-textarea' });
  assert.deepEqual(moved, ['page', 'terminal']);

  moved.length = 0;
  for (const tag of ['input', 'textarea', 'select']) press(tag, { tag, k: bracket });
  press('editor', { editable: true, k: bracket });
  press('terminal', { tag: 'textarea', cls: 'xterm-helper-textarea', k: bracket });
  assert.deepEqual(moved, ['input', 'textarea', 'select', 'terminal']);

  // With the focus on the page body the panel itself does not see the key.
  moved.length = 0;
  ctx.historyPanel = { close() {} };
  press('page');
  press('page', { k: bracket });
  assert.deepEqual(moved, [], 'History is open: the session behind it stays');
  press('page', { k: { key: 'P', code: 'KeyP', shiftKey: true } });
  assert.equal(switched, 1);
});

test('page, preload and main are wired', () => {
  const html = read('public/index.html');
  assert.ok(html.indexOf('src="quick-switcher.js"') > 0);
  assert.ok(html.indexOf('src="quick-switcher.js"') < html.indexOf('src="app.js"'));
  for (const file of ['switcher-actions.js', 'view-history.js']) assert.ok(html.includes(`src="${file}"`), file);
  const listener = cut('public/app.js', '  // Global keyboard shortcuts (covers non-terminal focus)', '    // Session navigation\n    handleSessionNavKey(e);');
  assert.match(listener, /if \(handleQuickSwitchKey\(e\)\) return;/);
  const preload = read('preload.js');
  assert.match(preload, /focusSession: \(sessionId\) => ipcRenderer\.invoke\('focus-session', sessionId\)/);
  assert.match(preload, /ipcRenderer\.on\('show-session', \(_event, sessionId\) => callback\(sessionId\)\)/);
  // Follows a re-key: the asking window may still hold the earlier id.
  const main = cut('main.js', "ipcMain.handle('focus-session',", "ipcMain.handle('new-window',");
  let handler;
  const asked = [];
  vm.runInNewContext(main, {
    ipcMain: { handle: (_name, fn) => { handler = fn; } },
    resolveLiveSession: (id) => ({ id: id === 'before' ? 'after' : id }),
    registry: { focusSession: (id) => { asked.push(id); return id === 'after'; } },
  });
  assert.equal(handler({}, 'before').ok, true);
  assert.equal(handler({}, 'other').ok, false);
  assert.deepEqual(asked, ['after', 'other']);
});

// --- New sessions and actions ---

const webshop = { id: 'p1', name: 'Webshop', root: 'C:\\work\\shop', status: 'active' };
const tools = { projectPath: 'C:\\work\\tools', sessions: [] };
const here = (more = {}) => {
  const h = harness([session('fix the tools', { modified: 9, ...more.session }), session('other', { modified: 5 })],
    { active: 'fix the tools', running: ['fix the tools'], folders: [tools, { projectPath: webshop.root }], open: [webshop], ...more });
  h.openSessions.set('fix the tools', { closed: false });
  return h;
};
const pick = async (h, text, e) => { h.press('KeyP'); h.typeText(text); h.typeKey('Enter', e); await h.settle(); return h.calls.filter(([what]) => what !== 'focus back'); };

test('with nothing typed the list holds sessions only, and nothing else is even asked for', () => {
  const h = here();
  h.switcherProjects = h.switcherActions = () => { throw new Error('asked for'); };
  h.press('KeyP');
  assert.deepEqual(h.names(), ['fix the tools', 'other']);
});

test('a name finds sessions, then new sessions, then actions; the folder of a project is listed as the project', () => {
  const h = here();
  h.press('KeyP');
  h.typeText('tools');
  assert.deepEqual(h.names(), ['fix the tools', 'New session in work/tools']);
  h.typeText('work');
  assert.deepEqual(h.names(), ['fix the tools', 'other', 'New session in Webshop', 'New session in work/tools', 'Work of this session']);
  h.typeText('new shop');
  assert.deepEqual(h.names(), ['New session in Webshop']);
  h.typeText('new');
  assert.deepEqual(h.names(), ['Move this session to a new window', 'New session with a first message', 'Add folder…', 'New project: folders, tracks and a plan…', 'New cloud session…', 'Open Help', 'New window'], 'the words of the label alone list no project');
  h.typeText('session');
  assert.deepEqual(h.names(), ['Cloud sessions', 'Tidy up sessions'], 'nearly every action has that word, and two are about all of them');
});

test('Enter starts a session as the button does; with Ctrl the options come first and Start launches them', async () => {
  assert.deepEqual(await pick(here(), 'new tools'), [['uncover'], ['start', 'C:\\work\\tools', null]]);
  assert.deepEqual(await pick(here(), 'new webshop'), [['uncover'], ['start', 'C:\\work\\shop', 'claude']]);
  const h = here();
  assert.deepEqual(await pick(h, 'new webshop', { ctrlKey: true }), [['options for', 'C:\\work\\shop']]);
  h.calls.length = 0;
  await h.startFromDialog({ projectPath: 'x' }, { model: 'm' });
  assert.deepEqual(h.calls, [['uncover'], ['launch', 'x', { model: 'm' }]]);
});

test('an action runs the function of its button, for the session on screen', async () => {
  const id = 'fix the tools';
  for (const [text, call] of [
    ['stop', ['ask to stop', id]], ['star', ['star', id]], ['message', ['messages', id]], ['git', ['git', id]], ['changed files', ['files', id]], ['work of', ['work', id]], ['prompt', ['prompts']],
    ['settings', ['settings', 'global']], ['stats', ['stats']], ['grid', ['grid', id]], ['processes', ['processes']], ['last runs', ['schedules']], ['cloud sessions', ['cloud']], ['new cloud', ['new cloud']], ['shortcuts', ['help', 'keys']], ['what is new', ['help', undefined]],
    ['new window', ['move']], ['copy id', ['copy', id]], ['first message', ['start field']], ['rename', ['ask name', id]], ['message all', ['message all']],
  ]) assert.deepEqual((await pick(here(), text))[0], call, text);
  assert.deepEqual(await pick(here({ typedName: 'Boats' }), 'rename'), [['ask name', id], ['save name', id, 'Boats']]);
  assert.deepEqual(await pick(here({ typedName: id }), 'rename'), [['ask name', id]], 'an unchanged name is not saved');
});

test('an action chosen after the session got a new id is done to the session as it is now', async () => {
  for (const [text, what] of [['stop', 'ask to stop'], ['changed files', 'files'], ['git', 'git'], ['message', 'messages'], ['star', 'star']]) {
    const h = here();
    h.press('KeyP');
    h.typeText(text);
    const entry = h.openSessions.get('fix the tools');
    entry.session = { ...entry.session, sessionId: 'new id' };
    h.openSessions.delete('fix the tools');
    h.openSessions.set('new id', entry);
    h.sessionMap.delete('fix the tools');
    h.sessionMap.set('new id', entry.session);
    h.calls.length = 0;
    h.typeKey('Enter');
    await h.settle();
    assert.deepEqual(h.calls.find(([name]) => name === what), [what, 'new id']);
  }
});

test('the voice is turned on and off by its name, where there is one', () => {
  const h = here();
  const voice = () => h.switcherActions('fix the tools').find((a) => a.key === 'action:voice');
  assert.equal(voice(), undefined);
  let on = false;
  h.window.speech = { isEnabled: () => on, isMuted: () => false };
  h.window.tts = { isAvailable: () => true };
  h.switchVoice = () => { on = !on; };
  assert.equal(voice().name, 'Voice: turn it on');
  voice().run();
  assert.equal(voice().name, 'Voice: turn it off');
  h.window.tts.isAvailable = () => false;
  assert.equal(voice(), undefined, 'nothing to turn on');
});

/** After slips of the hand whose Undo is still there, on a page that F5 reads again, with the real settings and the old names. */
const afterSlips = (more) => {
  const h = here(more);
  const undone = [];
  const slips = ['Deleted the scheduled task “Stats of the week”', 'Moved “Settings and help” to Notes, General', 'Archived “Usage of the grid”', 'Renamed “Message all” to “Stop”', 'Removed the folder C:\\work\\plans. Its files stay'];
  Object.assign(h.window, {
    SettingsList: require('../public/settings-list'), MovedThings: require('../public/moved-things'),
    PageRefresh: { actions: () => [refreshOfThePage()] },
    UndoList: { actions: () => slips.map((text, i) => ({ ...undoAction(text, i), run: () => undone.push(text) })) },
  });
  return Object.assign(h, { undone });
};
/** The lines as undo-list.js and page-refresh.js make them. */
const undoAction = (text, i) => {
  const window = {};
  load(read('public/undo-list.js'), { file: 'public/undo-list.js', globals: { window, formatDate: () => 'just now', sessionStorage: { getItem: () => null, setItem() {} } } });
  window.UndoList.add({ text, run() {} });
  return { ...window.UndoList.actions()[0], id: `undo-${i}` };
};
const refreshOfThePage = () => {
  const [line] = /return now \? \[(\{ id: 'page-refresh'.*?\})\]/.exec(read('public/page-refresh.js')).slice(1);
  return vm.runInNewContext(`(${line})`, { now() {} });
};

test('the first hit of the words one types most is what they name, also after slips of the hand', () => {
  // Of a session on screen, and where it is another one, of none.
  const WORDS = [
    ['stop', 'stop', 'processes'], ['kill', 'stop', 'stop-tasks'], ['rename', 'rename', 'moved'], ['name', 'rename', null], ['pin', 'star', null], ['star', 'star', 'start'],
    ['archive', 'tidy'], ['messages', 'messages', 'message-all'], ['history', 'messages', null], ['transcript', 'messages', null], ['agents', 'agents', null], ['next', 'next', null], ['files', 'files', 'notes'], ['changed', 'files', 'moved'],
    ['work', 'work', null], ['copy', 'copy-id', null], ['git', 'git', 'changes'], ['changes', 'changes'], ['diff', 'changes'], ['commits', 'work', null], ['move', 'move', 'moved'], ['prompt', 'prompts', 'edit-prompts'], ['permission', 'waiting'], ['away', 'away'],
    ['usage', 'plan-use'], ['limit', 'plan-use'], ['tokens', 'plan-use'], ['message all', 'message-all'], ['new', 'move', 'start'], ['start', 'start'], ['folder', 'add-project'], ['grid', 'grid'],
    ['settings', 'settings'], ['options', 'settings'], ['stats', 'stats'], ['notes', 'notes'], ['memory', 'processes'], ['cloud', 'cloud'], ['schedule', 'schedules'], ['schedules', 'schedules'], ['tidy', 'tidy'], ['help', 'help'], ['keys', 'keys'], ['window', 'move', 'window'],
    ['plans', 'notes'], ['handoffs', 'notes'], ['where is', 'moved'],
  ];
  const first = (h, word) => { h.press('KeyP'); h.typeText(word); const { actions } = h.findSwitcherExtras(word, { projects: [], actions: h.switcherActions(h.sessionOnScreen()), settings: h.switcherSettings, moved: h.switcherMoved }, new Map()); h.typeKey('Escape'); return actions[0]?.key.slice(7) ?? null; };
  const wrong = [];
  for (const [word, on, none = on] of WORDS) for (const [where, h, wanted] of [['a session', afterSlips(), on], ['none', afterSlips({ covered: true, active: null }), none]]) {
    const got = first(h, word);
    if (got !== wanted) wrong.push(`${word}, ${where} on screen: ${got}, not ${wanted}`);
  }
  assert.deepEqual(wrong, []);
});

test('an Undo is there for the word undo, narrowed by what was done, and the newest stays the first after one was picked', async () => {
  const h = afterSlips();
  const found = (word) => { h.press('KeyP'); h.typeText(word); const names = h.names().filter((name) => name.startsWith('Undo: ')); h.typeKey('Escape'); return names; };
  for (const word of ['undo', 'und', 'restore', 'revert', 'take back']) assert.equal(found(word).length, 5, word);
  assert.deepEqual(found('undo grid'), ['Undo: Archived “Usage of the grid”']);
  assert.deepEqual(found('grid'), []);
  await pick(h, 'undo grid');
  assert.deepEqual(h.undone, ['Archived “Usage of the grid”']);
  assert.match(found('undo')[0], /Stats of the week/);
});

test('only what makes sense now is offered', () => {
  const offered = (h) => Array.from(h.switcherActions(h.sessionOnScreen()), (a) => a.key.slice(7));
  assert.deepEqual(offered(here()), ['stop', 'rename', 'star', 'aside', 'messages', 'agents', 'next', 'files', 'work', 'copy-id', 'git', 'move', 'prompts', 'waiting', 'away', 'plan-use', 'message-all', 'start', 'attempts', 'start-sets', 'save-set', 'add-project', 'new-project', 'edit-prompts', 'grid', 'settings', 'stats', 'changes', 'notes', 'note-graph', 'processes', 'cloud', 'cloud-new', 'schedules', 'stop-tasks', 'tidy', 'help', 'moved', 'keys', 'window']);
  assert.deepEqual(offered(here({ covered: true, view: 'stats' })), ['waiting', 'away', 'plan-use', 'message-all', 'start', 'attempts', 'start-sets', 'save-set', 'add-project', 'new-project', 'edit-prompts', 'grid', 'settings', 'changes', 'notes', 'note-graph', 'processes', 'cloud', 'cloud-new', 'schedules', 'stop-tasks', 'tidy', 'help', 'moved', 'keys', 'window'], 'no session on screen');
  assert.deepEqual(offered(here({ session: { type: 'terminal' } })), ['stop', 'rename', 'star', 'aside', 'git', 'move', 'waiting', 'away', 'plan-use', 'message-all', 'start', 'attempts', 'start-sets', 'save-set', 'add-project', 'new-project', 'edit-prompts', 'grid', 'settings', 'stats', 'changes', 'notes', 'note-graph', 'processes', 'cloud', 'cloud-new', 'schedules', 'stop-tasks', 'tidy', 'help', 'moved', 'keys', 'window']);
  const ended = here();
  ended.openSessions.get('fix the tools').closed = true;
  ended.messageRecipients = () => [];
  assert.deepEqual(offered(ended), ['rename', 'star', 'messages', 'agents', 'next', 'files', 'work', 'copy-id', 'git', 'waiting', 'away', 'plan-use', 'start', 'attempts', 'start-sets', 'save-set', 'add-project', 'new-project', 'edit-prompts', 'settings', 'stats', 'changes', 'notes', 'note-graph', 'processes', 'cloud', 'cloud-new', 'schedules', 'stop-tasks', 'tidy', 'help', 'moved', 'keys', 'window']);
  const ask = (more) => {
    const h = here(more);
    h.window.AskPage = { open: () => h.askedFor = true };
    return [h.switcherActions('fix the tools').find((a) => a.key === 'action:ask'), h];
  };
  const [asks, h] = ask({});
  asks.run();
  assert.deepEqual([asks.name, h.askedFor], ['Ask the knowledge base', true]);
  assert.equal(ask({ view: 'ask' })[0], undefined, 'it is on screen');
  assert.ok(ask({ view: 'graph' })[0], 'the graph lies over it');
  const button = (label, disabled) => ({ does: 'primary', label, disabled, onClick() {} });
  const named = (h) => h.switcherActions('fix the tools').find((a) => a.key === 'action:handoff')?.name;
  assert.equal(named(here({ handoff: button('Hand off', false) })), 'Hand off');
  assert.equal(named(here({ handoff: button('Hand off', true) })), undefined, 'the button is off');
  const grid = here({ view: 'grid' }).switcherActions('fix the tools').find((a) => a.key === 'action:grid');
  assert.deepEqual([grid.name, grid.shortcut], ['Leave the session grid', 'Ctrl+Shift+G']);
});

test('each folder has its page here, found by its name, and "New project…" is here without the tab', async () => {
  const h = here();
  h.window.FolderPage = { ways: () => [{ path: '/w/harbor', name: 'harbor', where: '/w' }], open: (path) => h.calls.push(['page', path]) };
  assert.deepEqual(await pick(h, 'project harbor'), [['page', '/w/harbor']]);
  assert.ok(h.switcherActions('fix the tools').some(({ key }) => key === 'action:new-project'));
});

test('a session that is set aside: no place among those that need you, its own label, and the way back', () => {
  const h = here();
  h.needsYou.add('fix the tools');
  assert.equal(h.quickSwitchStatus('fix the tools'), 'attention');
  h.aside.add('fix the tools');
  assert.equal(h.quickSwitchStatus('fix the tools'), 'aside');
  const names = h.switcherActions('fix the tools').filter((a) => /aside|take-back/.test(a.key)).map((a) => a.name);
  assert.deepEqual([...names], ['Bring this session back', 'Set this session aside until another time…']);
});

test('what was picked rises in its group and never above another one', async () => {
  const h = here({ folders: [tools, { projectPath: 'C:\\work\\toolbox', sessions: [{ modified: 50 }] }], open: [] });
  h.press('KeyP');
  h.typeText('tool');
  assert.deepEqual(h.names(), ['fix the tools', 'New session in work/toolbox', 'New session in work/tools']);
  h.typeKey('Escape');
  await pick(h, 'new tools');
  h.press('KeyP');
  h.typeText('tool');
  assert.deepEqual(h.names(), ['fix the tools', 'New session in work/tools', 'New session in work/toolbox']);
  h.typeKey('Escape');
  await pick(h, 'other');
  h.press('KeyP');
  assert.deepEqual(h.names(), ['fix the tools', 'other'], 'the list with nothing typed stays as it was');
  h.sessionBusyState.set('fix the tools', false);
  h.typeText('o');
  assert.deepEqual(h.names().slice(0, 2), ['other', 'fix the tools']);
});

// --- By id, and by the number of a pull request ---

const ID = 'a1b2c3d4-0000-4000-8000-000000000001', OLD = 'a1b2c3ff-0000-4000-8000-000000000002';
const named = (id, summary, more) => ({ ...session(id), summary, projectPath: 'C:\\work\\harbor', ...more });
const byId = (more) => harness([named(ID, 'Pier'), named(OLD, 'Old pier', { archived: 1 }), named('0f0f0f0f-0000-4000-8000-000000000003', 'Lamp')], more);
const settled = () => new Promise((done) => setImmediate(done));

test('the beginning of an id finds its session, an archived one too', () => {
  const h = byId();
  h.press('KeyP');
  h.typeText('pier');
  assert.deepEqual(h.names(), ['Pier']);
  for (const text of [ID, `  ${ID.toUpperCase()}\n`, 'a1b2c3d']) { h.typeText(text); assert.deepEqual(h.names(), ['Pier'], text); }
  h.typeText('a1b2c3');
  assert.deepEqual(h.names().sort(), ['Old pier', 'Pier']);
  assert.ok(h.states().some((s) => s.endsWith('archived')));
  h.typeText('a1b2c');
  assert.deepEqual(h.names(), [], 'five characters are a word');
  assert.deepEqual(h.calls, []);
});

test('a pull request finds the sessions main names, and a late answer counts for nothing', async () => {
  const h = byId({ search: (q) => ({ ids: q === '#12' ? [ID] : [OLD] }) });
  h.press('KeyP');
  h.typeText('#12');
  h.typeText('#123');
  await settled();
  assert.deepEqual(h.names(), ['Old pier']);
  assert.deepEqual(h.calls, [['search', 'session', '#12', false, 'switcher'], ['search', 'session', '#123', false, 'switcher']]);
  h.typeText('lamp');
  assert.deepEqual(h.names(), ['Lamp']);
  h.typeText('https://github.com/o/r/pull/7');
  h.typeKey('Escape');
  await settled();
  assert.equal(h.names().length, 0, 'the list was closed before the answer');
});

test('words no name has are looked for in the conversations, once typing rests, and the row says where', async () => {
  const waiting = [];
  const h = byId({ search: () => ({ ids: [OLD], passages: { [OLD]: { snippet: 'the foghorn is green' } } }) });
  h.setTimeout = (run, ms, more) => { waiting.push({ run, ms, more }); return waiting.length; };
  h.press('KeyP');
  h.typeText('lamp');
  h.typeText('zq');
  assert.deepEqual(waiting.map((one) => one.ms), [250], 'found by its name: later, and the second is too short to ask for');
  h.typeText('foghorn');
  assert.deepEqual([h.names(), waiting.map((one) => one.ms), h.calls], [[], [250, 100], []]);
  waiting[1].run(waiting[1].more);
  await settled();
  assert.deepEqual(h.calls, [['search', 'session', 'foghorn', false, 'switcher']]);
  assert.deepEqual(h.names(), ['Old pier']);
  assert.match(h.byClass('quick-switch-where')[0].textContent, /the foghorn is green$/);
});

test('that the conversations are searched is said when it takes a while, and does not flicker when it does not', async () => {
  const waiting = [];
  const h = byId({ search: () => ({ ids: [] }) });
  h.setTimeout = (run, ms, more) => { waiting.push({ run, ms, more }); return waiting.length; };
  h.press('KeyP');
  h.typeText('foghorn');
  waiting[0].run(waiting[0].more);
  const footer = () => h.byClass('quick-switch-footer')[0].textContent;
  assert.equal(footer(), 'Nothing matches');
  assert.equal(waiting[1].ms, 400);
  waiting[1].run();
  assert.match(footer(), /^Searching the conversations/);
  await settled();
  assert.equal(footer(), 'Nothing matches');
});

test('where a name has the word too, the sessions that only said it come behind all others, and what is chosen stays', async () => {
  const waiting = [];
  const passages = { [OLD]: { snippet: 'the pier is of wood' }, [ID]: { snippet: 'Pier' } };
  const h = byId({ search: () => ({ ids: [ID, OLD, '0f0f0f0f-0000-4000-8000-000000000003', 'gone'], passages }) });
  h.setTimeout = (run, ms, more) => { waiting.push({ run, ms, more }); return waiting.length; };
  h.press('KeyP');
  h.typeText('pier');
  const before = h.byClass('quick-switch-row');
  const chosen = () => h.byClass('quick-switch-input')[0].attrs?.['aria-activedescendant'];
  const at = chosen();
  waiting[0].run(waiting[0].more);
  await settled();
  const after = h.byClass('quick-switch-row');
  assert.deepEqual(after.slice(0, before.length), before, 'the rows of before are the same ones, in their places');
  assert.deepEqual(h.names().slice(before.length), ['Old pier', 'Lamp'], 'each once, and none that the list does not know');
  assert.match(h.byClass('quick-switch-where').at(-2).textContent, /the pier is of wood$/);
  assert.equal(chosen(), at);
  // The same words again: not asked twice, and there at once.
  h.typeText('pie');
  h.typeText('pier');
  waiting.at(-1).run(waiting.at(-1).more);
  await settled();
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.names().slice(before.length), ['Old pier', 'Lamp']);
});

test('what was said adds ten sessions at the most, and says how many more there are', async () => {
  const many = Array.from({ length: 14 }, (_, i) => session('other' + i));
  const h = harness([session('pier'), ...many], { search: () => ({ ids: many.map((one) => one.sessionId), passages: {} }) });
  let ask;
  h.setTimeout = (run, _ms, more) => { ask = () => run(more); return 1; };
  h.press('KeyP');
  h.typeText('pier');
  ask();
  await settled();
  assert.equal(h.names().length, 11);
  assert.match(h.byClass('quick-switch-footer')[0].textContent, /^4 more/);
});

test('the id and the resume command of the session on screen are copied; no command for an id a shell would read', async () => {
  const keys = (h) => Array.from(h.switcherActions(h.sessionOnScreen()), (a) => a.key.slice(7)).filter((k) => k.startsWith('copy'));
  const h = byId({ active: ID });
  assert.deepEqual(keys(h), ['copy-id', 'copy-resume']);
  assert.deepEqual(await pick(h, 'copy resume'), [['copy', `claude --resume ${ID}`]]);
  assert.deepEqual(keys(harness([session('a;b')], { active: 'a;b' })), ['copy-id']);
});

test('a session of another program is marked in the list', () => {
  const h = byId({ otherProgram: [ID] });
  h.press('KeyP');
  assert.deepEqual(h.states(), ['then · other program', 'then']);
});

test('a long list of sessions leaves room for the rest', () => {
  const h = harness(Array.from({ length: QUICK_SWITCH_MAX_ROWS + 7 }, (_, i) => session('stat' + i)));
  h.press('KeyP');
  h.typeText('stat');
  h.rest();
  assert.equal(h.names().length, QUICK_SWITCH_MAX_ROWS);
  assert.equal(h.names().at(-1), 'Open Stats');
  assert.match(h.byClass('quick-switch-footer')[0].textContent, /^8 more/);
});

test('a session is muted and unmuted there without the voice too, for that also silences its notifications', () => {
  for (const [muted, name] of [[false, 'Mute this session'], [true, 'Unmute this session']]) {
    const h = harness([session('a')], { active: 'a', running: ['a'] });
    h.window.speech = { isEnabled: () => false, isMuted: () => muted };
    h.press('KeyP');
    h.typeText('mute');
    assert.deepEqual(h.names(), [name]);
    h.typeKey('Enter');
    assert.deepEqual(h.calls.at(-1), ['mute', 'a']);
  }
});

test('a full path that is typed or pasted offers to add that folder, unless the list has it', () => {
  const { typedFolder } = require('../public/switcher-actions');
  for (const [query, folder] of [['C:\\work\\new app', 'C:\\work\\new app'], ['"C:\\work\\new"', 'C:\\work\\new'], [' d:/x ', 'd:/x'], ['\\\\nas\\share', '\\\\nas\\share'], ['work\\new', ''], ['c:', ''], ['/home/me', '']]) {
    assert.equal(typedFolder(query, true), folder, query);
  }
  for (const [query, folder] of [['/home/me', '/home/me'], ["'/home/me/a b'", '/home/me/a b'], ['/', ''], ['//', ''], ['home', '']]) assert.equal(typedFolder(query, false), folder, query);
});
