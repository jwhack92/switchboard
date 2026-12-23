'use strict';
// A day has many tasks: what is kept of those that have ended (task-manager.js,
// public/task-runner.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const { cut, load, peek } = require('../test-support/source-cut');
const { createTaskManager } = require('../task-manager');

const FILE = 'public/task-runner.js';
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/** The page with invented terminals. runs: what main answers, by label. */
function page() {
  const terminals = [];
  const runs = new Map();
  const element = () => ({ classList: { add() {}, remove() {} }, style: {}, removed: false, remove() { this.removed = true; }, appendChild() {} });
  class Terminal {
    constructor() { this.text = ''; this.disposed = false; this.unicode = {}; terminals.push(this); }
    loadAddon() {} open() {} onData() {} onResize() {} focus() {} hasSelection() {}
    reset() { this.text = ''; }
    write(data, done) { if (this.disposed) throw new Error('written to after dispose'); this.text += data; done?.(); }
    dispose() { this.disposed = true; }
  }
  const pool = new Set();
  const addon = (name) => ({ [name]: class {} });
  const listeners = {};
  const code = cut(FILE, 'const TASK_OUTPUT_KEPT = ', 'let openTaskPopover')
    + cut(FILE, 'function taskViewKey(', 'function findProject(')
    + cut(FILE, 'function createTaskLogView(', 'function updateTaskHeader(')
    + cut(FILE, 'async function showTaskLog(', '// (c) The one place a task is allowed')
    + cut(FILE, 'function applyTaskRun(run', 'async function restoreActiveTaskView(')
    + cut(FILE, "registerTaskListener('onTaskOutput'", "registerTaskListener('onTaskStateChanged'");
  const api = load(code, {
    file: FILE,
    globals: {
      Terminal, FitAddon: addon('FitAddon'), WebLinksAddon: addon('WebLinksAddon'), UnicodeGraphemesAddon: addon('UnicodeGraphemesAddon'),
      terminalFont: { options: () => ({}) }, TERMINAL_THEME: {}, terminalsEl: element(), placeholder: element(), gridViewer: element(),
      terminalHeader: element(), terminalHeaderName: {}, terminalHeaderId: {}, terminalHeaderShell: element(),
      document: { createElement: element, querySelectorAll: () => [], getElementById: () => null },
      sessionStorage: { setItem() {}, removeItem() {} }, webglPool: { add: (one) => pool.add(one), remove: (one) => pool.delete(one) }, sameCell: null,
      window: { api: { getTaskRun: async (_p, label) => runs.get(label) } }, tasksByPath: new Map(), openTaskPopover: null,
      cachedProjects: [], cachedAllProjects: [], setActiveSession() {}, shortProjectPath: (p) => p, updateProjectTaskButtons() {}, updateTaskHeader() {},
      fitAndScroll() {}, scheduleSettledRepaint() {}, clearTimeout, registerTaskListener: (name, fn) => { listeners[name] = fn; },
    },
  });
  const views = () => peek(api, 'taskLogViews');
  return {
    terminals, runs, pool, listeners, views, api,
    live: () => terminals.filter((one) => !one.disposed).length,
    of: (label) => views().get(api.taskViewKey('p', label)),
    async run(label, state = 'exited') {
      const run = { projectPath: 'p', label, state, running: state === 'running', output: `printed by ${label}` };
      runs.set(label, run);
      await api.showTaskLog('p', label);
      return run;
    },
  };
}

test('the logs of tasks that have ended do not each keep a terminal in the page', async () => {
  const h = page();
  for (let i = 0; i < 60; i++) await h.run(`load ${i}`);
  h.api.leaveTaskLogView();
  assert.ok(h.live() <= 6, `${h.live()} terminals after 60 tasks`);
  assert.equal(h.views().size, h.live());
  assert.equal(h.pool.size, h.live(), 'the pool of the graphics card lets go of them too');
  assert.ok(h.of('load 59'), 'the last one is as it was left');
});

test('a log that was let go is whole when it is opened again', async () => {
  const h = page();
  for (let i = 0; i < 20; i++) await h.run(`load ${i}`);
  assert.equal(h.of('load 0'), undefined);
  await h.api.showTaskLog('p', 'load 0');
  assert.equal(h.of('load 0').terminal.text, 'printed by load 0');
});

test('a log is kept while its task runs, and the one on screen always', async () => {
  const h = page();
  const server = await h.run('server', 'running');
  for (let i = 0; i < 20; i++) await h.run(`load ${i}`);
  h.listeners.onTaskOutput('p', 'server', ', and more');
  assert.equal(h.of('server').terminal.text, 'printed by server, and more');

  await h.api.showTaskLog('p', 'server');
  h.api.applyTaskRun({ ...server, state: 'exited', running: false });
  for (let i = 0; i < 20; i++) h.api.applyTaskRun({ projectPath: 'p', label: `load ${i}`, state: 'exited', running: false });
  assert.ok(h.of('server'), 'it is on screen');
});

test('the one looked at last stays longest', async () => {
  const h = page();
  await h.run('first');
  for (let i = 0; i < 4; i++) await h.run(`load ${i}`);
  await h.api.showTaskLog('p', 'first');
  for (let i = 4; i < 8; i++) await h.run(`load ${i}`);
  assert.ok(h.of('first'));
  assert.equal(h.of('load 0'), undefined);
});

/** A manager whose tasks print `text` and end when told. */
function manager(...labels) {
  const procs = [];
  const pty = { spawn() { const proc = { kill() {}, write() {}, resize() {}, onData(fn) { proc.print = fn; }, onExit(fn) { proc.exit = fn; } }; procs.push(proc); return proc; } };
  const tasks = labels.map((label) => (typeof label === 'string' ? { label } : label)).map((one) => ({ type: 'shell', supported: true, dependsOn: [], dependsOrder: 'parallel',
    isBackground: false, executable: 'x', args: [], cwd: os.tmpdir(), env: {}, commandLine: 'x', ...one }));
  return { procs, tasks: createTaskManager({ pty, loadProjectTasks: () => tasks, baseEnv: {}, log: { info() {}, warn() {}, error() {}, debug() {} }, getShellProfile: () => ({ path: '/bin/sh', args: [] }) }) };
}

const LINES = Array.from({ length: 3000 }, (_, i) => `line ${i} of the caf\xe9 \u6e2f \u{1f6a2} is \x1b[32mgreen\x1b[0m\r\n`);

test('the output of ended tasks takes little memory in main, and none of it is lost', async () => {
  const labels = Array.from({ length: 40 }, (_, i) => `load ${i}`);
  const h = manager(...labels);
  const { setFlagsFromString } = require('node:v8');
  setFlagsFromString('--expose-gc');
  const gc = require('node:vm').runInNewContext('gc');
  const used = () => { gc(); const { heapUsed, external } = process.memoryUsage(); return (heapUsed + external) / 1048576; };
  const before = used();
  for (const [i, label] of labels.entries()) {
    h.tasks.startTask('/p', label, { confirmed: true });
    await settle();
    for (const line of LINES) h.procs[i].print(`${label}: ${line}`);
    h.procs[i].exit({ exitCode: 0 });
  }
  await settle();
  const grew = used() - before;
  assert.ok(grew < 6, `${grew.toFixed(1)} MB for 40 tasks`);
  for (const label of labels) {
    const { output, state } = h.tasks.getRun('/p', label);
    assert.equal(state, 'exited');
    assert.ok(output.endsWith(`${LINES.map((line) => `${label}: ${line}`).join('').slice(-150000)}\r\n[Task exited with code 0]\r\n`), label);
  }
});

test('a task that is started again begins with an empty log, and prints after its end into the old one', async () => {
  const h = manager('build', { label: 'all', dependsOn: ['build'], type: 'compound' });
  h.tasks.startTask('/p', 'build', { confirmed: true });
  await settle();
  h.procs[0].print('one');
  h.procs[0].exit({ exitCode: 0 });
  h.procs[0].print('late');
  assert.equal(h.tasks.getRun('/p', 'build').output, 'one\r\n[Task exited with code 0]\r\nlate');
  h.tasks.startTask('/p', 'build', { confirmed: true });
  await settle();
  h.procs[1].print('two');
  assert.equal(h.tasks.getRun('/p', 'build').output, 'two');
});
