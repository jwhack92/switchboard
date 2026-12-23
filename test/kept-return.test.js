'use strict';
// kept-return.js: sessions that went on without the app are there again, as if the app had never been away.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { createKeptReturn, LIMIT_MS, GIVE_UP_MS, AGAIN_MS, CLICK_MS } = require('../kept-return');
const { createSessionHandover } = require('../session-handover');
const { keepOutput, sizeMark, notedSizes } = require('../output-tail');
const { noteSize } = require('../resize-redraw');
const { noteOf } = require('../kept-note');
const { handTimers, quiet } = require('../test-support/holder-parts');

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };

/** A terminal as terminal-holder-client.js attaches one: what it printed comes once somebody listens. */
class Held extends EventEmitter {
  constructor(from) { super(); Object.assign(this, { position: from, cols: 100, rows: 30, sizes: [] }); }
  onData(listener) { this.on('data', listener); }
  onExit(listener) { this.on('exit', listener); }
  keepEnd() { this.end = 'kept'; }
  endSeen() { this.end = 'seen'; }
  say(text) { this.position += Buffer.byteLength(text); this.emit('data', text); }
}

function parts({ left = true } = {}) {
  const p = { sessions: new Map(), terminals: [], held: new Map(), told: [], owners: new Map(), read: [], resumed: [], timers: handTimers(), clock: 5000, cli: () => {}, ends: [], servers: [], unsure: false, unreached: [] };
  const handover = createSessionHandover();
  p.handover = handover;
  p.listenTo = (id, session, terminal) => {
    terminal.onData((data) => { p.told.push([id, data]); keepOutput(session, data, 256 * 1024); handover.note(session, data); });
    terminal.onExit((exit) => { session.exited = true; p.ends.push([id, exit]); p.sessions.delete(id); });
  };
  p.kept = {
    mayHaveLeft: () => left,
    find: () => p.finding || Promise.resolve({ state: 'ready', terminals: p.terminals }),
    takeOver: async (key) => p.held.get(key) || null,
    isUnsure: () => p.unsure, trouble: () => ({ state: 'no-answer' }),
  };
  p.back = createKeptReturn({
    kept: p.kept, sessions: p.sessions, handover, listenTo: p.listenTo, home: '/home', projectsDir: '/projects', maxBuffer: 256 * 1024, log: quiet,
    makeRecord: (pty, fields) => ({ pty, exited: false, outputBuffer: [], outputBufferSize: 0, ...fields }),
    signals: { noteSpawn() {} }, cliStatus: { whenRead: async () => p.cli() }, runs: { resume: (_session, run) => p.resumed.push(run.id) },
    idOf: (session) => [...p.sessions].find(([, one]) => one === session)?.[0] ?? null,
    registry: { setOwner: (id, windowId) => p.owners.set(id, windowId) },
    takeBackIde: async (id, _session, known) => { p.servers.push([id, known.port]); },
    onRead: ({ finished }) => p.read.push(finished), isUnreached: (id) => p.unreached.includes(id),
    now: () => p.clock, setTimer: p.timers.setTimer, clearTimer: p.timers.clearTimer,
    readFolder: async () => (at) => new Set(at > 100 ? ['old.jsonl', 'newer.jsonl'] : ['old.jsonl']),
  });
  /** A session whose terminal printed `before` with the app there and `after` without it. */
  p.leave = (id, { before = '', after = '', session = {}, screen = null, gap = false, note, exit = null, savedAt = 50 } = {}) => {
    const at = Buffer.byteLength(before);
    const from = screen && !gap ? screen.at : 0;
    const next = at + Buffer.byteLength(after);
    const terminal = new Held(from);
    const saved = note === undefined ? noteOf(id, { projectPath: '/harbor', projectFolder: '-harbor', ...session }, { at, now: savedAt }) : note;
    p.terminals.push({ key: `key-${id}`, pid: 1, cols: 100, rows: 30, note: saved, from: 0, next, startedAt: 7, exit });
    p.held.set(`key-${id}`, { terminal, screen, from, gap });
    terminal.play = () => {
      if (!screen && before) terminal.say(before);
      if (after) terminal.say(after);
      if (exit) terminal.emit('exit', exit);
    };
    return terminal;
  };
  return p;
}

const come = async (p) => {
  const started = p.back.start();
  await settle();
  for (const { terminal } of p.held.values()) terminal.play();
  await started;
};

test('coming back: with nothing left by an earlier run nothing is asked, and nobody waits', () => {
  const p = parts({ left: false });
  p.kept.find = () => { throw new Error('nobody is to be asked'); };
  assert.equal(p.back.start(), null);
  assert.equal(p.back.waitFor('s'), null);
  assert.deepEqual(p.back.ids(), []);
});

test('coming back: what was printed before the note is not told again, what came after it is, and the text is there once', async () => {
  const p = parts();
  const terminal = p.leave('s', { before: 'one ', after: 'two ', session: { sessionSlug: 'slug', _cliBusy: true } });
  await come(p);
  const session = p.sessions.get('s');
  assert.equal(session.pty, terminal);
  assert.equal(session.sessionSlug, 'slug');
  assert.equal(session._cliBusy, true);
  assert.equal(session.rendererAttached, false);
  assert.deepEqual(p.told, [['s', 'two ']]);
  assert.equal(p.handover.textOf(session), 'one two ');
  terminal.say('three');
  assert.deepEqual(p.told[1], ['s', 'three']);
  assert.equal(p.handover.textOf(session), 'one two three');
});

test('coming back: a stored screen stands for all before it', async () => {
  const p = parts();
  p.leave('s', { before: 'one two ', after: 'three', screen: { at: 8, data: 'SCREEN ' } });
  await come(p);
  assert.equal(p.handover.textOf(p.sessions.get('s')), 'SCREEN three');
  assert.deepEqual(p.told, [['s', 'three']]);
});

test('coming back: a page that opens it later is told the size its text was made for, and each one since', async () => {
  const p = parts();
  p.leave('s', { before: 'one ', after: 'two ', screen: { at: 4, data: 'SCREEN ' } });
  await come(p);
  const session = p.sessions.get('s');
  const then = sizeMark(100, 30);
  const sent = () => p.handover.attach(session).map(([text]) => text).join('');
  assert.equal(sent(), `${then}SCREEN two \x1b[?25l`, 'the first page');
  p.handover.isIn(session, session.given.round);
  noteSize(session, 100, 30); // the page has the same size: no other one
  noteSize(session, 140, 50);
  keepOutput(session, 'three', 1000);
  p.handover.note(session, 'three');
  assert.equal(sent(), `${then}SCREEN two ${sizeMark(140, 50)}three\x1b[?25l`, 'a page that is loaded again');
  assert.equal(session.outputBufferSize, session.outputBuffer.join('').length);
});

test('coming back after the app was killed: each part of the text comes with the size it was printed at', async () => {
  const p = parts();
  const [one, two, three] = ['\u6e2f one ', '\x1b[3', '1mtwo '];
  const at = Buffer.byteLength(one);
  // The second came in the middle of a color that two pieces have, the last where nothing was printed since.
  const sizesAt = [[0, 90, 20], [at, 70, 25], [at + 4, 120, 40], [at + 8, 80, 30], [99, 100, 30], ['x', 1, 1], [3, 0, 0]];
  const terminal = p.leave('s', { before: one, after: two + three, session: { sizesAt } });
  terminal.play = () => { terminal.say(one); terminal.say(two); terminal.say(three); };
  await come(p);
  const session = p.sessions.get('s');
  const text = p.handover.attach(session).map(([data]) => data).join('');
  assert.equal(text, `${sizeMark(90, 20)}\u6e2f one ${sizeMark(70, 25)}\x1b[31m${sizeMark(120, 40)}two${sizeMark(80, 30)} \x1b[?25l`);
});

test('the sizes of a terminal that outlives the app are in its note, with where they came', () => {
  const session = { outputBuffer: [], outputBufferSize: 0, pty: { position: 0 } };
  noteSize(session, 80, 24);
  noteSize(session, 90, 24); // nothing was printed at the one before
  session.pty.position = 500;
  noteSize(session, 90, 24);
  noteSize(session, 100, 30);
  assert.deepEqual(noteOf('s', session).sizesAt, [[0, 90, 24], [500, 100, 30]]);
  for (let i = 0; i < 80; i++) { session.pty.position++; noteSize(session, 100 + i, 40); }
  assert.equal(session.sizesAt.length, 50);
  const other = { outputBuffer: [], outputBufferSize: 0, pty: {} };
  noteSize(other, 80, 24);
  assert.equal(other.sizesAt, undefined, 'one that ends with the app has no note');
});

test('killed twice, and the size changed just before the first time: the one it has now comes after those in the note', async () => {
  const p = parts();
  p.leave('s', { before: 'one ', after: 'two ', session: { sizesAt: [[0, 80, 24], [4, 120, 40]] } }); // it has 100 x 30
  await come(p);
  const { sizesAt } = p.sessions.get('s');
  const again = notedSizes(sizesAt, 0);
  again.put('one ', 4);
  assert.equal(again.put('two ', 8, 'one ') + again.put('three', 13, 'two '), `${sizeMark(100, 30)}two three`);
});

test('coming back after a new size in a long copy: the size comes after it, and it is read at once', () => {
  const begun = 'text \x1b]52;c;';
  for (const end of ['\x07', '\x1b\\']) {
    const letters = 'A'.repeat(100_000);
    const sizes = notedSizes([[0, 80, 24], [begun.length + 10, 100, 30]], 0);
    const all = begun.length + letters.length + end.length + 4;
    const began = performance.now();
    const text = sizes.put(begun, begun.length) + sizes.put(`${letters}${end}\u6e2fx`, all, begun);
    assert.ok(performance.now() - began < 1000, 'main stands still meanwhile');
    assert.equal(text, `${begun}${letters}${end}${sizeMark(100, 30)}\u6e2fx`);
  }
});

test('coming back: a terminal that printed nothing meanwhile is there without a word of it', async () => {
  const p = parts();
  p.leave('s', { before: 'done', screen: { at: 4, data: 'done' } });
  await come(p);
  assert.equal(p.back.waitFor('s'), null);
  assert.equal(p.handover.textOf(p.sessions.get('s')), 'done');
});

test('coming back: only the transcripts older than the note are known, so a /clear from the time between is found', async () => {
  const p = parts();
  p.leave('early', { savedAt: 50 });
  p.leave('late', { savedAt: 500 });
  await come(p);
  assert.deepEqual([...p.sessions.get('early').knownJsonlFiles], ['old.jsonl']);
  assert.deepEqual([...p.sessions.get('late').knownJsonlFiles], ['old.jsonl', 'newer.jsonl']);
});

test('coming back: a screen with a hole after it is no beginning; what the program has switched on is said again', async () => {
  const p = parts();
  p.leave('s', { before: '', after: 'row 9', screen: { at: 5, data: 'hello' }, gap: true, session: { altScreen: true, inputModes: [null, '2004'] } });
  await come(p);
  assert.equal(p.handover.textOf(p.sessions.get('s')), '\x1b[?1049hrow 9\x1b[?2004h');
  assert.deepEqual(p.sessions.get('s').outputBuffer, [sizeMark(100, 30), 'row 9']);
});

test('coming back: one that ended meanwhile takes the way of every end, and its window can show it, once', async () => {
  const p = parts();
  p.leave('gone', { before: 'a ', after: 'b', exit: { exitCode: 3, endedAt: 4000 } });
  p.leave('here', { before: 'c' });
  await come(p);
  assert.deepEqual(p.ends.map(([id, { exitCode }]) => [id, exitCode]), [['gone', 3]]);
  assert.deepEqual(p.back.ids(), ['gone', 'here']);
  p.back.show(7, ['gone', 'here']);
  assert.deepEqual([...p.owners], [['here', 7]]);
  const { ended } = p.back.take(7);
  assert.deepEqual(ended.map((e) => [e.sessionId, e.history, e.exitCode, e.at, e.cols]), [['gone', 'a b', 3, 4000, 100]]);
  assert.equal(p.back.take(7), null);
  assert.equal(p.back.take(8), null);
});

test('coming back: an end is let go of when its window has it, or when no window will ask for it, and not before', async () => {
  const p = parts();
  const end = { exitCode: 0, endedAt: 4000 };
  const [first, second, nobodys, runs] = [p.leave('one', { exit: end }), p.leave('two', { exit: end }), p.leave('none', { exit: end }), p.leave('runs')];
  const stopped = p.leave('stopped', { exit: end, session: { stopRequested: true } });
  await come(p);
  assert.deepEqual([first, second, nobodys, stopped, runs].map((term) => term.end), ['kept', 'kept', 'kept', 'seen', undefined]);
  p.back.show(1, ['one', 'runs']);
  p.back.show(2, ['two']);
  p.back.take(1);
  assert.deepEqual([first, second, nobodys].map((term) => term.end), ['seen', 'kept', 'seen']);
  p.back.take(2);
  assert.equal(second.end, 'seen');
});

test('coming back: one that got a new id meanwhile is in the window it was in, and on screen there', async () => {
  const p = parts();
  p.leave('old', { before: 'a' });
  await come(p);
  const session = p.sessions.get('old');
  p.sessions.delete('old'); // session-transitions.js has read its transcripts
  p.sessions.set('new', session);
  assert.deepEqual(p.back.ids(), ['old'], 'the record knows it by this one');
  p.back.show(7, ['old']);
  assert.deepEqual([...p.owners], [['new', 7]]);
  assert.deepEqual(['old', 'other', null].map(p.back.idNow), ['new', 'other', null]);
});

test('coming back: one the user had stopped is not shown as ended', async () => {
  const p = parts();
  p.leave('s', { session: { stopRequested: true }, exit: { exitCode: 0, endedAt: 4000 } });
  await come(p);
  p.back.show(1, ['s']);
  assert.deepEqual(p.back.take(1), { ended: [] });
});

test('coming back: without a note it is a plain terminal in the home folder, under a name of its own', async () => {
  const p = parts();
  p.leave('x', { note: null, after: 'text' });
  await come(p);
  const session = p.sessions.get('key-x');
  assert.equal(session.isPlainTerminal, true);
  assert.equal(session.projectPath, '/home');
});

test('coming back: a session gets the server its program looks for; one that has ended does not', async () => {
  const p = parts();
  const session = { mcpServer: { port: 4100, authToken: 'secret' } };
  p.leave('s', { session });
  p.leave('gone', { session: { mcpServer: { port: 4200, authToken: 'secret' } }, exit: { exitCode: 0, endedAt: 1 } });
  p.leave('none');
  await come(p);
  assert.deepEqual(p.servers, [['s', 4100]]);
});

test('coming back: the run of a schedule goes on', async () => {
  const p = parts();
  p.leave('s', { session: { _scheduleRun: { id: 4, scheduleId: 2, state: 'running' } } });
  await come(p);
  assert.deepEqual(p.resumed, [4]);
});

test('coming back: a turn that ended meanwhile ended then and not now; one that waits for an answer is no finished one', async () => {
  const p = parts();
  p.leave('done');
  p.leave('waits');
  p.leave('older');
  p.cli = () => {
    Object.assign(p.sessions.get('done'), { away: { doneAt: 5000, stoppedAt: 5000, workedMs: 1500 }, _cli: { at: 4000 } });
    Object.assign(p.sessions.get('waits'), { away: { doneAt: 5000, workedMs: 0 }, sig: { needsYou: true } });
    Object.assign(p.sessions.get('older'), { away: { doneAt: 3000, workedMs: 0 } });
  };
  await come(p);
  await settle();
  assert.deepEqual(p.read, [['done']]);
  assert.deepEqual(p.sessions.get('done').away, { doneAt: 4000, stoppedAt: 4000, workedMs: 500 });
});

test('coming back: a question that was asked meanwhile was asked then, and one from before the quit keeps its time', async () => {
  const p = parts();
  p.leave('new');
  p.leave('old');
  p.cli = () => {
    Object.assign(p.sessions.get('new'), { away: { doneAt: 5000, stoppedAt: 5000, workedMs: 1500, waitAt: 5000 }, sig: { needsYou: true, needsYouSinceMs: 5000 }, _cli: { at: 4000 } });
    Object.assign(p.sessions.get('old'), { away: { doneAt: 900, workedMs: 0, waitAt: 1000 }, sig: { needsYou: true, needsYouSinceMs: 1000 }, _cli: { at: 990 } });
  };
  await come(p);
  await settle();
  const [fresh, old] = ['new', 'old'].map((id) => p.sessions.get(id));
  assert.deepEqual(fresh.away, { doneAt: 4000, stoppedAt: 4000, workedMs: 500, waitAt: 4000 });
  assert.equal(fresh.sig.needsYouSinceMs, 4000);
  assert.deepEqual([old.away.waitAt, old.sig.needsYouSinceMs], [1000, 1000]);
  assert.deepEqual(p.read, [[]]);
});

test('coming back: a session that ended meanwhile says when', async () => {
  const p = parts();
  p.leave('s', { exit: { exitCode: 3, signal: 0, endedAt: 4200 } });
  let session;
  p.cli = () => {};
  const { set } = p.sessions;
  p.sessions.set = function (id, one) { session = one; return set.call(this, id, one); };
  await come(p);
  assert.equal(session.endedAtMs, 4200);
  assert.equal(p.ends.length, 1);
});

test('coming back: a turn that ended before the quit and that nobody had looked at is still not looked at', async () => {
  const p = parts();
  p.leave('unseen', { session: { away: { doneAt: 3000, stoppedAt: 3000, seenAt: 2000 } } });
  p.leave('seen', { session: { away: { doneAt: 3000, seenAt: 3500 } } });
  p.leave('works', { session: { away: { doneAt: 3000, seenAt: 2000, startedAt: 4000 } } });
  p.cli = () => { p.sessions.get('unseen')._cli = { at: 2900 }; };
  await come(p);
  await settle();
  assert.deepEqual(p.read, [['unseen']]);
  assert.equal(p.sessions.get('unseen').away.doneAt, 3000, 'main saw that end itself');
});

test('coming back: the first window does not wait for ever, and a session is not started while it may still come', async () => {
  const p = parts();
  let answer;
  p.finding = new Promise((resolve) => { answer = resolve; });
  const started = p.back.start();
  p.timers.run(LIMIT_MS);
  await started;
  assert.equal(p.back.isBusy(), true);
  let waited = false;
  p.back.waitFor('s').then(() => { waited = true; });
  await settle();
  assert.equal(waited, false);
  const terminal = p.leave('s', { before: 'one', after: ' two' });
  answer({ state: 'ready', terminals: p.terminals });
  await settle();
  assert.equal(waited, false);
  terminal.play();
  await settle();
  assert.equal(waited, true);
  assert.equal(p.back.isBusy(), false);
  assert.equal(p.back.waitFor('s'), null);
  assert.equal(p.handover.textOf(p.sessions.get('s')), 'one two');
});

test('coming back: a process that never answers does not keep the user from starting sessions', async () => {
  const p = parts();
  p.leave('s', { before: 'one' });
  p.leave('mute', { before: 'one' });
  p.kept.takeOver = async (key) => (key === 'key-mute' ? new Promise(() => {}) : p.held.get(key));
  const started = p.back.start();
  await settle();
  p.timers.run(LIMIT_MS);
  await started;
  const waits = ['s', 'mute', 'new'].map((id) => p.back.waitFor(id));
  assert.ok(waits.every(Boolean));
  p.timers.run(GIVE_UP_MS);
  await Promise.all(waits);
  assert.equal(p.back.isBusy(), false);
  assert.deepEqual(['s', 'mute', 'new'].map((id) => p.back.waitFor(id)), [null, null, null]);
  // What still comes goes to the window that has opened the session by now, and does not take it away.
  const session = p.sessions.get('s');
  session.rendererAttached = true;
  p.held.get('key-s').terminal.play();
  assert.equal(session.rendererAttached, true);
});

test('coming back: a process that did not answer is asked again, ever more seldom, and its sessions come back then', async () => {
  const p = parts();
  p.unsure = true;
  p.unreached = ['s'];
  p.finding = Promise.resolve({ state: 'no-answer', terminals: [] });
  await p.back.start();
  await settle();
  assert.equal(p.back.isBusy(), false, 'nothing waits for it');
  assert.equal(p.back.waitFor('new'), null);
  assert.deepEqual([p.back.outOfReach('new'), p.back.outOfReach('s')], [null, { kept: 'no-answer' }]);
  p.timers.run(AGAIN_MS);
  await settle();
  assert.equal(p.timers.waiting(2 * AGAIN_MS).length, 1);

  // A click looks at once, and does not wait for long.
  let answer;
  p.finding = new Promise((resolve) => { answer = resolve; });
  let waited = false;
  const click = p.back.waitFor('s').then(() => { waited = true; });
  await settle();
  p.timers.run(CLICK_MS);
  await click;
  assert.ok(waited && p.back.outOfReach('s'));

  const terminal = p.leave('s', { before: 'one', after: ' two' });
  p.unsure = false;
  answer({ state: 'ready', terminals: p.terminals });
  await settle();
  terminal.play();
  await settle();
  assert.equal(p.handover.textOf(p.sessions.get('s')), 'one two');
  assert.deepEqual([p.back.outOfReach('s'), p.back.waitFor('s'), p.read.length], [null, null, 1]);
  assert.equal(p.timers.waiting(4 * AGAIN_MS).length, 0, 'and it is not asked any more');
});

test('coming back: an answer that fails does not stop the start', async () => {
  const q = parts();
  q.finding = Promise.reject(new Error('broken'));
  await q.back.start();
  assert.equal(q.back.isBusy(), false);
});
