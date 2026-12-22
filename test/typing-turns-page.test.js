'use strict';
// What a window types because the user pressed something, against what the app
// types by itself, both on one session and in both orders. Real: the turns
// (typing-turns.js), main's half for the windows (typing-turns-page.js), the
// page's (public/typing-turn.js), the typing (public/prompt-typing.js), the
// answers (session-answer.js). Fake: the clock of main, the screen, the program.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createTypingTurns, SENT_MS, BY_HAND_MS } = require('../typing-turns');
const { createPageTurns, LOST_MS } = require('../typing-turns-page');
const { createSessionAnswer } = require('../session-answer');
const { createMessageAll } = require('../message-all');
const PromptScreen = require('../public/prompt-screen');
const PromptText = require('../public/prompt-text');
const { typingGate } = require('../public/ctx-handoff');

const RULE = '\u2500'.repeat(60);
const BOX = (text = '') => ({ rows: ['\u25cf done', '', RULE, `\u276f ${text}`, RULE, '  status'], cursorY: 3 });
const paste = (text) => `\x1b[200~${text}\x1b[201~`;
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve)); };
const BUSY = /^Switchboard is typing something else/;

/** One session 'a', shown in window 1. The clock of main stands until goOn(ms). */
function boot() {
  const h = { T: 0, timers: [], freed: 0, gone: [], heard: {}, sent: [], owner: 1 };
  const setTimer = (fn, ms) => { const timer = { fn, at: h.T + ms }; h.timers.push(timer); return timer; };
  const clearTimer = (timer) => { h.timers = h.timers.filter((one) => one !== timer); };
  h.goOn = async (ms) => {
    const end = h.T + ms;
    for (;;) {
      await settle();
      const [next] = h.timers.filter((one) => one.at <= end).sort((x, y) => x.at - y.at);
      if (!next) break;
      clearTimer(next);
      h.T = next.at;
      next.fn();
    }
    h.T = end;
  };
  h.session = { rendererAttached: true, outputMark: 5, projectPath: '/w', _titleBusy: false, _idleSince: -1e6, sig: {} };
  h.turns = createTypingTurns({ onFree: () => { h.freed += 1; }, setTimer, clearTimer, now: () => h.T });
  const ipcMain = { handle: (name, fn) => { h.heard[name] = fn; }, on: (name, fn) => { h.heard[name] = fn; } };
  const findSession = (id) => ({ id, session: h.session });
  const registry = { windowIdOf: (event) => event.window, ownerId: () => h.owner };
  h.pages = createPageTurns({ ipcMain, registry, findSession, turns: h.turns, alsoGone: (id) => h.gone.push(id), setTimer, clearTimer });
  h.message = createMessageAll({
    resolve: () => h.session, idOf: () => 'a', ownerOf: () => h.owner, stopStateOf: () => 'none',
    write: (_session, data) => { h.sent.push(data); return true; }, onChange() {}, turns: h.turns, log: { info() {} }, now: () => h.T, setTimer, clearTimer,
  });

  // The page of window 1.
  h.entry = { closed: false, screen: BOX(), session: { sessionId: 'a' }, terminal: { write: (_text, done) => setImmediate(done), onWriteParsed: () => ({ dispose() {} }) } };
  h.api = {
    takeTypingTurn: async (id) => h.heard['typing-turn-take']({ window: 1 }, id),
    giveTypingTurn: (...args) => h.heard['typing-turn-give']({ window: 1 }, ...args),
    sendInput(_id, data) {
      h.sent.push(data);
      if (data === '\r') h.entry.screen = BOX();
      else if (!h.isSlow) h.entry.screen = BOX(data.slice(6, -6));
    },
  };
  const ctx = {
    console, Date: class extends Date { static now() { return Date.now() + (h.lateMs || 0); } }, Map, Set, Promise, clearTimeout, setTimeout: (fn, ms) => setTimeout(fn, ms >= 400 ? 40 : 2),
    openSessions: new Map([['a', h.entry]]), sessionOnScreen: () => 'a', isOwnedElsewhere: () => false, catchUpTerminal: () => true, typingGate,
    handoffLookAgain: async () => {},
    handoffInputs: () => ({ running: true, busy: false, screen: PromptScreen.promptScreen(h.entry.screen), request: { phase: 'idle', atMs: 0 } }),
    handoffScreenRead: () => h.entry.screen,
    window: { PromptScreen, PromptText, api: h.api },
  };
  vm.createContext(ctx);
  for (const file of ['typing-turn.js', 'prompt-typing.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8'), ctx, { filename: file });
  h.typing = ctx.window.PromptTyping;
  h.take = () => ctx.window.TypingTurn.take('a');
  h.target = { id: 'a', entry: h.entry };
  h.isFree = () => !h.turns.isTaken(h.session, 'another part');
  return h;
}

test('a button does not wait for the rest after something was sent, and that rest goes on after it', async () => {
  const h = boot();
  h.turns.take(h.session, 'by itself');
  h.turns.give(h.session, 'by itself', { sent: true });
  await h.goOn(1000);
  assert.equal(h.turns.take(h.session, 'next'), false);
  assert.equal(await h.turns.takeByHand(h.session, 'button'), true);
  h.turns.give(h.session, 'button'); // it typed nothing
  await h.goOn(SENT_MS - 1001);
  assert.equal(h.isFree(), false, 'the turn of what was sent may not have begun');
  await h.goOn(1);
  assert.deepEqual([h.isFree(), h.freed], [true, 1]);
});

test('two buttons wait for the same one: they go one after the other', async () => {
  const h = boot();
  const order = [];
  h.turns.take(h.session, 'by itself');
  const go = async (who) => { if (await h.turns.takeByHand(h.session, who)) { order.push(who); await settle(); order.push(`${who} done`); h.turns.give(h.session, who, { sent: true }); } };
  const both = Promise.all([go('one'), go('two')]);
  await settle();
  assert.deepEqual(order, []);
  h.turns.give(h.session, 'by itself', { sent: true });
  await both;
  assert.deepEqual(order, ['one', 'one done', 'two', 'two done']);
});

test('a prompt from the list first: a message to all waits, also for the moment until the text is on the screen', async () => {
  const h = boot();
  h.isSlow = true;
  assert.equal((await h.typing.typeText(h.target, 'fix it')).typed, true);
  h.message.create('stop at a good point', ['a']);
  assert.equal(h.message.offer(1, 'a', 'empty', 5).reason, 'other');
  assert.deepEqual(h.sent, [paste('fix it')]);
  await h.goOn(SENT_MS);
  assert.equal(h.message.offer(1, 'a', 'draft', 5).reason, 'draft');
});

test('a message to all first: the prompt goes in when that one was sent', async () => {
  const h = boot();
  h.message.create('stop at a good point', ['a']);
  const { copyId } = h.message.offer(1, 'a', 'empty', 5);
  const typed = h.typing.typeText(h.target, 'fix it');
  await settle();
  assert.deepEqual(h.sent, [paste('stop at a good point')], 'not into the text of the other one');
  assert.equal(h.message.enter(1, copyId, 5), 'entered');
  h.message.done(1, copyId, 'sent');
  assert.equal((await typed).typed, true);
  assert.deepEqual(h.sent, [paste('stop at a good point'), '\r', paste('fix it')]);
});

test('another part types for longer: nothing is typed, and the button says why', async () => {
  const h = boot();
  h.turns.take(h.session, 'by itself');
  const prompt = h.typing.typeText(h.target, 'fix it');
  const command = h.typing.typeCommand(h.target, 'npm test');
  const closed = h.typing.typeText(h.target, 'fix it', { wanted: () => false });
  await h.goOn(BY_HAND_MS);
  assert.match((await prompt).why, BUSY);
  assert.match((await command).why, BUSY);
  assert.equal((await closed).why, '', 'the user closed the list: no word about it');
  assert.deepEqual(h.sent, []);
  h.turns.give(h.session, 'by itself');
  assert.equal(h.isFree(), true, 'who gave up does not get it later');
});

test('text and Enter are one turn: nobody comes between', async () => {
  const h = boot();
  const typed = await h.typing.typeText(h.target, 'fix it', { keep: true });
  assert.equal(h.turns.take(h.session, 'by itself'), false);
  const other = h.typing.typeSlashCommand(h.target, '/compact');
  assert.equal(await h.typing.send(h.target, 'fix it', typed), true);
  await other;
  assert.deepEqual(h.sent, [paste('fix it'), '\r', paste('/compact')]);
  await h.goOn(SENT_MS);
  assert.equal(h.isFree(), true);
});

test('the Enter never came: the turn is given back all the same', async () => {
  const h = boot();
  h.isSlow = true; // the box never shows the text
  const typed = await h.typing.typeText(h.target, 'fix it', { keep: true });
  assert.equal(await h.typing.send(h.target, 'fix it', typed), false);
  await h.goOn(SENT_MS);
  assert.equal(h.isFree(), true);
});

test('nothing could be typed: the turn is free at once', async () => {
  const h = boot();
  h.entry.screen = BOX('my own words');
  assert.equal((await h.typing.typeText(h.target, 'fix it', { atEmpty: true, keep: true })).typed, false);
  assert.equal(h.isFree(), true);
  assert.deepEqual(h.sent, []);
});

test('the first message of a new session waits for as long as another part types, and then goes', async () => {
  const h = boot();
  h.turns.take(h.session, 'by itself');
  const first = h.typing.typeWhenReady(h.target, 'begin here');
  await h.goOn(BY_HAND_MS + 1000);
  assert.deepEqual(h.sent, []);
  h.turns.give(h.session, 'by itself');
  assert.equal((await first).typed, true);
  assert.deepEqual(h.sent, [paste('begin here')]);
});

test('the first message found no turn in all its time: it says so, for the text is kept then', async () => {
  const h = boot();
  h.turns.take(h.session, 'by itself');
  const first = h.typing.typeWhenReady(h.target, 'begin here');
  await settle();
  h.lateMs = 200000;
  await h.goOn(BY_HAND_MS);
  const { typed, why } = await first;
  assert.equal(typed, false);
  assert.match(why, BUSY);
});

test('the page goes, by a reload too, or stands still: the session is not held for ever', async () => {
  const h = boot();
  const take = () => h.heard['typing-turn-take']({ window: 1 }, 'a');
  assert.equal((await take()).ok, true);
  h.pages.pageGone(2);
  await h.goOn(SENT_MS);
  assert.equal(h.isFree(), false, 'that was another window');
  h.pages.pageGone(1);
  await h.goOn(SENT_MS);
  assert.equal(h.isFree(), true);

  h.turns.take(h.session, 'by itself');
  const waits = take();
  h.pages.pageGone(1);
  h.turns.give(h.session, 'by itself');
  assert.equal((await waits).ok, false);
  assert.equal(h.isFree(), true, 'the page went while it waited');

  const { token } = await take();
  h.heard['typing-turn-give']({ window: 2 }, token, false);
  assert.equal(h.isFree(), false, 'only the window that has it gives it back');
  await h.goOn(LOST_MS + SENT_MS);
  assert.equal(h.isFree(), true);
});

test('a session that has ended: main grants what cannot do harm, and the window says that it ended', async () => {
  const h = boot();
  h.session.exited = true;
  h.entry.closed = true;
  assert.match((await h.typing.typeText(h.target, 'fix it')).why, /has ended/);
});

/** "Needs you" for the session of boot(). */
function withAnswers(h) {
  const question = { text: 'rm tide.txt', more: 0, choices: [{ n: 1, label: 'Yes' }], rest: false, key: 'k' };
  createSessionAnswer({
    ipcMain: { handle: (name, fn) => { h.heard[name] = fn; }, on: (name, fn) => { h.heard[name] = fn; } },
    registry: { ownerId: () => 1, windowIdOf: (event) => event.window, sendTo: (_window, channel, request) => { if (channel === 'read-question') queueMicrotask(() => h.heard['question-read']({ window: 1 }, request, question)); } },
    findSession: (id) => ({ id, session: h.session }), signals: { waitingIds: () => ['a'] }, turns: h.turns,
    write: (_session, data) => { h.sent.push(data); return true; }, log: { info() {}, warn() {} }, now: () => h.T,
  });
  return () => h.heard['answer-question']({}, { sessionId: 'a', key: 'k', n: 1 });
}

test('an answer first: a text from a window waits for it, and what goes by itself for the rest', async () => {
  const h = boot();
  const answer = withAnswers(h);
  const both = Promise.all([answer(), h.typing.typeText(h.target, 'fix it')]);
  assert.equal((await both)[0].ok, true);
  assert.deepEqual(h.sent, ['1', paste('fix it')]);
  assert.equal(h.turns.take(h.session, 'by itself'), false);
});

test('an answer second: it waits for the text of the other one, or says why it was not typed', async () => {
  const h = boot();
  const answer = withAnswers(h);
  h.turns.take(h.session, 'by itself');
  const waits = answer();
  await settle();
  assert.deepEqual(h.sent, []);
  h.turns.give(h.session, 'by itself', { sent: true });
  assert.deepEqual([await waits, h.sent], [{ ok: true }, ['1']]);

  await h.goOn(SENT_MS);
  h.turns.take(h.session, 'by itself');
  const late = answer();
  await h.goOn(BY_HAND_MS);
  const { ok, why } = await late;
  assert.equal(ok, false);
  assert.match(why, BUSY);
  assert.deepEqual(h.sent, ['1']);
});

test('a window that stood still knows that its turn may be another one\'s by now, and main tells the rest that the page is gone', async () => {
  const h = boot();
  const turn = await h.take();
  assert.equal(turn.isOld(), false);
  h.lateMs = LOST_MS - 1000;
  assert.equal(turn.isOld(), true, 'before main gives it to others');
  h.pages.pageGone(1);
  assert.deepEqual(h.gone, [1]);
});
