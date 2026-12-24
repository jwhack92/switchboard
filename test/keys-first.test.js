'use strict';
// keys-first.js: which processes come before the work of the sessions, and that
// main.js, the pages and the process that keeps the terminals name them.
//
// Not covered here: that Chromium gives a page the usual class again when it comes
// back into sight. That needs a window.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const { once } = require('events');
const { ROOT, cut, load } = require('../test-support/source-cut');
const { createKeysFirst } = require('../keys-first');

const { PRIORITY_ABOVE_NORMAL } = os.constants.priority;

function parts({ platform = 'win32', fails = () => false } = {}) {
  const set = [], lines = [];
  const keysFirst = createKeysFirst({
    platform, ownPid: 10, log: { info: (line) => lines.push(line) },
    setPriority(pid, priority) {
      if (fails(pid)) throw new Error('no such process');
      set.push([pid, priority]);
    },
  });
  return { keysFirst, set, lines, pids: () => set.map(([pid]) => pid) };
}
const page = (pid, gone = false) => ({ pid, isDestroyed: () => gone, getOSProcessId() { return this.pid; } });

test('the app, a page and a program get the class above the usual one', () => {
  const { keysFirst, set } = parts();
  keysFirst.app();
  keysFirst.page(page(20));
  keysFirst.program(30);
  assert.deepEqual(set, [[10, PRIORITY_ABOVE_NORMAL], [20, PRIORITY_ABOVE_NORMAL], [30, PRIORITY_ABOVE_NORMAL]]);
});

test('a pid that is not known is none: 0 would be the app itself', () => {
  const { keysFirst, set, lines } = parts();
  for (const pid of [0, undefined, null, NaN, -1, '30']) keysFirst.program(pid);
  keysFirst.page(page(0));
  keysFirst.page({ isDestroyed: () => true, getOSProcessId() { throw new Error('destroyed'); } });
  assert.deepEqual([set, lines], [[], []]);
});

test('off Windows nothing is asked for', () => {
  for (const platform of ['darwin', 'linux']) {
    const { keysFirst, set, lines } = parts({ platform, fails: () => true });
    keysFirst.app();
    keysFirst.page(page(20));
    keysFirst.program(30);
    assert.deepEqual([set, lines], [[], []], platform);
  }
});

test('a process that has ended or a refusal is one line in the log, and the next one gets it', () => {
  const { keysFirst, lines, pids } = parts({ fails: (pid) => pid < 40 });
  keysFirst.program(30);
  keysFirst.app();
  keysFirst.page(page(31));
  keysFirst.program(40);
  assert.deepEqual(pids(), [40]);
  assert.deepEqual(lines, ['[priority] pid 30 keeps the usual one: no such process']);
});

test('on Windows: what a program starts that comes first has the usual priority', { skip: process.platform !== 'win32' }, async (t) => {
  const child = spawn(process.execPath, ['-e', `process.stdin.once('data', () => {
    const work = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true });
    console.log(require('os').getPriority(work.pid));
    work.kill();
    process.exit();
  });`], { windowsHide: true });
  t.after(() => child.kill());
  await once(child, 'spawn');
  createKeysFirst({ log: { info: assert.fail } }).program(child.pid);
  assert.equal(os.getPriority(child.pid), PRIORITY_ABOVE_NORMAL);
  child.stdin.write('go\n');
  const [said] = await once(child.stdout, 'data');
  assert.equal(Number(said), os.constants.priority.PRIORITY_NORMAL);
});

test('main: each page that says it is in sight, also the one made anew after a crash', () => {
  const p = parts();
  const listeners = {};
  load(cut('main.js', "ipcMain.on('page-in-sight'", "const endedUnheard = require('./ended-unheard')"), {
    file: 'main.js', globals: { keysFirst: p.keysFirst, ipcMain: { on: (channel, take) => { listeners[channel] = take; } } },
  });
  const one = page(20);
  listeners['page-in-sight']({ sender: one });
  listeners['page-in-sight']({ sender: page(21) });
  one.pid = 22; // the same window, another process
  listeners['page-in-sight']({ sender: one });
  assert.deepEqual(p.pids(), [20, 21, 22]);
});

test('main: itself when it stays, the process that keeps the terminals and each Claude Code', () => {
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  assert.match(main, /app\.whenReady\(\)\.then\(async \(\) => \{\r?\n\s+keysFirst\.app\(\);/, 'not in a second launch, which ends at once');
  const [kept, status] = [cut('main.js', 'const keptSessions = require(', 'const keptNotice = require('), cut('main.js', 'const cliStatus = createCliStatus({', 'function resolveLiveSession(')];
  assert.match(kept, /onHolder: keysFirst\.program,/);
  assert.match(status, /onProgram: keysFirst\.program,/);
  assert.equal(main.split('keysFirst.').length - 1, 5, 'and nothing else: no plain terminal, task, scheduled run or Stats run');
});

for (const file of ['preload.js', 'answer-box-preload.js']) {
  test(`${file}: a page says so when it can be seen and has drawn, and again each time it is back`, () => {
    const sent = [], seen = [];
    let frames = [];
    const document = { hidden: true, readyState: 'complete', addEventListener: (name, act) => { if (name === 'visibilitychange') seen.push(act); } };
    const draw = () => { const now = frames; frames = []; for (const act of now) act(); };
    const electron = { contextBridge: { exposeInMainWorld() {} }, webFrame: {}, webUtils: {}, ipcRenderer: { on() {}, invoke: async () => {}, send: (channel) => sent.push(channel) } };
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), { require: () => electron, document, requestAnimationFrame: (act) => frames.push(act), process: { platform: 'win32' } });
    const told = () => sent.filter((channel) => channel === 'page-in-sight').length;
    const turn = (hidden) => { document.hidden = hidden; for (const act of seen) act(); };
    draw(); draw();
    assert.equal(told(), 0, 'not while it is out of sight');
    turn(false);
    assert.equal(told(), 0, 'Chromium may still be at it');
    draw(); draw();
    assert.equal(told(), 1);
    turn(true); draw(); draw();
    turn(false); draw(); draw();
    assert.equal(told(), 2);
  });
}
