'use strict';

// When the Sessions list is drawn (public/sidebar-motion.js, drawSoon): what many
// sessions change together, an alarm at once, and nothing while nobody sees it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('../test-support/source-cut.js');

const FILE = 'public/sidebar-motion.js';
const SOURCE = fs.readFileSync(path.join(__dirname, '..', FILE), 'utf8');

/** The file on a page of fakes. draws: when the list was drawn. at(ms) lets the time pass until then. */
function boot({ onScreen = true, loaded = true, hovered = false } = {}) {
  let nowMs = 0;
  let timers = [];
  const listeners = {};
  const page = { draws: [], onScreen, whileDrawn() {} };
  const node = (name) => ({ addEventListener: (type, run) => { listeners[`${name} ${type}`] = run; }, matches: (selector) => selector === ':hover' && hovered });
  const window = {};
  load(SOURCE, { file: FILE, globals: {
    window,
    document: { ...node('document'), getElementById: node, querySelector: () => null },
    performance: { now: () => nowMs },
    setTimeout: (run, ms) => { const timer = { run, at: nowMs + ms }; timers.push(timer); return timer; },
    clearTimeout: (timer) => { timers = timers.filter((t) => t !== timer); },
    projectReload: { isOnScreen: () => page.onScreen },
    ...(loaded && { refreshSidebar: () => { motion.drawn(); page.draws.push(nowMs); page.whileDrawn(); } }),
  } });
  const motion = window.SidebarMotion;
  const at = (ms) => {
    for (let due; (due = timers.filter((t) => t.at <= ms).sort((a, b) => a.at - b.at)[0]);) {
      timers = timers.filter((t) => t !== due);
      nowMs = due.at;
      due.run();
    }
    nowMs = ms;
  };
  return { motion, page, at, tell: (what) => listeners[what](), timers: () => timers.length };
}

test('the first change shows at once, and those within the next second together', () => {
  const { motion, page, at, timers } = boot();
  motion.drawSoon();
  assert.deepEqual(page.draws, [0]);
  for (const ms of [100, 300, 900]) { at(ms); motion.drawSoon(); }
  assert.deepEqual(page.draws, [0]);
  at(5000);
  assert.deepEqual(page.draws, [0, 1000]);
  assert.equal(timers(), 0, 'nothing runs on while nothing changes');
  motion.drawSoon();
  assert.deepEqual(page.draws, [0, 1000, 5000]);
});

test('an alarm is drawn at once, with what waited, and that is not drawn again', () => {
  const { motion, page, at } = boot();
  motion.drawSoon();
  at(100);
  motion.drawSoon();
  at(200);
  motion.drawSoon({ atOnce: true });
  at(5000);
  assert.deepEqual(page.draws, [0, 200]);
});

test('alarms that come together are drawn together: the first at once, the others a tenth of a second later', () => {
  const { motion, page, at, timers } = boot();
  motion.drawSoon();
  for (const ms of [500, 510, 520, 590]) { at(ms); motion.drawSoon({ atOnce: true }); }
  at(5000);
  assert.deepEqual(page.draws, [0, 500, 600]);
  motion.drawSoon({ atOnce: true });
  assert.deepEqual(page.draws, [0, 500, 600, 5000], 'one that comes later waits for nothing');
  assert.equal(timers(), 0);
});

test('an alarm does not wait for the second that other changes wait for', () => {
  const { motion, page, at } = boot();
  motion.drawSoon({ atOnce: true });
  at(10);
  motion.drawSoon();
  at(20);
  motion.drawSoon({ atOnce: true });
  at(90);
  motion.drawSoon();
  at(5000);
  assert.deepEqual(page.draws, [0, 100], 'and the others are drawn with it');
});

test('an alarm that waits for others is not drawn while nobody sees the list, and is there when the list is', () => {
  const { motion, page, at, tell } = boot();
  motion.drawSoon({ atOnce: true });
  at(10);
  motion.drawSoon({ atOnce: true });
  page.onScreen = false;
  at(5000);
  assert.deepEqual(page.draws, [0]);
  page.onScreen = true;
  tell('document visibilitychange');
  assert.deepEqual(page.draws, [0, 5000]);
});

test('a draw that somebody else asked for shows what waited too', () => {
  const { motion, page, at } = boot();
  motion.drawSoon();
  at(100);
  motion.drawSoon();
  motion.drawn();
  at(5000);
  motion.catchUp();
  motion.flush();
  assert.deepEqual(page.draws, [0]);
});

test('while nobody sees the list nothing is drawn, not even an alarm; it is there when the list is', () => {
  const { motion, page, at, tell, timers } = boot({ onScreen: false });
  motion.drawSoon();
  motion.drawSoon({ atOnce: true });
  at(5000);
  tell('document visibilitychange');
  assert.deepEqual(page.draws, []);
  assert.equal(timers(), 0);
  page.onScreen = true;
  tell('document visibilitychange');
  motion.seenAgain();
  assert.deepEqual(page.draws, [5000]);
});

test('a list that went out of view while a change waited is drawn when it is back', () => {
  const { motion, page, at } = boot();
  motion.drawSoon();
  at(100);
  motion.drawSoon();
  page.onScreen = false;
  at(3000);
  assert.deepEqual(page.draws, [0]);
  page.onScreen = true;
  motion.seenAgain();
  assert.deepEqual(page.draws, [0, 3000]);
});

test('a place that waited for the pointer, which left while another tab was shown, is drawn when the list is back', () => {
  const { motion, page, tell } = boot();
  tell('sidebar pointerenter');
  motion.owe();
  page.onScreen = false;
  tell('sidebar pointerleave');
  assert.deepEqual(page.draws, []);
  page.onScreen = true;
  motion.seenAgain();
  assert.deepEqual(page.draws, [0]);
});

test('the order of the rows is asked with nobody looking: what waited is drawn first', () => {
  const { motion, page } = boot({ onScreen: false });
  motion.drawSoon();
  motion.catchUp();
  motion.catchUp();
  assert.deepEqual(page.draws, [0]);
});

test('under the pointer the list is drawn, and once more when it leaves if a place had to wait', () => {
  const { motion, page, at, tell } = boot();
  tell('sidebar pointerenter');
  page.whileDrawn = () => { if (motion.isHeld()) motion.owe(); };
  motion.drawSoon();
  assert.deepEqual(page.draws, [0], 'what a row says does not wait for the pointer');
  at(100);
  motion.drawSoon();
  at(200);
  tell('sidebar pointerleave');
  assert.deepEqual(page.draws, [0, 200], 'one draw for both');
  at(5000);
  tell('sidebar pointerenter');
  tell('sidebar pointerleave');
  assert.deepEqual(page.draws, [0, 200]);
});

test('a change that main tells of before app.js has run waits for the first list', () => {
  const { motion, at, timers } = boot({ loaded: false });
  motion.drawSoon({ atOnce: true });
  motion.drawSoon();
  at(100);
  motion.drawn(); // the first list
  at(5000);
  assert.equal(timers(), 0);
});

test('a page that loads under the pointer holds its rows, although the pointer came in before the script ran', () => {
  const { motion, page, tell } = boot({ hovered: true });
  assert.equal(motion.isHeld(), true);
  motion.owe();
  motion.release();
  assert.deepEqual(page.draws, [], 'no row moves under the pointer');
  tell('sidebar pointerleave');
  assert.equal(motion.isHeld(), false);
  assert.deepEqual(page.draws, [0]);
  assert.equal(boot().motion.isHeld(), false, 'nor is it held when the pointer is elsewhere');
});
