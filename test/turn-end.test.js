'use strict';
// Whether the turn of the main conversation is over although the program says that it works
// (turn-end.js), and what main tells of it. The lines are in the shape Claude Code 2.1.358
// wrote with a workflow, two workflows, an agent and a shell in the background.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTurnEnd, turnEndNow, createTurnsSeen, NO_LINE_MS } = require('../turn-end');
const { createSessionSignals } = require('../session-signals');

const NOW = Date.parse('2026-12-01T10:00:00.000Z');
const at = (seconds) => new Date(NOW + seconds * 1000).toISOString();
const line = (type, seconds, more) => ({ type, isSidechain: false, timestamp: at(seconds), ...more });

const prompt = (s, content = 'text', more = {}) => line('user', s, { message: { role: 'user', content }, ...more });
const answer = (s) => line('assistant', s, { message: { role: 'assistant', content: [{ type: 'text', text: 'text' }] } });
const result = (s) => prompt(s, [{ tool_use_id: 't1', type: 'tool_result', content: 'text' }]);
const end = (s, more = {}) => line('system', s, { subtype: 'turn_duration', durationMs: 1000, isMeta: false, ...more });
const queue = (operation, s) => ({ type: 'queue-operation', operation, timestamp: at(s) });
const stopped = (s) => prompt(s, [{ type: 'text', text: '[Request interrupted by user]' }]);
const command = (s) => line('system', s, { subtype: 'local_command', content: '<command-name>/context</command-name>' });
const said = (s) => line('system', s, { subtype: 'local_command', content: '<local-command-stdout>text</local-command-stdout>' });

/** When the last turn ended after these lines, in seconds, or null. */
function after(...lines) {
  const turn = createTurnEnd(NOW - 1000);
  for (const one of lines) turn.onLine(Buffer.from(typeof one === 'string' ? one : JSON.stringify(one)));
  const ms = turn.endedMs();
  return ms === null ? null : (ms - NOW) / 1000;
}

test('a turn ends with its last line, also while a workflow or an agent goes on', () => {
  assert.equal(after(), null, 'nothing is known');
  assert.equal(after(prompt(1), answer(2), result(3), answer(4)), null);
  assert.equal(after(prompt(1), answer(2), end(3)), 3);
  assert.equal(after(prompt(1), answer(2), end(3, { pendingWorkflowCount: 1 })), 3);
  assert.equal(after(prompt(1), answer(2), end(3, { pendingBackgroundAgentCount: 1 })), 3);
  assert.equal(after(prompt(1), answer(2), stopped(3)), 3, 'stopped by the user: there is no other line');
});

test('what begins a turn ends that at once, also a turn that begins by itself', () => {
  for (const begins of [prompt(5), prompt(5, 'text', { isMeta: true }), prompt(5, '<task-notification>x', { origin: { kind: 'task-notification' } }),
    answer(5), result(5), queue('dequeue', 5), line('system', 5, { subtype: 'scheduled_task_fire' }), prompt(5, '[Request interrupted by user]')]) {
    assert.equal(after(prompt(1), end(3), begins), null, JSON.stringify(begins));
    assert.equal(after(prompt(1), end(3), begins, end(9)), 9);
  }
});

test('the times count, not the order: the line of the next turn can stand before the end of the last one', () => {
  assert.equal(after(prompt(1), queue('dequeue', 3.02), end(3)), null);
  assert.equal(after(prompt(1), end(3), answer(2)), 3);
});

test('a notice for an agent of the workflow goes in and out of the queue, and begins no turn', () => {
  assert.equal(after(end(3), queue('enqueue', 5)), 3);
  assert.equal(after(end(3), queue('enqueue', 5), queue('enqueue', 6), queue('remove', 7), queue('remove', 8)), 3);
  assert.equal(after(end(3), queue('enqueue', 5), queue('remove', 7), queue('enqueue', 8), queue('dequeue', 8)), null);
});

test('what is no part of a turn changes nothing', () => {
  for (const other of [queue('popAll', 5), line('system', 5, { subtype: 'away_summary' }), line('system', 5, { subtype: 'compact_boundary' }), line('attachment', 5),
    prompt(5, 'text', { isCompactSummary: true }), prompt(5, '<local-command-caveat>x', { isMeta: true }), { ...answer(5), isSidechain: true },
    { ...prompt(5), isSidechain: true }, { type: 'user', message: { content: 'x' } }, '{"type":"user"', 'null']) assert.equal(after(prompt(1), end(3), other), 3, JSON.stringify(other));
});

test('a command of the program itself begins no turn, and one that is a prompt does', () => {
  assert.equal(after(end(3), command(5)), null, 'nobody can tell yet');
  assert.equal(after(end(3), command(5), said(5)), 5, 'its Enter was before that');
  assert.equal(after(end(3), command(5), said(5), prompt(5, 'text', { isMeta: true })), 5, '/context tells Claude, too');
  assert.equal(after(end(3), prompt(5, '<command-name>/model</command-name>'), prompt(5, '<local-command-stdout>Set model</local-command-stdout>')), 5);
  assert.equal(after(end(3), prompt(5, '<command-message>mine</command-message>'), prompt(5, 'text', { isMeta: true }), said(6)), null);
  assert.equal(after(prompt(1), command(5), said(5)), null, 'in a running turn it ends nothing');
});

test('an end from before the program was started is not one of it', () => {
  assert.equal(after(prompt(-2000), end(-1500)), null);
});

test('the end counts only when it is later than all that can have begun a turn', () => {
  const now = (more) => turnEndNow({ endedMs: 100, nowMs: 200, ...more });
  assert.deepEqual([now({}), now({ enterMs: 99, promptMs: 99, busyMs: 99 })], [{ overMs: 100 }, { overMs: 100 }]);
  for (const later of [{ enterMs: 100 }, { promptMs: 100 }, { busyMs: 100 }, { busyMs: Infinity }]) assert.equal(now(later).isUnsure, true, JSON.stringify(later));
  assert.equal(turnEndNow({ endedMs: null, busyMs: 5, nowMs: 200 }), null);
});

test('what got no line in two minutes began no turn, and it is over since then only', () => {
  const at = (nowMs, more) => turnEndNow({ endedMs: 100, nowMs, ...more });
  const until = 300 + NO_LINE_MS;
  for (const last of [{ enterMs: 300 }, { promptMs: 300, enterMs: 200 }, { busyMs: 300 }]) {
    assert.deepEqual([at(until - 1, last), at(until, last)], [{ isUnsure: true, untilMs: until }, { overMs: until }], JSON.stringify(last));
  }
  assert.equal(at(1e15, { busyMs: Infinity }).isUnsure, true, 'nobody knows since when');
  assert.equal(turnEndNow({ endedMs: null, enterMs: 300, nowMs: 1e15 }), null, 'its line is there');
});

function rig(session = {}) {
  const h = { now: 1000, ended: null, changes: 0, timers: [] };
  h.session = { _openedAt: 0, ...session };
  h.signals = createSessionSignals({
    activeSessions: new Map([['a', h.session]]), stopStateOf: () => 'none', faults: () => [], onChange: () => { h.changes++; },
    now: () => h.now, setTimer: (run, ms) => { h.timers.push({ run, ms }); return 0; }, clearTimer() {}, turnEndedMs: () => h.ended,
  });
  h.told = () => { const { busy, turnOverMs, turnUnsure } = h.signals.entry('a'); return { busy, turnOverMs, turnUnsure }; };
  return h;
}

test('main tells the windows that the turn is over, until something can have begun one', () => {
  const h = rig();
  h.signals.noteBusy(h.session, 'a', true);
  assert.deepEqual(h.told(), { busy: true, turnOverMs: undefined, turnUnsure: undefined });
  h.ended = 2000;
  h.now = 3000;
  assert.deepEqual(h.told(), { busy: true, turnOverMs: 2000, turnUnsure: undefined });
  h.signals.noteInput(h.session, 'a', 'x');
  h.signals.noteInput(h.session, 'a', '\x1b[200~two\rlines\x1b[201~');
  assert.equal(h.told().turnOverMs, 2000, 'text at the prompt begins nothing');
  const before = h.changes;
  h.signals.noteInput(h.session, 'a', '\r');
  assert.deepEqual(h.told(), { busy: true, turnOverMs: undefined, turnUnsure: true });
  assert.ok(h.changes > before, 'the windows hear of it at once');
  h.ended = null;
  assert.equal(h.told().turnUnsure, undefined, 'its first line is there: a turn runs');
  h.ended = 4000;
  assert.equal(h.told().turnOverMs, 4000);
});

test('the change to busy counts by the status file, whose time an app that was started again does not move', () => {
  const h = rig({ _cli: { status: 'busy', at: 500 } });
  h.signals.noteBusy(h.session, 'a', true); // the title is read again, at 1000
  h.ended = 800;
  assert.equal(h.told().turnOverMs, 800);
  h.session._cli = { status: 'busy', at: 900 }; // a workflow has ended, and a turn began by itself
  assert.deepEqual(h.told(), { busy: true, turnOverMs: undefined, turnUnsure: true });
  delete h.session._cli;
  assert.equal(h.told().turnUnsure, true, 'no file: the title');
});

test('an Enter that began nothing holds the buttons back for two minutes, and then the windows are told', () => {
  const h = rig({ _cli: { status: 'busy', at: 500 } });
  h.signals.noteBusy(h.session, 'a', true);
  h.ended = 2000;
  h.now = 3000;
  h.signals.noteInput(h.session, 'a', '\r'); // "/mcp", and Escape
  const due = () => h.timers.filter((timer) => timer.ms >= NO_LINE_MS);
  assert.deepEqual([h.told().turnUnsure, h.told().turnUnsure, due().length], [true, true, 1], 'one timer, however often it is asked');
  h.now += due()[0].ms;
  const before = h.changes;
  due()[0].run();
  assert.ok(h.changes > before);
  assert.deepEqual(h.told(), { busy: true, turnOverMs: 3000 + NO_LINE_MS, turnUnsure: undefined });
});

test('with two programs on one conversation nobody can say whose turn has ended', () => {
  const h = rig({ _cli: { status: 'busy', at: 500, shared: true } });
  h.signals.noteBusy(h.session, 'a', true);
  h.ended = 2000;
  assert.deepEqual(h.told(), { busy: true, turnOverMs: undefined, turnUnsure: true });
});

test('nothing is said of a plain terminal, nor of a program that has ended', () => {
  for (const more of [{ isPlainTerminal: true }, { exited: true }]) {
    const h = rig(more);
    h.ended = 5000;
    assert.equal(h.signals.turnEnd('a', h.session), null);
  }
});

test('who does something at the end of each turn hears of each once, and since when it can have run', () => {
  const ended = createTurnsSeen({ now: () => 7 });
  const say = (entry) => ended('a', entry && { live: true, ...entry });
  const busy = { busy: true, busySinceMs: 100 };
  assert.equal(say({ busy: false }), null);
  assert.deepEqual([say(busy), say({ busy: false }), say({ busy: false })], [null, 100, null], 'without a transcript, as ever');
  assert.deepEqual([say(busy), say({ ...busy, turnOverMs: 200 }), say({ ...busy, turnOverMs: 200 })], [null, 100, null], 'a workflow goes on');
  assert.deepEqual([say({ ...busy, turnUnsure: true }), say(busy), say({ ...busy, turnOverMs: 300 })], [null, null, 200], 'the next turn, not since "busy"');
  assert.equal(say({ ...busy, turnOverMs: 400 }), 300, 'one that nobody saw run');
  assert.equal(say({ busy: false, turnOverMs: 400 }), null, 'the workflow has ended, and no turn');
  assert.deepEqual([say({ ...busy, turnOverMs: 500 }), say({ busy: false, turnOverMs: 500 })], [null, null], 'over when it is seen first');
  assert.deepEqual([say({ busy: true }), say(null)], [null, 7], 'gone');
});

test('a turn that begins while the program says "busy" all along ends what was said of the last one, but not the text at its prompt', () => {
  const h = rig();
  const { signals, session } = h;
  const said = () => { const { limit, failed, unsent } = signals.entry('a'); return [limit?.untilMs, failed, unsent]; };
  const turn = (endedMs) => { h.ended = endedMs; signals.noteWork('a'); };
  signals.noteBusy(session, 'a', true);
  turn(2000);
  signals.noteLimit(session, 'a', { untilMs: 9000 });
  signals.noteFailed(session, 'a', 'API Error: 500');
  signals.noteUnsent('a', true);
  turn(2000); // an agent of the workflow has ended
  assert.deepEqual(said(), [9000, 'API Error: 500', true]);
  turn(null);
  assert.deepEqual(said(), [undefined, undefined, true]);
  turn(3000);
  h.now = 5000;
  signals.noteFailed(session, 'a', 'API Error: 529');
  assert.equal(session.sig.failedAtMs, 5000, 'another failure than the one before');
  turn(4000);
  assert.deepEqual(said(), [undefined, undefined, true], 'its beginning was not seen');
  signals.noteFailed(session, 'a', 'API Error: 529');
  signals.noteBusy(session, 'a', false);
  turn(6000);
  assert.equal(said()[1], 'API Error: 529', 'at rest the transcript is read later than the end was told: that is the same turn');
});

test('what a window reads off the screen counts once the turn is over, though a workflow runs, and not in doubt', () => {
  const h = rig();
  const { signals, session } = h;
  signals.noteBusy(session, 'a', true);
  signals.noteNeedsYou(session, 'a', 'Claude needs your permission');
  const looks = () => { signals.noteScreen('a', 'empty'); signals.noteUnsent('a', true); const { needsYou, unsent } = signals.entry('a'); return [needsYou, unsent]; };
  assert.deepEqual(looks(), [true, undefined], 'a turn runs');
  h.ended = 2000;
  h.now = 3000;
  signals.noteInput(session, 'a', 'x\r');
  assert.deepEqual(looks(), [true, undefined], 'an Enter came after its end');
  h.ended = 4000;
  assert.deepEqual([signals.inTurn('a', session), looks()], [false, [false, true]]);
});
