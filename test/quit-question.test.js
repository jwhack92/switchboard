'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('node:events');
const { createQuitQuestion, ANSWER_MS, AGREED_MS } = require('../quit-question');

const ROOT = path.join(__dirname, '..');
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };

/**
 * An app with fake windows. A page answers by itself: replies.look is its list
 * of unsaved texts, and null for a page that hangs.
 */
function boot({ platform = 'win32', native = undefined, lost = true, enabled = () => true, keeps = () => false } = {}) {
  const h = { windows: [], quits: 0, opened: [], timers: [], frozen: false, log: [], work: null };
  const app = h.app = new EventEmitter();
  const event = () => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } });
  app.quit = () => {
    const e = event();
    app.emit('before-quit', e);
    if (!e.defaultPrevented) h.quits++;
  };
  const ipcMain = new EventEmitter();
  const registry = {
    allWindows: () => h.windows.filter((w) => !w.gone),
    windowCount: () => registry.allWindows().length,
    isLastOpen: (id) => registry.allWindows().every((w) => w.id === id || w.closing),
    isAppWindow: (w) => h.windows.includes(w) && !w.gone,
    windowIdOf: (e) => h.windows.find((w) => w.webContents === e.sender)?.id ?? null,
  };
  const note = (...args) => h.log.push(args.join(' '));
  h.question = createQuitQuestion({
    app, ipcMain, registry, log: { info: note, warn: note, error: note }, platform, enabled, ending: () => h.frozen,
    look: async (unsaved) => { h.work = unsaved; return unsaved; },
    describe: (unsaved, what) => (lost || unsaved.length ? { what, sessions: [{ id: 's1' }], more: 0, lines: [] } : null),
    ...(native === undefined ? {} : { askNatively: async (question, signal) => { h.native = question; return typeof native === 'function' ? native(signal) : native; } }),
    openSession: (id) => h.opened.push(id), keeps, prepare: async () => { h.log.push('screens'); if (h.noScreens) throw new Error('no page'); },
    setTimer: (fn, ms) => { const timer = { fn, ms }; h.timers.push(timer); return timer; },
    clearTimer: (timer) => { h.timers = h.timers.filter((t) => t !== timer); },
  });
  h.pass = async (ms) => { for (const t of h.timers.filter((one) => one.ms <= ms)) { h.timers.splice(h.timers.indexOf(t), 1); t.fn(); } await settle(); };
  h.window = ({ look = [], ask = true, minimized = false, visible = true, focused = false, url = 'file:///public/index.html' } = {}) => {
    const win = Object.assign(new EventEmitter(), {
      id: h.windows.length + 1, replies: { look, ask }, asked: [], fronted: 0, gone: false,
      isDestroyed: () => win.gone, isMinimized: () => minimized, isVisible: () => visible, isFocused: () => focused,
      restore: () => { minimized = false; }, show: () => { visible = true; win.fronted++; }, focus() {},
    });
    win.webContents = Object.assign(new EventEmitter(), {
      isDestroyed: () => win.gone, isCrashed: () => false, getURL: () => url,
      send(_channel, step, token) {
        win.token = token;
        win.asked.push(step);
        if (win.replies[step] !== null) setImmediate(() => win.reply(step, win.replies[step]));
      },
    });
    win.reply = (step, value) => ipcMain.emit('quit-question', { sender: win.webContents }, step, win.token, value);
    win.answer = async (value) => { win.reply('answer', value); await settle(); };
    /** As the close button does. True when the window went. */
    win.close = () => {
      const e = event();
      win.emit('close', e);
      if (e.defaultPrevented) return false;
      win.gone = true;
      if (!registry.windowCount() && platform !== 'darwin') app.quit();
      return true;
    };
    h.windows.push(win);
    app.emit('browser-window-created', {}, win);
    return win;
  };
  return h;
}

test('nothing would be lost: the quit goes on by itself, without a question', async () => {
  const h = boot({ lost: false });
  const win = h.window();
  h.app.quit();
  await settle();
  assert.deepEqual(win.asked, ['look']);
  assert.equal(h.quits, 1);
});

test('text that is not saved, in any window, is a reason', async () => {
  const h = boot({ lost: false });
  h.window();
  const second = h.window({ look: ['plan.md', 7] });
  h.app.quit();
  await settle();
  assert.deepEqual(h.work, ['plan.md']);
  assert.equal(h.quits, 0);
  assert.equal(h.windows[0].asked.concat(second.asked).filter((step) => step === 'ask').length, 1, 'one window asks');
});

test('Stop them and quit: it quits once, and is not asked again on the way out', async () => {
  const h = boot();
  const win = h.window();
  h.app.quit();
  await settle();
  assert.equal(h.quits, 0);
  await win.answer('stop');
  assert.equal(h.quits, 1);
  h.app.quit(); // quit-wait.js quits again once the terminals have ended
  assert.equal(h.quits, 2);
  assert.equal(win.asked.filter((step) => step === 'ask').length, 1);
});

test('sessions that can go on: they do in every quit but the one answered with "end them", and their screens are taken first', async () => {
  const screens = (h) => h.log.filter((line) => line === 'screens').length;
  const asked = async (answer) => {
    const h = boot({ keeps: () => true });
    const win = h.window();
    h.app.quit();
    await settle();
    await win.answer(answer);
    await settle();
    return h;
  };
  const keep = await asked('keep');
  assert.deepEqual([keep.quits, keep.question.endsAll(), screens(keep)], [1, false, 1]);
  const stop = await asked('stop');
  assert.deepEqual([stop.quits, stop.question.endsAll(), screens(stop)], [1, true, 0]);
  const failed = boot({ keeps: () => true });
  const win = failed.window();
  failed.question.run('restart', () => {}); // an update that could not be installed
  await settle();
  await win.answer('stop');
  assert.equal(failed.question.endsAll(), true);
  failed.timers.find((timer) => timer.ms === AGREED_MS).fn();
  assert.equal(failed.question.endsAll(), false);
  assert.equal((await asked(null)).quits, 0);
  // Nobody can answer, the question is switched off, or nothing would be lost.
  for (const options of [{}, { enabled: () => false }, { lost: false }]) {
    const h = boot({ keeps: () => true, ...options });
    if (options.lost === false || options.enabled) h.window();
    h.noScreens = !options.lost;
    h.app.quit();
    await settle();
    await settle();
    assert.deepEqual([h.quits, h.question.endsAll(), screens(h)], [1, false, 1]);
  }
});

test('Cancel stays, and the next quit asks again; a name goes to its session', async () => {
  const h = boot();
  const win = h.window();
  h.app.quit();
  await settle();
  await win.answer(null);
  assert.equal(h.quits, 0);
  h.app.quit();
  await settle();
  await win.answer({ open: 'not in the question' });
  assert.deepEqual(h.opened, []);
  h.app.quit();
  await settle();
  await win.answer({ open: 's1' });
  assert.deepEqual(h.opened, ['s1']);
  assert.equal(h.quits, 0);
});

test('closing one of two windows asks nothing, the last one asks and stays until the answer', async () => {
  const h = boot();
  const first = h.window();
  const second = h.window();
  assert.equal(second.close(), true);
  assert.equal(first.close(), false);
  await settle();
  assert.deepEqual(first.asked, ['look', 'ask']);
  await first.answer('stop');
  assert.equal(h.quits, 1);
  assert.equal(first.close(), true);
});

test('two windows closed together: the first goes, the last one asks', async () => {
  const h = boot();
  const [first, second] = [h.window(), h.window()];
  // A window outlives its 'close' (window-registry.js notes it), so both are there still.
  const e = { preventDefault() { this.held = true; } };
  first.emit('close', e);
  first.closing = true;
  assert.equal(e.held, undefined);
  assert.equal(second.close(), false, 'it stays until the answer');
  first.gone = true;
  await settle();
  assert.deepEqual(second.asked, ['look', 'ask']);
});

test('on a Mac the last window closes without a question: the app goes on', () => {
  const h = boot({ platform: 'darwin' });
  assert.equal(h.window().close(), true);
});

test('a page that hangs has three seconds, then the quit goes on', async () => {
  const h = boot();
  h.window({ look: null });
  h.app.quit();
  await settle();
  assert.equal(h.quits, 0);
  await h.pass(ANSWER_MS);
  assert.equal(h.quits, 1);
  const late = boot();
  late.window({ ask: null }); // it hangs between the two steps
  late.app.quit();
  await settle();
  await late.pass(ANSWER_MS);
  assert.equal(late.quits, 1);
});

test('when no page answers in time, a box of the system asks: what works does not end unasked', async () => {
  for (const [answer, quits] of [['stop', 1], ['keep', 1], [null, 0]]) {
    for (const page of [{ look: null }, { ask: null }]) {
      const h = boot({ native: answer });
      h.window(page);
      h.app.quit();
      await settle();
      await h.pass(ANSWER_MS);
      assert.deepEqual([h.native.sessions.length, h.quits], [1, quits]);
    }
  }
  const nothing = boot({ native: null, lost: false });
  nothing.window({ look: null });
  nothing.app.quit();
  await settle();
  await nothing.pass(ANSWER_MS);
  assert.deepEqual([nothing.native, nothing.quits], [undefined, 1], 'nothing is lost, so nothing is asked');
});

test('a page that hangs with the question open: the second quit asks in a box of the system, and ends nothing unasked', async () => {
  for (const [answer, quits] of [['stop', 1], [null, 0]]) {
    const h = boot({ native: answer });
    const win = h.window();
    h.app.quit();
    await settle();
    win.replies.ask = null;
    h.app.quit();
    await h.pass(ANSWER_MS);
    assert.deepEqual([h.native?.sessions.length, h.quits], [1, quits]);
    assert.equal(win.asked.at(-1), 'close', 'a question that is drawn late has buttons that nobody hears');
  }
});

test('every page has crashed while something works: a box of the system asks', async () => {
  for (const [options, quits] of [[{ native: null }, 0], [{ native: 'stop' }, 1], [{ native: null, lost: false }, 1], [{ native: null, enabled: () => false }, 1]]) {
    const h = boot(options);
    h.window({ url: 'file:///public/window-down.html' });
    h.app.quit();
    await settle();
    assert.equal(h.quits, quits, JSON.stringify(options));
  }
});

test('the box of the system lies behind the windows: another quit shows it anew, and its answer counts', async () => {
  const boxes = [];
  const h = boot({ native: (signal) => new Promise((resolve) => { boxes.push(resolve); signal.addEventListener('abort', () => resolve(null)); }) });
  h.window({ look: null });
  h.app.quit();
  await settle();
  await h.pass(ANSWER_MS);
  assert.equal(boxes.length, 1);
  h.app.quit();
  await settle();
  assert.deepEqual([boxes.length, h.quits], [2, 0]);
  boxes[1]('stop');
  await settle();
  assert.equal(h.quits, 1);
  // The computer shuts down while it stands there: nothing waits for it.
  const off = boot({ native: () => new Promise(() => {}) });
  off.window({ look: null });
  off.app.quit();
  await settle();
  await off.pass(ANSWER_MS);
  off.question.letGo();
  off.app.quit();
  assert.equal(off.quits, 1);
});

test('a window that gave no answer is named in the question of another one', async () => {
  const h = boot({ native: null });
  h.window({ look: null });
  const second = h.window();
  let told = null;
  const { send } = second.webContents;
  second.webContents.send = (channel, step, token, data) => { if (step === 'ask') told = data; send.call(second.webContents, channel, step, token); };
  h.app.quit();
  await settle();
  await h.pass(ANSWER_MS);
  assert.deepEqual(told.lines, ['A window gave no answer: text in it may not be saved']);
});

test('with one page that hangs, another window asks', async () => {
  const h = boot();
  h.window({ look: null, focused: true });
  const second = h.window();
  h.app.quit();
  await settle();
  await h.pass(ANSWER_MS);
  await settle();
  assert.deepEqual(second.asked, ['look', 'ask']);
  assert.equal(h.quits, 0);
});

test('a second quit brings the open question to the front, however often', async () => {
  const h = boot();
  const win = h.window({ minimized: true, visible: false });
  h.app.quit();
  h.app.quit();
  await settle();
  assert.equal(win.fronted, 1);
  h.app.quit();
  win.close();
  await settle();
  assert.equal(win.fronted, 3);
  await h.pass(ANSWER_MS);
  assert.equal(h.quits, 0, 'the page answered each of them, so no timer ends the app');
  await win.answer(null);
  assert.equal(h.quits, 0);
});

test('a page that hangs with the question open cannot keep the app: the second quit ends it', async () => {
  const h = boot();
  const win = h.window();
  h.app.quit();
  await settle();
  win.replies.ask = null;
  h.app.quit();
  await h.pass(ANSWER_MS);
  assert.equal(h.quits, 1);
});

test('a page that crashes, reloads or closes with the question open: the app stays, and asks again next time', async () => {
  for (const end of ['render-process-gone', 'did-navigate', 'destroyed']) {
    const h = boot();
    const win = h.window();
    h.window();
    h.app.quit();
    await settle();
    const asker = h.windows.find((w) => w.asked.includes('ask'));
    asker.webContents.emit(end);
    await settle();
    assert.equal(h.quits, 0, end);
    assert.equal(win.webContents.listenerCount(end), 0, 'no listener is left');
    h.app.quit();
    await settle();
    assert.equal(h.windows.flatMap((w) => w.asked).filter((step) => step === 'ask').length, 2, end);
  }
});

test('a page that is loading is asked again when it has loaded', async () => {
  const h = boot();
  const win = h.window({ look: null });
  h.app.quit();
  await settle();
  win.replies.look = [];
  win.webContents.emit('did-finish-load');
  await settle();
  assert.deepEqual(win.asked, ['look', 'look', 'ask']);
});

test('nobody to ask, switched off, the computer shuts down: the quit is not held at all', () => {
  const none = boot();
  none.app.quit();
  assert.equal(none.quits, 1);

  const crashed = boot();
  crashed.window().webContents.isCrashed = () => true;
  crashed.window({ url: 'file:///public/window-down.html' });
  crashed.app.quit();
  assert.equal(crashed.quits, 1);

  const off = boot({ enabled: () => false });
  off.window();
  off.app.quit();
  assert.equal(off.quits, 1);

  const ending = boot();
  ending.window();
  ending.frozen = true;
  ending.app.quit();
  assert.equal(ending.quits, 1);

  const signal = boot();
  signal.window();
  signal.question.letGo();
  signal.app.quit();
  assert.equal(signal.quits, 1);
});

test('an error in the question never keeps the app open', async () => {
  const setting = boot({ enabled: () => { throw new Error('the database is closed'); } });
  setting.window();
  setting.app.quit();
  assert.equal(setting.quits, 1);

  const h = boot();
  h.window({ look: { length: -1 } }).webContents.isDestroyed = () => { throw new Error('gone'); };
  h.app.quit();
  await settle();
  assert.equal(h.quits, 1);
});

test('an update is installed only after the answer, and a quit that does not follow is asked about again', async () => {
  const h = boot();
  const win = h.window();
  let installs = 0;
  h.question.run('restart', () => { installs++; });
  await settle();
  assert.equal(installs, 0);
  await win.answer('stop');
  assert.equal(installs, 1);
  await h.pass(AGREED_MS);
  h.app.quit();
  await settle();
  assert.equal(h.quits, 0);
  assert.equal(win.asked.filter((step) => step === 'ask').length, 2);
});

test('another window cannot answer, nor an old question', async () => {
  const h = boot();
  h.window({ focused: true });
  const other = h.window();
  h.app.quit();
  await settle();
  await other.answer('stop');
  h.windows[0].token--;
  await h.windows[0].answer('stop');
  assert.equal(h.quits, 0);
});

test('every other handler of before-quit and of a window close leaves a held quit alone', () => {
  for (const file of fs.readdirSync(ROOT).filter((name) => name.endsWith('.js') && !['quit-question.js', 'main-faults.js'].includes(name))) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const { index } of source.matchAll(/app\.on\('before-quit'|\bwin\.on\('close'/g)) {
      assert.match(source.slice(index, index + 200), /defaultPrevented/, `${file}: ${source.slice(index, index + 60)}`);
    }
  }
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  const made = main.indexOf('const quitQuestion =');
  assert.ok(made > 0 && made < main.indexOf("app.on('before-quit'") && made < main.indexOf("require('./session-outside')"), 'it listens first');
});
