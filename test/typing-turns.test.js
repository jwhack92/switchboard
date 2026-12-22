'use strict';
// Only one part of the app types into a session at a time (typing-turns.js): the
// turns alone, and the three that take them, all on the same session: its next
// messages, "continue" after a limit, and a message to all.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTypingTurns, SENT_MS } = require('../typing-turns');
const { createNextMessages } = require('../next-messages');
const { createMessageAll } = require('../message-all');
const { AFTER_MS } = require('../plan-use');
const { boot, T0 } = require('../test-support/plan-use-boot');

const HOUR = 60 * 60000;

test('one at a time, and after something was sent the others wait a little longer', async () => {
  const timers = [], freed = [], order = [];
  const turns = createTypingTurns({ onFree: (s) => freed.push(s), setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimer: (n) => { if (n) timers[n - 1].isOff = true; } });
  const [one, other] = [{}, {}];
  assert.equal(turns.take(one, 'a'), true);
  assert.deepEqual([turns.isTaken(one, 'a'), turns.isTaken(one, 'b'), turns.isTaken(other, 'b')], [false, true, false]);
  assert.equal(turns.take(one, 'b'), false);
  turns.give(one, 'b'); // it is not his
  assert.equal(turns.isTaken(one, 'b'), true);
  const waits = turns.whenFree(one, 'b').then(() => order.push('b goes'));
  turns.give(one, 'a', { sent: true });
  assert.equal(timers[0].ms, SENT_MS);
  assert.equal(turns.isTaken(one, 'b'), true);
  assert.equal(turns.take(one, 'a'), true, 'the same one may go on at once');
  assert.equal(timers[0].isOff, true);
  turns.give(one, 'a');
  await waits;
  assert.deepEqual([order, freed, turns.isTaken(one, 'b')], [['b goes'], [one], false]);
  await turns.whenFree(one, 'b'); // free already
  turns.give(one, 'a', { sent: true }); // a second time says nothing
  assert.equal(timers.length, 1);
});

/** Session 'a', stopped at a limit, with all three on one clock: that of test-support/plan-use-boot.js. */
async function all() {
  let h = null;
  const turns = createTypingTurns({ onFree: () => h.next.free('a'), setTimer: (...args) => h.setTimer(...args), clearTimer: (timer) => h.clearTimer(timer) });
  h = boot({ turns });
  h.turns = turns;
  h.add('a');
  h.a = Object.assign(h.map.get('a'), { _titleBusy: false, _idleSince: 0, outputMark: 5 });
  h.jobs = [];
  h.writes = [];
  h.heardNext = {};
  h.next = createNextMessages({
    ipcMain: { handle: (name, fn) => { h.heardNext[name] = fn; }, on: (name, fn) => { h.heardNext[name] = fn; } },
    registry: {
      ownerId: h.ownerOf, isOwner: (id, win) => h.ownerOf(id) === win, windowIdOf: (event) => event.window, onOwnersChanged() {}, broadcast() {},
      sendTo: (_win, _channel, job) => { h.jobs.push(job); return true; },
    },
    log: { info() {}, error() {} }, getSetting: () => null, setSetting() {}, deleteSetting() {},
    findSession: (id) => ({ id, session: h.map.get(id) || null }), signalsOf: () => ({ live: true, busy: h.a.sig.busy }), turnEnd: async () => null,
    turns, now: () => h.T, setTimer: h.setTimer, clearTimer: h.clearTimer,
  });
  h.message = createMessageAll({
    resolve: (id) => h.map.get(id) || null, idOf: () => 'a', ownerOf: h.ownerOf, stopStateOf: () => 'none',
    write: (_session, data) => { h.writes.push(data); return true; }, onChange() {}, turns, log: { info() {} },
    now: () => h.T, setTimer: h.setTimer, clearTimer: h.clearTimer,
  });
  h.say = (action, ...args) => h.heardNext['next-messages']({ window: 1 }, action, 'a', ...args);
  h.ended = (outcome = 'sent') => h.heardNext['next-message-done']({ window: 1 }, h.jobs.at(-1).no, { outcome });
  const { busy } = h;
  h.busy = (id, on) => { busy(id, on); h.next.changed(id, { live: true, busy: on }); };
  await h.stopAt('a', T0 + HOUR);
  h.plan.setGoOn('a', true);
  return h;
}

test('a next message is on its way when the limit is over: no "continue" after it', async () => {
  const h = await all();
  await h.goTo(T0 + HOUR + AFTER_MS - 2000);
  await h.say('add', 'go on with the tests');
  await h.goTo(T0 + HOUR + AFTER_MS + 1000);
  assert.equal(h.jobs.length, 1);
  assert.deepEqual(h.typed(), []);
  h.ended();
  await h.goTo(h.T + 500);
  assert.deepEqual(h.typed(), [], 'its turn has not begun, and will');
  h.busy('a', true);
  await h.goTo(h.T + 60000);
  assert.deepEqual([h.typed(), h.notSent()], [[], []]);
});

test('a next message that could not be typed: then "continue" goes, once, and the message waits for the turn after it', async () => {
  const h = await all();
  await h.goTo(T0 + HOUR + AFTER_MS - 2000);
  await h.say('add', 'go on with the tests');
  await h.goTo(T0 + HOUR + AFTER_MS + 1000);
  h.ended('not');
  await h.goTo(h.T + 200);
  assert.equal(h.typed().length, 1);
  assert.match((await h.say('list')).state, /typing something else/);
  await h.goTo(h.T + 30000);
  assert.equal(h.jobs.length, 1, 'nothing goes while the other one types');
  await h.answer(h.typed()[0].request, { ok: true });
  h.busy('a', true);
  await h.goTo(h.T + 30000);
  assert.deepEqual([h.jobs.length, h.typed().length], [1, 1]);
  h.busy('a', false);
  await h.goTo(h.T + 2000);
  assert.equal(h.jobs.length, 2);
});

test('while "continue" is typed a message to all waits, and says for what', async () => {
  const h = await all();
  await h.goTo(T0 + HOUR + AFTER_MS + 500);
  assert.equal(h.typed().length, 1);
  h.message.create('stop at a good point', ['a']);
  assert.deepEqual(h.message.offer(1, 'a', 'empty', 5), { typed: false, reason: 'other' });
  assert.deepEqual(h.writes, []);
  await h.answer(h.typed()[0].request, { ok: false, why: 'There is text at the prompt already.' });
  assert.equal(h.message.offer(1, 'a', 'empty', 5).typed, true);
});

test('a message to all is being typed: the next message waits, and goes when that one was taken back', async () => {
  const h = await all();
  h.plan.setGoOn('a', false);
  h.message.create('stop at a good point', ['a']);
  const { copyId } = h.message.offer(1, 'a', 'empty', 5);
  await h.say('add', 'then this');
  await h.goTo(h.T + 5000);
  assert.deepEqual(h.jobs, []);
  assert.equal((await h.say('sendNow', (await h.say('list')).items[0].id)).sent, false);
  h.message.done(1, copyId, 'unsent');
  await h.goTo(h.T + 2000);
  assert.equal(h.jobs.length, 1);
});

test('the window goes while it types "continue": the session is not held for minutes, and the user hears of it', async () => {
  const h = await all();
  await h.goTo(T0 + HOUR + AFTER_MS + 500);
  assert.equal(h.typed().length, 1);
  h.plan.pageGone(2);
  await h.goTo(h.T + 100);
  assert.equal(h.turns.isTaken(h.a, 'a button'), true, 'that was another window');
  assert.deepEqual(h.notSent(), []);
  h.plan.pageGone(1);
  await h.goTo(h.T + SENT_MS + 100);
  assert.equal(h.turns.isTaken(h.a, 'a button'), false);
  assert.match(JSON.stringify(h.notSent()), /closed or loaded again/);
});
