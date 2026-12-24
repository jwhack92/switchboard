'use strict';
// A list of next messages for one session (next-messages.js), with the real
// signals (session-signals.js): when a message goes, what pauses the list, and
// that nothing goes by itself after a start or under a new id. The window that
// types is played by the test: test/next-messages-send.test.js has the real one.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSessionSignals } = require('../session-signals');
const { createNextMessages, MAX_ITEMS, MAX_TEXT } = require('../next-messages');

const NOW = new Date(2026, 11, 22, 10, 0).getTime();
const tick = async () => { for (let i = 0; i < 5; i++) await null; };

/** A main process with one session 'a' shown by window 1. store: what an earlier one has saved. */
function rig({ store = new Map() } = {}) {
  const h = {
    T: NOW, store, map: new Map(), owners: new Map([['a', 1]]), jobs: [], told: [], handlers: {}, listeners: {}, aside: null, work: null,
    end: null, timers: new Set(), ownerListeners: [],
  };
  const setTimer = (fn, ms) => { const timer = { fn, at: h.T + ms }; h.timers.add(timer); return timer; };
  const clearTimer = (timer) => h.timers.delete(timer);
  h.signals = createSessionSignals({
    activeSessions: h.map, stopStateOf: () => 'none', faults: () => [], now: () => h.T, setTimer: () => 0, clearTimer() {},
    onChange: (id, entry) => h.next?.changed(id, entry), workOf: () => h.work,
    aside: { of: () => h.aside, ids: () => [], news: () => false, began() {} },
  });
  h.next = createNextMessages({
    ipcMain: { handle: (name, run) => { h.handlers[name] = run; }, on: (name, run) => { h.listeners[name] = run; } },
    registry: {
      ownerId: (id) => h.owners.get(id) ?? null, isOwner: (id, win) => h.owners.get(id) === win, windowIdOf: (event) => event.win,
      sendTo: (win, channel, job) => { h.jobs.push({ win, ...job }); return true; },
      windowById: (win) => (h.gone === win ? null : { id: win }),
      broadcast: (channel, change) => h.told.push(change), onOwnersChanged: (fn) => h.ownerListeners.push(fn),
    },
    log: { info() {}, error(...args) { h.logged = args; } },
    getSetting: (key) => (store.has(key) ? JSON.parse(store.get(key)) : null),
    setSetting: (key, value) => { if (h.full) throw new Error('disk full'); store.set(key, JSON.stringify(value)); },
    deleteSetting: (key) => store.delete(key),
    findSession: (id) => {
      for (const [key, session] of h.map) if (key === id || session.priorIds?.includes(id)) return { id: key, session };
      return { id, session: null };
    },
    signalsOf: (id) => (h.more ? { ...h.signals.entry(id), ...h.more } : h.signals.entry(id)), turnEnd: async () => h.end,
    now: () => h.T, setTimer, clearTimer,
  });
  h.rec = { _openedAt: NOW };
  h.map.set('a', h.rec);
  h.call = (...args) => h.handlers['next-messages']({ win: 1 }, ...args);
  h.pass = async (ms) => {
    const until = h.T + ms;
    for (;;) {
      await tick();
      const [due] = [...h.timers].filter((t) => t.at <= until).sort((x, y) => x.at - y.at);
      if (!due) break;
      h.timers.delete(due);
      h.T = due.at;
      due.fn();
    }
    h.T = until;
    await tick();
  };
  h.done = (outcome, why, job = h.jobs.at(-1)) => h.listeners['next-message-done']({ win: job.win }, job.no, { outcome, why });
  h.busy = (on, id = 'a') => h.signals.noteBusy(h.rec, id, on);
  /** A turn after what was sent, that ends well unless `end` says how. */
  h.turn = async (end = 'done', text = '') => {
    h.busy(true);
    await h.pass(20000);
    h.end = { end, text, atMs: h.T };
    h.busy(false);
  };
  h.add = async (...texts) => { for (const text of texts) assert.equal((await h.call('add', 'a', text)).error, undefined); };
  h.texts = () => h.jobs.map((job) => job.text);
  h.view = (id = 'a') => h.call('list', id);
  h.why = async () => { const { paused, why } = await h.view(); return paused ? why : ''; };
  return h;
}

test('five messages: each goes when the turn before it has ended, and not before', async () => {
  const h = rig();
  h.busy(true);
  await h.add('one', 'two', 'three');
  await h.pass(60000);
  assert.deepEqual(h.texts(), [], 'Claude works');
  assert.match((await h.view()).state, /when the turn has ended/);
  h.busy(false);
  await h.pass(900);
  assert.deepEqual(h.texts(), [], 'the end shows in several places: a moment of rest first');
  await h.pass(200);
  assert.deepEqual(h.jobs, [{ win: 1, no: 1, sessionId: 'a', text: 'one', untilMs: h.jobs[0].untilMs }]);
  assert.ok(h.jobs[0].untilMs > h.T && h.jobs[0].untilMs < h.T + 90000, 'the window gives up before main does');
  h.done('sent');
  await h.pass(3000);
  assert.deepEqual(h.texts(), ['one'], 'the prompt is empty and nothing works, but its turn has not begun');
  await h.turn();
  await h.pass(1100);
  assert.deepEqual(h.texts(), ['one', 'two']);
  h.done('sent');
  await h.turn();
  await h.pass(1100);
  h.done('sent');
  await h.turn();
  await h.pass(60000);
  const { items, sent, paused } = await h.view();
  assert.deepEqual([h.texts(), items, paused], [['one', 'two', 'three'], [], false]);
  assert.deepEqual(sent.map((one) => one.text), ['three', 'two', 'one']);
  assert.ok(sent[0].atMs > sent[2].atMs && sent[2].atMs > NOW);
});

test('only the last three that were sent are kept', async () => {
  const h = rig();
  await h.add('1', '2', '3', '4');
  for (let i = 0; i < 4; i++) { await h.pass(1100); h.done('sent'); await h.turn(); }
  assert.deepEqual((await h.view()).sent.map((one) => one.text), ['4', '3', '2']);
});

test('never into an open question, a session set aside, or while agents of it still work', async () => {
  const h = rig();
  h.signals.noteNeedsYou(h.rec, 'a', 'May I?');
  await h.add('one');
  await h.pass(60000);
  assert.match((await h.view()).state, /asks you something/);
  h.aside = { untilMs: null, sooner: true, error: '' };
  h.signals.noteAnswered(h.rec, 'a');
  await h.pass(60000);
  assert.match((await h.view()).state, /set aside/);
  h.aside = null;
  h.work = { agents: 2, more: 0, list: [] };
  h.signals.changed('a');
  await h.pass(60000);
  assert.match((await h.view()).state, /2 agents/);
  assert.deepEqual(h.jobs, []);
  h.work = null;
  h.signals.changed('a');
  await h.pass(1100);
  assert.deepEqual(h.texts(), ['one']);
});

test('a question that comes in the second before it goes holds it back', async () => {
  const h = rig();
  await h.add('one');
  await h.pass(900);
  h.signals.noteNeedsYou(h.rec, 'a', 'May I?');
  await h.pass(60000);
  assert.deepEqual(h.jobs, []);
});

for (const [end, text, why] of [
  ['stopped', '', /^The last turn was stopped\.$/],
  ['error', 'API Error: 500', /ended with an error: “API Error: 500”/],
  ['limit', "You've hit your limit · resets 3pm", /usage limit: “You've hit your limit · resets 3pm”/],
]) {
  test(`a turn that ended so pauses the list and says why: ${end}`, async () => {
    const h = rig();
    await h.add('one', 'two');
    await h.pass(1100);
    h.done('sent');
    await h.turn(end, text);
    await h.pass(60000);
    assert.deepEqual(h.texts(), ['one']);
    assert.match(await h.why(), why);
    assert.deepEqual(h.told.at(-1), { id: 'a', count: 1, paused: true, why: await h.why() });
    // Go on: the same end is no news any more.
    await h.call('goOn', 'a');
    await h.pass(1100);
    assert.deepEqual(h.texts(), ['one', 'two']);
  });
}

test('an old error does not hold up a list that is begun after it', async () => {
  const h = rig();
  h.end = { end: 'error', text: 'x', atMs: NOW - 1000 };
  await h.add('one');
  await h.pass(1100);
  assert.deepEqual(h.texts(), ['one']);
});

test('Esc before the first word of the answer: the transcript says nothing, the key does', async () => {
  const h = rig();
  await h.add('one', 'two');
  await h.pass(1100);
  h.done('sent');
  h.busy(true);
  await h.pass(500);
  h.next.typed('a', '\x1b');
  h.busy(false);
  await h.pass(60000);
  assert.deepEqual(h.texts(), ['one']);
  assert.equal(await h.why(), 'The last turn was stopped with Esc.');
});

test('Esc that only closed a menu: the turn went on and ended well, and so does the list', async () => {
  const h = rig();
  h.busy(true);
  await h.add('one');
  h.next.typed('a', '\x1b');
  await h.turn();
  await h.pass(1100);
  assert.deepEqual(h.texts(), ['one']);
});

test('a turn without an answer is looked at again for half a minute, then pauses', async () => {
  const h = rig();
  h.busy(true);
  await h.add('one');
  await h.pass(10);
  await h.turn('open');
  await h.pass(1100);
  assert.equal(await h.why(), '');
  await h.pass(14000);
  assert.equal(await h.why(), '', 'its last line can come late');
  await h.pass(17000);
  assert.match(await h.why(), /without an answer/);
  assert.deepEqual(h.jobs, []);
});

test('a command without a turn (/model) is not waited for; for any other message that is odd', async () => {
  const h = rig();
  await h.add('/model opus', 'two', 'three');
  await h.pass(1100);
  h.done('sent');
  await h.pass(7000);
  assert.deepEqual(h.texts(), ['/model opus', 'two']);
  h.done('sent');
  await h.pass(7000);
  assert.match(await h.why(), /No turn began/);
  assert.equal(h.jobs.length, 2);
});

test('a turn that begins late takes the pause back, and one of the user much later does not', async () => {
  const late = rig();
  await late.add('one', 'two');
  await late.pass(1100);
  late.done('sent');
  await late.pass(7000);
  assert.match(await late.why(), /No turn began/);
  late.busy(true);
  assert.equal(await late.why(), '');
  await late.turn();
  await late.pass(1100);
  assert.deepEqual(late.texts(), ['one', 'two']);
  const much = rig();
  await much.add('one', 'two');
  await much.pass(1100);
  much.done('sent');
  await much.pass(200000);
  much.busy(true);
  assert.match(await much.why(), /No turn began/);
});

test('a paused list stays so when the turn is of something else: of "Send now", or of what the user wrote', async () => {
  for (const [begin, sent] of [
    [async (h) => { h.call('sendNow', 'a', (await h.view()).items[0].id); await tick(); h.done('sent'); }, ['one', 'two']],
    [async (h) => { h.next.typed('a', 'm'); h.next.typed('a', '\r'); }, ['one']],
    [async (h) => { h.next.typed('a', '\x1b[A'); h.next.typed('a', '\r'); }, ['one']], // an earlier message, with the arrow
  ]) {
    const h = rig();
    await h.add('one', 'two', 'three');
    await h.pass(1100);
    h.done('sent');
    await h.pass(7000);
    assert.match(await h.why(), /No turn began/);
    await begin(h);
    await h.turn();
    await h.pass(3000);
    assert.match(await h.why(), /No turn began/);
    assert.deepEqual(h.texts(), sent);
  }
});

test('the window could not type: it stays first, is tried a few times, and at once when the terminal changes', async () => {
  const h = rig();
  await h.add('one');
  await h.pass(1100);
  h.done('not', 'There is text at the prompt.');
  assert.match((await h.view()).state, /text at the prompt/);
  for (const ms of [2000, 5000, 15000]) { await h.pass(ms + 10); h.done('not', 'There is text at the prompt.'); }
  assert.equal(h.jobs.length, 4);
  await h.pass(3600000);
  assert.equal(h.jobs.length, 4, 'nothing polls');
  h.listeners['next-message-look']({ win: 2 }, 'a');
  await h.pass(1100);
  assert.equal(h.jobs.length, 4, 'a window that does not show it has no say');
  h.listeners['next-message-look']({ win: 1 }, 'a');
  await h.pass(1100);
  assert.equal(h.jobs.length, 5);
});

test('typed but not sent, or no answer from the window: it pauses, and the message is not lost', async () => {
  const h = rig();
  await h.add('one');
  await h.pass(1100);
  h.done('typed', 'It stands at the prompt.');
  assert.equal(await h.why(), 'It stands at the prompt.');
  await h.call('goOn', 'a');
  await h.pass(1100);
  await h.pass(91000);
  assert.match(await h.why(), /did not answer/);
  assert.deepEqual((await h.view()).items.map((one) => one.text), ['one']);
});

test('only the window that was asked can say that it is sent', async () => {
  const h = rig();
  await h.add('one');
  await h.pass(1100);
  h.listeners['next-message-done']({ win: 2 }, 1, { outcome: 'sent' });
  assert.equal((await h.view()).count, 1);
  h.done('sent');
  h.done('sent');
  assert.deepEqual([(await h.view()).count, (await h.view()).sent.length], [0, 1]);
});

test('the session moves to another window: that one types the next', async () => {
  const h = rig();
  h.owners.delete('a');
  await h.add('one');
  await h.pass(60000);
  assert.deepEqual(h.jobs, []);
  h.owners.set('a', 2);
  h.ownerListeners.forEach((fn) => fn());
  await h.pass(1100);
  assert.equal(h.jobs[0].win, 2);
});

test('paused by the user: nothing goes until Go on, and a list can be written before it begins', async () => {
  const h = rig();
  await h.call('pause', 'a');
  await h.add('one', 'two');
  await h.pass(60000);
  assert.deepEqual([h.jobs, await h.why()], [[], 'Press Go on to start it.']);
  await h.call('goOn', 'a');
  await h.pass(1100);
  assert.deepEqual(h.texts(), ['one']);
});

test('Send now does not wait for a workflow or an agent that goes on after the turn, and the list does', async () => {
  for (const goesOn of [{ workflows: { count: 1 } }, { work: { agents: 1, more: 0, list: [] } }]) {
    const h = rig();
    h.more = { busy: true, turnOverMs: 1, ...goesOn };
    await h.add('one');
    await h.pass(60000);
    assert.deepEqual(h.texts(), []);
    assert.match((await h.view()).state, /still (?:runs|works)/);
    h.more = { ...h.more, turnOverMs: undefined, turnUnsure: true };
    assert.deepEqual(await h.call('sendNow', 'a', (await h.view()).items[0].id), { sent: false, why: 'It is not certain yet that no turn of it runs.' });
    h.more = { ...h.more, turnOverMs: 1, turnUnsure: undefined };
    const answer = h.call('sendNow', 'a', (await h.view()).items[0].id);
    await tick();
    assert.deepEqual(h.texts(), ['one']);
    h.done('sent');
    assert.deepEqual(await answer, { sent: true, why: '' });
  }
});

test('Send now: this one, also out of a paused list, which stays paused; not while Claude works', async () => {
  const h = rig();
  await h.call('pause', 'a');
  await h.add('one', 'two');
  const two = (await h.view()).items[1].id;
  h.busy(true);
  assert.deepEqual(await h.call('sendNow', 'a', two), { sent: false, why: 'Claude works. The next one goes when the turn has ended.' });
  h.busy(false);
  const answer = h.call('sendNow', 'a', two);
  await tick();
  assert.deepEqual(h.texts(), ['two']);
  assert.match((await h.call('remove', 'a', two)).error, /being sent/);
  h.done('sent');
  assert.deepEqual(await answer, { sent: true, why: '' });
  await h.turn();
  await h.pass(60000);
  assert.deepEqual([h.texts(), (await h.view()).items.map((one) => one.text)], [['two'], ['one']]);
});

test('one message beside the list: it goes first and at once, or is taken out again, never later by itself', async () => {
  for (const waiting of [[], ['one']]) {
    const h = rig();
    await h.call('pause', 'a');
    await h.add(...waiting);
    if (!waiting.length) await h.call('goOn', 'a');
    const refused = h.next.sendAlone('a', 'now');
    await tick();
    assert.equal(h.texts().at(-1), 'now');
    h.done('not', 'There is text at the prompt. Send it or delete it, then the list goes on.');
    assert.deepEqual(await refused, { sent: false, why: 'There is text at the prompt. Send it or delete it.' });
    await h.pass(60000);
    assert.deepEqual([h.texts(), (await h.view()).items.map((one) => one.text)], [['now'], waiting]);

    const sent = h.next.sendAlone('a', 'again');
    await tick();
    h.done('sent');
    assert.deepEqual(await sent, { sent: true, why: '' });
    assert.deepEqual((await h.view()).items.map((one) => one.text), waiting);
  }
});

test('one message beside the list: nothing is added while Claude works, and one that may have been typed stays, paused', async () => {
  const h = rig();
  h.busy(true);
  assert.deepEqual(await h.next.sendAlone('a', 'now'), { sent: false, why: 'Claude works.' });
  assert.match((await h.next.sendAlone('a', ' ')).why, /Claude works/);
  h.busy(false);
  assert.equal((await h.next.sendAlone('a', ' ')).why, 'The message is empty.');
  assert.equal((await h.next.sendAlone('nobody', 'x')).why, 'The session is not running.');
  assert.deepEqual(h.jobs, []);
  const typed = h.next.sendAlone('a', 'now');
  await tick();
  h.done('typed', 'It stands at the prompt.');
  assert.deepEqual(await typed, { sent: false, why: 'It stands at the prompt.', kept: true });
  assert.deepEqual([(await h.view()).items.map((one) => one.text), await h.why()], [['now'], 'It stands at the prompt.']);
  await h.call('goOn', 'a');
  await h.call('pause', 'a');
  await h.pass(6000);
  const lost = h.next.sendAlone('a', 'later');
  await h.pass(91000);
  const { sent, unsure, kept, why } = await lost;
  assert.deepEqual([sent, unsure, kept], [false, true, true], 'its window gave no answer: nobody knows');
  assert.match(why, /^Nobody knows whether/);
});

test('the session ends: the list pauses, is kept, and does not go by itself when it is opened again', async () => {
  const h = rig();
  h.busy(true);
  await h.add('one');
  h.rec.exited = true;
  h.map.delete('a');
  h.signals.noteExit(h.rec, ['a'], { exitCode: 0 });
  assert.equal(await h.why(), 'The session has ended.');
  assert.match((await h.call('goOn', 'a')).error, /not running/);
  h.rec = { _openedAt: h.T };
  h.map.set('a', h.rec);
  h.signals.noteSpawn('a');
  await h.pass(60000);
  assert.deepEqual(h.jobs, []);
  await h.call('goOn', 'a');
  await h.pass(1100);
  assert.deepEqual(h.texts(), ['one']);
});

test('a list for a session that does not run waits for Go on', async () => {
  const h = rig();
  h.map.clear();
  await h.add('one');
  assert.match(await h.why(), /Open it, then press Go on/);
});

test('after a start of the app every list is there, paused, and nothing is sent', async () => {
  const before = rig();
  before.busy(true);
  await before.add('one', 'two');
  const h = rig({ store: before.store });
  assert.deepEqual([(await h.view()).items.map((one) => one.text), await h.why()], [['one', 'two'], 'Switchboard was started again.']);
  assert.deepEqual(await h.call('all'), { a: { count: 2, paused: true, why: 'Switchboard was started again.' } });
  h.signals.noteSpawn('a');
  h.signals.changed('a');
  await h.pass(60000);
  assert.deepEqual(h.jobs, []);
});

test('a message whose Enter had gone to the terminal when the app ended is not taken for one that was not sent', async () => {
  const before = rig();
  await before.add('one', 'two');
  await before.pass(2000);
  before.next.typed('a', PASTE('one'));
  const early = rig({ store: new Map(before.store) });
  assert.equal(await early.why(), 'Switchboard was started again.');
  before.next.typed('a', '\r');
  const h = rig({ store: new Map(before.store) });
  assert.deepEqual([(await h.view()).items.map((one) => one.text), (await h.view()).paused], [['one', 'two'], true]);
  assert.match(await h.why(), /ended while it sent “one”. It may have been sent/);
  // Once it is known, nothing of it is kept.
  before.listeners['next-message-done']({ win: 1 }, before.jobs[0].no, { outcome: 'sent' });
  const after = rig({ store: new Map(before.store) });
  assert.deepEqual([(await after.view()).items.map((one) => one.text), await after.why()], [['two'], 'Switchboard was started again.']);
});

test('the end of a session by a quit is no news: the next start gives its own reason, whether the end was told before or after the database was closed', async () => {
  for (const isClosed of [false, true]) {
    const before = rig();
    before.busy(true);
    await before.add('one', 'two');
    before.next.quitting();
    before.full = isClosed;
    before.rec.exited = true;
    before.map.delete('a');
    before.signals.noteExit(before.rec, ['a'], { exitCode: 0 });
    await before.pass(60000);
    assert.equal(before.logged, undefined, 'nothing was to be saved');
    const h = rig({ store: before.store });
    assert.deepEqual([(await h.view()).items.map((one) => one.text), await h.why()], [['one', 'two'], 'Switchboard was started again.']);
  }
});

test('at a quit: a list that was paused keeps its reason, and a message its window sent meanwhile is not there again', async () => {
  const paused = rig();
  await paused.call('pause', 'a');
  await paused.add('one');
  const why = await paused.why();
  paused.next.quitting();
  paused.map.delete('a');
  paused.signals.noteExit(paused.rec, ['a'], { exitCode: 0 });
  assert.equal(await rig({ store: paused.store }).why(), why);

  const sending = rig();
  await sending.add('one', 'two');
  await sending.pass(2000);
  sending.next.quitting();
  sending.next.typed('a', PASTE('one'));
  sending.next.typed('a', '\r');
  sending.rec.exited = true;
  sending.map.delete('a');
  sending.signals.noteExit(sending.rec, ['a'], { exitCode: 0 });
  assert.match(await rig({ store: new Map(sending.store) }).why(), /ended while it sent “one”/);
  sending.done('sent');
  assert.deepEqual((await rig({ store: sending.store }).view()).items.map((one) => one.text), ['two']);
});

test('what is damaged in the store is left out', async () => {
  const store = new Map([['nextMessages', '["a","b","c"]'], ['nextMessages:a', '{"items":[{"id":"1","text":"one"},{"id":2},null],"sent":"x"}'], ['nextMessages:b', '7']]);
  const h = rig({ store });
  assert.deepEqual((await h.view()).items, [{ id: '1', text: 'one' }]);
  assert.deepEqual([store.get('nextMessages'), store.has('nextMessages:b')], ['["a"]', false]);
});

test('/clear or a branch: the row that goes on has the list, paused; the old one and a fork have none', async () => {
  const h = rig();
  h.busy(true);
  await h.add('one');
  h.map.delete('a');
  h.map.set('b', Object.assign(h.rec, { realSessionId: 'b', priorIds: ['a'] }));
  h.owners.delete('a');
  h.owners.set('b', 1);
  h.next.rekey('a', 'b');
  assert.deepEqual(h.told.at(-1), { id: 'b', count: 1, paused: true, why: h.told.at(-1).why, was: 'a' });
  assert.match(h.told.at(-1).why, /new ID/);
  h.busy(false, 'b');
  await h.pass(60000);
  assert.deepEqual(h.jobs, []);
  assert.deepEqual(Object.keys(await h.call('all')), ['b']);
  assert.deepEqual([...h.store.keys()].sort(), ['nextMessages', 'nextMessages:b']);
  assert.equal((await h.view('a')).id, 'b', 'a panel that has the old id finds it');
  assert.deepEqual((await h.view('fork')).items, []);
});

test('Continue in new session: what waits goes to the session that goes on', async () => {
  const h = rig();
  h.busy(true);
  await h.add('one');
  h.map.set('n', { _openedAt: h.T });
  await h.call('follow', 'a', 'n');
  assert.deepEqual([(await h.view('a')).count, (await h.view('n')).items.map((one) => one.text), (await h.view('n')).paused], [0, ['one'], true]);
});

test('/clear as one of the messages: the rest waits for Go on, and /clear itself is counted as sent', async () => {
  const h = rig();
  await h.add('/clear', 'two');
  await h.pass(1100);
  h.map.delete('a');
  h.map.set('b', Object.assign(h.rec, { realSessionId: 'b', priorIds: ['a'] }));
  h.next.rekey('a', 'b');
  h.done('sent');
  const { items, sent, paused } = await h.view('b');
  assert.deepEqual([items.map((one) => one.text), sent.map((one) => one.text), paused], [['two'], ['/clear'], true]);
});

test('add, edit, move, delete, bring back; an old picture of the list does no harm', async () => {
  const h = rig();
  await h.call('pause', 'a');
  await h.add('one', 'two', 'three');
  const ids = (await h.view()).items.map((one) => one.id);
  await h.call('move', 'a', ids[2], -1);
  await h.call('move', 'a', ids[0], -1); // the first stays
  await h.call('edit', 'a', ids[1], 'two\r\nlines\x1b[31m\n');
  const texts = async () => (await h.view()).items.map((one) => one.text);
  assert.deepEqual(await texts(), ['one', 'three', 'two\nlines[31m']);
  assert.deepEqual(await h.call('remove', 'a', ids[2]), { at: 1 });
  await h.call('add', 'a', 'three', 1);
  assert.deepEqual(await texts(), ['one', 'three', 'two\nlines[31m']);
  assert.match((await h.call('edit', 'a', ids[2], 'x')).error, /sent or deleted/);
  // One that another window has changed since the edit began.
  assert.match((await h.call('edit', 'a', ids[0], 'mine', 'an older text')).error, /another window/);
  assert.deepEqual(await texts(), ['one', 'three', 'two\nlines[31m']);
  await h.call('edit', 'a', ids[0], 'mine', 'one');
  assert.equal((await texts())[0], 'mine');
});

test('the limits: 50 messages, 20,000 characters, no empty one, no plain terminal', async () => {
  const h = rig();
  await h.call('pause', 'a');
  assert.match((await h.call('add', 'a', 'x'.repeat(MAX_TEXT + 1))).error, /20,000 characters\. This one has 20,001/);
  assert.match((await h.call('add', 'a', ' \n ')).error, /empty/);
  await h.add('x'.repeat(MAX_TEXT), ...Array.from({ length: MAX_ITEMS - 1 }, (_, i) => `m${i}`));
  assert.match((await h.call('add', 'a', 'one more')).error, /50 next messages/);
  h.map.set('t', { isPlainTerminal: true });
  assert.match((await h.call('add', 't', 'x')).error, /plain terminal/);
  assert.match((await h.call('constructor')).error, /unknown action/);
});

test('what cannot be saved is not shown as done', async () => {
  const h = rig();
  h.full = true;
  assert.equal((await h.call('add', 'a', 'one')).error, 'It could not be saved.');
  assert.deepEqual([(await h.view()).count, h.told], [0, []]);
});

test('a /resume: the list stays with the conversation that was left, paused, and nothing of it goes to the other one', async () => {
  const h = rig();
  await h.call('add', 'a', 'for a');
  h.map.delete('a');
  h.map.set('b', Object.assign(h.rec, { priorIds: ['a'] }));
  h.owners.set('b', 1);
  h.signals.changed('a');
  h.signals.changed('b');
  await h.pass(10000);
  assert.equal(h.jobs.length, 0);
  const [left, other] = [await h.call('list', 'a'), await h.call('list', 'b')];
  assert.deepEqual([left.id, left.items.map((one) => one.text), left.paused, left.why, left.running], ['a', ['for a'], true, 'The session has ended.', false]);
  assert.deepEqual([other.id, other.items, other.running], ['b', [], true]);
  assert.match((await h.call('goOn', 'a')).error, /not running/);
});

test('a turn the transcript knows nothing of is not taken for a good one', async () => {
  const h = rig();
  h.end = { end: 'done', text: '', atMs: NOW - 1000 }; // of the conversation before a /resume
  await h.add('one', 'two');
  await h.pass(1100);
  h.done('sent');
  h.busy(true);
  await h.pass(20000);
  h.busy(false);
  await h.pass(1100);
  assert.equal(await h.why(), '', 'its last line may still be written: one more look');
  await h.pass(31000);
  assert.match(await h.why(), /not known how the last turn ended/);
  assert.deepEqual(h.texts(), ['one']);
  await h.call('goOn', 'a');
  await h.pass(1100);
  assert.deepEqual(h.texts(), ['one', 'two'], 'the user has looked');
});

test('a session whose transcript is out of reach goes on: nothing says that a turn ended badly', async () => {
  const h = rig();
  await h.add('one', 'two');
  await h.pass(1100);
  h.done('sent');
  h.busy(true);
  await h.pass(20000);
  h.busy(false);
  await h.pass(1100);
  assert.deepEqual(h.texts(), ['one', 'two']);
});

test('the computer slept while it was typed: an answer that comes late still counts, and it is not sent again', async () => {
  const h = rig();
  await h.add('one', 'two');
  await h.pass(1100);
  await h.pass(91000);
  assert.match(await h.why(), /did not answer/);
  h.done('sent');
  const { items, sent, paused, why } = await h.view();
  assert.deepEqual([items.map((one) => one.text), sent.map((one) => one.text), paused], [['two'], ['one'], true]);
  assert.match(why, /was sent, but late/);
  h.done('sent');
  assert.equal((await h.view()).sent.length, 1);
  await h.call('goOn', 'a');
  await h.pass(1100);
  assert.deepEqual(h.texts(), ['one', 'two']);
});

const PASTE = (text) => `\x1b[200~${text}\x1b[201~`;

test('the page of the window was loading when a message was due: it is tried again, and the list goes on', async () => {
  const h = rig();
  await h.add('one');
  await h.pass(1100);
  await h.handlers['next-messages']({ win: 2 }, 'all');
  await h.pass(3000);
  assert.equal(h.jobs.length, 1, 'another window that loads has nothing to do with it');
  await h.call('all'); // the first thing a page asks for
  assert.equal(await h.why(), '');
  await h.pass(2100);
  assert.deepEqual(h.texts(), ['one', 'one']);
  h.done('sent', '', h.jobs[0]);
  assert.equal((await h.view()).count, 1, 'the page before has no say any more');
  h.done('sent');
  assert.equal((await h.view()).count, 0);
});

test('the window closes while it types: another one that shows the session gets the message', async () => {
  const h = rig();
  await h.add('one');
  await h.pass(1100);
  h.gone = 1;
  h.owners.delete('a');
  h.ownerListeners.forEach((fn) => fn());
  await h.pass(30000);
  h.owners.set('a', 2);
  h.ownerListeners.forEach((fn) => fn());
  await h.pass(1100);
  assert.deepEqual(h.jobs.map((job) => job.win), [1, 2]);
});

test('the page is loaded again after the paste: it may stand at the prompt, so the list pauses', async () => {
  const h = rig();
  await h.add('one');
  await h.pass(1100);
  h.next.typed('a', PASTE('one'));
  await h.call('all');
  assert.match(await h.why(), /while the message was typed/);
  await h.pass(60000);
  assert.equal(h.jobs.length, 1);
});

test('the page is loaded again after the Enter: the message is sent', async () => {
  const h = rig();
  await h.add('one', 'two');
  await h.pass(1100);
  h.next.typed('a', PASTE('one'));
  h.next.typed('a', '\r');
  await h.call('all');
  assert.deepEqual((await h.view()).items.map((one) => one.text), ['two']);
});

/** What the window sends goes through main, which can hold it back: true when it reached the terminal. */
const arrives = (h, data) => h.next.typed('a', data) !== false;

test('Pause while a message is on its way: not typed, or typed without its Enter; the next Enter is the user\'s', async () => {
  const early = rig();
  await early.add('one');
  await early.pass(1100);
  await early.call('pause', 'a');
  assert.equal(arrives(early, PASTE('one')), false);
  early.done('typed', 'It stands at the prompt.');
  assert.equal(await early.why(), 'Press Go on to start it.');
  assert.equal((await early.view()).count, 1);
  await early.call('goOn', 'a');
  await early.pass(1100);
  assert.deepEqual([early.jobs.length, arrives(early, PASTE('one')), arrives(early, '\r')], [2, true, true]);

  const late = rig();
  await late.add('one');
  await late.pass(1100);
  assert.equal(arrives(late, PASTE('one')), true);
  await late.call('pause', 'a');
  assert.equal(arrives(late, '\r'), false);
  late.done('sent');
  assert.equal((await late.view()).count, 1);
  assert.match(await late.why(), /stands at the prompt.*not pressed/);
  assert.equal(arrives(late, '\r'), true);
});

for (const [key, name] of [['\x1b', 'Esc'], ['\x03', 'Ctrl+C']]) {
  test(`${name} between the text and its Enter: it is not sent, and the list pauses`, async () => {
    const h = rig();
    await h.add('one');
    await h.pass(1100);
    arrives(h, PASTE('one'));
    assert.equal(arrives(h, key), true, 'the key itself goes to the program');
    assert.equal(arrives(h, '\r'), false);
    h.done('sent');
    assert.equal(arrives(h, '\r'), true, 'one Enter is held back, no more');
    assert.deepEqual([(await h.view()).count, (await h.view()).paused], [1, true]);
  });
}

test('Send now, and Pause before its Enter: it says that it is not sent', async () => {
  const h = rig();
  await h.call('pause', 'a');
  await h.add('one');
  const answer = h.call('sendNow', 'a', (await h.view()).items[0].id);
  await tick();
  assert.equal(arrives(h, PASTE('one')), true, 'out of a list that is paused');
  await h.call('pause', 'a');
  assert.equal(arrives(h, '\r'), false);
  h.done('sent');
  assert.equal((await answer).sent, false);
});

test('the user presses Enter before the window does: it does not say that the message still stands there', async () => {
  const h = rig();
  await h.add('one');
  await h.pass(1100);
  arrives(h, PASTE('one'));
  arrives(h, '\r');
  h.done('typed', 'It stands at the prompt.');
  assert.match(await h.why(), /may have been sent/);
});

test('an Enter that the terminal did not take is no message sent', async () => {
  for (const change of [(h) => { h.rec.exited = true; }, (h) => h.owners.set('a', 2)]) {
    const h = rig();
    await h.add('one');
    await h.pass(1100);
    change(h);
    h.done('sent');
    assert.deepEqual([(await h.view()).count, (await h.view()).paused], [1, true]);
  }
});

test('the disk is full: Pause pauses all the same', async () => {
  const h = rig();
  await h.add('one');
  h.full = true;
  assert.equal((await h.call('pause', 'a')).error, undefined);
  await h.pass(60000);
  assert.deepEqual([h.jobs, await h.why()], [[], 'Press Go on to start it.']);
});

test('an answer about no message breaks nothing, while a list waits', async () => {
  const h = rig();
  h.busy(true);
  await h.add('one');
  assert.doesNotThrow(() => h.listeners['next-message-done']({ win: 1 }, undefined, undefined));
  assert.equal((await h.view()).items.length, 1);
});

test('a paste of the user while a message is on its way is the user\'s: Pause does not hold it back', async () => {
  const h = rig();
  await h.add('one');
  await h.pass(1100);
  await h.call('pause', 'a');
  assert.equal(arrives(h, PASTE('my own words')), true);
  assert.equal(arrives(h, PASTE('one')), false);
});
