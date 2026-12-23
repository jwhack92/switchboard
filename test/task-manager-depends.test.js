'use strict';
// A task with a command of its own AND dependsOn (task-manager.js). The
// confirmation shows the dependencies first and then the task, so that is what
// has to happen: they run, they end well, then the task starts.
//
// The real task-manager.js with a stand-in for node-pty: no process starts.

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');

const { createTaskManager } = require('../task-manager');

const PROJECT = 'C:\\repo\\tasks-depends';

const leaf = (label, dependsOn = [], more = {}) => ({
  label, type: 'shell', supported: true, dependsOn, dependsOrder: 'parallel', isBackground: false,
  executable: 'run-' + label, args: [], cwd: os.tmpdir(), env: {}, commandLine: 'run-' + label, ...more,
});

function boot(tasks) {
  const procs = [];
  const failing = new Set();
  const manager = createTaskManager({
    pty: {
      spawn(executable, args, options) {
        if (failing.has(args[args.length - 1])) throw new Error('no such program');
        const proc = {
          size: [options.cols, options.rows],
          label: args[args.length - 1].replace(/^run-/, ''), kills: 0, writes: [],
          kill() { proc.kills++; },
          write(data) { proc.writes.push(data); },
          resize() {},
          onData(fn) { proc.say = fn; },
          onExit(fn) { proc.emitExit = fn; },
        };
        procs.push(proc);
        return proc;
      },
    },
    loadProjectTasks: () => tasks,
    baseEnv: {},
    log: { info() {}, warn() {}, error() {}, debug() {} },
    getShellProfile: () => ({ path: '/bin/sh', args: [] }),
  });
  const settle = async () => { for (let i = 0; i < 3; i++) await new Promise(resolve => setImmediate(resolve)); };
  return {
    manager, procs, failing,
    started: () => procs.map(proc => proc.label),
    run: (label) => manager.getRun(PROJECT, label),
    start: async (label) => { manager.startTask(PROJECT, label, { confirmed: true }); await settle(); },
    end: async (label, exitCode = 0) => {
      procs.filter(proc => proc.label === label).at(-1).emitExit({ exitCode });
      await settle();
    },
  };
}

test('the dependency runs first, and the task starts when it has ended well', async () => {
  const { manager, procs, started, run, start, end } = boot([leaf('clean'), leaf('build', ['clean'])]);
  assert.deepEqual(manager.getTaskConfirmation(PROJECT, 'build').steps.map(step => step.label), ['clean', 'build']);
  await start('build');
  assert.deepEqual(started(), ['clean']);
  assert.equal(run('build').state, 'running');
  procs[0].say('cleaning');
  manager.sendInput(PROJECT, 'build', 'y');
  assert.deepEqual(procs[0].writes, ['y'], 'typed into the task, it reaches what runs for it');
  manager.resize(PROJECT, 'build', 90, 40);

  await end('clean');
  assert.deepEqual(started(), ['clean', 'build']);
  assert.deepEqual(procs[1].size, [90, 40]);
  manager.sendInput(PROJECT, 'build', 'n');
  assert.deepEqual([procs[0].writes, procs[1].writes], [['y'], ['n']]);
  procs[1].say('building');
  await end('build');
  assert.equal(run('build').state, 'exited');
  assert.equal(run('build').exitCode, 0);
  assert.match(run('build').output, /cleaning[\s\S]*building/, 'the log keeps what the dependency said');
});

test('a dependency that fails: the task does not start and says why', async () => {
  const { started, run, start, end } = boot([leaf('clean'), leaf('build', ['clean'])]);
  await start('build');
  await end('clean', 1);
  assert.deepEqual(started(), ['clean']);
  assert.equal(run('build').state, 'failed');
  assert.match(run('build').error, /"clean"/);
  assert.ok(run('build').output.includes(run('build').error));
});

test('a dependency that cannot be started: the task fails and nothing that waits is started later', async () => {
  const { failing, started, run, start, end } = boot([leaf('clean'), leaf('one', ['clean']), leaf('bad'), leaf('build', ['one', 'bad'])]);
  failing.add('run-bad');
  await start('build');
  assert.equal(run('build').state, 'failed');
  assert.match(run('build').output, /no such program/);
  await end('clean');
  assert.deepEqual(started(), ['clean']);
  assert.equal(run('build').state, 'failed');
});

test('Stop while the dependency runs ends it, and the task never starts', async () => {
  const { manager, procs, started, run, start, end } = boot([leaf('clean'), leaf('build', ['clean'])]);
  await start('build');
  assert.equal(manager.stopTask(PROJECT, 'build').ok, true);
  assert.equal(procs[0].kills, 1);
  await end('clean', 0);
  assert.deepEqual(started(), ['clean']);
  assert.equal(run('build').state, 'stopped');
  // Once more, and this time to the end; then Stop is for the task itself.
  await start('build');
  await end('clean');
  assert.deepEqual(started(), ['clean', 'clean', 'build']);
  manager.stopTask(PROJECT, 'build');
  assert.deepEqual(procs.map(proc => proc.kills), [1, 0, 1]);
  await end('build', null);
  assert.equal(run('build').state, 'stopped');
});

test('Restart while the dependency runs starts over', async () => {
  const { manager, started, run, start, end } = boot([leaf('clean'), leaf('build', ['clean'])]);
  await start('build');
  assert.equal(manager.restartTask(PROJECT, 'build').restarting, true);
  await end('clean', null);
  assert.deepEqual(started(), ['clean', 'clean']);
  assert.equal(run('build').state, 'running');
  await end('clean');
  assert.deepEqual(started(), ['clean', 'clean', 'build']);
});

test('a background dependency is only started, and goes on when the task has ended', async () => {
  const { manager, procs, started, run, start, end } = boot([leaf('server', [], { isBackground: true }), leaf('check', ['server'])]);
  await start('check');
  assert.deepEqual(started(), ['server', 'check']);
  manager.stopTask(PROJECT, 'check');
  assert.deepEqual(procs.map(proc => proc.kills), [0, 1]);
  await end('check', null);
  assert.equal(run('check').state, 'stopped');
  assert.equal(run('server').state, 'running');
  const before = run('check').output;
  procs[0].say('still here');
  assert.equal(run('check').output, before, 'its later output is not the task\'s');
});

test('parallel dependencies start together, in sequence one after the other, up to the first that fails', async () => {
  const parallel = boot([leaf('a'), leaf('b'), leaf('build', ['a', 'b'])]);
  await parallel.start('build');
  assert.deepEqual(parallel.started(), ['a', 'b']);
  await parallel.end('b');
  assert.deepEqual(parallel.started(), ['a', 'b']);
  await parallel.end('a');
  assert.deepEqual(parallel.started(), ['a', 'b', 'build']);

  const inOrder = boot([leaf('a'), leaf('b'), leaf('build', ['a', 'b'], { dependsOrder: 'sequence' })]);
  await inOrder.start('build');
  assert.deepEqual(inOrder.started(), ['a']);
  await inOrder.end('a');
  assert.deepEqual(inOrder.started(), ['a', 'b']);
  await inOrder.end('b', 2);
  assert.deepEqual(inOrder.started(), ['a', 'b']);
  assert.equal(inOrder.run('build').state, 'failed');
});

test('a task that is not started is over, also while a background dependency goes on', async () => {
  const { manager, procs, run, start, end } = boot([leaf('server', [], { isBackground: true }), leaf('lint'), leaf('check', ['server', 'lint'])]);
  await start('check');
  await end('lint', 1);
  assert.equal(run('check').state, 'failed');
  assert.equal(run('server').state, 'running');
  await start('check');
  assert.deepEqual(procs.map(proc => proc.label), ['server', 'lint', 'lint'], 'the server that runs is used again');
  manager.stopTask(PROJECT, 'check');
  assert.deepEqual(procs.map(proc => proc.kills), [1, 0, 1]);
  await end('lint', null);
  await end('server', null);
  assert.equal(run('check').state, 'stopped');
});

test('a stopped task is over when the background dependency it stopped has ended, not before', async () => {
  const { manager, procs, started, run, start, end } = boot([leaf('server', [], { isBackground: true }), leaf('lint'), leaf('check', ['server', 'lint'])]);
  await start('check');
  manager.stopTask(PROJECT, 'check');
  await end('lint', null);
  assert.equal(run('check').state, 'running', 'the server is still shutting down');
  await start('check');
  assert.deepEqual(started(), ['server', 'lint'], 'nothing is started next to a server that is going away');
  await end('server', null);
  assert.equal(run('check').state, 'stopped');

  // From here the server is a task of its own.
  const before = run('check').output;
  await start('server');
  procs.at(-1).say('on its own');
  assert.equal(run('check').output, before);
  await end('server', null);

  await start('check');
  await end('lint');
  assert.deepEqual(started(), ['server', 'lint', 'server', 'server', 'lint', 'check']);
});

test('Restart while a stopped background dependency shuts down starts it again', async () => {
  const { manager, started, start, end } = boot([leaf('server', [], { isBackground: true }), leaf('lint'), leaf('check', ['server', 'lint'])]);
  await start('check');
  manager.stopTask(PROJECT, 'check');
  await end('lint', null);
  manager.restartTask(PROJECT, 'check', { confirmed: true });
  await end('server', null);
  assert.deepEqual(started(), ['server', 'lint', 'server', 'lint']);
});

test('Restart of a compound that is in its first step starts over', async () => {
  const steps = { ...leaf('steps', ['a', 'b'], { dependsOrder: 'sequence' }), type: 'compound', commandLine: '' };
  const { manager, started, run, start, end } = boot([leaf('a'), leaf('b'), steps]);
  await start('steps');
  manager.restartTask(PROJECT, 'steps');
  await end('a', null);
  assert.deepEqual(started(), ['a', 'a']);
  assert.equal(run('steps').state, 'running');
});

test('a dependency two tasks share runs once, and a dependency waits for its own', async () => {
  const { started, run, start, end } = boot([
    leaf('clean'), leaf('one', ['clean']), leaf('two', ['clean']), leaf('all', ['one', 'two']),
  ]);
  await start('all');
  assert.deepEqual(started(), ['clean']);
  await end('clean');
  assert.deepEqual(started(), ['clean', 'one', 'two']);
  await end('one');
  await end('two');
  assert.deepEqual(started(), ['clean', 'one', 'two', 'all']);
  await end('all');
  assert.equal(run('all').state, 'exited');
});

test('a compound task whose step has a dependency waits for that step, and a compound can be a dependency', async () => {
  const both = { ...leaf('both', ['one', 'two']), type: 'compound', commandLine: '' };
  const { started, run, start, end } = boot([leaf('clean'), leaf('one', ['clean']), leaf('two'), both, leaf('last', ['both'])]);
  await start('both');
  assert.deepEqual(started(), ['clean', 'two']);
  await end('two');
  await end('clean');
  assert.deepEqual(started(), ['clean', 'two', 'one']);
  assert.equal(run('both').state, 'running');
  await end('one');
  assert.equal(run('both').state, 'exited');

  await start('last');
  await end('clean');
  await end('one');
  assert.equal(started().includes('last'), false);
  await end('two');
  assert.equal(started().at(-1), 'last');
});

test('closing the runner while a dependency runs starts nothing more', async () => {
  const { manager, started, start, end } = boot([leaf('clean'), leaf('build', ['clean'])]);
  await start('build');
  manager.shutdown();
  await end('clean', 0);
  assert.deepEqual(started(), ['clean']);
});
