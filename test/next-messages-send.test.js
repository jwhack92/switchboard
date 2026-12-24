'use strict';
// The typing of a next message (public/next-messages-send.js), with the real
// gate, the real typing (prompt-typing.js) and a stand-in for the terminal: rows
// of text, and a program behind them that shows a paste and takes an Enter.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const PromptScreen = require('../public/prompt-screen');
const PromptText = require('../public/prompt-text');
const { typingGate } = require('../public/ctx-handoff');

const RULE = '─'.repeat(60);
const BOX = (text = '') => ({ rows: ['● done', '', RULE, '❯ ' + text, RULE, '  status'], cursorY: 3 });
const QUESTION = { rows: ['● Bash', RULE, ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Enter to confirm · Esc to cancel'], cursorY: 3 };
const WORKING = { rows: ['✻ Brewing… (4s · esc to interrupt)', '', RULE, '❯ ', RULE, '  status'], cursorY: 3 };
const paste = (text) => `\x1b[200~${text}\x1b[201~`;

function setup({ screen = BOX(), onScreen = 'a', inputs = {}, program = true } = {}) {
  const page = { sent: [], done: [], looks: [], parsed: new Set(), openSessions: new Map(), owned: new Set() };
  const entry = page.entry = {
    closed: false, screen, session: { sessionId: 'a' },
    terminal: { write: (_text, done) => setImmediate(done), onWriteParsed: (fn) => { page.parsed.add(fn); return { dispose: () => page.parsed.delete(fn) }; } },
  };
  page.openSessions.set('a', entry);
  page.draw = (to) => { entry.screen = to; for (const fn of [...page.parsed]) fn(); };
  const ctx = {
    console, Date: class extends Date { static now() { return page.clock ?? Date.now(); } }, Map, Set, Promise, WeakMap, clearTimeout,
    setTimeout: (fn, ms) => setTimeout(fn, ms >= 400 ? 40 : 2),
    openSessions: page.openSessions, sessionOnScreen: () => onScreen, isOwnedElsewhere: (id) => page.owned.has(id),
    handoffLookAgain: async () => {},
    handoffInputs: () => ({ running: true, busy: false, screen: PromptScreen.promptScreen(entry.screen), request: { phase: 'idle', atMs: 0 }, ...inputs }),
    handoffScreenRead: () => entry.screen, typingGate, catchUpTerminal: () => true,
    window: {
      PromptScreen, PromptText,
      api: {
        sendInput(id, data) {
          page.sent.push([id, data]);
          if (data !== '\r') page.meanwhile?.();
          if (program) page.draw(data === '\r' ? BOX() : BOX(data.slice(6, -6)));
        },
        onNextMessageSend: (fn) => { page.run = fn; },
        nextMessageDone: (no, result) => page.done.push([no, result.outcome, result.why]),
        nextMessageLook: (id) => page.looks.push(id),
      },
    },
  };
  vm.createContext(ctx);
  for (const file of ['prompt-typing.js', 'next-messages-send.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8'), ctx, { filename: file });
  page.window = ctx.window;
  page.go = (text = 'next step') => page.run({ no: 7, sessionId: 'a', text });
  return page;
}
const rest = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));

test('an empty prompt: the text goes in as one paste, then Enter; another session can be on screen', async () => {
  const page = setup({ onScreen: 'b' });
  await page.go();
  assert.deepEqual(page.sent, [['a', paste('next step')], ['a', '\r']]);
  assert.deepEqual(page.done, [[7, 'sent', undefined]]);
  assert.equal(page.parsed.size, 0, 'nothing listens any more');
});

for (const [name, options, why] of [
  ['a line half written', { screen: BOX('my own wor') }, /text at the prompt/],
  ['an open question', { screen: QUESTION }, /asking you something/],
  ['a turn that main does not know of yet', { inputs: { busy: true } }, /is working/],
  ['a working line on the screen', { screen: WORKING }, /does not show its prompt/],
]) {
  test(`${name}: not a key is typed, and it says why`, async () => {
    const page = setup(options);
    await page.go();
    assert.deepEqual(page.sent, []);
    assert.equal(page.done[0][1], 'not');
    assert.match(page.done[0][2], why);
  });
}

test('an ended session, one of another window, and one that is not open here take nothing', async () => {
  for (const change of [(page) => { page.entry.closed = true; }, (page) => page.owned.add('a'), (page) => page.openSessions.clear()]) {
    const page = setup();
    change(page);
    await page.go();
    assert.deepEqual([page.sent, page.done[0][1]], [[], 'not']);
  }
});

test('the user deletes the line: main is told once, when the box is empty, and not at every letter', async () => {
  const page = setup({ screen: BOX('my own') });
  await page.go();
  page.draw(BOX('my ow'));
  await rest();
  assert.deepEqual(page.looks, []);
  page.draw(BOX());
  page.draw(BOX());
  await rest();
  page.draw(BOX());
  await rest();
  assert.deepEqual([page.looks, page.parsed.size], [['a'], 0]);
});

test('the box does not show the text: no Enter, and the list hears that it stands there', async () => {
  const page = setup({ program: false });
  await page.go();
  assert.deepEqual(page.sent, [['a', paste('next step')]]);
  assert.equal(page.done[0][1], 'typed');
  assert.match(page.done[0][2], /Enter was not pressed/);
});

test('the user types in the same moment: not into it, and no Enter after it', async () => {
  const before = setup();
  before.clock = 1000; // it stands, so that key was just now however slow this computer is
  before.window.PromptTyping.noteKey(before.entry, 'm');
  await before.go();
  assert.deepEqual([before.sent, before.done[0][1]], [[], 'not']);
  const after = setup();
  after.meanwhile = () => after.window.PromptTyping.noteKey(after.entry, 'm');
  await after.go();
  assert.deepEqual([after.sent, after.done[0][1]], [[['a', paste('next step')]], 'typed']);
});

test('another conversation comes into the terminal after the paste (/clear, /resume): the message is not sent to it', async () => {
  const page = setup();
  page.meanwhile = () => {
    page.openSessions.delete('a');
    page.entry.session.sessionId = 'b';
    page.openSessions.set('b', page.entry);
  };
  await page.go();
  assert.deepEqual([page.sent.length, page.done[0][1]], [1, 'typed']);
});

test('the window comes to it when main has given up on it: nothing is typed', async () => {
  const page = setup();
  await page.run({ no: 7, sessionId: 'a', text: 'next step', untilMs: Date.now() - 1 });
  assert.deepEqual([page.sent, page.done[0][1]], [[], 'not']);
  assert.match(page.done[0][2], /in time/);
});

test('a text that the terminal has not drawn yet: no second one goes after it, until it was there', async () => {
  const page = setup({ program: false });
  await page.go();
  assert.equal(page.done[0][1], 'typed');
  await page.go();
  assert.deepEqual(page.sent, [['a', paste('next step')]], 'one Enter would send both');
  assert.deepEqual(page.done[1].slice(1), ['not', 'A message was typed a moment ago, and the terminal does not show it yet.']);
  page.draw(BOX('next step'));
  page.draw(BOX()); // the user deletes it
  await page.go();
  assert.equal(page.sent.length, 2, 'now it can be typed again');
  // Main has held it back, for the user stopped it: it never comes, and nothing waits for it.
  const held = setup({ program: false });
  held.window.api.inputArrived = async () => false;
  await held.go();
  await held.go();
  assert.equal(held.sent.length, 2);
  // One that never comes does not hold the list up for good.
  const lost = setup({ program: false });
  await lost.go();
  await lost.go();
  await rest();
  assert.deepEqual(lost.looks, ['a'], 'main is told to look again, though the terminal prints nothing');
  lost.clock = Date.now() + 31000;
  await lost.go();
  assert.equal(lost.sent.length, 2);
});
