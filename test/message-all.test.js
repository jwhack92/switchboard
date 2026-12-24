const test = require('node:test');
const assert = require('node:assert/strict');
const { createMessageAll, holdReason, checkText, keysFor, NOTICE_MS, ODD_IDLE_MS, LOOK_EVERY_MS, MISSED_LOOKS, SENDING_MS, KEPT } = require('../message-all');

// message-all.js: that a message is typed into a session only when nothing
// speaks against it, and its Enter only into the same prompt. The sessions,
// their owners, the writes, the clock and the timers are fakes.

/** Sessions 'a' and 'b', idle for a minute and shown by window 1. */
function rig(more = {}) {
  const r = { t: 1000000, sessions: new Map(), owners: new Map(), writes: [], refuse: false, changes: [], timers: [], logs: [], entered: [], asked: [] };
  r.add = (id, extra = {}) => {
    const session = { _titleBusy: false, _idleSince: r.t - 60000, outputMark: 5, ...extra };
    r.sessions.set(id, session);
    r.owners.set(id, 1);
    return session;
  };
  const idOf = (session) => {
    r.asked.push(session);
    return [...r.sessions].find(([, held]) => held === session)?.[0] ?? null;
  };
  r.all = createMessageAll({
    resolve: (id) => r.sessions.get(id) || null,
    idOf,
    ownerOf: (id) => r.owners.get(id) ?? null,
    stopStateOf: (session) => session.stop || 'none',
    write: (session, data) => {
      if (r.refuse) return false;
      r.writes.push([idOf(session), data]);
      return true;
    },
    onChange: (list, look) => r.changes.push({ list, look }),
    onEnter: (_session, id) => r.entered.push(id),
    log: { info: (line) => r.logs.push(line) },
    now: () => r.t,
    setTimer: (fn, ms) => { const timer = { fn, ms, cleared: false }; r.timers.push(timer); return timer; },
    clearTimer: (timer) => { timer.cleared = true; },
    ...more,
  });
  r.a = r.add('a');
  r.b = r.add('b');
  r.send = (text = 'run the tests', ids = ['a']) => r.all.create(text, ids);
  // The window has read all that was printed, unless a test says otherwise.
  r.offer = (id = 'a', screen = 'empty', windowId = 1, mark = r.sessions.get(id)?.outputMark) => r.all.offer(windowId, id, screen, mark);
  r.enter = (copyId, windowId = 1, mark = r.a.outputMark) => r.all.enter(windowId, copyId, mark);
  /** Main asks for the next look. */
  r.look = () => r.timers.findLast((timer) => timer.ms === LOOK_EVERY_MS).fn();
  r.copies = () => r.all.snapshot().flatMap((message) => message.copies);
  r.states = () => r.copies().map((copy) => copy.state);
  r.one = () => r.copies()[0];
  return r;
}

const SAFE = { screen: 'empty', asked: false, stopState: 'none', titleBusy: false, idleMs: 60000, keyMs: Infinity };

test('the gate, screen by screen', () => {
  const reason = (screen, more) => holdReason({ ...SAFE, screen, ...more });
  assert.deepEqual([reason('empty'), reason('working', { titleBusy: true }), reason('question'), reason('draft'), reason('unknown'), reason(undefined)],
    ['', '', 'question', 'draft', 'screen', 'screen']);
});

test("the gate, main's facts", () => {
  const reason = (more) => holdReason({ ...SAFE, ...more });
  assert.equal(reason({ stopState: 'stopping' }), 'stopping');
  assert.equal(reason({ asked: true }), 'question');
  assert.equal(reason({ keyMs: NOTICE_MS - 1 }), 'typing');
  assert.equal(reason({ keyMs: NOTICE_MS }), '');
  assert.equal(reason({ keyMs: NaN }), 'typing');
  assert.equal(reason({ titleBusy: undefined }), 'starting');
  assert.equal(reason({ idleMs: NOTICE_MS - 1 }), 'settling');
  assert.equal(reason({ idleMs: NOTICE_MS }), '');
  assert.equal(reason({ screen: 'working', idleMs: ODD_IDLE_MS - 1 }), 'settling');
  assert.equal(reason({ screen: 'working', idleMs: ODD_IDLE_MS }), '');
  assert.deepEqual([NOTICE_MS, ODD_IDLE_MS], [8000, 35000]);
});

test('each question source holds', () => {
  for (const facts of [
    { sig: { needsYou: true } },
    { sig: { needsYou: true }, _cli: { status: null } },
    { sig: { needsYou: true }, _cli: { status: 'idle' } },
    { _cli: { status: 'waiting' } },
  ]) {
    const r = rig();
    Object.assign(r.a, facts);
    r.send();
    assert.deepEqual(r.offer(), { typed: false, reason: 'question' }, JSON.stringify(facts));
    assert.equal(r.one().reason, 'question');
    assert.deepEqual(r.writes, []);
  }
  const r = rig();
  r.a._cli = { status: 'idle' };
  r.send();
  assert.equal(r.offer().typed, true);
});

test('an answered question does not hold for the rest of the turn', () => {
  const r = rig();
  Object.assign(r.a, { _titleBusy: true, sig: { needsYou: true }, _cli: { status: 'busy' } });
  r.send();
  assert.equal(r.offer('a', 'working').typed, true);
  const other = rig();
  Object.assign(other.a, { _titleBusy: true, sig: { needsYou: true }, _cli: { status: 'busy' } });
  other.send();
  assert.deepEqual(other.offer('a', 'question'), { typed: false, reason: 'question' });
});

test('a message makes a copy for each live Claude session', () => {
  const r = rig();
  r.add('term', { isPlainTerminal: true });
  r.add('over', { exited: true });
  const answer = r.all.create('run the tests', ['a', 'b', 'term', 'over', 'nobody', 'a']);
  assert.equal(answer.ok, true);
  assert.equal(answer.count, 2);
  assert.deepEqual(r.copies().map((c) => [c.sessionId, c.state, c.reason]), [['a', 'waiting', null], ['b', 'waiting', null]]);
  const [message] = r.all.snapshot();
  assert.deepEqual([message.id, message.text, message.atMs], [answer.id, 'run the tests', r.t]);
  assert.equal(r.changes.at(-1).look, true);
  assert.deepEqual(r.all.create('run the tests', ['term', 'over']), { ok: false, error: 'None of the chosen sessions is running.' });
  assert.deepEqual(r.all.create('run the tests', 'a'), { ok: false, error: 'None of the chosen sessions is running.' });
});

test('nothing is typed on the word of a screen that is behind', () => {
  // Main has a piece of output that the window had not drawn when it read: it can be a question.
  for (const mark of [4, 6, undefined, null, '5']) {
    const r = rig();
    r.send();
    assert.deepEqual(r.all.offer(1, 'a', 'empty', mark), { typed: false, reason: 'changing' }, String(mark));
    assert.deepEqual([r.one().reason, r.writes.length], ['changing', 0]);
    const { copyId } = r.offer();
    assert.equal(r.all.enter(1, copyId, mark), 'later', String(mark));
    assert.deepEqual([r.one().state, r.writes.length], ['sending', 1]);
    assert.equal(r.enter(copyId), 'entered', 'a newer look gets it');
  }
  const silent = rig(); // it has not printed anything yet
  silent.a.outputMark = undefined;
  silent.send();
  assert.equal(silent.all.offer(1, 'a', 'empty', undefined).typed, false);
});

test('what the screen shows is the reason, though it is behind', () => {
  const r = rig();
  r.send();
  assert.equal(r.all.offer(1, 'a', 'draft', 4).reason, 'draft');
});

test('a word that ends a session is not sent', () => {
  for (const text of ['exit', 'quit', ' Exit\n', 'QUIT', ':q', ':q!', ':wq', ':wq!']) assert.match(checkText(text), /^[A-Z].*\.$/, JSON.stringify(text));
  assert.match(checkText('exit'), /end/);
  for (const text of ['exit the loop', 'do not quit', 'exit quit', 'exits']) assert.equal(checkText(text), '', text);
});

test('what cannot be sent', () => {
  const no = ['', '   ', '1', 'a', '/compact', ' !ls', '#x yz', '& go on', 'stop \\', 'a\x1bb c', 'a\rb', 'go on ' + 'x'.repeat(1995), 'go\x9bon', 'go\x7fon', 7];
  for (const text of no) {
    assert.match(checkText(text), /^[A-Z].*\.$/, JSON.stringify(text));
  }
  for (const text of ['ok', 'one\ntwo', 'one\ttwo', 'x'.repeat(2000)]) assert.equal(checkText(text), '', text.slice(0, 20));
  const r = rig();
  assert.deepEqual(r.send('/compact'), { ok: false, error: checkText('/compact') });
  assert.deepEqual([r.copies(), r.changes, r.timers], [[], [], []]);
});

test('the keys', () => {
  assert.equal(keysFor('go on'), '\x1b[200~go on\x1b[201~');
  assert.equal(keysFor('a\nb'), '\x1b[200~a\rb\x1b[201~');
});

test('text, then Enter, then sent', () => {
  const r = rig();
  r.send();
  const offered = r.offer();
  assert.deepEqual(offered, { typed: true, copyId: r.one().copyId, text: 'run the tests' });
  assert.deepEqual(r.writes, [['a', keysFor('run the tests')]]);
  assert.deepEqual(r.states(), ['sending']);
  const giveUp = r.timers.find((timer) => timer.ms === SENDING_MS);
  assert.equal(r.enter(offered.copyId), 'entered');
  assert.deepEqual(r.writes.slice(1), [['a', '\r']]);
  assert.deepEqual(r.states(), ['sending']);
  r.all.done(1, offered.copyId, 'sent');
  assert.deepEqual(r.states(), ['sent']);
  assert.deepEqual(r.entered, ['a']);
  assert.equal(giveUp.cleared, true);
});

test('what became of a typed copy', () => {
  for (const [entered, outcome, state, reason] of [
    [true, 'sent', 'sent', null], [true, 'stuck', 'dropped', 'stuck'], [false, 'sent', 'dropped', 'unsent'], [false, 'unsent', 'dropped', 'unsent'],
    [true, 'unclear', 'dropped', 'lost'], [false, 'unclear', 'dropped', 'unsent'],
  ]) {
    const r = rig();
    r.send();
    const { copyId } = r.offer();
    if (entered) r.enter(copyId);
    r.all.done(1, copyId, outcome);
    assert.deepEqual([r.one().state, r.one().reason], [state, reason], `${entered} ${outcome}`);
  }
});

test('only the window that shows it', () => {
  const r = rig();
  r.send();
  assert.deepEqual(r.offer('a', 'empty', 2), { typed: false });
  assert.deepEqual(r.offer('a', 'empty', null), { typed: false });
  assert.deepEqual(r.writes, []);
  const { copyId } = r.offer();
  const changes = r.changes.length;
  assert.equal(r.enter(copyId, 2), 'stop');
  r.all.done(2, copyId, 'sent');
  assert.deepEqual([r.states(), r.changes.length, r.writes.length], [['sending'], changes, 1]);
});

test('one copy at a time, oldest first', () => {
  const r = rig();
  r.send('first message');
  r.send('second message');
  const first = r.offer();
  assert.equal(first.text, 'first message');
  assert.deepEqual(r.offer(), { typed: false });
  r.enter(first.copyId);
  r.all.done(1, first.copyId, 'sent');
  assert.equal(r.offer().text, 'second message');
});

test('a second Enter is never typed', () => {
  const r = rig();
  r.send();
  const { copyId } = r.offer();
  assert.equal(r.enter(copyId), 'entered');
  assert.equal(r.enter(copyId), 'stop');
  assert.deepEqual(r.writes.map(([, data]) => data).slice(1), ['\r']);
});

test('a key after the text means no Enter', () => {
  for (const later of [0, 5]) {
    const r = rig();
    r.send();
    const { copyId } = r.offer();
    r.t += later;
    r.all.typed(r.a, 'x');
    assert.equal(r.enter(copyId), 'stop');
    assert.deepEqual([r.one().state, r.one().reason], ['dropped', 'unsent']);
    assert.equal(r.writes.length, 1);
  }
});

test('no Enter for a session that is gone, has moved to another window or is being stopped', () => {
  for (const [name, happen] of [
    ['ended', (r) => { r.a.exited = true; }],
    ['removed', (r) => { r.sessions.delete('a'); }],
    ['moved', (r) => { r.owners.set('a', 2); }],
    ['stopping', (r) => { r.a.stop = 'stopping'; }],
  ]) {
    const r = rig();
    r.send();
    const { copyId } = r.offer();
    happen(r);
    assert.equal(r.enter(copyId), 'stop', name);
    assert.deepEqual([r.one().state, r.one().reason, r.writes.length], ['dropped', 'unsent', 1], name);
  }
});

test('a turn that ends before the Enter', () => {
  const r = rig();
  r.a._titleBusy = true;
  r.send();
  const { copyId } = r.offer('a', 'working');
  r.a._titleBusy = false;
  r.a._idleSince = r.t;
  assert.equal(r.enter(copyId), 'later');
  r.t += NOTICE_MS;
  r.a.sig = { needsYou: true };
  assert.equal(r.enter(copyId), 'later');
  r.a.sig = { needsYou: false };
  assert.equal(r.enter(copyId), 'entered');
  assert.equal(r.writes.length, 2);
});

test('an Enter the terminal does not take is tried again', () => {
  const r = rig();
  r.send();
  const { copyId } = r.offer();
  r.refuse = true;
  assert.equal(r.enter(copyId), 'later');
  r.refuse = false;
  assert.equal(r.enter(copyId), 'entered');
  assert.deepEqual(r.entered, ['a']);
});

test('what a terminal says by itself is not a key', () => {
  const held = (data) => {
    const r = rig();
    r.send();
    r.all.typed(r.a, data);
    return r.offer().reason === 'typing';
  };
  for (const data of ['\x1b[I', '\x1b[O', '\x1b[12;3R', '\x1b[?1;2c', '\x1b[<0;1;1M', '\x1b]11;rgb:0000/0000/0000\x07', '\x1bP>|a terminal\x1b\\', '', undefined]) {
    assert.equal(held(data), false, JSON.stringify(data));
  }
  // Alt+] and Alt+Shift+P are keys, though a reply starts the same way.
  for (const data of ['\x1b', '\x1b[A', '\r', 'x', '\x1b]', '\x1bP']) assert.equal(held(data), true, JSON.stringify(data));
});

test('a key holds the copies of its session for 8 s', () => {
  const r = rig();
  r.send('run the tests', ['a', 'b']);
  r.all.typed(r.a, 'x');
  assert.equal(r.offer('b').typed, true);
  r.t += NOTICE_MS - 1;
  assert.deepEqual(r.offer(), { typed: false, reason: 'typing' });
  r.t += 1;
  assert.equal(r.offer().typed, true);
});

test('it follows a re-key', () => {
  const rekey = (r) => {
    r.sessions.delete('a');
    r.owners.delete('a');
    r.sessions.set('a2', r.a);
    r.owners.set('a2', 1);
  };
  const waiting = rig();
  waiting.send();
  rekey(waiting);
  assert.equal(waiting.offer('a2').typed, true);
  assert.equal(waiting.writes[0][0], 'a2');

  const typed = rig();
  typed.send();
  const { copyId } = typed.offer();
  rekey(typed);
  assert.equal(typed.enter(copyId), 'entered');
  assert.deepEqual(typed.writes[1], ['a2', '\r']);
  typed.all.done(1, copyId, 'sent');
  assert.deepEqual([typed.one().sessionId, typed.one().state], ['a2', 'sent']);
});

test('cancel', () => {
  const r = rig();
  const { id } = r.send('run the tests', ['a', 'b']);
  const [first, second] = r.copies();
  assert.deepEqual(r.all.cancel(id, first.copyId), { ok: true });
  assert.deepEqual(r.states(), ['canceled', 'waiting']);
  assert.deepEqual(r.all.cancel(id), { ok: true });
  assert.deepEqual(r.states(), ['canceled', 'canceled']);
  assert.deepEqual(r.all.cancel(id), { ok: false });
  assert.deepEqual(r.all.cancel(999, second.copyId), { ok: false });
  assert.deepEqual(r.offer(), { typed: false });

  const sending = rig();
  const sent = sending.send();
  const { copyId } = sending.offer();
  assert.deepEqual(sending.all.cancel(sent.id, copyId), { ok: false });
  assert.deepEqual(sending.all.cancel(sent.id), { ok: false });
  assert.equal(sending.enter(copyId), 'entered');
});

test('a session that ends', () => {
  const r = rig();
  r.send('first message');
  r.send('second message');
  const { copyId } = r.offer();
  r.enter(copyId);
  r.all.done(1, copyId, 'sent');
  r.all.ended(r.a);
  assert.deepEqual(r.copies().map((c) => [c.state, c.reason]), [['sent', null], ['dropped', 'ended']]);

  const sending = rig();
  sending.send();
  sending.offer();
  sending.all.ended(sending.a);
  assert.deepEqual([sending.one().state, sending.one().reason], ['dropped', 'ended']);
  assert.equal(sending.timers.find((timer) => timer.ms === SENDING_MS).cleared, true);
});

test('a session that ends after its Enter: the message may have been taken', () => {
  const r = rig();
  r.send();
  r.enter(r.offer().copyId);
  r.all.ended(r.a);
  assert.deepEqual([r.one().state, r.one().reason], ['dropped', 'lost']);
});

test('a session that has ended is let go of, and its copies keep their id', () => {
  const r = rig();
  r.send('first message');
  r.enter(r.offer().copyId);
  r.all.done(1, r.one().copyId, 'sent');
  r.send('second message');
  r.sessions.delete('a');
  r.sessions.set('a2', r.a);
  r.a.exited = true;
  r.all.ended(r.a);
  r.sessions.set('a2', { exited: true });
  // A copy that still held the record would lose its id with it here, or ask for the id of the next one.
  assert.deepEqual(r.copies().map((c) => c.sessionId), ['a2', 'a2']);
  r.asked.length = 0;
  r.all.snapshot();
  assert.equal(r.asked.includes(r.a), false);
});

test('the window that types is closed or loaded again: the list says at once what is known, and the session is free', () => {
  const calls = [];
  const turns = { take: () => true, give: (_session, _who, how) => calls.push(how) };
  const before = rig({ turns });
  before.send('first message');
  before.send('second message');
  before.offer();
  before.all.pageGone(2);
  assert.deepEqual(before.states(), ['sending', 'waiting'], 'it was another window');
  before.all.pageGone(1);
  assert.deepEqual(before.copies().map((c) => [c.state, c.reason]), [['dropped', 'unsent'], ['waiting', null]]);
  assert.deepEqual(calls, [{ sent: false }]);
  assert.equal(before.changes.at(-1).list[0].copies[0].state, 'dropped', 'the other windows are told');

  const after = rig();
  after.send();
  after.enter(after.offer().copyId);
  after.all.pageGone(1);
  assert.deepEqual([after.one().state, after.one().reason], ['dropped', 'lost']);
});

test('a window that does not answer', () => {
  const r = rig();
  r.send();
  r.all.typed(r.a, 'x');
  assert.equal(r.offer().reason, 'typing');
  for (let i = 1; i < MISSED_LOOKS; i++) r.look();
  assert.equal(r.one().reason, 'typing');
  r.look();
  assert.deepEqual([r.one().state, r.one().reason], ['waiting', 'silent']);
  assert.equal(r.changes.at(-1).list[0].copies[0].reason, 'silent', 'the windows are told in the same step');
  assert.ok(MISSED_LOOKS * LOOK_EVERY_MS >= 9000 && MISSED_LOOKS * LOOK_EVERY_MS <= 15000);
  const before = r.changes.length;
  assert.equal(r.offer().reason, 'typing');
  assert.deepEqual([r.one().reason, r.changes.length], ['typing', before + 1], 'it is back, and the list says so');
});

test('a window is not called silent while nobody shows the session, while it answers, or while a copy is on its way', () => {
  const r = rig();
  r.send();
  r.owners.delete('a');
  for (let i = 0; i < MISSED_LOOKS * 2; i++) r.look();
  assert.equal(r.one().reason, 'hidden');
  r.owners.set('a', 2);
  assert.equal(r.one().reason, null);
  for (let i = 0; i < MISSED_LOOKS * 2; i++) { r.look(); r.offer('a', 'draft', 2); }
  assert.equal(r.one().reason, 'draft');
  r.offer('a', 'empty', 2);
  r.send('second message');
  for (let i = 0; i < MISSED_LOOKS * 2; i++) r.look();
  assert.deepEqual(r.copies().map((c) => [c.state, c.reason]), [['sending', null], ['waiting', null]]);
});

test('a session that writes no titles goes by its status file', () => {
  const r = rig();
  const at = r.t;
  Object.assign(r.a, { _titleBusy: undefined, _idleSince: undefined, _cli: { status: 'idle', at } });
  r.send();
  assert.equal(r.offer().reason, 'settling');
  r.t = at + NOTICE_MS - 1;
  assert.equal(r.offer().reason, 'settling');
  r.t += 1;
  const { typed, copyId } = r.offer();
  assert.equal(typed, true);
  r.a._cli = { status: 'idle', at: r.t }; // a turn ran, and has just ended
  assert.equal(r.enter(copyId), 'later');
  r.t += NOTICE_MS;
  assert.equal(r.enter(copyId), 'entered');

  for (const [cli, screen, reason] of [
    [{ status: 'busy', at }, 'working', undefined], [{ status: 'idle', at: null }, 'empty', 'settling'],
    [{ status: null, at }, 'empty', 'starting'], [null, 'empty', 'starting'],
  ]) {
    const other = rig();
    Object.assign(other.a, { _titleBusy: undefined, _idleSince: undefined, _cli: cli });
    other.send();
    assert.equal(other.offer('a', screen).reason, reason, JSON.stringify(cli));
  }
  const both = rig(); // the title decides where there is one
  Object.assign(both.a, { _idleSince: both.t, _cli: { status: 'idle', at: both.t - 60000 } });
  both.send();
  assert.equal(both.offer().reason, 'settling');
});

test('nobody shows it', () => {
  const r = rig();
  r.send();
  r.owners.delete('a');
  assert.deepEqual([r.one().state, r.one().reason], ['waiting', 'hidden']);
  assert.deepEqual(r.offer(), { typed: false });
  r.owners.set('a', 2);
  assert.equal(r.one().reason, null);
  assert.equal(r.offer('a', 'empty', 2).typed, true);
});

test('a refused write holds', () => {
  const r = rig();
  r.send();
  r.refuse = true;
  assert.deepEqual(r.offer(), { typed: false, reason: 'stopping' });
  assert.deepEqual([r.one().state, r.one().reason], ['waiting', 'stopping']);
});

test('an unchanged reason says nothing', () => {
  const r = rig();
  r.send();
  const before = r.changes.length;
  r.offer('a', 'draft');
  r.offer('a', 'draft');
  assert.equal(r.changes.length, before + 1);
  assert.deepEqual([r.changes.at(-1).look, r.changes.at(-1).list[0].copies[0].reason], [false, 'draft']);
});

test('the windows are asked to look while a copy waits', () => {
  const r = rig();
  const { id } = r.send();
  r.send('and the other one');
  const looks = () => r.changes.filter((change) => change.look).length;
  const timers = () => r.timers.filter((timer) => timer.ms === LOOK_EVERY_MS);
  assert.deepEqual([LOOK_EVERY_MS, looks(), timers().length], [3000, 2, 1]);
  timers()[0].fn();
  assert.deepEqual([looks(), timers().length], [3, 2]);
  r.all.cancel(id);
  r.all.cancel(r.all.snapshot()[1].id);
  timers()[1].fn();
  assert.equal(timers().length, 2);
});

test('no answer for 60 s', () => {
  const r = rig();
  r.send();
  const { copyId } = r.offer();
  r.timers.find((timer) => timer.ms === SENDING_MS).fn();
  assert.deepEqual([SENDING_MS, r.one().state, r.one().reason], [60000, 'dropped', 'lost']);
  r.all.done(1, copyId, 'sent');
  assert.equal(r.enter(copyId), 'stop');
  assert.equal(r.one().state, 'dropped');
});

test('the list is kept short', () => {
  const r = rig();
  for (let i = 0; i < KEPT + 5; i++) r.send('message number ' + i);
  assert.equal(KEPT, 20);
  assert.equal(r.all.snapshot().length, 25, 'none with a copy under way is dropped');
  r.all.cancel(r.all.snapshot()[0].id);
  r.send('one more');
  const list = r.all.snapshot();
  assert.equal(list.length, 25);
  assert.equal(list[0].text, 'message number 1');
  assert.equal(list.at(-1).text, 'one more');
});

test('the text is never logged', () => {
  const r = rig();
  r.send('pineapple upside down', ['a', 'b']);
  const { copyId } = r.offer();
  r.enter(copyId);
  r.all.done(1, copyId, 'sent');
  r.all.ended(r.b);
  assert.ok(r.logs.length >= 4);
  assert.deepEqual(r.logs.filter((line) => line.includes('pineapple')), []);
});

// --- A change of the model or the effort ---

const OPUS = { what: 'model', value: 'opus' };

test('a change waits until the turn has ended, a message does not', () => {
  const r = rig();
  r.a._titleBusy = true;
  assert.equal(r.all.choose(OPUS, ['a']).ok, true);
  assert.deepEqual(r.offer('a', 'working'), { typed: false, reason: 'turn' });
  assert.equal(r.one().reason, 'turn');
  Object.assign(r.a, { _titleBusy: false, _idleSince: r.t });
  assert.equal(r.offer().reason, 'settling');
  r.t += NOTICE_MS;
  assert.deepEqual(r.offer('a', 'working').reason, 'turn', 'its screen still shows work');
  assert.equal(r.offer('a', 'draft').reason, 'draft');
  assert.equal(r.offer('a', 'question').reason, 'question');
  const { typed, text, isCommand } = r.offer();
  assert.deepEqual([typed, text, isCommand], [true, '/model opus', true]);
  assert.deepEqual(r.writes, [['a', '\x1b[200~/model opus\x1b[201~']]);
});

test('the status file decides for a change: a title can stay busy after the turn', () => {
  const r = rig();
  Object.assign(r.a, { _titleBusy: true, _cli: { status: 'idle', at: r.t - NOTICE_MS } });
  r.all.choose(OPUS, ['a']);
  assert.equal(r.offer().typed, true);
  const other = rig();
  other.a._cli = { status: 'busy', at: 0 };
  other.all.choose(OPUS, ['a']);
  assert.equal(other.offer().reason, 'turn');
});

test('a workflow that goes on after the turn holds no change up, though the file and the title say busy', () => {
  let end = null;
  const r = rig({ turnEnd: () => end });
  Object.assign(r.a, { _titleBusy: true, _cli: { status: 'busy', at: 0 } });
  r.all.choose(OPUS, ['a']);
  assert.equal(r.offer().reason, 'turn');
  end = { isUnsure: true };
  assert.equal(r.offer().reason, 'unsure');
  end = { overMs: r.t - NOTICE_MS + 1 };
  assert.equal(r.offer().reason, 'settling');
  end = { overMs: r.t - NOTICE_MS };
  assert.equal(r.offer('a', 'working').reason, 'turn', 'the screen has the last word');
  const { typed, copyId } = r.offer();
  assert.equal(typed, true);
  end = null; // a turn began by itself in between
  assert.equal(r.enter(copyId), 'later');
  end = { overMs: r.t - NOTICE_MS };
  assert.notEqual(r.enter(copyId), 'later');
});

test('the last choice of a kind counts, the other kind and other sessions are left alone', () => {
  const r = rig();
  r.all.choose(OPUS, ['a', 'b']);
  r.all.choose({ what: 'effort', value: 'high' }, ['a']);
  r.all.choose({ what: 'model', value: 'haiku' }, ['a']);
  assert.deepEqual(r.states(), ['canceled', 'waiting', 'waiting', 'waiting']);
  assert.deepEqual(r.all.snapshot().map(({ text }) => text), ['/model opus', '/effort high', '/model haiku']);
  assert.deepEqual(r.all.snapshot()[0].choice, OPUS);
});

test('nothing else gets in as a change', () => {
  const r = rig();
  for (const choice of [{ what: 'model', value: 'x\r/exit' }, { what: 'effort', value: 'huge' }, { what: 'exit', value: 'a' }, null, 'opus']) assert.equal(r.all.choose(choice, ['a']).ok, false);
  assert.deepEqual(r.copies(), []);
  assert.equal(r.all.create('/model opus', ['a']).ok, false, 'a message is still no command');
});

test('whether it took effect: from the screen, else from the transcript', async () => {
  const run = async (said, transcript) => {
    const r = rig({ answerTo: async (session, what, atMs) => { assert.deepEqual([session, what, atMs], [r.a, 'model', r.t]); return transcript; } });
    r.all.choose(OPUS, ['a']);
    const { copyId } = r.offer();
    r.enter(copyId);
    r.all.done(1, copyId, 'sent', said);
    await new Promise(setImmediate);
    assert.equal(r.one().state, 'sent');
    return [r.one().took, r.one().said];
  };
  assert.deepEqual(await run('Set model to Opus 5.5', 'x'), [true, 'Set model to Opus 5.5']);
  assert.deepEqual(await run('', "Model 'opus' not found"), [false, "Model 'opus' not found"]);
  assert.deepEqual(await run(undefined, ''), [null, '']);
});

test('a question of Claude Code about the change is said as that', () => {
  const r = rig();
  r.all.choose(OPUS, ['a']);
  const { copyId } = r.offer();
  r.enter(copyId);
  r.all.done(1, copyId, 'unclear');
  assert.deepEqual([r.one().state, r.one().reason], ['dropped', 'asks']);
});

test('a /resume in the terminal: what waited for the conversation that was left is not sent to the other one', () => {
  const r = rig();
  r.send();
  const { copyId } = r.offer();
  r.enter(copyId);
  r.all.done(1, copyId, 'sent');
  r.send('and this');
  r.send('for both', ['a', 'b']);
  r.sessions.delete('a');
  r.sessions.set('other', r.a);
  r.owners.set('other', 1);
  r.all.left(r.a, 'a');
  assert.deepEqual(r.copies().map(({ sessionId, state, reason }) => [sessionId, state, reason]),
    [['a', 'sent', null], ['a', 'dropped', 'left'], ['a', 'dropped', 'left'], ['b', 'waiting', null]]);
  r.t += 60000;
  assert.deepEqual(r.offer('other'), { typed: false });
});

test('no Enter for a change once a turn has begun by itself', () => {
  for (const work of [{ _titleBusy: true }, { _cli: { status: 'busy', at: 0 } }]) {
    const r = rig();
    r.all.choose(OPUS, ['a']);
    const { copyId } = r.offer();
    const typed = r.writes.length;
    Object.assign(r.a, work);
    assert.equal(r.enter(copyId), 'later');
    assert.equal(r.writes.length, typed);
  }
});

test('what Claude Code said is passed on before the windows are told', () => {
  const heard = [];
  const r = rig({ onAnswer: (...answer) => heard.push(answer) });
  r.all.choose(OPUS, ['a']);
  const { copyId } = r.offer();
  r.enter(copyId);
  r.all.done(1, copyId, 'sent', 'Set model to Opus 5.5');
  assert.deepEqual(heard, [[r.a, 'model', 'Set model to Opus 5.5', r.t]]);
});

test('the computer slept after the text went in: no Enter hours later, though the timer has not come yet', () => {
  const r = rig();
  r.send();
  const { copyId } = r.offer();
  r.t += SENDING_MS + 1;
  assert.equal(r.enter(copyId), 'stop');
  assert.equal(r.writes.length, 1);
  assert.deepEqual([r.one().state, r.one().reason], ['dropped', 'unsent']);
});

const failure = (atMs) => ({ failed: 'API Error: Connection error.', failedAtMs: atMs });

test('to go on goes to those whose turn failed and that rest, and once, from two windows too', () => {
  const r = rig();
  r.a.sig = failure(5);
  r.b.sig = {};
  const others = { question: { needsYou: true }, limit: { limit: { untilMs: null } }, text: { unsent: true }, busy: { busy: true } };
  for (const [id, more] of Object.entries(others)) r.add(id, { sig: { ...failure(5), ...more } });
  r.add('told', { sig: failure(5) });
  r.send('another one', ['told']);
  assert.deepEqual(r.all.goOn('continue', ['a', 'b', 'told', 'gone', ...Object.keys(others)]).ids, ['a']);
  assert.deepEqual(r.all.goOn('continue', ['a']), { ok: true, ids: [] }, 'it waits already');
  const { copyId } = r.offer('a');
  r.enter(copyId);
  r.all.done(1, copyId, 'sent');
  assert.deepEqual(r.all.goOn('continue', ['a']), { ok: true, ids: [] }, 'sent, and its turn has not begun yet');
  r.a.sig = failure(9);
  assert.deepEqual(r.all.goOn('continue', ['a']).ids, ['a'], 'it failed again');
  assert.equal(r.all.goOn('', ['a']).ok, false);
});

test('one that the user went on with by hand gets no word to go on after it, also when that failed too', () => {
  for (const sig of [{ failed: null, failedAtMs: 5 }, failure(9)]) {
    const r = rig();
    r.a.sig = failure(5);
    r.all.goOn('continue', ['a']);
    assert.equal(r.offer('a', 'draft').reason, 'draft');
    r.a.sig = sig;
    assert.deepEqual([r.offer().typed, r.writes, r.states()], [false, [], ['canceled']]);
  }
});

test('whether a stop would drop a message: while a copy waits or is typed, and not of one that is over', () => {
  const r = rig();
  assert.equal(r.all.goesTo('a'), false);
  r.send('commit your work', ['a']);
  assert.deepEqual([r.all.goesTo('a'), r.all.goesTo('b'), r.all.goesTo('nobody')], [true, false, false]);
  const { copyId } = r.offer();
  assert.equal(r.all.goesTo('a'), true, 'it is typed, and its Enter is not');
  assert.equal(r.enter(copyId), 'entered');
  r.all.done(1, copyId, 'sent');
  assert.equal(r.all.goesTo('a'), false);
  r.send('and push it', ['a']);
  r.all.cancel(r.all.snapshot().at(-1).id);
  assert.equal(r.all.goesTo('a'), false, 'taken back');
  r.send('and push it', ['a']);
  r.a.exited = true;
  assert.equal(r.all.goesTo('a'), false);
});

test('one whose turn failed goes on while its workflow runs, but not when that is in doubt', () => {
  let end = null;
  const r = rig({ turnEnd: () => end });
  Object.assign(r.a, { sig: { ...failure(5), busy: true }, _titleBusy: true, _cli: { status: 'busy', at: 0 } });
  const ids = () => r.all.goOn('continue', ['a']).ids;
  assert.deepEqual(ids(), []);
  end = { isUnsure: true };
  assert.deepEqual(ids(), []);
  end = { overMs: 1 };
  assert.deepEqual(ids(), ['a']);
  assert.deepEqual(ids(), [], 'once');
  assert.equal(r.offer().typed, true);
});
