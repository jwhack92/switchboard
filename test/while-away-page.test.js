'use strict';
// "Since you were away" in the page (public/while-away.js): the order, the words,
// and what the page tells main about what the user has looked at.

const test = require('node:test');
const assert = require('node:assert/strict');
const { sortAway, countAway, describeAway, filesAway, createPresence, AWAY_MS, STAYED_MS, LOOK_MS } = require('../public/while-away');

const MIN = 60 * 1000;

test('waits first with the longest wait on top, then failed, done, still working, the latest first', () => {
  const rows = [['w', 'works', 1], ['d1', 'done', 5], ['e', 'ended', 7], ['d2', 'done', 9], ['f', 'failed', 2], ['q2', 'waits', 8], ['q1', 'waits', 3]]
    .map(([id, state, at]) => ({ id, state, at }));
  assert.deepEqual(sortAway(rows).map((row) => row.id), ['q1', 'q2', 'f', 'd2', 'e', 'd1', 'w']);
});

test('the line in the status bar', () => {
  const some = (...states) => states.map((state) => ({ state }));
  assert.equal(countAway(some('done', 'waits', 'done', 'ended', 'done')), '4 sessions finished, 1 waits');
  assert.equal(countAway(some('done')), '1 session finished');
  assert.equal(countAway(some('waits', 'waits', 'failed')), '2 sessions wait, 1 failed');
  assert.equal(countAway([]), '');
});

test('how it stands, and how long it took', () => {
  const at = (ms) => `t${ms}`;
  const say = (row, now = 0) => { const { state, took } = describeAway({ workedMs: 0, at: 5, exit: null, ...row }, now, at); return [state, took]; };
  assert.deepEqual(say({ state: 'done', workedMs: 42 * MIN }), ['Done t5', 'worked 42 min']);
  assert.deepEqual(say({ state: 'done', workedMs: 65 * MIN }), ['Done t5', 'worked 1 h 5 min']);
  assert.deepEqual(say({ state: 'done', workedMs: 59.7 * MIN }), ['Done t5', 'worked 1 h 0 min']);
  assert.deepEqual(say({ state: 'waits', workedMs: 12000 }), ['Waits for your answer since t5', 'worked 12 s']);
  assert.deepEqual(say({ state: 'works', at: 0 }, 3 * MIN), ['Still working', 'for 3 min']);
  assert.deepEqual(say({ state: 'failed', exit: { code: 3, signal: null } }), ['Failed t5, exit code 3', '']);
  assert.deepEqual(say({ state: 'failed', exit: { code: 0, signal: 9 } }), ['Failed t5, signal 9', '']);
  assert.deepEqual(say({ state: 'ended' }), ['Ended t5', '']);
});

test('files by their names, the rest counted', () => {
  const files = (...paths) => paths.map((path) => ({ path }));
  assert.equal(filesAway(files('/p/a.js')), '1 file changed: a.js');
  assert.equal(filesAway(files('/p/a.js', 'C:\\w\\b.js', 'c', 'd', 'e')), '5 files changed: a.js, b.js, c and 2 more');
});

function user(ids = ['a'], { atWork = true } = {}) {
  const h = { now: 5_000_000, ids, seen: [], backs: 0, timers: [], panel: false, focus: true, ready: true };
  h.presence = createPresence({
    onScreen: () => h.ids, seen: (list, at) => h.seen.push([list, at]), back: () => { h.backs += 1; },
    paused: () => h.panel, hasFocus: () => h.focus, isReady: () => h.ready, now: () => h.now, later: (fn) => h.timers.push(fn),
  });
  h.after = (ms, ids_ = h.ids) => { h.now += ms; h.ids = ids_; return h; };
  h.take = () => h.seen.splice(0);
  h.run = () => h.timers.splice(0).forEach((fn) => fn());
  if (!atWork) return h;
  h.presence.here();
  h.presence.here({ typed: true });
  h.run();
  h.take();
  h.backs = 0;
  return h;
}

test('a start is a return: what finished without the app is not seen because its window comes up in front', () => {
  const h = user(['a'], { atWork: false });
  h.presence.here({ focus: true });
  assert.equal(h.backs, 1);
  h.after(200).presence.left(); // the next window of the start takes the keyboard
  h.after(200).presence.here({ focus: true });
  h.run();
  assert.deepEqual(h.take(), []);
  h.presence.here({ typed: true });
  assert.deepEqual(h.take().at(-1), [['a'], h.now], 'typed into, it is');
});

test('a window that has the keyboard before its sessions are there: they come on screen, and are not seen by that', () => {
  const h = user([], { atWork: false });
  h.ready = false;
  h.presence.here({ focus: true });
  h.after(300).presence.here(); // the mouse lies over it
  assert.deepEqual([h.backs, h.timers.length], [0, 0]);
  h.after(300, ['a']).ready = true;
  h.presence.here({ focus: true });
  assert.equal(h.backs, 1, 'told now, and once');
  h.after(LOOK_MS).run();
  h.after(MIN).presence.here();
  assert.deepEqual(h.take(), []);
  h.after(1500, ['b']).presence.here();
  assert.deepEqual(h.take().map(([ids]) => ids), [['a'], ['b']], 'the first one they go to is seen, and the one they leave');
});

test('a session that leaves the screen was seen until then, the next one from then on', () => {
  const h = user();
  h.after(5 * MIN).presence.here();
  assert.deepEqual(h.take(), [], 'nothing is sent while the same one is on screen');
  h.after(LOOK_MS, ['b']).presence.here();
  assert.deepEqual(h.take(), [[['a'], h.now], [['b'], h.now]]);
});

test('a key that brings another session on screen, and nothing after it: the new one is looked at, not the old one', () => {
  const h = user();
  h.after(MIN).presence.here();
  h.after(100, ['b']).presence.here(); // the key comes up
  assert.equal(h.timers.length, 1, 'one look for any number of keys');
  h.after(LOOK_MS).run();
  assert.deepEqual(h.take(), [[['a'], h.now], [['b'], h.now]]);
  assert.equal(h.timers.length, 0, 'and none after that');
  h.after(MIN).presence.left();
  assert.deepEqual(h.take().map(([ids]) => ids), [['b']]);
});

test('a user who has walked off does not see the end that comes a minute later', () => {
  const h = user();
  const last = h.now;
  h.after(4 * MIN).presence.left(); // the screen locks itself
  assert.deepEqual(h.take(), [[['a'], last + STAYED_MS]]);
  h.focus = false;
  h.after(MIN).presence.here();
  assert.deepEqual(h.take(), [], 'the mouse over a window without the keyboard');
});

test('back after more than ten minutes: once, and what is on screen is not seen by that', () => {
  const h = user();
  const last = h.now;
  h.after(AWAY_MS).presence.here();
  assert.equal(h.backs, 0);
  const again = h.now;
  h.after(AWAY_MS + 1).presence.here();
  assert.equal(h.backs, 1);
  assert.deepEqual(h.take(), [[['a'], again + STAYED_MS]]);
  assert.ok(last < again);
  h.after(MIN).presence.here();
  h.presence.opens();
  assert.deepEqual(h.take(), [], 'also not by opening the panel');
  assert.equal(h.backs, 1);
  h.after(MIN, ['b']).presence.here();
  assert.deepEqual(h.take(), [[['a'], h.now - MIN + STAYED_MS], [['b'], h.now]], 'by going on to another one it is');
});

test('typing into it is looking at it, a shortcut is not', () => {
  const h = user();
  h.after(AWAY_MS + 1).presence.here({ focus: true });
  h.take();
  h.after(10).presence.here({ typed: false });
  assert.deepEqual(h.take(), []);
  h.after(10).presence.here({ typed: true });
  assert.deepEqual(h.take().at(-1), [['a'], h.now]);
});

test('a window that has the keyboard for a moment only has shown nothing', () => {
  const h = user();
  h.presence.left();
  h.take();
  h.after(AWAY_MS + 1).presence.here({ focus: true });
  h.after(500).presence.left();
  assert.deepEqual(h.take(), []);
});

test('while the panel is open the sessions behind it stay as they are', () => {
  const h = user();
  h.presence.opens();
  assert.deepEqual(h.take(), [[['a'], h.now]]);
  h.panel = true;
  h.after(MIN, []).presence.here();
  h.presence.left();
  assert.deepEqual(h.take(), []);
});
