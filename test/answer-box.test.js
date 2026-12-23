'use strict';
// answer-box.js: main's half of the small window with what waits for the user, with
// stand-ins for Electron. The page is test/answer-box-page.test.js; that the two
// fit together and how fast it comes is scripts/smoke/answer-box.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAnswerBox, placeOn, grownAt, WIDTH, CHANGED_MS, READY_MS, LATE_MS } = require('../answer-box');

const LEFT = { workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
const RIGHT = { workArea: { x: 1920, y: 200, width: 960, height: 520 } }; // 1920 by 1080 at 200 percent
const tick = async () => { for (let i = 0; i < 20; i += 1) await null; };

function boot({ platform = 'win32' } = {}) {
  const h = { made: [], did: [], display: LEFT, waiting: ['b', 'a'], done: [], timers: [], ending: false, key: '', tell: null, calls: [] };
  const since = { a: 1000, b: 3000 };
  class BrowserWindow {
    constructor(options) {
      Object.assign(this, { options, bounds: { x: options.x, y: options.y, width: options.width, height: options.height }, visible: false, focused: false, gone: false, events: {}, sent: [], heard: {}, page: {} });
      this.webContents = {
        send: (_channel, what, rows, size) => { this.sent.push([what, rows]); if (what === 'open') h.told = size; }, setWindowOpenHandler() {},
        on: (name, run) => { this.page[name] = run; },
        ipc: { on: (name, run) => { this.heard[name] = run; }, handle: (name, run) => { this.heard[name] = run; } },
      };
      h.made.push(this);
    }
    on(name, run) { this.events[name] = run; }
    removeMenu() { this.menuless = true; }
    loadFile() { return Promise.resolve(); }
    isDestroyed() { return this.gone; }
    isVisible() { return this.visible; }
    isFocused() { return this.focused; }
    getBounds() { return { ...this.bounds }; }
    setBounds(bounds) { this.bounds = h.resize ? h.resize(bounds) : { ...bounds }; }
    setBackgroundColor() {}
    show() { this.visible = true; h.did.push('show'); }
    focus() { this.focused = true; h.did.push('focus'); }
    blur() { this.focused = false; h.did.push('blur'); }
    hide() { this.visible = false; this.focused = false; h.did.push('hide'); }
    destroy() { this.gone = true; this.visible = false; this.events.closed?.(); }
  }
  h.box = createAnswerBox({
    electron: { BrowserWindow, screen: { getCursorScreenPoint: () => ({ x: 1, y: 1 }), getDisplayNearestPoint: () => h.display, getDisplayMatching: () => h.display } },
    log: { warn() {}, error() {} }, platform,
    waitingIds: () => h.waiting, finished: () => h.done,
    findSession: (id) => ({ id: h.live?.[id] || id, session: { projectPath: `C:\\work\\${id}-folder`, isPlainTerminal: id === 'shell', sig: { needsYouSinceMs: since[id] ?? 0 } } }),
    titleOf: (id) => (id === 'unnamed' ? '' : `Title\n${id}`),
    questions: async (tell) => { h.tell = tell; h.calls.push('questions'); return h.waiting.map((sessionId) => ({ sessionId, text: `ask ${sessionId}` })); },
    answer: async (wanted) => { h.calls.push(['answer', wanted]); return { ok: true }; },
    send: async (...args) => { h.calls.push(['send', ...args]); return { sent: true, why: '' }; },
    lastWords: async (...args) => { h.calls.push(['words', ...args]); return 'done'; },
    seen: (id) => h.calls.push(['seen', id]), show: (id) => h.did.push(`session ${id}`),
    hasKey: () => !!h.key, ground: () => '#111118', textSize: () => h.size, ending: () => h.ending,
    setTimer: (fn, ms) => { const timer = { fn, ms }; h.timers.push(timer); return timer; },
    clearTimer: (timer) => { h.timers = h.timers.filter((one) => one !== timer); },
  });
  h.run = (ms) => { const due = h.timers.filter((one) => one.ms === ms); h.timers = h.timers.filter((one) => one.ms !== ms); for (const one of due) one.fn(); };
  h.say = (name, ...args) => h.made.at(-1).heard[`answer-box-${name}`]({}, ...args);
  h.opened = (height = 300) => { h.box.open(); if (h.made.at(-1).sent.length === 0) h.say('ready'); h.say('height', height); return h.made.at(-1); };
  return h;
}

test('it is made at the first use, shown when its page has drawn, and used again', () => {
  const h = boot();
  assert.equal(h.made.length, 0);
  h.box.changed();
  h.box.toggle();
  assert.deepEqual([h.made.length, h.did], [1, []], 'nothing empty is shown');
  const [win] = h.made;
  assert.deepEqual([win.options.show, win.options.skipTaskbar, win.options.frame, win.menuless], [false, true, false, true]);
  h.say('ready');
  assert.deepEqual(win.sent.map(([what]) => what), ['open']);
  h.say('height', 300);
  assert.deepEqual(h.did, ['show', 'focus']);
  h.box.toggle();
  assert.deepEqual(h.did, ['show', 'focus', 'blur', 'hide'], 'the key closes it, and the program before has the keyboard');
  assert.equal(win.sent.at(-1)[0], 'closed');
  h.box.toggle();
  h.say('height', 300);
  assert.deepEqual([h.made.length, win.visible], [1, true]);
});

test('with a key it is made ready some time after the start, hidden, and the first opening is as quick as the next', () => {
  const h = boot();
  h.box.keepReady();
  h.run(READY_MS);
  assert.equal(h.made.length, 0, 'nothing is made for who has no key');
  h.key = 'Ctrl+Alt+K';
  h.box.keepReady();
  assert.equal(h.made.length, 0, 'not in the middle of the start');
  h.run(READY_MS);
  assert.equal(h.made.length, 1);
  const [win] = h.made;
  h.say('ready');
  h.box.changed();
  assert.deepEqual([win.sent, h.did, h.calls], [[], [], []], 'it is not shown, and neither told nor asked anything');
  h.box.toggle();
  assert.deepEqual(win.sent.map(([what]) => what), ['open'], 'at once: its page listens already');
  h.say('height', 300);
  assert.deepEqual([h.made.length, h.did], [1, ['show', 'focus']]);
  h.box.keepReady();
  h.run(READY_MS);
  assert.equal(h.made.length, 1);
  h.box.toggle();
  h.key = '';
  h.box.keepReady();
  assert.equal(win.gone, true, 'the key was taken away');
});

test('main.js asks for it when the list is there, and when the key changes', () => {
  const main = require('fs').readFileSync(require('path').join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /sessionCache\.whenListed\(\)\.then\(\(\) => \{[^\n]*answerBox\.keepReady\(\)/);
  assert.match(main, /if \('answerKey' in now\) answerBox\.keepReady\(\);/);
});

test('it is not made ready for an app that ends, nor when the key went or the box was opened meanwhile', () => {
  for (const change of [(h) => { h.ending = true; }, (h) => { h.key = ''; }, (h) => h.box.destroy()]) {
    const h = boot();
    h.key = 'K';
    h.box.keepReady();
    change(h);
    h.run(READY_MS);
    assert.equal(h.made.length, 0);
  }
  const h = boot();
  h.key = 'K';
  h.box.keepReady();
  h.opened();
  h.run(READY_MS);
  assert.equal(h.made.length, 1);
});

test('the key brings it back in front when another program is there, and does not close it', () => {
  const h = boot();
  const win = h.opened();
  win.focused = false;
  h.box.toggle();
  assert.deepEqual([win.visible, win.focused], [true, true]);
});

test('a page that does not draw is shown all the same, so that it can be closed', () => {
  const h = boot();
  h.box.open();
  h.run(LATE_MS);
  assert.deepEqual(h.did, ['show', 'focus']);
});

test('what waits, the oldest first, asking or finished; a session is there once', () => {
  const h = boot();
  h.waiting = ['b', 'a', 'shell', 'unnamed'];
  h.done = [{ sessionId: 'c', at: 2000, since: 1, projectPath: '/x' }, { sessionId: 'a', at: 1, since: 1 }];
  const [[, rows]] = h.opened().sent;
  assert.deepEqual(rows.map((row) => [row.sessionId, row.kind, row.since, row.name]), [
    ['shell', 'asks', 0, 'Terminal'], ['unnamed', 'asks', 0, 'New session'], ['a', 'asks', 1000, 'Title a'], ['c', 'done', 2000, 'Title c'], ['b', 'asks', 3000, 'Title b'],
  ]);
  assert.equal(rows[2].project, 'a-folder');
});

test('it stands on the display with the pointer, near the middle, whole on a small one, and grows downwards', () => {
  for (const { workArea } of [LEFT, RIGHT]) {
    for (const [height, scale] of [[100, 1], [300, 1.25], [5000, 1], [5000, 2]]) {
      const at = placeOn(workArea, height, scale);
      assert.ok(Math.abs(at.x + at.width / 2 - workArea.x - workArea.width / 2) <= 1);
      assert.ok(at.x >= workArea.x && at.y >= workArea.y && at.x + at.width <= workArea.x + workArea.width && at.y + at.height <= workArea.y + workArea.height, JSON.stringify(at));
    }
  }
  assert.equal(placeOn(LEFT.workArea, 100).y, placeOn(LEFT.workArea, 500).y);
  assert.equal(placeOn(LEFT.workArea, 100, 1.5).width, WIDTH * 1.5, 'the text size of the app makes it larger');
  assert.deepEqual(grownAt({ x: 5, y: 900, width: 560, height: 100 }, LEFT.workArea, 300), { x: 5, y: 740, width: 560, height: 300 });
});

test('the text size of the app is that of the small window, which is larger with it', () => {
  const h = boot();
  h.size = 1.5;
  assert.deepEqual([h.opened(300).bounds, h.told], [placeOn(LEFT.workArea, 300, 1.5), 1.5]);
  h.box.toggle();
  h.size = 'damaged';
  assert.deepEqual([h.opened(300).bounds, h.told], [placeOn(LEFT.workArea, 300), 1]);
});

test('on a display of another scaling it is given its size again when Windows made it another one', () => {
  const h = boot();
  h.opened();
  h.box.toggle();
  h.display = RIGHT;
  let first = true;
  h.resize = (bounds) => { const now = first ? { ...bounds, width: bounds.width * 2 } : { ...bounds }; first = false; return now; };
  h.box.open();
  h.say('height', 300);
  assert.deepEqual(h.made[0].bounds, placeOn(RIGHT.workArea, 300));
});

test('moved by the user it stays there while the next question is higher or lower; the next time it is in the middle', () => {
  const h = boot();
  const win = h.opened(300);
  win.bounds = { ...win.bounds, x: 40, y: 60 };
  h.say('height', 420);
  assert.deepEqual([win.bounds.x, win.bounds.y, win.bounds.height], [40, 60, 420]);
  h.box.toggle();
  h.box.toggle();
  h.say('height', 300);
  assert.deepEqual(win.bounds, placeOn(LEFT.workArea, 300));
});

test('the page is told of a change once for many, only of a real one, and never while it is hidden', async () => {
  const h = boot();
  const win = h.opened();
  await h.say('rows');
  h.run(CHANGED_MS);
  win.sent.length = 0;
  for (let i = 0; i < 20; i += 1) h.box.changed(); // the tick of a scanner
  h.run(CHANGED_MS);
  assert.deepEqual(win.sent, []);
  h.waiting = ['a'];
  for (let i = 0; i < 20; i += 1) h.box.changed();
  h.run(CHANGED_MS);
  assert.deepEqual(win.sent, [['changed', undefined]]);
  await h.say('rows');
  h.tell(); // the same session, another question
  h.run(CHANGED_MS);
  assert.equal(win.sent.length, 2);
  h.box.toggle();
  win.sent.length = 0;
  h.calls.length = 0;
  h.waiting = ['a', 'b'];
  h.box.changed();
  h.tell();
  h.run(CHANGED_MS);
  assert.deepEqual([win.sent, h.timers, await h.say('rows'), h.calls], [[], [], [], []]);
});

test('an answer and a message go by the ways there are, and only words of a session that has finished are read', async () => {
  const h = boot();
  h.done = [{ sessionId: 'c', at: 2000, since: 77 }];
  h.opened();
  const wanted = { sessionId: 'a', key: 'k', n: 1 };
  await h.say('answer', wanted);
  await h.say('send', 'c', 'go on', 2000);
  assert.match((await h.say('send', 'c', 'go on', 1999)).why, /finished another turn/, 'for what it said before');
  h.live = { c: 'c2' };
  assert.match((await h.say('send', 'c', 'go on', 2000)).why, /another conversation/, 'after /clear');
  h.live = {};
  assert.deepEqual(await h.say('send', 'c', { text: 1 }), { sent: false, why: 'This is no message.' });
  assert.equal(await h.say('words', 'c'), 'done');
  assert.equal(await h.say('words', '../../secret'), '');
  h.say('seen', 'c', 1999); // it has finished again since
  h.say('seen', 'c', 2000);
  h.say('seen', 7);
  assert.deepEqual(h.calls, [['answer', wanted], ['send', 'c', 'go on'], ['words', 'c', 77], ['seen', 'c']]);
});

test('Open the session: that comes to the front first, and the keyboard is not given to the program before', () => {
  const h = boot();
  h.opened();
  h.did.length = 0;
  h.say('show', 'a');
  assert.deepEqual(h.did, ['session a', 'hide']);
});

test('a Mac gives the keyboard back by itself: it is a panel there', () => {
  const h = boot({ platform: 'darwin' });
  const win = h.opened();
  assert.equal(win.options.type, 'panel');
  h.say('close');
  assert.deepEqual(h.did, ['show', 'focus', 'hide']);
});

test('gone with the app, after a crash and when it is closed: the next use makes another one, but not while the app quits', async () => {
  const h = boot();
  h.opened();
  h.box.destroy();
  assert.equal(h.made[0].gone, true);
  h.opened();
  h.made[1].page['render-process-gone']({}, { reason: 'crashed' });
  assert.equal(h.made[1].gone, true);
  h.opened().destroy(); // Alt+F4
  h.opened();
  assert.equal(h.made.length, 4);
  h.box.destroy();
  h.ending = true;
  h.box.toggle();
  await tick();
  assert.equal(h.made.length, 4);
});
