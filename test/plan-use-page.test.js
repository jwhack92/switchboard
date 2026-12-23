'use strict';
// What a window does for main in "Plan usage" (public/plan-use.js): it types the
// message into a session that is to go on, with the real rules of prompt-typing.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const PromptScreen = require('../public/prompt-screen');
const PromptText = require('../public/prompt-text');
const { typingGate } = require('../public/ctx-handoff');

const RULE = '\u2500'.repeat(60);
const BOX = (text) => ({ rows: ['\u25cf done', '', RULE, `\u276f ${text}`, RULE, '  status'], cursorY: 3 });
const PAGES = ['prompt-typing.js', 'plan-use.js'].map((name) => path.join(__dirname, '..', 'public', name));

function setup() {
  const h = { sent: [], answers: [], notes: [], on: {}, clock: { now: Date.now }, openSessions: new Map(), onInput() {}, onDraw() {} };
  h.open = (id) => {
    const entry = { closed: false, screen: BOX(''), session: { sessionId: id }, terminal: { write: (_text, done) => setImmediate(() => { h.onDraw(id); done(); }) } };
    h.openSessions.set(id, entry);
    return entry;
  };
  const listen = (name) => (callback) => { h.on[name] = callback; };
  const window = {
    PromptScreen, PromptText,
    api: {
      sendInput: (id, data) => { h.sent.push([id, data]); if (data !== '\r') h.openSessions.get(id).screen = BOX('continue'); h.onInput(id, data); },
      planWentOn: (request, answer) => h.answers.push([request, answer.ok, answer.why]),
      onPlanGoOn: listen('goOn'), onPlanUseNotSent: listen('notSent'), onPlanUseEarly() {}, onPlanUseChanged() {}, onDriverHalted: listen('halted'),
    },
  };
  const ctx = {
    console, Date: class extends Date { static now() { return h.clock.now(); } }, Map, Set, Promise, window, makeEl() {}, document: { getElementById: () => null },
    setTimeout: (fn, ms) => setTimeout(fn, ms >= 400 ? 60 : 2),
    openSessions: h.openSessions, sessionOnScreen: () => null, isOwnedElsewhere: () => false, catchUpTerminal: () => true, typingGate,
    handoffLookAgain: async () => {},
    handoffInputs: (id) => ({ running: true, busy: false, screen: PromptScreen.promptScreen(h.openSessions.get(id).screen), request: { phase: 'idle', atMs: 0 } }),
    handoffScreenRead: (id) => h.openSessions.get(id)?.screen || null,
    showStatusNote: (note) => h.notes.push(note.text), cleanDisplayName: (text) => text,
  };
  for (const file of PAGES) vm.runInNewContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
  h.open('a');
  h.goOn = async (untilMs = Date.now() + 60000) => {
    h.on.goOn(1, 'a', 'continue', untilMs);
    for (const end = Date.now() + 5000; !h.answers.length && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 5));
    return h.answers[0];
  };
  h.enters = () => h.sent.filter(([, data]) => data === '\r').length;
  return h;
}

test('the message is typed at the empty prompt and sent once', async () => {
  const h = setup();
  assert.equal((await h.goOn())[1], true);
  assert.deepEqual(h.sent.map(([id]) => id), ['a', 'a']);
  assert.equal(h.enters(), 1);
});

test('a window that comes to it too late types nothing: main has told the user that it was not sent', async () => {
  const h = setup();
  const [, ok, why] = await h.goOn(Date.now() - 1);
  assert.equal(ok, false);
  assert.match(why, /too late/);
  assert.deepEqual(h.sent, []);
});

test('everything automatic is stopped while the window waits for the screen: nothing is typed, or no Enter', async () => {
  const before = setup();
  before.onDraw = () => before.on.halted({ halted: { halted: true } });
  assert.match((await before.goOn())[2], /stopped/);
  assert.deepEqual(before.sent, []);
  const between = setup();
  between.onInput = () => between.on.halted({ halted: { halted: true } });
  assert.equal((await between.goOn())[1], false);
  assert.equal(between.enters(), 0);
  const over = setup();
  over.on.halted({ halted: { halted: true } });
  over.on.halted({ halted: { halted: false } });
  assert.equal((await over.goOn())[1], true);
});

test('the terminal gets another id meanwhile: nothing is typed, or no Enter', async () => {
  const rekey = (h) => { const entry = h.openSessions.get('a'); if (entry) { h.openSessions.delete('a'); h.openSessions.set('b', entry); } };
  const before = setup();
  before.onDraw = () => rekey(before);
  assert.match((await before.goOn())[2], /another conversation/);
  assert.deepEqual(before.sent, []);
  const between = setup();
  between.onInput = () => rekey(between);
  assert.equal((await between.goOn())[1], false);
  assert.equal(between.enters(), 0);
});

test('the note says for how many', () => {
  const h = setup();
  h.on.notSent('Fix it', 'Why.', 0);
  h.on.notSent('Fix it', 'Why.', 2);
  assert.deepEqual(h.notes, ['“Fix it” did not get the message to go on. Why.', '“Fix it” and 2 more did not get the message to go on. Why.']);
});

test('typed in time, and main gives up before the Enter: it is not sent any more', async () => {
  const h = setup();
  let now = Date.now();
  h.clock.now = () => now;
  h.onInput = () => { now += 60 * 60 * 1000; }; // the computer slept
  const [, ok, why] = await h.goOn(now + 60000);
  assert.equal(ok, false);
  assert.match(why, /^It was typed, but not sent\..*too late/);
  assert.equal(h.enters(), 0);
});
