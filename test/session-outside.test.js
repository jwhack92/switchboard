'use strict';
// The notifications and the count, from the messages of a page to what Electron
// is asked to do. Everything of the app's own is real; Electron is a recorder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createSessionOutside } = require('../session-outside');
const { plainLine } = require('../session-notify');

function boot({ settings = {}, platform = 'win32', supported = true, windows = 2 } = {}) {
  const h = { notes: [], sent: [], badge: [], timers: new Map(), listeners: {}, handlers: {}, appEvents: {}, sessions: new Map(), owners: new Map(), signals: {}, reads: 0, focused: [] };
  h.settings = { notifyNeedsYou: true, notifyFinished: true, taskbarCount: true, ...settings };
  class Notification {
    static isSupported() { return supported; }
    constructor(options) { Object.assign(this, options); this.on_ = {}; this.open = false; h.notes.push(this); }
    on(name, run) { this.on_[name] = run; }
    show() { this.open = true; }
    close() { this.open = false; }
    emit(name, ...args) { this.on_[name]?.(...args); }
  }
  h.windows = Array.from({ length: windows }, (_, i) => ({
    id: i + 1, overlay: [], calls: [], isDestroyed: () => false, isFocused: () => false, isMinimized: () => true,
    restore() { this.calls.push('restore'); }, show() { this.calls.push('show'); }, focus() { this.calls.push('focus'); },
    setOverlayIcon(image, words) { this.overlay.push([image && path.basename(image), words]); },
  }));
  const byId = (id) => h.windows.find((w) => w.id === id) || null;
  const ownerId = (id) => h.owners.get(id) ?? null;
  let ownersChanged;
  const registry = {
    ownerId, windowById: byId, ownerWindow: (id) => byId(ownerId(id)), allWindows: () => h.windows,
    windowIdOf: (event) => event.from,
    focusSession: (id) => { h.focused.push(id); return ownerId(id) !== null; },
    sendTo: (...args) => { h.sent.push(args); return true; },
    onOwnersChanged: (run) => { ownersChanged = run; },
  };
  let timers = 0;
  const outside = createSessionOutside({
    electron: {
      app: { on: (name, run) => { h.appEvents[name] = run; }, setBadgeCount: (n) => h.badge.push(n) },
      ipcMain: { on: (name, run) => { h.listeners[name] = run; }, handle: (name, run) => { h.handlers[name] = run; } },
      nativeImage: { createFromPath: (file) => { assert.ok(fs.existsSync(file), file); return file; } },
      Notification,
    },
    registry, platform,
    findSession: (id) => {
      if (h.sessions.has(id)) return { id, session: h.sessions.get(id) };
      for (const [now, session] of h.sessions) if (session.priorIds?.includes(id)) return { id: now, session };
      return { id, session: null };
    },
    waitingIds: () => [...h.sessions].filter(([, s]) => s._waiting).map(([id]) => id),
    signals: () => h.signals,
    settings: () => { h.reads++; return { ...h.settings }; },
    log: { info() {}, warn() {} },
    setTimer: (run) => { h.timers.set(++timers, run); return timers; },
    clearTimer: (id) => h.timers.delete(id),
  });
  h.outside = outside;
  h.pass = () => { for (const [id, run] of [...h.timers]) { h.timers.delete(id); run(); } };
  h.session = (id, owner = 1, fields = {}) => { h.sessions.set(id, { ...fields }); if (owner) h.owners.set(id, owner); };
  h.ask = (id, text = 'Claude needs your permission', from = h.owners.get(id) ?? 1) => {
    h.sessions.get(id)._waiting = true;
    (h.sessions.get(id)._asked ||= new Set()).add(text);
    outside.waitingChanged();
    h.alert({ sessionId: id, kind: 'question', name: `Name ${id}`, project: 'harbor', text }, from);
  };
  h.finish = (id) => h.alert({ sessionId: id, kind: 'finished', name: `Name ${id}`, project: 'harbor', text: 'Finished its turn' }, h.owners.get(id));
  h.alert = (alert, from) => h.listeners['session-alert']({ from }, alert);
  h.answer = (id) => { h.sessions.get(id)._waiting = false; outside.waitingChanged(); };
  h.move = (id, to) => { if (to) h.owners.set(id, to); else h.owners.delete(id); ownersChanged(); };
  h.open = () => h.notes.filter((n) => n.open);
  return h;
}

test('a question becomes one notification with the name, the project and the question, and a click shows the session', () => {
  const h = boot();
  h.session('a');
  h.ask('a', 'Which port?');
  assert.equal(h.notes.length, 0, 'it waits for others');
  h.pass();
  assert.deepEqual(h.open().map((n) => [n.title, n.body]), [['Name a · harbor', 'Which port?']]);
  h.notes[0].emit('click');
  assert.deepEqual(h.focused, ['a']);
  assert.equal(h.open().length, 0);
});

test('nothing with the setting off, from another window than the one that shows it, or for what is no longer so', () => {
  const off = boot({ settings: { notifyNeedsYou: false } });
  off.session('a');
  off.ask('a');
  off.finish('a');
  off.pass();
  assert.equal(off.notes.length, 0, 'a question is no finished turn');
  off.answer('a');
  off.finish('a');
  off.pass();
  assert.equal(off.notes.length, 1, 'the other choice stands on its own');

  const h = boot();
  h.session('a', 1);
  h.ask('a', 'x', 2);
  h.ask('a', 'x', null);
  h.alert({ sessionId: 'gone', kind: 'finished' }, 1);
  h.alert({ sessionId: 'a', kind: '__proto__' }, 1);
  h.alert(null, 1);
  h.pass();
  assert.equal(h.notes.length, 0);
});

test('a question answered within two seconds shows nothing, and one answered later is taken back', () => {
  const h = boot();
  h.session('a');
  h.ask('a');
  h.answer('a');
  assert.equal(h.timers.size, 0, 'nothing is left to wait for');
  h.ask('a');
  h.pass();
  assert.equal(h.open().length, 1);
  h.answer('a');
  assert.equal(h.open().length, 0);
});

test('a finished turn is taken back when the session works again, ends, or is looked at', () => {
  for (const over of [
    (h) => { h.sessions.get('a')._cliBusy = true; h.outside.changed(); },
    (h) => { h.sessions.delete('a'); h.outside.changed(); },
    (h) => h.listeners['session-alert-seen']({ from: 1 }, 'a'),
    (h) => h.move('a', 2),
    (h) => { h.settings.notifyFinished = false; h.outside.settingsSaved({ notifyFinished: false }); },
    (h) => h.appEvents['before-quit'](),
  ]) {
    const h = boot();
    h.session('a');
    h.finish('a');
    h.pass();
    h.listeners['session-alert-seen']({ from: 2 }, 'a');
    h.outside.changed();
    assert.equal(h.open().length, 1, 'another window has no say, and a change elsewhere is none here');
    over(h);
    assert.equal(h.open().length, 0, String(over));
  }
});

test('a new one replaces the old one of the same session, also under a new id', () => {
  const h = boot();
  h.session('a');
  h.finish('a');
  h.pass();
  h.ask('a', 'one');
  assert.equal(h.open().length, 0);
  h.pass();
  h.sessions.set('b', { ...h.sessions.get('a'), priorIds: ['a'] });
  h.sessions.delete('a');
  h.owners.set('b', 1);
  h.outside.changed();
  assert.equal(h.open().length, 1, 'the question is still open under the new id');
  h.ask('b', 'two');
  h.pass();
  assert.deepEqual(h.open().map((n) => n.body), ['two']);
});

test('several within two seconds are one that counts, stays until the last is answered, and opens one that still waits', () => {
  const h = boot();
  for (const id of ['a', 'b', 'c', 'd']) h.session(id);
  for (const id of ['a', 'b', 'c', 'd']) h.ask(id);
  h.pass();
  assert.deepEqual(h.open().map((n) => [n.title, n.body]), [['4 sessions need you', 'Name a, Name b, Name c and 1 more']]);
  h.answer('a');
  assert.equal(h.open().length, 1);
  h.notes[0].emit('click');
  assert.deepEqual(h.focused, ['b']);

  const mixed = boot();
  mixed.session('a');
  mixed.session('b');
  mixed.ask('a');
  mixed.finish('b');
  mixed.pass();
  assert.equal(mixed.open()[0].title, '2 sessions: 1 needs you, 1 finished');
});

test('one that timed out is still taken back, and one the user closed is forgotten', () => {
  for (const [reason, open] of [['timedOut', false], ['userCanceled', true]]) {
    const h = boot();
    h.session('a');
    h.ask('a');
    h.pass();
    h.notes[0].emit('close', { reason });
    h.answer('a');
    assert.equal(h.notes[0].open, open, reason);
  }
});

test('a question of a session that no window shows is told by one window, once, and the click opens it there', () => {
  const h = boot();
  h.session('a', null);
  h.ask('a', 'Which port?');
  h.outside.waitingChanged();
  assert.deepEqual(h.sent, [[1, 'unshown-session-asks', 'a', 'Which port?']]);
  h.pass();
  h.notes[0].emit('click');
  assert.deepEqual(h.windows[0].calls, ['restore', 'show', 'focus']);
  assert.deepEqual(h.sent.at(-1), [1, 'show-session', 'a']);
});

test('a closed window leaves the question open', () => {
  const h = boot();
  h.session('a');
  h.ask('a');
  h.pass();
  h.move('a', null);
  assert.equal(h.open().length, 1);
});

test('the text is one line, short, without secrets and control characters; markup stays text on Linux', () => {
  assert.equal(plainLine('a\r\n\x1b[31mb\x07 \u202ec', 50), 'a b c');
  assert.equal(plainLine('x'.repeat(200), 10), 'x'.repeat(9) + '…');
  assert.equal(plainLine('🙂'.repeat(20), 5), '🙂🙂🙂🙂…');
  assert.equal(plainLine('set PASSWORD=hunter2', 50), 'set PASSWORD=[hidden]');
  assert.equal(plainLine(null, 5), '');
  const h = boot({ platform: 'linux' });
  h.session('a');
  h.ask('a', '<a href="x">y</a> & z');
  h.pass();
  assert.equal(h.notes[0].body, '‹a href="x"›y‹/a› ＆ z');
});

test('the example shows with every setting off and says what the system made of it', async () => {
  const h = boot({ settings: { notifyNeedsYou: false, notifyFinished: false } });
  let answer = h.handlers['notify-example']({ from: 2 });
  h.notes[0].emit('failed', {}, 'disabled');
  assert.equal(await answer, 'refused');
  assert.equal(h.handlers['notify-allowed'](), false);
  answer = h.handlers['notify-example']({ from: 2 });
  assert.equal(h.notes[0].open, false, 'one example at a time');
  h.notes[1].emit('show');
  assert.equal(await answer, 'shown');
  assert.equal(h.handlers['notify-allowed'](), true);
  h.notes[1].emit('click');
  assert.deepEqual(h.windows[1].calls, ['restore', 'show', 'focus']);
  answer = h.handlers['notify-example']({ from: 2 });
  h.pass();
  assert.equal(await answer, 'unknown');

  const none = boot({ supported: false });
  assert.equal(none.handlers['notify-allowed'](), false);
  assert.equal(await none.handlers['notify-example']({ from: 1 }), 'refused');
  none.session('a');
  none.ask('a');
  none.pass();
  assert.equal(none.notes.length, 0);
});

const asks = { live: true, needsYou: true };
test('Windows: every button has the count, a new window too, and none at zero or with the setting off', () => {
  const h = boot();
  h.signals = { a: asks, b: asks, c: { live: true, needsYou: false } };
  h.outside.changed();
  h.outside.changed();
  for (const win of h.windows) assert.deepEqual(win.overlay, [['2.png', '2 sessions need you']], 'once for one change');
  const fresh = { ...h.windows[0], overlay: [] };
  h.outside.windowLoaded(fresh);
  assert.equal(fresh.overlay.length, 1);
  h.settings.taskbarCount = false;
  h.outside.settingsSaved({ uiScale: 1 });
  h.outside.changed();
  assert.equal(h.windows[0].overlay.length, 1, 'the settings are read again only when one of these was saved');
  h.outside.settingsSaved({ taskbarCount: false });
  assert.deepEqual(h.windows[0].overlay.at(-1), [null, '']);
  h.settings.taskbarCount = true;
  h.outside.settingsSaved({ taskbarCount: true });
  h.signals = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`s${i}`, asks]));
  h.outside.changed();
  assert.deepEqual(h.windows[0].overlay.at(-1), ['9plus.png', '12 sessions need you']);
  h.signals = { a: asks };
  h.outside.changed();
  assert.deepEqual(h.windows[0].overlay.at(-1), ['1.png', '1 session needs you']);
  h.signals = {};
  h.outside.changed();
  assert.deepEqual(h.windows[0].overlay.at(-1), [null, '']);
  assert.deepEqual(h.badge, []);
  assert.ok(h.reads <= 4);
});

test('elsewhere the number goes on the dock or launcher', () => {
  const h = boot({ platform: 'darwin' });
  h.signals = { a: asks };
  h.outside.changed();
  h.signals = {};
  h.outside.changed();
  assert.deepEqual(h.badge, [1, 0]);
  assert.deepEqual(h.windows[0].overlay, []);
});
