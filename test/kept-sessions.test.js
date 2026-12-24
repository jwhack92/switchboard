'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createKeptSessions, NOTE_MS, READY_MS, AGAIN_MS } = require('../kept-sessions');
const { handTimers } = require('../test-support/holder-parts');

/** A terminal as terminal-holder-client.js gives it. */
function heldTerminal() {
  const calls = [];
  return { calls, position: 0, note: null, kill() { calls.push('kill'); }, setNote(note) { this.note = note; calls.push(note); return true; } };
}

function parts({ on = true, ending = false, state = { state: 'ready' }, dir = 'no such folder' } = {}) {
  const p = { asked: [], sessions: new Map(), timers: handTimers(), lines: [], on, ending, state, troubles: [], dir };
  p.pty = { spawn: () => { throw new Error('this one ends with the app'); } };
  p.client = {
    ready: () => { p.asked.push('ready'); return Promise.resolve(p.state); },
    spawn: (...args) => { p.asked.push(['spawn', ...args]); return heldTerminal(); },
    onStarted: (terminal, tell) => p.asked.push(['started', terminal, tell]),
    endAll: async () => { p.asked.push('end all'); }, find: async () => p.state,
    clear: async () => { p.asked.push('clear'); },
    place: { prepare: async () => p.asked.push('prepare'), clean: async ({ all }) => { p.asked.push(`clean ${all}`); return ['old']; } }, leave: async () => { p.asked.push('leave'); },
  };
  p.kept = createKeptSessions({
    dir: p.dir, stopsDir: 'stops', log: { info: (l) => p.lines.push(l), warn: (l) => p.lines.push(l) }, pty: p.pty,
    onStarted: (terminal, tell) => p.asked.push(['started here', terminal, tell]),
    isOn: () => p.on, isEnding: () => p.ending, sessions: () => p.sessions,
    idOf: (session) => [...p.sessions].find(([, one]) => one === session)?.[0] ?? null,
    onTrouble: (trouble) => p.troubles.push(trouble),
    onHolder: 'told which process it is',
    makeClient: ({ onHolder }) => { p.asked.push('made'); p.onHolder = onHolder; return p.client; },
    setTimer: p.timers.setTimer, clearTimer: p.timers.clearTimer,
  });
  return p;
}

const open = async (p, id) => {
  const terminal = (await p.kept.starter()).spawn('claude', ['--resume', id], {});
  const session = { pty: terminal, projectPath: '/harbor', outputBuffer: [] };
  p.sessions.set(id, session);
  return session;
};

test('kept sessions: with the setting off nothing is made, started or looked for', async () => {
  const p = parts({ on: false });
  assert.equal(await p.kept.starter(), p.pty);
  const terminal = {};
  p.kept.onStarted(terminal, null);
  const session = { pty: terminal };
  p.sessions.set('s', session);
  p.kept.touch(session);
  p.kept.touchAll();
  p.kept.saveNote(session);
  assert.equal(p.kept.isKept(session), false);
  assert.deepEqual(p.asked, [['started here', terminal, null]]);
  assert.deepEqual(p.timers.made, []);
});

test('kept sessions: with it on a terminal is started by the process that stays, and its start is asked there', async () => {
  const p = parts();
  const session = await open(p, 's');
  assert.deepEqual(p.asked, ['made', 'ready', ['spawn', 'claude', ['--resume', 's'], {}]]);
  assert.equal(p.onHolder, 'told which process it is');
  assert.equal(p.kept.isKept(session), true);
  p.kept.onStarted(session.pty, 'tell');
  assert.deepEqual(p.asked.at(-1), ['started', session.pty, 'tell']);
});

test('kept sessions: when it is not to be had, or the app ends, the terminal is one of the app', async () => {
  for (const state of ['in-use', 'other-version', 'no-answer', 'failed']) {
    const p = parts({ state: { state } });
    assert.equal(await p.kept.starter(), p.pty, state);
  }
  const ending = parts({ ending: true });
  assert.equal(await ending.kept.starter(), ending.pty);
  assert.deepEqual(ending.asked, []);
});

test('kept sessions: a start that takes too long is not waited for', async () => {
  const p = parts();
  p.client.ready = () => new Promise(() => {});
  const starter = p.kept.starter();
  await new Promise((resolve) => setImmediate(resolve));
  p.timers.run(READY_MS);
  assert.equal(await starter, p.pty);
});

test('kept sessions: after one that was not to be had the next start waits only a moment, until it is there', async () => {
  const p = parts({ state: { state: 'no-answer', reason: 'x' } });
  assert.equal(p.kept.isUnsure(), false);
  await p.kept.starter();
  assert.equal(p.kept.isUnsure(), true, 'sessions of before may still run');
  let answer;
  p.client.ready = () => new Promise((resolve) => { answer = resolve; });
  for (let i = 0; i < 2; i++) {
    const starter = p.kept.starter();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(p.timers.waiting(READY_MS).length, 0);
    p.timers.run(AGAIN_MS);
    assert.equal(await starter, p.pty);
  }
  assert.equal(p.kept.trouble().state, 'no-answer', 'and not that it is late');
  answer({ state: 'ready' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([p.kept.trouble(), p.kept.isUnsure()], [null, false], 'an answer nobody waited for counts too');
  p.client.ready = () => Promise.resolve({ state: 'ready' });
  assert.notEqual(await p.kept.starter(), p.pty);
});

test('kept sessions: the note is written when it says something new, a moment later and once for many pieces of output', async () => {
  const p = parts();
  const session = await open(p, 's');
  p.kept.saveNote(session);
  assert.equal(session.pty.note.id, 's');
  session.pty.position = 100;
  p.kept.touch(session);
  p.timers.run(NOTE_MS);
  assert.equal(session.pty.calls.length, 1, 'nothing new but the place');
  session._titleBusy = true;
  p.kept.touch(session);
  p.kept.touch(session);
  assert.equal(p.timers.waiting(NOTE_MS).length, 1);
  p.timers.run(NOTE_MS);
  assert.deepEqual([session.pty.calls.length, session.pty.note._titleBusy, session.pty.note.at], [2, true, 100]);
  p.sessions.delete('s');
  p.sessions.set('s2', session);
  p.kept.touchAll();
  p.timers.run(NOTE_MS);
  assert.equal(session.pty.note.id, 's2', 'under the id it has now');
  session.exited = true;
  session._titleBusy = false;
  p.kept.saveNote(session);
  assert.equal(session.pty.calls.length, 3);
});

test('kept sessions: a kill reaches the terminal once for each time it is asked for', async () => {
  const session = await open(parts(), 's');
  session.pty.kill();
  assert.deepEqual(session.pty.calls, ['kill']);
});

test('kept sessions: at a quit they go on with a note that is up to date, or end when the user says so or has turned it off', async () => {
  const p = parts();
  const session = await open(p, 's');
  const own = { pty: {} };
  assert.deepEqual([p.kept.goesOn(session), p.kept.goesOn(own), p.kept.leaving()], [true, false, null]);
  p.asked = [];
  const goesOn = p.kept.quit();
  assert.deepEqual([goesOn(session), goesOn(own), session.pty.note.id, p.asked], [true, false, 's', ['leave']]);
  await p.kept.leaving();

  for (const [on, ends] of [[true, true], [false, false]]) {
    const q = parts();
    const one = await open(q, 's');
    q.on = on;
    assert.equal(q.kept.goesOn(one), on);
    q.asked = [];
    assert.equal(q.kept.quit({ ends })(one), false);
    assert.deepEqual(q.asked, ['end all', 'leave']);
  }
  const off = parts({ on: false });
  off.kept.quit();
  assert.deepEqual([off.asked, off.kept.leaving()], [[], null]);
});

test('kept sessions: what is wrong is told once it is, and once it is over', async () => {
  const p = parts({ state: { state: 'in-use' } });
  assert.equal(await p.kept.starter(), p.pty, 'the terminal then ends with the app');
  assert.deepEqual([p.troubles, p.kept.trouble()], [[{ state: 'in-use', count: 0, isOn: true }], { state: 'in-use', count: 0, isOn: true }]);
  p.state = { state: 'ready' };
  await p.kept.starter();
  await p.kept.starter();
  assert.deepEqual(p.troubles.slice(1), [null]);
});

test('kept sessions: those of an older version are told of also with the setting off, and can be ended', async () => {
  const p = parts({ on: false, state: { state: 'other-version', count: 3, terminals: [] } });
  await p.kept.find();
  assert.deepEqual(p.troubles, [{ state: 'other-version', count: 3, isOn: false }]);
  assert.equal(p.kept.isUnsure(), true);
  await p.kept.endOlder();
  await p.kept.endOlder();
  assert.deepEqual(p.asked.filter((what) => what === 'end all'), ['end all']);
  assert.deepEqual([p.troubles.at(-1), p.kept.isUnsure()], [null, false]);
  const none = parts({ on: false, state: { state: 'failed', reason: 'x' } });
  await none.kept.find();
  assert.deepEqual(none.troubles, [], 'nobody wants anything of it');
});

test('kept sessions: the copy to run from is made ahead of time, old ones go, and with the setting off all', async () => {
  const p = parts();
  await p.kept.tidy();
  assert.deepEqual(p.asked, ['made', 'prepare', 'clean false']);
  const off = parts({ on: false });
  await off.kept.tidy();
  assert.deepEqual(off.asked, [], 'it was never on: nothing is touched');
  const over = parts({ on: false, dir: __dirname });
  await over.kept.tidy();
  assert.deepEqual(over.asked, ['made', 'clear', 'clean true']);
  const closing = parts({ ending: true, dir: __dirname });
  await closing.kept.tidy();
  assert.deepEqual(closing.asked, [], 'an app that is closing leaves it to the next start');
});
