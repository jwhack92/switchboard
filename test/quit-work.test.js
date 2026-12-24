'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createQuitWork, describeQuit, programIn, MOST_NAMES } = require('../quit-work');

const sig = (fields) => ({ busy: false, busySinceMs: null, needsYou: false, turn: null, workflows: null, spawnedAtMs: 0, ...fields });
const proc = (pid, ppid, name) => ({ pid, ppid, name, startMs: pid, memoryBytes: 1 });
const sampleOf = (...rows) => ({ atMs: 1000, slackMs: 0, rows });

function make({ sessions = {}, signals = {}, tasks = [], runs = [], titles = {}, sample = sampleOf(proc(1, 0, 'init')), ...more } = {}) {
  const h = { asked: 0, stopped: 0, warned: [] };
  h.look = createQuitWork({
    sessions: new Map(Object.entries(sessions)), signals: () => signals, tasks: () => { if (!tasks) throw new Error('no list'); return tasks; }, runs: () => runs,
    titleOf: (id) => titles[id] || '',
    sampler: { sample: async () => { h.asked++; if (sample instanceof Error) throw sample; return sample; }, stop() { h.stopped++; } },
    log: { warn: (line) => h.warned.push(line) },
    ...more,
  });
  h.ask = async (options, unsaved) => describeQuit(await h.look(unsaved), options);
  return h;
}

test('sessions that rest at their prompt, and nothing else, are no reason to ask', async () => {
  const h = make({ sessions: { a: {}, b: {} }, signals: { a: sig(), b: sig() } });
  assert.equal(await h.ask(), null);
  assert.equal(h.asked, 0, 'no process list without a plain terminal');
});

test('a session counts by the rule of its row: works, waits, a workflow, agents; an ended or stopped one does not', async () => {
  const h = make({
    sessions: { works: {}, waits: {}, asked: {}, flow: {}, agents: {}, shell: {}, rests: {}, title: {}, ended: { exited: true }, stopped: { stopRequested: true } },
    signals: {
      works: sig({ busy: true, busySinceMs: 5 }), waits: sig({ needsYou: true }), asked: sig({ needsYou: true }), rests: sig(),
      flow: sig({ workflows: { count: 1 } }), agents: sig({ work: { agents: 2, list: [] } }), shell: sig({ work: { agents: 0, list: [{ kind: 'shell' }] } }),
      // The title still says busy, the hook says that the turn has ended.
      title: sig({ busy: true, busySinceMs: 5, turn: { promptAtMs: 5, stopAtMs: 9000, readAtMs: 9500 } }),
      ended: sig({ busy: true }), stopped: sig({ busy: true }),
    },
    titles: { works: 'Paint the pier' },
  });
  assert.deepEqual((await h.ask()).sessions, [
    { id: 'works', name: 'Paint the pier', does: 'works' },
    { id: 'flow', name: 'New session', does: 'works in the background' },
    { id: 'agents', name: 'New session', does: 'works in the background' },
    { id: 'waits', name: 'New session', does: 'waits for your answer' },
    { id: 'asked', name: 'New session', does: 'waits for your answer' },
  ]);
});

test('one that is busy after its turn works in the background, though what goes on there is not seen here', () => {
  assert.equal(require('../quit-work').doingOf({}, sig({ busy: true, turnOverMs: 5 })), 'works in the background');
});

test('a session of the background service that is only shown here goes on, so it is no reason to ask', async () => {
  const h = make({ sessions: { shown: { attachedTo: 'k3f9' } }, signals: { shown: sig({ busy: true, busySinceMs: 5 }) } });
  assert.equal(await h.ask(), null);
});

test('at most six sessions are named, and the rest is counted', async () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const h = make({ sessions: Object.fromEntries(ids.map((id) => [id, {}])), signals: Object.fromEntries(ids.map((id) => [id, sig({ busy: true })])) });
  const question = await h.ask();
  assert.equal(question.sessions.length, MOST_NAMES);
  assert.equal(question.more, 2);
});

test('a plain terminal counts only with a program in it, not with a shell in a shell', async () => {
  const sample = sampleOf(proc(10, 1, 'bash.exe'), proc(11, 10, 'bash.exe'), proc(20, 1, 'pwsh.exe'), proc(21, 20, 'node.exe'), proc(30, 1, '-zsh'));
  assert.equal(programIn(sample, 10), '');
  assert.equal(programIn(sample, 20), 'node');
  const term = (pid) => ({ isPlainTerminal: true, pty: { pid }, projectPath: 'C:\\work\\harbor' });
  const h = make({ sessions: { idle: term(10), busy: term(20) }, sample });
  assert.deepEqual((await h.ask()).sessions, [{ id: 'busy', name: 'Terminal in harbor', does: 'runs node' }]);
  assert.equal(h.stopped, 1, 'the helper is ended');
  assert.equal(await make({ sessions: { idle: term(10) }, sample }).ask(), null);
});

test('without a process list a terminal alone is asked about too: a program may run in it', async () => {
  const sessions = { t: { isPlainTerminal: true, pty: { pid: 1 } }, s: {} };
  for (const more of [{ sample: new Error('no ps') }, { sampler: { sample: () => new Promise(() => {}), stop() {} }, setTimer: (fn) => { setImmediate(fn); }, clearTimer() {} }]) {
    const { lines, confirm } = await make({ sessions, signals: { s: sig() }, ...more }).ask();
    assert.deepEqual([lines, confirm], [['1 plain terminal is open. Whether a program runs there could not be told in time'], 'Close them and quit']);
    assert.deepEqual((await make({ sessions, signals: { s: sig({ busy: true }) }, ...more }).ask()).lines, ['1 plain terminal is open']);
  }
});

test('tasks, schedules and unsaved text have a line each, and what comes back is told', async () => {
  const h = make({ sessions: { a: {} }, signals: { a: sig() }, tasks: ['one', 'two', 'three', 'four'].map((label) => ({ label, projectPath: '/work/harbor' })), runs: ['Nightly'] });
  const question = await h.ask({}, ['plan.md', 'plan.md']);
  assert.deepEqual(question.lines, [
    '4 tasks running: one (harbor), two (harbor), three (harbor) and 1 more', 'Schedule running: Nightly', 'Text not saved: plan.md',
  ]);
  assert.equal(question.back, 'The next start offers to reopen the Claude sessions. Tasks and unsaved text do not come back.');
  assert.match((await h.ask({ restore: 'auto' })).back, /^The next start reopens /);
  assert.match((await h.ask({ restore: 'off' })).back, /do not reopen by themselves/);
});

test('sessions that can go on come first, with the choice; what stops in any case is told apart', async () => {
  const goesOn = (session) => !!session.kept;
  const h = make({
    goesOn, sessions: { a: { kept: true }, b: { kept: true }, c: {} }, titles: { a: 'Paint the pier', c: 'Old one' },
    signals: { a: sig({ busy: true }), b: sig(), c: sig({ busy: true }) }, tasks: [{ label: 'one', projectPath: '/work/harbor' }],
  });
  const question = await h.ask();
  assert.equal(question.title, 'Close Switchboard?');
  assert.deepEqual(question.goesOn.sessions, [{ id: 'a', name: 'Paint the pier', does: 'works' }]);
  assert.deepEqual([question.intro, question.sessions.map((s) => s.id), question.lines], ['This stops in any case:', ['c'], ['Task running: one (harbor)']]);
  assert.deepEqual([question.keep, question.confirm], ['Close, sessions go on', 'Close and stop them']);
  assert.match(question.back, /^The next start shows the sessions again\. Tasks do not come back\.$/);

  const alone = await make({ goesOn, sessions: { a: { kept: true } }, signals: { a: sig({ needsYou: true }) } }).ask();
  assert.deepEqual([alone.intro, alone.sessions, alone.lines], ['', [], []]);
});

test('sessions that go on and rest are no reason to ask; before a restart none is', async () => {
  const kept = { goesOn: () => true, sessions: { a: {}, t: { isPlainTerminal: true, pty: { pid: 10 } } }, sample: sampleOf(proc(10, 1, 'bash.exe')) };
  assert.equal(await make({ ...kept, signals: { a: sig() } }).ask(), null);
  assert.equal(await make({ ...kept, signals: { a: sig({ busy: true }) } }).ask({ what: 'restart' }), null);
  const tasks = [{ label: 'one', projectPath: '/work/harbor' }];
  const restart = await make({ ...kept, signals: { a: sig({ busy: true }) }, tasks }).ask({ what: 'restart' });
  assert.deepEqual([restart.keep, restart.confirm, restart.goesOn, restart.sessions], ['Stop and restart', null, undefined, []]);
  assert.match(restart.back, /^The other sessions go on\./);
  // One that only rests must not end with the task.
  assert.equal((await make({ ...kept, signals: { a: sig() }, tasks }).ask()).keep, 'Close, sessions go on');
});

test('the button says what happens', async () => {
  const working = make({ sessions: { a: {} }, signals: { a: sig({ busy: true }) } });
  assert.equal((await working.ask()).confirm, 'Stop and quit');
  assert.equal((await working.ask({ what: 'restart' })).confirm, 'Stop and restart');
  const text = await make().ask({}, ['plan.md']);
  assert.equal(text.confirm, 'Lose the text and quit');
  assert.equal(text.back, 'Unsaved text does not come back.');
});

test('a name is one line of limited length, and a source that fails hides no other', async () => {
  const h = make({
    sessions: { a: {} }, signals: { a: sig({ busy: true }) }, titles: { a: 'one\n\u202etwo\x1b ' + 'x'.repeat(500) },
    tasks: null, runs: ['Nightly'],
  });
  const question = await h.ask();
  assert.match(question.sessions[0].name, /^one two x+…$/);
  assert.equal(question.sessions[0].name.length, 120);
  assert.deepEqual(question.lines, ['Schedule running: Nightly']);
  assert.equal(h.warned.length, 1);
});

test('text at a prompt that was not sent is a reason to ask, unless its session goes on without the app', async () => {
  const h = make({ sessions: { a: {}, b: {} }, signals: { a: sig({ unsent: true }), b: sig() }, titles: { a: 'Paint the pier' } });
  assert.deepEqual((await h.ask()).sessions, [{ id: 'a', name: 'Paint the pier', does: 'has text at its prompt that was not sent' }]);
  assert.match((await h.ask()).back, /Text that was not sent does not come back\.$/);
  assert.match((await h.ask({}, ['plan.md'])).back, /Text that was not saved or not sent does not come back\.$/);
  const on = make({ sessions: { a: {} }, signals: { a: sig({ unsent: true }) }, goesOn: () => true });
  assert.equal(await on.ask(), null);
});

test('text that was not sent is said beside what the session does, and of those that only one of the two answers ends', async () => {
  const h = make({ sessions: { a: {} }, signals: { a: sig({ unsent: true, work: { agents: 1, list: [] } }) } });
  assert.equal((await h.ask()).sessions[0].does, 'works in the background, and has text at its prompt that was not sent');
  const both = make({ sessions: { a: {}, b: {} }, signals: { a: sig({ unsent: true, needsYou: true }), b: sig({ busy: true }) } });
  assert.deepEqual((await both.ask()).sessions.map((s) => s.id), ['b', 'a'], 'what waits comes last');
  const kept = (unsent) => make({ sessions: { a: { claude: 1 }, b: {} }, signals: { a: sig({ busy: true }), b: sig({ unsent }) }, goesOn: () => true }).ask();
  assert.match((await kept(true)).back, /Those that you stop lose text at a prompt that was not sent\.$/);
  assert.equal((await kept(false)).back, 'The next start shows the sessions again.');
});
