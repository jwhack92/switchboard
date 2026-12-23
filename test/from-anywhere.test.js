'use strict';
// from-anywhere.js: the key that works everywhere and the icon in the notification
// area, with stand-ins for Electron; and what the field in the settings takes.

const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../from-anywhere');

const NOW = 1800000000000;
const entry = (extra) => ({
  live: true, busy: false, busySinceMs: null, needsYou: false, exit: null, stop: null, faultId: null,
  spawnedAtMs: NOW - 3600000, isTerminal: false, priorIds: [], workflows: null, turn: null, ...extra,
});
const asks = entry({ needsYou: true });
const busy = entry({ busy: true, busySinceMs: NOW - 1000 });

function boot({ settings = { everywhereKey: 'Ctrl+Alt+J', trayIcon: true }, platform = 'win32', windows = 2, refuses = [], name } = {}) {
  const h = { settings, signals: {}, since: {}, ended: new Set(), sent: [], did: [], keys: new Map(), trays: [], warned: [], events: {}, handlers: {}, at: NOW, ending: false, owners: {}, made: 0 };
  const win = (id) => ({
    id, focused: false, minimized: false,
    isFocused() { return this.focused; }, isMinimized() { return this.minimized; },
    restore() { this.minimized = false; }, show() {}, blur() { this.focused = false; h.did.push(`blur ${id}`); },
    focus() { for (const other of h.windows) other.focused = other === this; h.events['browser-window-focus']({}, this); h.did.push(`front ${id}`); },
  });
  h.windows = Array.from({ length: windows }, (_, i) => win(i + 1));
  const windowById = (id) => h.windows.find((w) => w.id === id) || null;
  const image = (name) => ({ name, resize: () => image(name), toPNG: () => name });
  class Tray {
    constructor(picture) { this.picture = picture.name; this.on = (name, run) => { this[name] = run; }; h.trays.push(this); }
    setImage(picture) { this.picture = picture.name; }
    setToolTip(text) { this.tip = text; }
    setContextMenu(menu) { this.menu = menu; this.given = (this.given || 0) + 1; }
    popUpContextMenu(menu) { this.menu = menu; }
    destroy() { this.gone = true; }
  }
  h.it = T.createFromAnywhere({
    electron: {
      app: { on: (name, run) => { h.events[name] = run; }, quit: () => h.did.push('quit'), hide: () => h.did.push('hide'), focus: () => h.did.push('steal') },
      ipcMain: { handle: (name, run) => { h.handlers[name] = run; } },
      globalShortcut: {
        register(key, run) { if (key === 'bad') throw new TypeError('no key'); if (refuses.includes(key) || h.keys.has(key)) return false; h.keys.set(key, run); return true; },
        unregister: (key) => { assert.ok(h.keys.delete(key), `${key} was not taken`); },
      },
      Menu: { buildFromTemplate: (rows) => rows }, Tray,
      nativeImage: { createFromPath: () => image('app'), createFromBuffer: (name, { scaleFactor }) => image(`${name}@${scaleFactor}`) },
    },
    registry: {
      isAppWindow: (w) => h.windows.includes(w), windowById, allWindows: () => h.windows,
      sendTo: (...args) => h.sent.push(args),
      focusSession(id) { const w = windowById(h.owners[id]); if (!w) return false; w.focus(); h.sent.push([w.id, 'show-session', id]); return true; },
    },
    log: { info() {}, warn: (...args) => h.warned.push(args.join(' ')) },
    settings: () => h.settings, snapshot: () => h.signals,
    findSession: (id) => ({ id, session: h.ended.has(id) || !h.signals[id] ? null : { projectPath: '/work/R&D', sig: { needsYouSinceMs: h.since[id] ?? 0 } } }),
    titleOf: (id) => (id === 'unnamed' ? '' : `Title ${id}`), makeImage: (mark) => image(`count ${mark}`),
    ending: () => h.ending, newWindow: () => { h.made++; }, answerBox: { toggle: () => h.did.push('box'), open: () => h.did.push('box open') }, platform, name, now: () => h.at,
  });
  /** A press after a pause; the windows' state is as the last one left it. */
  h.press = (after = 5000) => { h.at += after; for (const run of h.keys.values()) run(); };
  h.save = (patch) => { h.settings = { ...h.settings, ...patch }; h.it.settingsSaved(patch); };
  h.it.start();
  return h;
}

test('off at first: no key is taken and no icon made', () => {
  const h = boot({ settings: { everywhereKey: '', trayIcon: false } });
  assert.deepEqual([h.keys.size, h.trays.length], [0, 0]);
  h.it.changed(2);
  assert.equal(h.trays.length, 0);
});

test('the one that waits longest is shown first, then the next, then all again; a new question counts anew', () => {
  const shown = new Map();
  const list = [{ id: 'b', since: 2 }, { id: 'a', since: 1 }, { id: 'c', since: 3 }];
  assert.deepEqual([1, 2, 3, 4].map(() => T.nextToShow(list, shown)), ['a', 'b', 'c', 'a']);
  assert.equal(T.nextToShow([{ id: 'b', since: 2 }, { id: 'a', since: 9 }], new Map([['a', 1], ['b', 2]])), 'a');
  assert.equal(T.nextToShow([], shown), null);
  assert.equal(shown.size, 0, 'nothing is kept of those that wait no more');
});

test('the key goes to the session that waits, in its window; the next press goes back, and the window stays', () => {
  const h = boot();
  h.signals = { a: asks, b: asks };
  h.since = { a: 2, b: 1 };
  h.owners = { a: 1, b: 2 };
  h.press();
  assert.deepEqual(h.sent, [[2, 'show-session', 'b']]);
  h.press();
  assert.deepEqual(h.did, ['front 2', 'blur 2']);
  h.press();
  assert.deepEqual(h.sent.at(-1), [1, 'show-session', 'a']);
});

test('a session no window shows opens in the window used last', () => {
  const h = boot();
  h.signals = { a: asks };
  h.events['browser-window-focus']({}, h.windows[1]);
  h.press();
  assert.deepEqual(h.sent, [[2, 'show-session', 'a']]);
});

test('with none waiting the window used last comes, minimized or not, with the switcher', () => {
  const h = boot();
  h.signals = { a: busy, aside: { ...asks, aside: { untilMs: null, error: '' } } };
  h.events['browser-window-focus']({}, h.windows[0]);
  h.events['browser-window-focus']({}, h.windows[1]);
  h.events['browser-window-focus']({}, { id: 99 }); // the ghost of a drag
  h.windows[1].minimized = true;
  h.press();
  assert.deepEqual([h.sent, h.windows[1].minimized], [[[2, 'from-anywhere', 'switcher']], false]);
  h.windows.pop(); // closed: the one before it
  h.press();
  assert.deepEqual(h.sent.at(-1), [1, 'from-anywhere', 'switcher']);
});

test('a click on the icon goes to the session that waits; with none the window comes, and nothing opens in it', () => {
  const h = boot();
  h.events['browser-window-focus']({}, h.windows[1]);
  h.trays[0].click();
  assert.deepEqual([h.did, h.sent], [['front 2'], []]);
  h.signals = { a: asks };
  h.owners = { a: 1 };
  h.trays[0].click();
  assert.deepEqual(h.sent, [[1, 'show-session', 'a']]);
});

test('a new window that has the front before it is registered counts as the one used last', () => {
  const h = boot({ windows: 1 });
  const made = { ...h.windows[0], id: 2 };
  h.events['browser-window-focus']({}, made); // from inside its constructor
  h.windows.push(made);
  h.press();
  assert.deepEqual(h.sent, [[2, 'from-anywhere', 'switcher']]);
});

test('a key held down counts once', () => {
  const h = boot();
  h.press();
  for (const after of [500, 30, 30, 750]) h.press(after);
  assert.deepEqual(h.did, ['front 1']);
  h.press(T.HELD_MS);
  assert.deepEqual(h.did, ['front 1', 'blur 1']);
});

test('a Mac hides the app to give the place back, and may have no window', () => {
  const h = boot({ platform: 'darwin' });
  h.press();
  h.press();
  assert.deepEqual(h.did, ['steal', 'front 1', 'hide']);
  h.windows.length = 0;
  h.press();
  assert.equal(h.made, 1);
});

test('nothing happens while the app quits: no window is made then', () => {
  const h = boot({ windows: 0 });
  h.ending = true;
  h.press();
  h.trays[0].click();
  assert.equal(h.made, 0);
});

test('a key another program has: the start only logs it, a save tells the window, and the settings can ask', () => {
  const h = boot({ refuses: ['Ctrl+Alt+J', 'Ctrl+Alt+K'] });
  assert.match(h.warned[0], /another program has the key Ctrl\+Alt\+J/);
  assert.deepEqual([h.sent, h.handlers['everywhere-key']()], [[], { key: 'Ctrl+Alt+J', held: false }]);
  const free = (key) => h.handlers['everywhere-key-free']({}, key);
  assert.deepEqual([free('Ctrl+Alt+K'), free('Ctrl+Alt+L'), free('bad'), free('')], [false, true, false, false]);
  assert.equal(h.keys.size, 0, 'asking takes none');
  h.save({ everywhereKey: 'Ctrl+Alt+K' });
  assert.deepEqual(h.sent, [[1, 'from-anywhere', 'key-taken']]);
  h.save({ everywhereKey: 'Ctrl+Alt+L' });
  assert.deepEqual([[...h.keys.keys()], free('Ctrl+Alt+L'), h.sent.length], [['Ctrl+Alt+L'], true, 1]);
});

test('a key the other program has let go is taken: when the settings ask, when it is pressed there again, and when a window comes to the front', () => {
  const ways = {
    'the settings open': (h) => assert.deepEqual(h.handlers['everywhere-key'](), { key: 'Ctrl+Alt+J', held: true }),
    // A save writes only what was changed, and this is the key that is stored: no save would follow.
    'pressed in the field': (h) => assert.equal(h.handlers['everywhere-key-free']({}, 'Ctrl+Alt+J'), true),
    'a window in front': (h) => h.windows[0].focus(),
  };
  for (const [name, run] of Object.entries(ways)) {
    const refuses = ['Ctrl+Alt+J'];
    const h = boot({ refuses });
    h.windows[0].focus();
    assert.equal(h.handlers['everywhere-key']().held, false);
    assert.equal(h.warned.length, 1, 'said once in the log, however often it is tried');
    refuses.length = 0;
    run(h);
    assert.deepEqual([...h.keys.keys()], ['Ctrl+Alt+J'], name);
    h.press();
    assert.ok(h.did.length, name);
  }
});

test('no key is taken again once the app quits', () => {
  const h = boot();
  h.events['will-quit']();
  h.windows[0].focus();
  assert.deepEqual([h.handlers['everywhere-key']().held, h.handlers['everywhere-key-free']({}, 'Ctrl+Alt+J'), h.keys.size], [false, false, 0]);
});

test('both follow a save at once, and other settings change nothing', () => {
  const h = boot();
  h.save({ uiScale: 2 });
  h.save({ everywhereKey: 'Ctrl+Alt+K' });
  assert.deepEqual([...h.keys.keys()], ['Ctrl+Alt+K']);
  h.save({ everywhereKey: '', trayIcon: false });
  assert.deepEqual([h.keys.size, h.trays[0].gone, h.trays.length], [0, true, 1]);
  h.save({ trayIcon: true });
  assert.equal(h.trays.length, 2);
  h.save({ everywhereKey: { broken: 1 } });
  assert.equal(h.keys.size, 0);
});

test('nothing is left behind at the quit, also when it is announced twice', () => {
  const h = boot();
  h.events['will-quit']();
  h.events['will-quit']();
  assert.deepEqual([h.keys.size, h.trays[0].gone], [0, true]);
  h.save({ trayIcon: true });
  h.it.changed(3);
  assert.equal(h.trays.length, 1);
});

test('the icon says what the taskbar button says', () => {
  const h = boot();
  const [tray] = h.trays;
  const now = () => [tray.picture, tray.tip];
  assert.deepEqual(now(), ['app', 'Switchboard: no session needs you']);
  h.it.changed(1);
  assert.deepEqual(now(), ['count 1', 'Switchboard: 1 session needs you']);
  h.it.changed(12);
  assert.deepEqual(now(), ['count 12', 'Switchboard: 12 sessions need you']);
  h.it.changed('error');
  assert.deepEqual(now(), ['count error', 'Switchboard: a session has an error']);
  h.it.changed(null);
  assert.deepEqual(now(), ['app', 'Switchboard: no session needs you']);
  assert.equal(boot({ platform: 'darwin' }).trays[0].picture, 'app@2');
});

test('the menu lists at most 15, those that ask first, and says how many are left', () => {
  const h = boot();
  for (let i = 0; i < 10; i++) { h.signals[`w${i}`] = busy; h.signals[`q${i}`] = asks; h.since[`q${i}`] = 10 - i; }
  h.signals.rests = entry();
  h.signals.shell = { ...busy, isTerminal: true };
  h.trays[0]['right-click']();
  const labels = h.trays[0].menu.map((row) => row.label);
  assert.equal(labels[0], '10 sessions need you');
  assert.equal(labels[1], 'Title q9 · R&&D', 'the one that waits longest; "&" is a sign, not a mark');
  assert.equal(labels[11], '10 working');
  assert.deepEqual(labels.slice(17), ['5 more in the window', undefined, 'Answer in a small window', 'New session…', undefined, 'Quit']);
  assert.equal(labels.filter((label) => /^Title/.test(label)).length, T.MENU_MAX);
});

test('the lines of the menu do what they say; a session that has ended meanwhile is not started again', () => {
  const h = boot();
  h.signals = { a: asks, unnamed: busy };
  h.owners = { a: 2 };
  h.trays[0]['right-click']();
  const { menu } = h.trays[0];
  const click = (label) => menu.find((row) => row.label === label).click();
  click('Title a · R&&D');
  click('New session · R&&D');
  click('New session…');
  h.ended.add('a');
  click('Title a · R&&D');
  assert.deepEqual(h.sent, [[2, 'show-session', 'a'], [2, 'show-session', 'unnamed'], [2, 'from-anywhere', 'new-session'], [2, 'from-anywhere', 'ended']]);
  click('Quit');
  assert.equal(h.did.at(-1), 'quit');
});

test('a name from a transcript is one plain line in the menu', () => {
  assert.equal(T.menuLabel('one\n\x1b[31mtwo\t&three', ''), 'one two &&three');
  assert.ok(T.menuLabel('x'.repeat(500), 'y'.repeat(500)).length < 100);
});

test('Linux gets its menu beforehand, and again only when it says something else', () => {
  const h = boot({ platform: 'linux' });
  const [tray] = h.trays;
  h.signals = { a: asks };
  for (let i = 0; i < 3; i++) h.it.changed(1);
  assert.equal(tray.given, 2);
  assert.equal(tray.menu[0].label, '1 session needs you');
  h.signals = { unnamed: busy };
  h.it.changed(null);
  h.signals = { other: busy };
  h.it.changed(null);
  assert.equal(tray.menu[1].id, 'other', 'another session, whatever it is called');
  assert.equal(tray['right-click'], undefined);
});

test('an icon the system refuses stops nothing', () => {
  const h = boot();
  h.trays[0].setImage = () => { throw new Error('gone'); };
  assert.doesNotThrow(() => h.it.changed(2));
  assert.match(h.warned.at(-1), /the icon: gone/);
});

// --- The field in the settings ---

test('the settings say that the last window quits the app only where it does', (t) => {
  const { anywhereSettings } = require('../public/from-anywhere');
  t.after(() => { for (const name of ['isMac', 'window', 'escapeHtml']) delete globalThis[name]; });
  const text = (platform) => {
    Object.assign(globalThis, { isMac: platform === 'darwin', window: { api: { platform } }, escapeHtml: (value) => value });
    return anywhereSettings.html({ everywhereKey: '', trayIcon: false });
  };
  for (const platform of ['win32', 'linux']) assert.match(text(platform), /Closing the last window still quits\./);
  assert.doesNotMatch(text('darwin'), /last window still quits/);
  assert.match(text('darwin'), /goes on running without a window/);
});

const { everywhereKeyOf } = require('../public/from-anywhere');
const press = (keyCode, mods = '', extra = {}) => ({
  keyCode, key: String.fromCharCode(keyCode), ctrlKey: mods.includes('c'), altKey: mods.includes('a'), shiftKey: mods.includes('s'), metaKey: mods.includes('m'),
  getModifierState: () => false, ...extra,
});

test('the field takes a key with two of Ctrl, Alt and Shift, and names it as Electron does', () => {
  const key = (e, platform = 'win32') => everywhereKeyOf(e, platform).key;
  assert.equal(key(press(74, 'ca')), 'Ctrl+Alt+J');
  assert.equal(key(press(74, 'ca', { key: 'о' })), 'Ctrl+Alt+J', 'another alphabet');
  assert.equal(key(press(32, 'as')), 'Alt+Shift+Space');
  assert.equal(key(press(115, 'cs')), 'Ctrl+Shift+F4');
  assert.equal(key(press(124)), 'F13');
  assert.equal(key(press(74, 'cam'), 'darwin'), 'Ctrl+Option+Cmd+J');
  assert.equal(key(press(74, 'am'), 'linux'), 'Alt+Super+J');
});

test('what other programs need is refused with the reason', () => {
  const why = (e, platform = 'win32', uses) => everywhereKeyOf(e, platform, uses).why;
  for (const e of [press(67, 'c'), press(74), press(116), press(74, 's'), press(115, 'a')]) assert.match(why(e), /two of Ctrl, Alt and Shift/);
  assert.match(why(press(74, 'as'), 'darwin'), /one of them Ctrl or Cmd/);
  assert.match(why(press(74, 'cm')), /Windows key/);
  assert.match(why(press(81, '', { key: '@', getModifierState: (name) => name === 'AltGraph' })), /types “@”/);
  assert.match(why(press(186, 'ca')), /cannot be used/);
  assert.match(why(press(80, 'cs'), 'win32', [{ key: 'Ctrl+Shift+P', what: 'Open the switcher' }]), /itself has Ctrl\+Shift\+P: Open the switcher/);
});

test('Tab, Enter, Escape and a modifier alone stay what they are', () => {
  for (const code of [9, 13, 16, 17, 18, 27, 91, 229]) assert.equal(everywhereKeyOf(press(code, 'cs'), 'win32'), null, String(code));
});

test('the icon of a second copy says that it is the second', () => {
  const h = boot({ name: 'Switchboard (2)' });
  assert.equal(h.trays[0].tip, 'Switchboard (2): no session needs you');
  h.it.changed('error');
  assert.equal(h.trays[0].tip, 'Switchboard (2): a session has an error');
});

test('the key of the small window opens it and nothing else, once while it is held down, and not while the app quits', () => {
  const h = boot({ settings: { everywhereKey: 'Ctrl+Alt+J', answerKey: 'Ctrl+Alt+K', trayIcon: true } });
  const press = (key, after) => { h.at += after; h.keys.get(key)(); };
  for (const after of [5000, 500, 30, 700]) press('Ctrl+Alt+K', after);
  assert.deepEqual([h.did, h.sent], [['box'], []], 'no window of the app comes to the front');
  press('Ctrl+Alt+J', 10);
  assert.equal(h.did.at(-1), 'front 1', 'each key is held for itself');
  h.trays[0]['right-click']();
  h.trays[0].menu.find((row) => row.label === 'Answer in a small window').click();
  assert.equal(h.did.at(-1), 'box open');
  h.ending = true;
  press('Ctrl+Alt+K', 5000);
  assert.equal(h.did.at(-1), 'box open');
  h.events['will-quit']();
  assert.equal(h.keys.size, 0);
});

test('the two keys change places in one save, one key is not for both, and a refused one is named', () => {
  const refuses = [];
  const h = boot({ settings: { everywhereKey: 'Ctrl+Alt+J', answerKey: 'Ctrl+Alt+K', trayIcon: false }, refuses });
  const held = (name) => h.handlers['everywhere-key']({}, name);
  const free = (key, name) => h.handlers['everywhere-key-free']({}, key, name);
  assert.equal(free('Ctrl+Alt+J', 'answerKey'), true, 'the form knows whether the other field still has it');
  assert.equal(h.keys.size, 2, 'and asking takes it from nobody');
  h.save({ everywhereKey: 'Ctrl+Alt+K', answerKey: 'Ctrl+Alt+J' });
  assert.deepEqual([held('everywhereKey'), held('answerKey'), h.sent], [{ key: 'Ctrl+Alt+K', held: true }, { key: 'Ctrl+Alt+J', held: true }, []]);
  h.at += 5000;
  h.keys.get('Ctrl+Alt+J')();
  assert.deepEqual(h.did, ['box']);
  h.save({ answerKey: 'Ctrl+Alt+K' }); // a file with settings can bring that
  assert.deepEqual([held('everywhereKey').held, held('answerKey').held, h.sent.at(-1)], [true, false, [1, 'from-anywhere', 'answer-key-taken']]);
  refuses.push('Ctrl+Alt+L');
  h.save({ answerKey: 'Ctrl+Alt+L' });
  assert.deepEqual(h.sent.length, 2);
});
