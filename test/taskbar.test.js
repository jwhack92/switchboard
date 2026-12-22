'use strict';

const test = require('node:test');
const { beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const T = require('../taskbar');
const { createTaskbar } = T;

const NOW = 1800000000000;
const MIN = 60000;

/** One session's signals, as main's snapshot has them. */
const e = (extra) => ({
  live: true, busy: false, busySinceMs: null, needsYou: false, exit: null, stop: null, faultId: null,
  spawnedAtMs: NOW - 60 * MIN, isTerminal: false, priorIds: [], workflows: null, turn: null, ...extra,
});
const crashed = { live: false, exit: { code: 1, signal: 0, atMs: NOW } };

function fakeWindow(id) {
  const handlers = [];
  return {
    id, focused: false, minimized: false, destroyed: false, overlays: [], flashes: [],
    isFocused() { return this.focused; },
    isMinimized() { return this.minimized; },
    isDestroyed() { return this.destroyed; },
    setOverlayIcon(img, text) { this.overlays.push([img, text]); },
    flashFrame(on) { this.flashes.push(on); },
    on(ev, fn) { handlers.push([ev, fn]); },
    emit(ev) { for (const [name, fn] of handlers) if (name === ev) fn(); },
  };
}

let A, B, ownerOf, timers, opts, tb, counts, badge;
/** Lets the timers of this length run out. */
function fire(ms) {
  const due = timers.filter((t) => t.ms === ms);
  timers = timers.filter((t) => t.ms !== ms);
  for (const t of due) t.fn();
}

beforeEach(() => {
  A = fakeWindow('A');
  B = fakeWindow('B');
  ownerOf = {};
  timers = [];
  counts = true;
  badge = [];
  opts = {
    allWindows: () => [A, B],
    ownerWindow: (id) => ownerOf[id] || null,
    makeImage: (mark) => 'img:' + mark,
    counts: () => counts,
    setBadge: (n) => badge.push(n),
    now: () => NOW,
    setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearTimer: (t) => { timers = timers.filter((held) => held !== t); },
    platform: 'win32',
  };
  tb = createTaskbar(opts);
});

test('overlayMark: how many need you, else an error; working, a long turn and a session waiting on its workflow count for nothing', () => {
  assert.equal(T.overlayMark({ a: e({ needsYou: true }), b: e(crashed), c: e({ needsYou: true }) }, NOW), 2);
  assert.equal(T.overlayMark({ b: e(crashed) }, NOW), 'error');
  assert.equal(T.overlayMark({ a: e({ needsYou: true, stop: 'stalled' }) }, NOW), 1, 'the status bar counts it too');
  assert.equal(T.overlayMark({ a: e({ busy: true, busySinceMs: NOW - 40 * MIN }) }, NOW), null);
  const turn = (prompt, stop) => ({ promptAtMs: NOW - prompt * MIN, stopAtMs: NOW - stop * MIN, readAtMs: NOW });
  assert.equal(T.overlayMark({ a: e({ busy: true, busySinceMs: NOW - MIN, turn: turn(40, 50) }) }, NOW), null);
  assert.equal(T.overlayMark({ a: e({ busy: true, busySinceMs: NOW - 50 * MIN, turn: turn(50, 45),
    workflows: { count: 1, started: 12, finished: 11, list: [] } }) }, NOW), null);
  assert.equal(T.overlayMark({}, NOW), null);
});

test('update sets the overlay on every window only when the mark changes, and clears it with null', () => {
  tb.update({ a: e({ needsYou: true }) });
  tb.update({ a: e({ needsYou: true }) });
  tb.update({ a: e({ needsYou: true }), b: e(crashed) });
  tb.update({ a: e({ needsYou: true }), b: e(crashed), c: e({ needsYou: true }) });
  tb.update({ b: e(crashed) });
  tb.update({});
  assert.deepEqual(A.overlays, [['img:1', '1 session needs you'], ['img:2', '2 sessions need you'], ['img:error', 'Error'], [null, '']]);
  assert.deepEqual(B.overlays, A.overlays);
});

test('with the setting off there is no mark, and the flash stays', () => {
  ownerOf.a = B;
  counts = false;
  tb.update({ a: e({ needsYou: true }) });
  assert.deepEqual([B.overlays, B.flashes], [[], [true]]);
  counts = true;
  tb.update({ a: e({ needsYou: true }) });
  counts = false;
  tb.update({ a: e({ needsYou: true }) });
  assert.deepEqual(B.overlays, [['img:1', '1 session needs you'], [null, '']]);
});

test('the icon in the notification area is told the same count, whatever the setting says', () => {
  const told = [];
  const other = createTaskbar({ ...opts, counts: () => false, onCount: (mark) => { told.push(mark); throw new Error('x'); } });
  other.update({ a: e({ needsYou: true }), b: e(crashed) });
  other.update({ b: e(crashed) });
  other.update({});
  assert.deepEqual(told, [1, 'error', null]);
  assert.deepEqual(T.askingIds({ a: e({ needsYou: true }), b: e(crashed), c: e({ needsYou: true, aside: { untilMs: null, error: '' } }) }, NOW), ['a']);
});

test('every count has its picture; past nine it is one', () => {
  for (let n = 1; n <= 12; n++) assert.ok(fs.existsSync(T.pictureOf(n)), String(n));
  assert.deepEqual([9, 10, 12].map((n) => path.basename(T.pictureOf(n))), ['9.png', '9plus.png', '9plus.png']);
});

test('a new alarm flashes the window that shows the session when it is not focused, and stops after FLASH_MS', () => {
  ownerOf.a = B;
  tb.update({ a: e({ needsYou: true }) });
  assert.deepEqual([A.flashes, B.flashes], [[], [true]]);
  assert.equal(T.FLASH_MS, 10000);
  fire(T.FLASH_MS);
  assert.deepEqual(B.flashes, [true, false]);
});

test('two new alarms at once flash a window once; one that comes while it flashes gives it the whole time again', () => {
  ownerOf.a = ownerOf.b = ownerOf.c = B;
  tb.update({ a: e({ needsYou: true }), b: e(crashed) });
  assert.deepEqual(B.flashes, [true]);
  const first = timers[0];
  tb.update({ a: e({ needsYou: true }), b: e(crashed), c: e({ needsYou: true }) });
  assert.deepEqual(B.flashes, [true, true]);
  assert.equal(timers.length, 1);
  assert.notEqual(timers[0], first);
});

test('no flash for the session in front; a minimized window is never in front', () => {
  ownerOf.a = A;
  A.focused = true;
  tb.update({ a: e({ needsYou: true }) });
  assert.deepEqual([A.flashes, B.flashes], [[], []]);
  tb.update({});
  A.minimized = true;
  tb.update({ a: e({ needsYou: true }) });
  assert.deepEqual(A.flashes, [true]);
});

test('a session no window shows flashes the window that had the focus last', () => {
  tb.noteWindow(A);
  tb.noteWindow(B);
  A.emit('focus');
  B.emit('focus');
  tb.update({ a: e({ needsYou: true }) });
  assert.deepEqual([A.flashes, B.flashes], [[], [true]]);
});

test('a closed window is forgotten: the flash goes to the window focused before it, or nowhere', () => {
  tb.noteWindow(A);
  tb.noteWindow(B);
  A.emit('focus');
  B.emit('focus');
  B.destroyed = true;
  B.emit('closed');
  tb.update({ a: e({ needsYou: true }) });
  assert.deepEqual([A.flashes, B.flashes], [[true], []]);
  A.destroyed = true;
  A.emit('closed');
  assert.deepEqual(timers, [], 'its flash has no timer any more');
  tb.update({ a: e({ needsYou: true }), b: e({ needsYou: true }) });
  assert.deepEqual([A.flashes, B.flashes], [[true], []]);
});

test('an alarm already seen does not flash again; answered and asked anew, it does', () => {
  ownerOf.a = B;
  tb.update({ a: e({ needsYou: true }) });
  tb.update({ a: e({ needsYou: true }) });
  assert.deepEqual(B.flashes, [true]);
  tb.update({});
  tb.update({ a: e({ needsYou: true }) });
  assert.deepEqual(B.flashes, [true, true]);
});

test('a session that gets a new id while it asks is no new alarm', () => {
  ownerOf.a = ownerOf.n = B;
  tb.update({ a: e({ needsYou: true }) });
  tb.update({ n: e({ needsYou: true, priorIds: ['a'] }) });
  assert.deepEqual(B.flashes, [true]);
});

test('coming to the flashing window stops the flash, once', () => {
  tb.noteWindow(B);
  ownerOf.a = B;
  tb.update({ a: e({ needsYou: true }) });
  B.emit('focus');
  assert.deepEqual(B.flashes, [true, false]);
  fire(T.FLASH_MS);
  B.emit('focus');
  assert.deepEqual(B.flashes, [true, false]);
});

test('a window made later gets the present overlay, and again when it is first used', () => {
  const quiet = fakeWindow('quiet');
  tb.noteWindow(quiet);
  quiet.emit('focus');
  assert.deepEqual(quiet.overlays, [], 'with no alarm there is nothing to set');
  tb.update({ a: e({ live: false, faultId: 'f1' }) });
  const C = fakeWindow('C');
  tb.noteWindow(C);
  assert.deepEqual(C.overlays, [['img:error', 'Error']]);
  C.emit('focus');
  assert.deepEqual(C.overlays, [['img:error', 'Error'], ['img:error', 'Error']]);
});

test('overlayBitmap: a red triangle in BGRA, transparent around it', () => {
  const at = (b, x, y) => [...b.subarray((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)];
  const error = T.overlayBitmap();
  assert.equal(error.length, 1024);
  assert.deepEqual(at(error, 8, 10), [0x70, 0x50, 0xe0, 0xff]);
  assert.deepEqual([at(error, 0, 0), at(error, 15, 0)], [[0, 0, 0, 0], [0, 0, 0, 0]]);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 8; x++) assert.deepEqual(at(error, x, y), at(error, 15 - x, y), 'the same on both sides');
  assert.equal(at(error, 1, 14)[3], 0xff, 'wide at its foot');
});

test('off Windows the number goes on the dock or launcher; the flash rule still runs', () => {
  const other = createTaskbar({ ...opts, platform: 'darwin' });
  ownerOf.a = B;
  other.update({ a: e({ needsYou: true }) });
  other.update({ b: e(crashed) });
  assert.deepEqual([A.overlays, badge], [[], [1, 0]]);
  assert.deepEqual(B.flashes, [true]);
});

test('a failure at one window is swallowed and does not keep the others from theirs', () => {
  A.setOverlayIcon = () => { throw new Error('x'); };
  ownerOf.a = A;
  ownerOf.b = B;
  A.flashFrame = () => { throw new Error('x'); };
  assert.doesNotThrow(() => tb.update({ a: e({ needsYou: true }), b: e({ needsYou: true }) }));
  assert.equal(B.overlays.length, 1);
  assert.deepEqual(B.flashes, [true]);
  const broken = createTaskbar({ ...opts, makeImage: () => { throw new Error('x'); } });
  assert.doesNotThrow(() => broken.update({ a: e({ needsYou: true }) }));
});

// main.js cannot be loaded here, so what it hands over is read as text.
test('main.js: the taskbar follows every change of the signals, and every window is noted', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(src, /onChange: \(id, entry\) => \{\s*registry\.broadcast\('session-signals', id, entry\);\s*taskbar\.update\(sessionSignals\.snapshot\(\)\);/);
  assert.match(src, /ownerWindow: \(id\) => registry\.ownerWindow\(id\)/);
  assert.equal(src.split('taskbar.noteWindow(win);').length - 1, 1);
  assert.doesNotMatch(src, /flashFrame|setOverlayIcon/, 'nothing else touches the taskbar');
});
