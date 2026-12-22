'use strict';
// "Message all sessions", the window's half (public/message-all-delivery.js):
// what is offered to main, when Enter is asked for, and what is said about it in
// the end. The file runs whole, with the real reader of the screen
// (public/prompt-screen.js). The clock is the one main waits by. What main does
// with an offer is tested in test/message-all.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILE = path.join(__dirname, '..', 'public', 'message-all-delivery.js');
const TEXT = 'hello there';
const RULE = '─'.repeat(60);
const BOX = '❯\u00a0';
const screenOf = (rows) => ({ rows: ['● ok', '', '', RULE, ...rows, RULE, '  status'], cursorY: 3 + rows.length });
const QUESTION = { rows: ['', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel'], cursorY: 2 };

const MENU = { ...screenOf([BOX]), rows: [...screenOf([BOX]).rows, '  ❯ main', '    build', '  Enter to confirm · Esc to cancel'] };

/**
 * screens: what the box holds at each reading, the last one from then on; or a
 * whole screen, or null for one that cannot be read. enter: main's answers.
 */
function boot(screens, { offer = { typed: true, copyId: 9, text: TEXT }, enter = [], drawn = () => true } = {}) {
  let clock = 0;
  let reads = 0;
  const calls = [];
  const marks = [];
  const timers = [];
  const listeners = {};
  const painted = [];
  const view = { closed: false, outputMark: 5, session: { sessionId: 'a' }, terminal: { write: (_data, done) => queueMicrotask(done) } };
  const ctx = {
    console: { error: (...args) => calls.push(['error', ...args.map(String)]) },
    Date: { now: () => clock },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout() {},
    catchUpTerminal: (id) => drawn(id, ctx),
    handoffScreenRead: () => {
      const screen = screens[Math.min(reads++, screens.length - 1)];
      return typeof screen === 'string' ? screenOf([BOX + screen]) : screen;
    },
    paintMessageAll: () => painted.push(vm.runInContext('messageAllList', ctx)),
  };
  ctx.window = {
    PromptScreen: require('../public/prompt-screen'),
    ModelWords: require('../public/model-words'),
    _openSessions: new Map([['a', view]]),
    addEventListener: (type, fn) => { listeners[type] = fn; },
    api: {
      onMessageAllChanged: (fn) => { listeners.changed = fn; },
      messageAllList: async () => waiting(),
      messageAllWait: async (ms) => { clock += ms; calls.push(['wait', ms]); },
      messageAllOffer: async (id, state, mark) => { marks.push(mark); calls.push(['offer', id, state]); return typeof offer === 'function' ? offer() : offer; },
      messageAllEnter: async (copyId, mark) => { marks.push(mark); calls.push(['enter', copyId]); return enter.shift() || 'entered'; },
      messageAllDone: async (copyId, outcome, ...said) => { calls.push(['done', copyId, outcome, ...said]); },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), ctx, { filename: FILE });
  const h = {
    ctx, view, calls, marks, timers, listeners, painted,
    steps: () => calls.filter(([name]) => name !== 'wait').map(([name, , what]) => (what ? `${name} ${what}` : name)),
    settle: async () => { for (let i = 0; i < 400; i++) await new Promise(setImmediate); },
    look: async (list = waiting()) => { listeners.changed(list, true); await h.settle(); },
  };
  return h;
}
const waiting = (id = 'a', state = 'waiting') => [{ id: 1, text: TEXT, atMs: 0, copies: [{ copyId: 9, sessionId: id, state, reason: null }] }];

for (const [name, screens, steps, more] of [
  ['text, Enter, sent', ['', TEXT, ''], ['offer empty', 'enter', 'done sent']],
  ['Enter waits while main says later', ['', '', TEXT, TEXT, ''], ['offer empty', 'enter', 'enter', 'done sent'], { enter: ['later', 'entered'] }],
  ['the text never shows', [''], ['offer empty', 'done unsent']],
  ['the text is not alone in the box', ['', `${TEXT} mine`], ['offer empty', 'done unsent']],
  ['a question opens over the typed text: no Enter', ['', QUESTION], ['offer empty', 'done unsent']],
  ['Enter leaves the text there', ['', TEXT], ['offer empty', 'enter', 'done stuck']],
  ['a completion was picked instead of sent', ['', TEXT, `${TEXT} more`], ['offer empty', 'enter', 'done stuck']],
  ['a question takes the place of the box after the Enter: it may have got the Enter', ['', TEXT, QUESTION], ['offer empty', 'enter', 'done unclear']],
  ['a menu under an empty box', [MENU], ['offer unknown'], { offer: { typed: false, reason: 'screen' } }],
  ['a menu under the empty box of a running turn', [{ ...MENU, rows: ['✻ Baking… (3s)', ...MENU.rows.slice(1)] }], ['offer unknown'], { offer: { typed: false, reason: 'screen' } }],
  ['a screen that cannot be read after the Enter: nothing is claimed', ['', TEXT, null], ['offer empty', 'enter']],
  ['main says stop', ['', TEXT], ['offer empty', 'enter'], { enter: ['stop'] }],
  ['main refuses', [QUESTION], ['offer question'], { offer: { typed: false, reason: 'question' } }],
  ['text in the box is offered as what it is', ['half a line'], ['offer draft'], { offer: { typed: false, reason: 'draft' } }],
]) {
  test(name, async () => {
    const h = boot(screens, more);
    await h.look();
    assert.deepEqual(h.steps(), steps);
  });
}

test('main is told how far each reading reaches, not what has come since', async () => {
  const h = boot(['', TEXT, TEXT, ''], { enter: ['later', 'entered'] });
  const read = h.ctx.handoffScreenRead;
  h.ctx.handoffScreenRead = () => {
    const screen = read();
    // The next piece, once the reading is over and before main is asked.
    queueMicrotask(() => { h.view.outputMark += 1; });
    return screen;
  };
  await h.look();
  assert.deepEqual(h.steps(), ['offer empty', 'enter', 'enter', 'done sent']);
  assert.deepEqual(h.marks, [5, 6, 7]);
});

test('the looks are counted from the typing', async () => {
  const h = boot(['']);
  await h.look();
  assert.equal(h.calls.filter(([name]) => name === 'wait').reduce((sum, [, ms]) => sum + ms, 0), 12000);
});

test('what still arrives is drawn before the screen is read', async () => {
  let tries = 0;
  const h = boot(['', TEXT, ''], { drawn: () => ++tries !== 1 });
  await h.look();
  assert.equal(h.steps()[0], 'offer empty');
  assert.ok(tries > 1);
});

test('output that keeps coming, or half a frame, is no screen', async () => {
  const h = boot([''], { drawn: () => false, offer: { typed: false } });
  await h.look();
  assert.deepEqual(h.steps(), ['offer unknown']);
});

test('a terminal that never answers is given up after a while', async () => {
  const h = boot([''], { drawn: () => false, offer: { typed: false } });
  h.view.terminal.write = () => {};
  await h.look();
  assert.deepEqual(h.steps(), []);
  assert.equal(h.timers.length, 1);
  assert.equal(h.timers[0].ms, 2500);
  h.timers[0].fn();
  await h.settle();
  assert.deepEqual(h.steps(), ['offer unknown']);
});

test('the id is read when it is used: the session can get another one meanwhile', async () => {
  let tries = 0;
  const h = boot([''], {
    offer: { typed: false },
    drawn: (_id, ctx) => {
      if (tries++) return true;
      h.view.session.sessionId = 'b';
      ctx.window._openSessions = new Map([['b', h.view]]);
      return false;
    },
  });
  await h.look();
  assert.deepEqual(h.calls, [['offer', 'b', 'empty']]);
});

test('the screen of another terminal under the same id is not taken for this one', async () => {
  const h = boot([''], {
    offer: { typed: false },
    drawn: (_id, ctx) => { ctx.window._openSessions.set('a', { ...h.view }); return false; },
  });
  await h.look();
  assert.deepEqual(h.steps(), ['offer unknown']);
});

test('one delivery at a time for a terminal', async () => {
  const h = boot(['', TEXT, '']);
  h.listeners.changed(waiting(), true);
  await h.look();
  assert.deepEqual(h.steps(), ['offer empty', 'enter', 'done sent']);
});

test('after an error the terminal is free again', async () => {
  let asked = 0;
  const h = boot([''], { offer: () => { if (!asked++) throw new Error('gone'); return { typed: false }; } });
  await h.look();
  assert.equal(h.calls.filter(([name]) => name === 'error').length, 1);
  await h.look();
  assert.equal(h.calls.filter(([name]) => name === 'offer').length, 2);
});

test('only when main asks for a look, only what this window shows, only what waits', async () => {
  const h = boot(['']);
  h.listeners.changed(waiting(), false);
  await h.settle();
  await h.look(waiting('somewhere else'));
  await h.look(waiting('a', 'sent'));
  h.view.closed = true;
  await h.look();
  assert.deepEqual(h.calls, []);
});

test('each list is drawn, and a window that has just loaded asks for it', async () => {
  const h = boot(['']);
  await h.look(waiting('b'));
  assert.equal(h.painted.at(-1)[0].copies[0].sessionId, 'b');
  h.listeners.changed(undefined, true);
  assert.equal(h.painted.length, 1);
  h.listeners.load();
  await h.settle();
  assert.equal(h.painted.at(-1)[0].copies[0].sessionId, 'a');
  assert.deepEqual(h.calls, [], 'it is read at the next look of main');
});

test('nothing here types', () => {
  assert.doesNotMatch(fs.readFileSync(FILE, 'utf8'), /sendInput/);
});

test('after a change of the model the answer is waited for, and told to main', async () => {
  const LINE = '/model opus';
  const offer = { typed: true, copyId: 9, text: LINE, isCommand: true };
  const after = (...said) => ({ rows: [`❯ ${LINE}`, ...said, '', RULE, BOX, RULE, '  status'], cursorY: 3 + said.length });
  const h = boot(['', LINE, after(), after(), after('  ⎿  Set model to Opus 5.5')], { offer });
  await h.look();
  assert.deepEqual(h.calls.at(-1), ['done', 9, 'sent', 'Set model to Opus 5.5']);
  const silent = boot(['', LINE, after()], { offer });
  await silent.look();
  assert.deepEqual(silent.calls.at(-1), ['done', 9, 'sent']);
});

test('an old answer to the same line is not taken for the new one', async () => {
  const LINE = '/model opus';
  const offer = { typed: true, copyId: 9, text: LINE, isCommand: true };
  const OLD = [`❯ ${LINE}`, "  ⎿  Model 'opus' not found", ''];
  const screen = (box, ...more) => ({ rows: [...OLD, ...more, RULE, BOX + box, RULE, '  status'], cursorY: 4 + more.length });
  const h = boot([screen(''), screen(LINE), screen(''), screen('', `❯ ${LINE}`, '  ⎿  Set model to Opus 5.5')], { offer });
  await h.look();
  assert.deepEqual(h.calls.at(-1), ['done', 9, 'sent', 'Set model to Opus 5.5']);
  const silent = boot([screen(''), screen(LINE), screen('')], { offer });
  await silent.look();
  assert.deepEqual(silent.calls.at(-1), ['done', 9, 'sent'], 'then the transcript says it');
});
