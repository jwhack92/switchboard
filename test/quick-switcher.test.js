const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const { cut } = require('../test-support/source-cut');
const {
  rankQuickSwitchItems, filterQuickSwitchItems, quickSwitchKey, QUICK_SWITCH_MAX_ROWS,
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

test('keys: by position, with exactly the platform modifier and Shift', () => {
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
  const doc = { activeElement: null };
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
    focus() { doc.activeElement = this; }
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

function harness(sessions, { active = null, owned = {}, focusReply = { ok: true }, projects = [], mac = false } = {}) {
  const document = fakePage();
  const calls = [];
  let onShow = null;
  const terminal = document.createElement('textarea');
  document.body.appendChild(terminal);
  terminal.focus();
  const ctx = {
    document, console, setTimeout: () => 0, clearTimeout() {}, isMac: mac, calls, terminal,
    cachedAllProjects: [{ sessions }], cachedProjectTreeAll: { projects },
    attentionSessions: new Set(), responseReadySessions: new Set(), sessionBusyState: new Map(),
    activePtyIds: new Set(), openSessions: new Map(), sessionMap: new Map(sessions.map(s => [s.sessionId, s])),
    activeSessionId: active,
    sessionEventTime: (s) => s.modified,
    isOwnedElsewhere: (id) => !!owned[id],
    cleanDisplayName: (n) => n, shortProjectPath: (p) => p.split('\\').slice(-2).join('/'), formatDate: () => 'then',
    openSession: async (s) => { calls.push(['open', s.sessionId]); },
    showSession: (id) => { calls.push(['show', id]); },
    clearNotifications: (id) => { calls.push(['clear', id]); },
    restoreFocusAfterAppDialog: (el) => { calls.push(['focus back']); el.focus(); },
  };
  ctx.window = { api: {
    onShowSession: (fn) => { onShow = fn; },
    focusSession: async (id) => { calls.push(['focus window of', id]); if (focusReply instanceof Error) throw focusReply; return focusReply; },
  } };
  vm.createContext(ctx);
  vm.runInContext(read('public/quick-switcher.js'), ctx, { filename: 'quick-switcher.js' });
  const byClass = (c) => document.body.all().filter(el => el.classList.contains(c));
  return Object.assign(ctx, {
    showFromMain: (id) => onShow(id),
    press: (code, more) => { const e = { ...key(code, more), preventDefault() { this.prevented = true; } }; e.handled = ctx.handleQuickSwitchKey(e); return e; },
    input: () => byClass('quick-switch-input')[0],
    typeKey: (k, more = {}) => byClass('quick-switch-input')[0].fire('keydown', { key: k, code: k, ...more }),
    typeText: (text) => { const el = byClass('quick-switch-input')[0]; el.value = text; el.fire('input'); },
    names: () => byClass('quick-switch-name').map(el => el.textContent),
    states: () => byClass('quick-switch-state').map(el => el.textContent),
    selected: () => byClass('quick-switch-row').findIndex(el => el.classList.contains('selected')),
    byClass,
    settle: () => new Promise(setImmediate),
  });
}

test('opening shows the ranked sessions and takes the keyboard; Escape gives it back to the terminal', () => {
  const h = harness([session('idle', { modified: 9 }), session('busy'), session('done'), session('asks')]);
  h.sessionBusyState.set('busy', true); h.responseReadySessions.add('done'); h.attentionSessions.add('asks');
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
  assert.deepEqual(h.calls, [['focus back'], ['open', 'b']]);
  assert.equal(h.input(), undefined);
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

test('typing filters by project too; no match says so and Enter does nothing', async () => {
  const a = session('a'), b = session('b');
  const h = harness([a, b], { projects: [{ name: 'Webshop', sessions: [], tracks: [{ sessions: [b] }] }] });
  h.press('KeyP');
  h.typeText('webshop');
  assert.deepEqual(h.names(), ['b']);
  assert.equal(h.byClass('quick-switch-where')[0].textContent, 'Webshop · work/b');
  h.typeText('zzz');
  assert.equal(h.byClass('quick-switch-footer')[0].textContent, 'No session matches');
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
  assert.equal(h.names().length, QUICK_SWITCH_MAX_ROWS);
  assert.match(h.byClass('quick-switch-footer')[0].textContent, /^7 more/);
});

test('it does not open over a dialog', () => {
  const h = harness([session('a')]);
  const dialog = h.document.createElement('div');
  dialog.className = 'add-project-overlay app-dialog-overlay';
  h.document.body.appendChild(dialog);
  assert.equal(h.press('KeyP').handled, true);
  assert.equal(h.input(), undefined);
});

test('a click on a row opens it; a click beside the box closes', async () => {
  const h = harness([session('a', { modified: 2 }), session('b')]);
  h.press('KeyP');
  const row = h.byClass('quick-switch-row')[1];
  assert.equal(row.fire('mousedown').prevented, true, 'the field keeps the keyboard');
  row.fire('click');
  await h.settle();
  assert.deepEqual(h.calls, [['focus back'], ['open', 'b']]);
  h.press('KeyP');
  h.byClass('quick-switch-overlay')[0].fire('mousedown');
  assert.equal(h.input(), undefined);
});

// --- Sessions of another window ---

test('a session another window shows: that window comes forward and the session is not pulled over', async () => {
  const h = harness([session('a')], { owned: { a: true } });
  h.attentionSessions.add('a');
  h.press('KeyP');
  assert.deepEqual(h.states(), ['Needs you · other window']);
  h.typeKey('Enter');
  await h.settle();
  assert.deepEqual(h.calls, [['focus back'], ['focus window of', 'a'], ['clear', 'a']]);
});

test('when that window has just closed, or main cannot be reached, the session opens here', async () => {
  for (const focusReply of [{ ok: false }, new Error('gone')]) {
    const h = harness([session('a')], { owned: { a: true }, focusReply });
    h.press('KeyP');
    h.typeKey('Enter');
    await h.settle();
    assert.deepEqual(h.calls, [['focus back'], ['focus window of', 'a'], ['open', 'a']]);
  }
});

test('the window that comes forward shows the session, and never restarts one that ended', () => {
  const h = harness([session('open'), session('ended'), session('unseen')]);
  h.openSessions.set('open', { closed: false });
  h.openSessions.set('ended', { closed: true });
  for (const id of ['open', 'ended', 'unseen', 'unknown']) h.showFromMain(id);
  assert.deepEqual(h.calls, [['show', 'open'], ['open', 'unseen']]);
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
  const h = harness([session('here', { modified: 9 }), session('old', { modified: 1 }), session('new', { modified: 2 })], { active: 'here' });
  for (const id of ['here', 'old', 'new']) h.attentionSessions.add(id);
  h.press('KeyJ');
  await h.settle();
  assert.deepEqual(h.calls, [['open', 'new']]);
  h.attentionSessions.delete('new');   // showSession clears it
  h.press('KeyJ', { repeat: true });
  h.press('KeyP');
  h.press('KeyJ');
  await h.settle();
  assert.deepEqual(h.calls.slice(1), [['open', 'old']], 'and from the open list, which it closes');
  assert.equal(h.input(), undefined);
});

test('with nothing waiting it says so and leaves the keyboard alone', () => {
  const h = harness([session('a')]);
  h.press('KeyJ'); h.press('KeyJ');
  assert.deepEqual(h.byClass('quick-switch-note').map(el => el.textContent), ['No session needs you']);
  assert.equal(h.document.activeElement, h.terminal);
  assert.deepEqual(h.calls, []);
});

// --- Wiring ---

test('the terminal hands both shortcuts to the switcher and keeps them from the shell', () => {
  const body = cut('public/terminal-manager.js', 'function setupTerminalKeyBindings(', "  terminal.attachCustomKeyEventHandler((e) => {");
  const seen = [];
  const ctx = {
    isMac: false, isSessionNavKey: () => false, shouldSendSpaceDirectly: () => false, window: {},
    handleQuickSwitchKey: (e) => { seen.push(e.code); return e.code === 'KeyP' || e.code === 'KeyJ'; },
  };
  vm.createContext(ctx);
  vm.runInContext(body + '\n  return handleKey;\n}', ctx);
  const handleKey = ctx.setupTerminalKeyBindings({ hasSelection: () => false }, {}, () => 'a');
  assert.equal(handleKey(key('KeyP')), false);
  assert.equal(handleKey(key('KeyJ')), false);
  assert.equal(handleKey(key('KeyK')), true);
  assert.deepEqual(seen, ['KeyP', 'KeyJ', 'KeyK']);
});

test('page, preload and main are wired', () => {
  const html = read('public/index.html');
  assert.ok(html.indexOf('src="quick-switcher.js"') > 0);
  assert.ok(html.indexOf('src="quick-switcher.js"') < html.indexOf('src="app.js"'));
  const listener = cut('public/app.js', '  // Global keyboard shortcuts (covers non-terminal focus)', '    // Session navigation: Cmd+Shift+[/], Cmd+Arrow\n    handleSessionNavKey(e);');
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
