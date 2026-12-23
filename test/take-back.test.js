'use strict';
// public/take-back.js: when the entry offers to stop, when it does, and where the message goes.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('../test-support/source-cut');

const NOW = 1e12;

function boot({ got = { text: 'Paint it', atMs: NOW, how: 'turn', hasPicture: false }, busySinceMs = NOW + 300, typedAt = NOW, works = true, elsewhere = [], why = '', before = '', passes = { ok: true, said: 'There.' }, refuses = '' } = {}) {
  const h = { stopped: [], went: [], typed: [], notes: [], copied: [], passed: [], far: [], order: [], held: 0 };
  const entry = (id, type) => ({ session: { sessionId: id, type }, closed: false });
  const openSessions = new Map(['wrong', 'right', 'older'].map((id) => [id, entry(id)]));
  const signals = new Map(['wrong', 'older', 'right', ...elsewhere].map((id) => [id, { live: true }]));
  signals.set('wrong', { live: true, busy: works, busySinceMs });
  signals.set('shell', { live: true, isTerminal: true });
  signals.set('ended', { live: false });
  let onScreen = 'wrong';
  let passed;
  const window = {
    api: {
      sessionLastTyped: async () => { const now = Array.isArray(got) ? (got.length > 1 ? got.shift() : got[0]) : got; if (now instanceof Error) throw now; return now; },
      passNote: async (id, text) => { h.far.push([id, text]); return true; }, onNotePassed() {},
      passMessage: async (...args) => { h.passed.push(args); return passes; }, onMessagePassed: (fn) => { passed = fn; },
    },
    StopTurn: { works: () => works, send: async (id, sinceMs) => { h.stopped.push(id); h.order.push('stop'); h.sinceMs = sinceMs; return refuses; } },
    PromptTyping: { typedAt: () => typedAt, targetOnScreen: () => ({ id: onScreen, entry: openSessions.get(onScreen) }), typeText: async (target, text, { apart }) => { h.apart = apart; h.order.push('type'); h.typed.push([target.id, text]); return { typed: !why, why, before }; } },
  };
  load(fs.readFileSync(path.join(__dirname, '../public/take-back.js'), 'utf8'), { file: 'public/take-back.js', globals: {
    window, openSessions, sessionSignals: signals, sessionMap: new Map([...signals.keys()].map((id) => [id, { sessionId: id }])),
    isOwnedElsewhere: (id) => elsewhere.includes(id), sessionNameOf: (id) => id, SessionRecent: { rank: (id) => ['older', 'right', 'wrong'].indexOf(id) },
    goToSession: async ({ session }) => { h.went.push(session.sessionId); if (!elsewhere.includes(session.sessionId)) onScreen = session.sessionId; },
    openSessionHere: async (session) => { onScreen = session.sessionId; }, ignoreHeldKey: () => { h.held++; },
    copyText: async (text) => { h.copied.push(text); return true; }, showCopyNote: (text) => h.notes.push(text), setTimeout: (fn) => { fn(); }, console: { warn() {} },
  } });
  const item = (id = 'wrong') => window.TakeBack.item(openSessions.get(id));
  return Object.assign(h, { item, entry, rest: () => signals.set('wrong', { live: true, busy: false, busySinceMs: null }), window, take: (name) => item().submenu.find((row) => row.label === name).onClick(), pass: (...args) => passed(...args) });
}

test('the turn that began with it is stopped, and the message stands at the prompt of the other session', async () => {
  const h = boot();
  assert.equal(h.item().label, 'Stop, and take my last message to');
  assert.deepEqual(Array.from(h.item().submenu, (row) => row.label), ['right', 'older'], 'the one that was on screen last first; no terminal, none that ended');
  await h.take('right');
  assert.deepEqual([h.stopped, h.went, h.typed, h.held], [['wrong'], ['right'], [['right', 'Paint it']], 1]);
  assert.equal(h.apart, '\n\n', 'not glued to what stands there');
  assert.deepEqual([h.order, h.sinceMs], [['type', 'stop'], NOW + 300], 'last, and only that turn');
  assert.deepEqual(h.notes, ['At the prompt of \u201cright\u201d, not sent yet. \u201cwrong\u201d was told to stop.']);
});

test('nothing is stopped when the turn began with something else', async () => {
  const later = boot({ typedAt: NOW + 60000 });
  assert.equal(later.item().label, 'Take my last message to', 'keys came after it began');
  await later.take('right');
  assert.deepEqual([later.stopped, later.typed.length], [[], 1]);
  for (const got of [{ text: 'x', atMs: NOW, how: 'within' }, { text: 'x', atMs: NOW + 60000, how: 'turn' }, { text: 'x', atMs: NOW, how: 'over' }]) {
    const h = boot({ got });
    await h.take('right');
    assert.deepEqual(h.stopped, []);
    assert.match(h.notes[0], /was not stopped: what it does did not begin with the message\.$/);
  }
  assert.equal(boot({ works: false }).item().label, 'Take my last message to');
});

test('one that still waits there is told, and so is a picture', async () => {
  const h = boot({ works: false, got: { text: 'x', atMs: NOW, how: 'waiting', hasPicture: true } });
  await h.take('right');
  assert.match(h.notes[0], /Its picture is not in it\. It still waits in \u201cwrong\u201d too: take it back there\.$/);
});

test('without a message nothing is stopped and no other session comes on screen', async () => {
  for (const [got, said] of [[null, /^No message of yours was found/], [new Error('broken'), /cannot be read\. broken/], [{ isTooLong: true }, /too long/], [{ isPicture: true }, /a picture without words/],
    [{ text: 'x', atMs: NOW - 60000, how: 'turn' }, /began with something that cannot be taken along/]]) {
    const h = boot({ got });
    await h.take('right');
    assert.deepEqual([h.stopped, h.went, h.typed], [[], [], []]);
    assert.match(h.notes[0], said);
    assert.match(h.notes[0], /Nothing was stopped\.$/);
  }
});

test('it says so when half a message stood there', async () => {
  const h = boot({ before: 'andthen' });
  await h.take('right');
  assert.match(h.notes[0], /not sent yet\. It stands behind what you had typed there\. /);
});

test('when nothing can be typed there the message is in the clipboard', async () => {
  const h = boot({ why: 'Session is working.' });
  await h.take('right');
  assert.deepEqual(h.copied, ['Paint it']);
  assert.match(h.notes[0], /^Nothing was typed\. Session is working\. The message is in the clipboard instead\. \u201cwrong\u201d was not stopped\.$/);
  assert.deepEqual(h.stopped, [], 'the work on it goes on');
});

test('a session of another window: that window types it, and this one nothing', async () => {
  const h = boot({ elsewhere: ['far'] });
  assert.equal(h.item().submenu.find((row) => row.label === 'far').hint, 'other window');
  await h.take('far');
  assert.deepEqual([h.went, h.typed, h.passed], [['far'], [], [['far', 'Paint it']]]);
  assert.deepEqual([h.stopped, h.notes, h.far], [['wrong'], [], [['far', 'There. \u201cwrong\u201d was told to stop.']]]);
  assert.equal((await h.pass('right', 'Mend it')).ok, true);
  assert.deepEqual([h.typed, h.notes], [[['right', 'Mend it']], []]);
  for (const passes of [null, { ok: false, isLate: true }]) {
    const gone = boot({ elsewhere: ['far'], passes });
    await gone.take('far');
    assert.deepEqual([gone.copied, gone.stopped], [['Paint it'], []]);
  }
});

test('there is no entry in a plain terminal, in one that ended, or without another session', () => {
  const h = boot();
  assert.equal(h.window.TakeBack.item(h.entry('t', 'terminal')), null);
  assert.equal(h.window.TakeBack.item({ ...h.entry('wrong'), closed: true }), null);
});

test('it is looked at once more before the turn is stopped, and the reason is said when it is not', async () => {
  const first = { text: 'Paint it', atMs: NOW, how: 'turn' };
  for (const then of [{ ...first, how: 'over' }, { ...first, atMs: NOW + 900 }, { text: 'And the fence', atMs: NOW + 900, how: 'waiting' }, null]) {
    const h = boot({ got: [first, then] });
    await h.take('right');
    assert.deepEqual([h.typed.length, h.stopped], [1, []]);
    assert.match(h.notes[0], /was not stopped: that turn is over, or you sent it something else\.$/);
  }
  const ended = boot();
  const row = ended.item().submenu[0];
  ended.rest();    // while the menu was open
  await row.onClick();
  assert.deepEqual(ended.stopped, []);
  assert.match(ended.notes[0], /was not stopped: the turn is over already\.$/);
  const asks = boot({ refuses: 'the session asks you something now.' });
  await asks.take('right');
  assert.match(asks.notes[0], /was not stopped: the session asks you something now\.$/);
});

test('a line that is written a moment after the turn began is waited for', async () => {
  const h = boot({ got: [{ text: 'Old', atMs: NOW - 60000, how: 'over' }, { text: 'Paint it', atMs: NOW, how: 'turn' }] });
  await h.take('right');
  assert.deepEqual([h.typed, h.stopped], [[['right', 'Paint it']], ['wrong']]);
});
