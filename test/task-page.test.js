'use strict';
// public/task-runner.js: what a row of the task menu and a task's log say.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load, peek } = require('../test-support/source-cut');
const { layerKeys } = require('../test-support/layer-keys');

const FILE = 'public/task-runner.js';

test('a task that has not followed Stop yet says Stopping, not Running', () => {
  const page = load(cut(FILE, 'function taskStateText(run) {', '// -- (a) showing what actually runs'), { file: FILE });
  assert.equal(page.taskStateText({ state: 'running' }), 'Running');
  assert.equal(page.taskStateText({ state: 'running', stopRequested: true }), 'Stopping');
  assert.equal(page.taskStateText({ state: 'stopped', stopRequested: true }), 'Stopped');
});

test('a task that prints without end does not fill the memory of the page', () => {
  const listeners = {};
  const written = [];
  const entry = { loading: false, outputMirror: '', queued: [], terminal: { write: (data) => written.push(data.length) } };
  load(cut(FILE, "registerTaskListener('onTaskOutput', (projectPath, label, data) => {", "registerTaskListener('onTaskStateChanged'"), {
    file: FILE,
    globals: {
      registerTaskListener: (name, fn) => { listeners[name] = fn; },
      taskLogViews: new Map([['k', entry]]), taskViewKey: () => 'k', repaintTaskLogWhenSettled() {},
      TASK_OUTPUT_KEPT: peek(load(cut(FILE, 'const TASK_OUTPUT_KEPT = ', 'const taskLogViews'), { file: FILE }), 'TASK_OUTPUT_KEPT'),
    },
  });
  const line = 'x'.repeat(1000);
  for (let i = 0; i < 5000; i++) listeners.onTaskOutput('p', 'l', line);
  assert.equal(written.length, 5000, 'the terminal gets all of it');
  assert.ok(entry.outputMirror.length <= 1024 * 1024, `kept ${entry.outputMirror.length}`);
  assert.ok(entry.outputMirror.length >= 256 * 1024, 'as much as the main process keeps');
});

test('a task that main does not start, because of its folder, says why', async () => {
  const said = [];
  const handlers = {};
  load(cut('main.js', 'const ifThere = ', "ipcMain.handle('stop-task'"), {
    file: 'main.js',
    globals: {
      ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, taskManager: { startTask: (...args) => args, restartTask: (...args) => args },
      projects: { worktreeParentFor: () => null },
      folderAccess: { mustAnswer: async (p) => { if (p === 'silent') throw new Error('no answer'); }, whatIsWrong: (p) => (p === 'gone' ? 'it is gone' : null) },
    },
  });
  for (const name of ['start-task', 'restart-task']) {
    assert.deepEqual(await handlers[name]({}, 'p', 'a', 1), ['p', 'a', 1]);
    assert.equal((await handlers[name]({}, 'silent', 'a')).refused, 'no answer');
    assert.equal((await handlers[name]({}, 'gone', 'a')).refused, 'it is gone');
  }
  const page = load(cut(FILE, 'async function withTaskConfirmation(', 'async function runProjectTask('), {
    file: FILE, globals: { alertDialog: async (text) => said.push(text), confirmTaskRun: async () => true },
  });
  assert.equal(await page.withTaskConfirmation('p', 'a', async () => ({ refused: 'it is gone' })), null);
  assert.deepEqual(said, ['it is gone']);
});

test('Restart that is not confirmed brings the log on screen back', async () => {
  const shown = [];
  const said = [];
  let answer = null;
  const entry = { terminal: { reset() {} }, outputMirror: 'old', loading: false, queued: [] };
  const page = load(cut(FILE, 'async function restartProjectTask(', 'function applyTaskRun(run'), {
    file: FILE,
    globals: {
      taskLogViews: new Map([['a', entry]]), taskViewKey: (_p, label) => label, activeTaskView: { projectPath: 'p', label: 'a' },
      withTaskConfirmation: async () => answer, alertDialog: (text) => said.push(text), applyTaskRun() {}, showTaskLog: async (...args) => shown.push(args), window: { api: {} },
    },
  });
  await page.restartProjectTask('p', 'a', { showLog: false });
  assert.deepEqual(shown, [['p', 'a']]);
  await page.restartProjectTask('p', 'b', { showLog: false });
  assert.equal(shown.length, 1, 'a log that is not on screen is not opened');
  answer = { running: true, notRestarted: 'it goes on' };
  await page.restartProjectTask('p', 'a', { showLog: false });
  assert.deepEqual([shown.length, said], [2, ['it goes on']]);
});

test('the task menu answers the keyboard: Enter on a row, Escape to close', () => {
  const pressed = [];
  const page = load(cut(FILE, 'function pressTaskRow(event) {', 'function renderTaskPopover('), { file: FILE });
  const row = { click: () => pressed.push('click') };
  const key = (name, target = row) => ({ key: name, target, currentTarget: row, prevented: false, preventDefault() { this.prevented = true; } });
  const enter = key('Enter');
  page.pressTaskRow(enter);
  page.pressTaskRow(key(' '));
  page.pressTaskRow(key('Enter', { button: true })); // a button in the row does its own work
  page.pressTaskRow(key('a'));
  assert.deepEqual(pressed, ['click', 'click']);
  assert.equal(enter.prevented, true);

  const listeners = {};
  let focused = 0;
  let held = 0;
  let first = 0;
  let withKey = false;
  const back = [];
  const row2 = { row: 'the one the keyboard was on' };
  const body = { appendChild() {} };
  const menu = load('let openTaskPopover = null;\n' + cut(FILE, 'function closeTaskPopover() {', 'function taskStateText(run) {')
    + cut(FILE, 'function showTaskPopover(project, anchor) {', 'function dismissTaskPopover(event) {'), {
    file: FILE,
    globals: {
      document: {
        createElement: () => ({ setAttribute() {}, style: {}, offsetHeight: 10, contains: () => false, remove() { this.gone = true; }, querySelector: () => ({ focus: () => { first++; } }) }), body,
        addEventListener: (type, fn) => { listeners[type] = fn; }, removeEventListener: (type) => { delete listeners[type]; },
        activeElement: row2,
      },
      restoreFocusAfterAppDialog: (previous) => back.push(previous), ...layerKeys(),
      window: { innerWidth: 800, innerHeight: 600 }, setTimeout() {}, renderTaskPopover() {}, dismissTaskPopover() {},
      ignoreHeldKey: () => { held++; },
    },
  });
  const anchor = { matches: () => withKey, getBoundingClientRect: () => ({ right: 400, bottom: 40, top: 20 }), contains: () => false, focus: () => { focused++; } };
  menu.showTaskPopover({ projectPath: 'p' }, anchor);
  assert.deepEqual([first, held], [0, 0], 'opened with the mouse, the terminal keeps the keyboard');
  const { element } = peek(menu, 'openTaskPopover');
  const escape = (target) => listeners.keydown({ key: 'Escape', target, preventDefault() {}, stopPropagation() {} });
  escape({ terminal: true });
  assert.ok(!element.gone, 'an Escape for a terminal or a dialog is not for the menu');
  escape(body);
  assert.equal(element.gone, true);
  assert.equal(peek(menu, 'openTaskPopover'), null);
  assert.equal(focused, 1, 'the keyboard goes back to the button of the menu');
  assert.equal(listeners.keydown, undefined);
  withKey = true;
  menu.showTaskPopover({ projectPath: 'p' }, anchor);
  assert.deepEqual([first, held], [1, 1], 'opened with a key it starts in the menu, and the held key starts no task');

  // From the menu of a folder there is a place on the screen and no button (openHeaderMenu in sidebar.js).
  const { focus, ...place } = anchor;
  menu.showTaskPopover({ projectPath: 'p' }, place);
  escape(body);
  assert.equal(peek(menu, 'openTaskPopover'), null);
  assert.deepEqual(back, [row2], 'the keyboard goes back to where it was');
});

test('an open task menu closes for a changed list, not for a second word of the same one', async () => {
  const listeners = {};
  let answer = { tasks: [{ label: 'lamp', command: 'light', run: { running: true } }], error: null };
  let closed = 0;
  let drawn = 0;
  load(cut(FILE, '/** What an open task menu was drawn from.', '// #terminal-stop-btn already carries'), {
    file: FILE,
    globals: {
      registerTaskListener: (name, fn) => { listeners[name] = fn; },
      window: { api: { listProjectTasks: async () => answer } },
      tasksByPath: new Map(), cachedProjects: [], cachedAllProjects: [],
      closeTaskPopover: () => { closed++; }, refreshSidebar: () => { drawn++; },
    },
  });
  await listeners.onProjectTasksChanged('p');
  assert.equal(closed, 1, 'nothing is known of the list the menu shows');
  answer = { ...answer, tasks: [{ label: 'lamp', command: 'light', run: { running: false } }] };
  await listeners.onProjectTasksChanged('p');
  assert.equal(closed, 1, 'only the run is another, and that has its own event');
  answer = { ...answer, tasks: [{ label: 'lamp', command: 'put out', run: null }] };
  await listeners.onProjectTasksChanged('p');
  assert.equal(closed, 2);
  answer = { tasks: [], error: 'cannot be read' };
  await listeners.onProjectTasksChanged('p');
  assert.deepEqual([closed, drawn], [3, 4]);
});

test('Restart and Stop all can be pressed again when nothing came of them', async () => {
  const { Element } = require('../test-support/fake-page');
  const popover = new Element();
  const page = load(cut(FILE, 'function renderTaskPopover(project, popover) {', 'function showTaskPopover(project, anchor) {'), {
    file: FILE,
    globals: {
      document: { createElement: (tag) => Object.assign(new Element(tag), { after() {}, append(...nodes) { nodes.forEach((n) => this.appendChild(n)); } }), createTextNode: (text) => Object.assign(new Element(), { textContent: text }) },
      rememberFocus: () => () => {}, runningTaskCount: () => 1, taskStateText: () => 'Running', pressTaskRow() {}, tasksByPath: new Map(), pathBasename: String,
      describeTaskCwd: () => '', describeTaskEnvFile: () => '', appendResolvedFacts() {},
      restartProjectTask: async () => {}, // "Run this command?" was answered with Cancel
      window: { api: { stopAllTasks: async () => { throw new Error('gone'); } } },
    },
  });
  Object.assign(popover, { append(...nodes) { nodes.forEach((n) => this.appendChild(n)); } });
  page.renderTaskPopover({ projectPath: 'p', tasks: [{ label: 'web', supported: true, trusted: true, run: { running: true } }] }, popover);
  const all = (el) => [el, ...el.children.flatMap(all)];
  const find = (name) => all(popover).find((el) => el.className.split(' ').includes(name));
  const press = (el) => Promise.allSettled(el.listeners.click.map((fn) => fn({ stopPropagation() {} })));
  for (const name of ['restart', 'task-popover-stop-all']) {
    const button = find(name);
    assert.ok(button, name);
    const pressed = press(button);
    assert.equal(button.disabled, true, `${name} while it works`);
    await pressed;
    assert.equal(button.disabled, false, name);
  }
});

test('a second press on Tasks closes the menu; the question before a first run leaves it open', () => {
  let heard = null;
  const make = () => ({ style: {}, setAttribute() {}, remove() { this.gone = true; }, contains: () => false });
  const page = load('let openTaskPopover = null;\n' + cut(FILE, 'function closeTaskPopover() {', '/** Escape closes the menu')
    + cut(FILE, 'function showTaskPopover(project, anchor) {', 'function createTaskLogView('), {
    file: FILE,
    globals: {
      ...layerKeys(), window: { innerWidth: 800, innerHeight: 600 }, renderTaskPopover() {}, onTaskPopoverKey() {}, setTimeout: (fn) => fn(),
      document: { body: { appendChild() {} }, createElement: make, addEventListener: (type, fn) => { if (type === 'pointerdown') heard = fn; }, removeEventListener() {} },
    },
  });
  const anchor = { matches: () => false, contains: () => false, getBoundingClientRect: () => ({ right: 10, bottom: 10, top: 0 }) };
  const isOpen = () => !!peek(page, 'openTaskPopover');
  page.showTaskPopover({}, anchor);
  assert.equal(isOpen(), true);
  heard({ target: { closest: (selector) => selector === '.task-confirm-overlay' } });
  assert.equal(isOpen(), true, 'its row says what became of the run');
  page.showTaskPopover({}, anchor);
  assert.equal(isOpen(), false);
  page.showTaskPopover({}, anchor);
  heard({ target: { closest: () => null } });
  assert.equal(isOpen(), false);
});

test('a task that was started here needs no confirmation any more; word of a run from elsewhere says nothing of that', () => {
  const task = { label: 'build', trusted: false };
  const page = load(cut(FILE, 'function applyTaskRun(run', 'async function restoreActiveTaskView('), {
    file: FILE,
    globals: {
      cachedProjects: [], cachedAllProjects: [], tasksByPath: new Map([['p', { tasks: [task] }]]), taskLogViews: new Map(), taskViewKey: () => '',
      letGoOfOldTaskLogs() {}, updateProjectTaskButtons() {}, updateTaskHeader() {}, openTaskPopover: null,
    },
  });
  const run = { projectPath: 'p', label: 'build', state: 'running', running: true };
  page.applyTaskRun(run);
  assert.deepEqual([task.trusted, task.run], [false, run]);
  page.applyTaskRun(run, { confirmed: true });
  assert.equal(task.trusted, true);
});
