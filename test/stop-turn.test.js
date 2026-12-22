'use strict';
// "Only this turn" in the question before a working session is stopped (public/stop-turn.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { cut, load } = require('../test-support/source-cut');
const SessionState = require('../public/session-state');

const PAGE = fs.readFileSync(path.join(__dirname, '../public/stop-turn.js'), 'utf8')
  + cut('public/app.js', 'async function confirmAndStopSession(sessionId) {', '// --- Terminal header controls ---');

/** answer: of the box. atAnswer(signals): what changes while it is open. */
function page({ signals = {}, answer = 'other', open = true, atAnswer = () => {} } = {}) {
  const did = [];
  const now = { live: true, busy: true, needsYou: false, isTerminal: false, ...signals };
  const context = load(PAGE, {
    file: 'public/stop-turn.js',
    globals: {
      openSessions: new Map(open ? [['a', { session: { sessionId: 'a' }, element: { classList: { remove() {} } } }]] : []),
      sessionSignals: new Map([['a', now]]), sessionMap: new Map([['a', { name: 'Fix it' }]]), cleanDisplayName: (name) => name,
      activeSessionId: 'a', gridViewActive: true, activePtyIds: new Set(['a']), SessionState, refreshSidebar() {},
      focusSessionView: () => did.push('keyboard'), showStatusNote: ({ text }) => did.push(text),
      confirmDialog: async (text, { other }) => { did.push(other || 'plain question'); atAnswer(now); return answer; },
      window: { api: { sendInput: (id, data) => did.push([id, data]), stopSession: async () => { did.push('stopped'); return { ok: true }; } } },
    },
  });
  context.StopTurn = context.window.StopTurn;
  return { did, stop: () => context.confirmAndStopSession('a') };
}

test('a working session: only its turn is stopped, with the Esc of Claude Code, and the terminal gets the keyboard', async () => {
  const { did, stop } = page();
  await stop();
  assert.deepEqual(JSON.parse(JSON.stringify(did.slice(0, 3))), ['Only this turn', ['a', '\x1b'], 'keyboard']);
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

test('no Esc once the turn has ended or a question has come: there it means something else', async () => {
  for (const change of [{ busy: false }, { needsYou: true }]) {
    const { did, stop } = page({ atAnswer: (signals) => Object.assign(signals, change) });
    await stop();
    assert.ok(!did.some(Array.isArray));
    assert.match(did.at(-1), /^Nothing was sent: the /);
  }
});

test('one that rests, asks, is a plain terminal or in another window gets the question as before', async () => {
  for (const given of [{ signals: { busy: false } }, { signals: { needsYou: true } }, { signals: { isTerminal: true } }, { open: false }]) {
    const { did, stop } = page({ ...given, answer: false });
    await stop();
    assert.deepEqual(did, ['plain question']);
  }
});
