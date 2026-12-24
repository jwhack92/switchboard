'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { noteOf, isSame, recordOf } = require('../kept-note');

const session = () => ({
  pty: { position: 5 }, exited: false, outputBuffer: ['secret output'], realSessionId: 'new', priorIds: ['old'], isPlainTerminal: false,
  projectPath: 'C:\\harbor', projectFolder: 'C--harbor', terminalKind: { shell: 'bash' }, hostToken: 'tag', worktreeLaunch: true, _openedAt: 100,
  _cliBusy: true, _busySince: 200, _titleBusy: true, _titleText: 'Paint the boat', altScreen: true, inputModes: [null, '2004'],
  sig: { busy: false, busySinceMs: null, needsYou: true, needsYouSinceMs: 300, movedOn: false, enterAtMs: 250, turn: { id: 'x' }, enterTimer: {} },
  _asked: new Set(['May I?']), away: { doneAt: 1, waitAt: 2, startedAt: null, workedMs: 3, stoppedAt: 0, seenAt: 4, toldAt: 5, waits: true },
  _scheduleRun: { id: 'run', scheduleId: 'plan', state: 'waiting', seen: 'waiting', isNew: false, look: 9, timer: {} },
  mcpServer: { port: 4001, authToken: 'token' }, _cli: { pid: 77, status: 'waiting', on: 'newer' }, knownJsonlFiles: new Set(['a.jsonl', 'b.jsonl']),
  cloud: { takeOver: 'c1' }, takesOver: 'new', startedWith: { model: 'opus' }, leftIds: ['x'], leftByResume: ['old'], rekeyedAtMs: 50, movedTo: { id: 'next', sinceMs: 60, isNew: true },
});

test('kept note: what a session needs comes back from its note, over JSON', () => {
  const note = JSON.parse(JSON.stringify(noteOf('new', session(), { at: 5, now: 1000 })));
  assert.deepEqual([note.id, note.at, note.savedAt, note.cliPid, note.known], ['new', 5, 1000, 77, 2]);
  assert.deepEqual(note.secret, { hostToken: 'tag', mcp: { port: 4001, authToken: 'token' } });
  assert.doesNotMatch(JSON.stringify({ ...note, secret: null }), /tag|token/);
  assert.deepEqual(note.run, { id: 'run', scheduleId: 'plan', state: 'waiting', seen: 'waiting', isNew: false });
  assert.doesNotMatch(JSON.stringify(note), /secret output/);
  const record = recordOf(note);
  const was = session();
  for (const name of ['realSessionId', 'priorIds', 'projectPath', 'projectFolder', 'terminalKind', 'hostToken', 'worktreeLaunch', '_openedAt', '_cliBusy', '_busySince', '_titleBusy', '_titleText', 'altScreen', 'inputModes', '_asked', 'away', 'cloud', 'takesOver', 'startedWith', 'leftIds', 'leftByResume', 'rekeyedAtMs', 'movedTo']) {
    assert.deepEqual(record[name], was[name], name);
  }
  assert.deepEqual([record.cliPid, record.cliOn], [77, 'newer']);
  assert.deepEqual([record.sig.needsYou, record.sig.needsYouSinceMs, record.sig.movedOn, record.sig.enterAtMs, record.sig.turn, record.sig.enterTimer], [true, 300, false, 250, null, null]);
});

test('kept note: the time and the place in the output alone make no new note', () => {
  const one = noteOf('new', session(), { at: 5, now: 1 });
  assert.equal(isSame(one, noteOf('new', session(), { at: 9, now: 2 })), true);
  assert.equal(isSame(one, noteOf('newer', session(), { at: 5, now: 1 })), false);
  assert.equal(isSame(one, noteOf('new', { ...session(), _titleBusy: false }, { at: 5, now: 1 })), false);
  assert.equal(isSame(null, one), false);
});

test('kept note: a plain terminal has little to say, and what is no note gives no record', () => {
  const note = noteOf('t1', { projectPath: '/harbor', isPlainTerminal: true });
  assert.equal(recordOf(note).isPlainTerminal, true);
  for (const bad of [null, {}, { v: 2, id: 'a', projectPath: '/x' }, { v: 1, id: 3, projectPath: '/x' }, { v: 1, id: 'a' }]) assert.equal(recordOf(bad), null);
});
