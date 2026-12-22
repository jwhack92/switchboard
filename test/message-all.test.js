const test = require('node:test');
const assert = require('node:assert/strict');
const { createMessageAll, holdReason, checkText, keysFor, NOTICE_MS, ODD_IDLE_MS, LOOK_EVERY_MS, SENDING_MS, KEPT } = require('../message-all');

// message-all.js: that a message is typed into a session only when nothing
// speaks against it, and its Enter only into the same prompt. The sessions,
// their owners, the writes, the clock and the timers are fakes.

/** Sessions 'a' and 'b', idle for a minute and shown by window 1. */
function rig() {
  const r = { t: 1000000, sessions: new Map(), owners: new Map(), writes: [], refuse: false, changes: [], timers: [], logs: [], entered: [] };
  r.add = (id, extra = {}) => {
    const session = { _titleBusy: false, _idleSince: r.t - 60000, ...extra };
    r.sessions.set(id, session);
    r.owners.set(id, 1);
    return session;
  };
  const idOf = (session) => [...r.sessions].find(([, held]) => held === session)?.[0] ?? null;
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
  });
  r.a = r.add('a');
  r.b = r.add('b');
  r.send = (text = 'run the tests', ids = ['a']) => r.all.create(text, ids);
  r.offer = (id = 'a', screen = 'empty', windowId = 1) => r.all.offer(windowId, id, screen);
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
  assert.equal(r.all.enter(1, offered.copyId), 'entered');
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
  ]) {
    const r = rig();
    r.send();
    const { copyId } = r.offer();
    if (entered) r.all.enter(1, copyId);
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
  assert.equal(r.all.enter(2, copyId), 'stop');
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
  r.all.enter(1, first.copyId);
  r.all.done(1, first.copyId, 'sent');
  assert.equal(r.offer().text, 'second message');
});

test('a second Enter is never typed', () => {
  const r = rig();
  r.send();
  const { copyId } = r.offer();
  assert.equal(r.all.enter(1, copyId), 'entered');
  assert.equal(r.all.enter(1, copyId), 'stop');
  assert.deepEqual(r.writes.map(([, data]) => data).slice(1), ['\r']);
});

test('a key after the text means no Enter', () => {
  for (const later of [0, 5]) {
    const r = rig();
    r.send();
    const { copyId } = r.offer();
    r.t += later;
    r.all.typed(r.a, 'x');
    assert.equal(r.all.enter(1, copyId), 'stop');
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
    assert.equal(r.all.enter(1, copyId), 'stop', name);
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
  assert.equal(r.all.enter(1, copyId), 'later');
  r.t += NOTICE_MS;
  r.a.sig = { needsYou: true };
  assert.equal(r.all.enter(1, copyId), 'later');
  r.a.sig = { needsYou: false };
  assert.equal(r.all.enter(1, copyId), 'entered');
  assert.equal(r.writes.length, 2);
});

test('an Enter the terminal does not take is tried again', () => {
  const r = rig();
  r.send();
  const { copyId } = r.offer();
  r.refuse = true;
  assert.equal(r.all.enter(1, copyId), 'later');
  r.refuse = false;
  assert.equal(r.all.enter(1, copyId), 'entered');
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
  assert.equal(typed.all.enter(1, copyId), 'entered');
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
  assert.equal(sending.all.enter(1, copyId), 'entered');
});

test('a session that ends', () => {
  const r = rig();
  r.send('first message');
  r.send('second message');
  const { copyId } = r.offer();
  r.all.enter(1, copyId);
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
  assert.equal(r.all.enter(1, copyId), 'stop');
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
  r.all.enter(1, copyId);
  r.all.done(1, copyId, 'sent');
  r.all.ended(r.b);
  assert.ok(r.logs.length >= 4);
  assert.deepEqual(r.logs.filter((line) => line.includes('pineapple')), []);
});
