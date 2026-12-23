'use strict';
// "Only this turn" in the question before a working session is stopped (public/stop-turn.js).
// Whether the Esc is sent: stop-turn-main.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { cut, load } = require('../test-support/source-cut');
const SessionState = require('../public/session-state');

const PAGE = fs.readFileSync(path.join(__dirname, '../public/stop-turn.js'), 'utf8')
  + cut('public/app.js', 'async function confirmAndStopSession(sessionId) {', '// --- Terminal header controls ---');

/** answer: of the box. main: what main answers. screen: what is drawn in the terminal. */
function page({ signals = {}, answer = 'other', open = true, main = { ok: true }, screen = 'working', words = require('../public/stop-words') } = {}) {
  const did = [];
  const asked = [];
  const now = { live: true, busy: true, needsYou: false, isTerminal: false, ...signals };
  const context = load(PAGE, {
    file: 'public/stop-turn.js',
    globals: {
      openSessions: new Map(open ? [['a', { session: { sessionId: 'a' }, element: { classList: { remove() {} } } }]] : []),
      sessionSignals: new Map([['a', now]]), sessionMap: new Map([['a', { name: 'Fix it' }]]), SessionChains: require('../test-support/no-session-chains'), StopWords: words,
      activeSessionId: 'a', gridViewActive: true, activePtyIds: new Set(['a']), SessionState, refreshSidebar() {},
      focusSessionView: () => did.push('keyboard'), showStatusNote: ({ text }) => did.push(text),
      confirmDialog: async (text, { other }) => { asked.push(text); did.push(other || 'plain question'); return answer; },
      handoffScreenRead: () => ({}),
      window: { PromptScreen: { promptScreen: () => ({ state: screen }) }, api: { stopTurn: async (id) => { did.push(['turn', id]); return main; }, stopSession: async () => { did.push('stopped'); return { ok: true }; } } },
    },
  });
  context.StopTurn = context.window.StopTurn;
  return { did, asked, stop: async () => { await context.confirmAndStopSession('a'); await new Promise(setImmediate); } };
}

test('a working session: main is asked to stop only its turn, after the terminal got the keyboard: what that reports goes first', async () => {
  const { did, stop } = page();
  await stop();
  assert.deepEqual(JSON.parse(JSON.stringify(did.slice(0, 3))), ['Only this turn', 'keyboard', ['turn', 'a']]);
  assert.match(did[3], /^Esc was sent/);
});

test('Stop still ends it, and Cancel does nothing', async () => {
  const ended = page({ answer: true });
  await ended.stop();
  assert.deepEqual(ended.did, ['Only this turn', 'stopped']);
  const cancelled = page({ answer: false });
  await cancelled.stop();
  assert.deepEqual(cancelled.did, ['Only this turn']);
});

test('when nothing was sent the line says so, and why', async () => {
  for (const [why, words] of [['over', 'the turn is over already.'], ['asks', 'the session asks you something now.'], ['elsewhere', 'the session is in another window now. Stop its turn there.']]) {
    const { did, stop } = page({ main: { ok: false, why } });
    await stop();
    assert.equal(did.at(-1), `Nothing was sent: ${words}`);
  }
});

test('a question that is drawn already is not answered, also when nobody has told of it yet', async () => {
  const { did, stop } = page({ screen: 'question' });
  await stop();
  assert.ok(!did.some(Array.isArray));
  assert.match(did.at(-1), /asks you something/);
});

test('one that rests, asks, is a plain terminal or in another window gets the question as before', async () => {
  for (const given of [{ signals: { busy: false } }, { signals: { needsYou: true } }, { signals: { isTerminal: true } }, { open: false }]) {
    const { did, stop } = page({ ...given, answer: false });
    await stop();
    assert.deepEqual(did, ['plain question']);
  }
});

test('the stop question names an earlier part as one: the row of the whole work can have the same name', async () => {
  const context = load(cut('public/app.js', 'function stopQuestionName(session, sessionId) {', '// The two functions below'), {
    file: 'public/app.js', globals: { SessionChains: { nameOf: (session) => session.name, partText: ({ sessionId }) => (sessionId === 'a' ? ' (part 1 of 3)' : '') } },
  });
  assert.equal(context.stopQuestionName({ sessionId: 'a', name: 'Lamp' }, 'a'), '“Lamp (part 1 of 3)”');
  assert.equal(context.stopQuestionName({ sessionId: 'c', name: 'Lamp' }, 'c'), '“Lamp”');
  assert.match(context.stopQuestionName({ sessionId: 'a', name: 'x'.repeat(300) }, 'a'), /^“x{80}… \(part 1 of 3\)”$/);
});

test('the question names the text at its prompt that is lost', async () => {
  const { asked, stop } = page({ answer: false });
  await stop();
  assert.doesNotMatch(asked[0], /is lost/);
  globalThis.UnsentText = { holds: (id) => id === 'a' };
  try { await stop(); } finally { delete globalThis.UnsentText; }
  assert.match(asked[1], /The text at its prompt is lost\./);
});

test('a session that begins something while the question says that nothing is lost is asked about again', async () => {
  let looks = 0;
  const words = { ...require('../public/stop-words'), loses: () => ++looks > 1 };
  const { did, stop } = page({ signals: { busy: false }, answer: true, words });
  await stop();
  assert.deepEqual(did, ['plain question', 'plain question', 'stopped']);
});
